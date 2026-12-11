using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using MedFlow.Application.DTOs.Auth;
using MedFlow.Application.DTOs.Reception;
using MedFlow.Application.Services.Capacity;
using MedFlow.Domain.Entities;
using MedFlow.Infrastructure.Persistence;
using MedFlow.IntegrationTests.Auth;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.IntegrationTests.Reception;

[CollectionDefinition("ReceptionDispatchSerial", DisableParallelization = true)]
public sealed class ReceptionDispatchSerialCollection
{
}

/// <summary>
/// Real PostgreSQL (<c>medflow_test_coord</c>) fixture. The business clock is pinned so
/// capacity settings and day/shift buckets are deterministic; data is unique per test and
/// removed in <c>finally</c>.
/// </summary>
public sealed class ReceptionDispatchFixture : IDisposable
{
    public static readonly DateTime PinnedLocal = new(2026, 12, 3, 8, 0, 0, DateTimeKind.Unspecified);

    public TestWebAppFactory Factory { get; } =
        new TestWebAppFactory().UseBusinessClock(new FixedBusinessClock(PinnedLocal));

    public void Dispose() => Factory.Dispose();
}

[Collection("ReceptionDispatchSerial")]
public sealed class ReceptionDoctorDispatchEndpointTests
    : IClassFixture<ReceptionDispatchFixture>, IDisposable
{
    private const string DoctorModeRoute = "/api/v1/reception/dispatch/doctors";
    private const string ServiceModeRoute = "/api/v1/reception/dispatch/services";
    private const string ReceptionEmail = "reception01@medflow.test";
    private const string HospitalAdminEmail = "hospital_admin01@medflow.test";
    private const string PatientEmail = "patient01@medflow.test";
    private const string SystemAdminEmail = "system_admin01@medflow.test";
    private const string Password = "Demo@12345";

    private const string MorningSchedule = "2027-03-15T08:00:00";
    private const string AfternoonSchedule = "2027-03-15T13:30:00";

    private static readonly DateTime MorningAppointment = new(2027, 3, 15, 8, 30, 0, DateTimeKind.Unspecified);

    private readonly ReceptionDispatchFixture _fixture;
    private readonly HttpClient _client;
    private readonly IServiceScope _scope;

    private long _hospitalId;
    private long _otherHospitalId;
    private long _departmentId;
    private long _otherDepartmentId;
    private long _specialtyId;
    private long _roomId;
    private long _patientId;
    private long _receptionUserId;
    private bool _seedRefsLoaded;

    public ReceptionDoctorDispatchEndpointTests(ReceptionDispatchFixture fixture)
    {
        _fixture = fixture;
        _client = fixture.Factory.CreateClient();
        _scope = fixture.Factory.Services.CreateScope();
    }

    private MedFlowDbContext Db => _scope.ServiceProvider.GetRequiredService<MedFlowDbContext>();

    public void Dispose()
    {
        _client.Dispose();
        _scope.Dispose();
    }

    [Fact]
    public async Task DoctorMode_ReturnsExactRegisteredDoctor_AndSuggestsOnlyWhenFull()
    {
        await EnsureSeedRefsAsync();
        var tokens = await LoginTokensAsync();
        var (serviceId, _) = await CreateServiceAsync(_hospitalId, _departmentId, "DOCMODE");
        var (targetId, targetStaffId, targetCode) = await CreateDoctorAsync(
            _hospitalId,
            _departmentId,
            "TARGET",
            serviceId,
            dailyLimit: 10,
            shiftLimit: 2);
        var (alternativeId, alternativeStaffId, _) = await CreateDoctorAsync(
            _hospitalId,
            _departmentId,
            "ALT",
            serviceId,
            dailyLimit: 10,
            shiftLimit: 5);
        var first = await CreateAppointmentAsync(serviceId, targetId, MorningAppointment);
        var second = await CreateAppointmentAsync(serviceId, targetId, MorningAppointment.AddMinutes(30));

        try
        {
            var morningUrl =
                $"{DoctorModeRoute}/{targetCode}?serviceId={serviceId}" +
                $"&scheduledAt={Uri.EscapeDataString(MorningSchedule)}";
            var morning = await GetJsonAsync<ReceptionDoctorModeResponseDto>(morningUrl, tokens.Reception);

            Assert.Equal("DOCTOR", morning.Mode);
            Assert.Equal(_hospitalId, morning.HospitalId);
            Assert.Equal(targetId, morning.Doctor.DoctorId);
            Assert.Equal(targetCode, morning.Doctor.DoctorCode);
            Assert.False(string.IsNullOrWhiteSpace(morning.Doctor.DoctorName));
            Assert.Equal(2, morning.Doctor.Capacity.ShiftUsed);
            Assert.Equal(2, morning.Doctor.Capacity.ShiftLimit);
            Assert.Equal(0, morning.Doctor.Capacity.ShiftRemaining);
            Assert.True(morning.Doctor.Capacity.IsShiftFull);
            Assert.True(morning.IsOverCapacity);
            Assert.True(morning.RequiresAlternative);
            Assert.NotEmpty(morning.Warnings);
            Assert.Contains(
                morning.Warnings,
                warning => warning.Contains(DoctorCapacityGuard.ShiftCapacityReachedCode));
            Assert.NotEmpty(morning.Suggestions);
            Assert.Contains(morning.Suggestions, suggestion => suggestion.DoctorId == alternativeId);
            Assert.DoesNotContain(morning.Suggestions, suggestion => suggestion.DoctorId == targetId);
            Assert.All(
                morning.Suggestions,
                suggestion => Assert.False(string.IsNullOrWhiteSpace(suggestion.Reason)));
            Assert.NotNull(morning.Doctor.EstimatedPrice);
            Assert.Equal("SERVICE_DEFAULT", morning.Doctor.EstimatedPrice!.PriceSource);
            Assert.Equal(200000m, morning.Doctor.EstimatedPrice.Amount);

            var afternoonUrl =
                $"{DoctorModeRoute}/{targetId}?serviceId={serviceId}" +
                $"&scheduledAt={Uri.EscapeDataString(AfternoonSchedule)}";
            var afternoon = await GetJsonAsync<ReceptionDoctorModeResponseDto>(afternoonUrl, tokens.Reception);

            Assert.Equal(targetId, afternoon.Doctor.DoctorId);
            Assert.Equal(0, afternoon.Doctor.Capacity.ShiftUsed);
            Assert.False(afternoon.Doctor.Capacity.IsShiftFull);
            Assert.False(afternoon.IsOverCapacity);
            Assert.False(afternoon.RequiresAlternative);
            Assert.Empty(afternoon.Warnings);
            Assert.Empty(afternoon.Suggestions);
        }
        finally
        {
            await CleanupAsync(
                doctorIds: [targetId, alternativeId],
                staffIds: [targetStaffId, alternativeStaffId],
                serviceIds: [serviceId],
                appointmentIds: [first.AppointmentId, second.AppointmentId],
                slotIds: [first.SlotId, second.SlotId]);
        }
    }

    [Fact]
    public async Task DoctorMode_NearCapacity_ExplainsRemainingSlots_AndSuggestsLighterDoctor()
    {
        await EnsureSeedRefsAsync();
        var tokens = await LoginTokensAsync();
        var (serviceId, _) = await CreateServiceAsync(_hospitalId, _departmentId, "NEAR");
        var (targetId, targetStaffId, _) = await CreateDoctorAsync(
            _hospitalId,
            _departmentId,
            "NEARTARGET",
            serviceId,
            dailyLimit: 10,
            shiftLimit: 5);
        var (alternativeId, alternativeStaffId, _) = await CreateDoctorAsync(
            _hospitalId,
            _departmentId,
            "NEARALT",
            serviceId,
            dailyLimit: 10,
            shiftLimit: 5);

        var appointments = new List<(long AppointmentId, long SlotId)>();
        try
        {
            for (var index = 0; index < 4; index++)
            {
                appointments.Add(await CreateAppointmentAsync(
                    serviceId,
                    targetId,
                    MorningAppointment.AddMinutes(index * 15)));
            }

            var url =
                $"{DoctorModeRoute}/{targetId}?serviceId={serviceId}" +
                $"&scheduledAt={Uri.EscapeDataString(MorningSchedule)}";
            var response = await GetJsonAsync<ReceptionDoctorModeResponseDto>(url, tokens.Reception);

            Assert.Equal(4, response.Doctor.Capacity.ShiftUsed);
            Assert.Equal(1, response.Doctor.Capacity.ShiftRemaining);
            Assert.False(response.IsOverCapacity);
            Assert.True(response.IsNearCapacity);
            Assert.True(response.RequiresAlternative);
            Assert.Contains(response.Warnings, warning => warning.Contains("chỉ còn 1 chỗ"));
            Assert.NotEmpty(response.Suggestions);
            Assert.Contains(response.Suggestions, suggestion => suggestion.DoctorId == alternativeId);
            Assert.Contains(
                response.Suggestions,
                suggestion => suggestion.DoctorId == alternativeId &&
                              suggestion.Reason != null &&
                              suggestion.Reason.Contains("còn 5 chỗ"));
        }
        finally
        {
            await CleanupAsync(
                doctorIds: [targetId, alternativeId],
                staffIds: [targetStaffId, alternativeStaffId],
                serviceIds: [serviceId],
                appointmentIds: appointments.Select(a => a.AppointmentId).ToList(),
                slotIds: appointments.Select(a => a.SlotId).ToList());
        }
    }

    [Fact]
    public async Task ServiceMode_FiltersAuthorizedWithCapacity_SortsByLoad_AndPages()
    {
        await EnsureSeedRefsAsync();
        var tokens = await LoginTokensAsync();
        var (serviceId, serviceCode) = await CreateServiceAsync(_hospitalId, _departmentId, "SVC");

        var (d1, s1, _) = await CreateDoctorAsync(
            _hospitalId, _departmentId, "SVC01", serviceId, dailyLimit: 10, shiftLimit: 5);
        var (d2, s2, _) = await CreateDoctorAsync(
            _hospitalId, _departmentId, "SVC02", serviceId, dailyLimit: 10, shiftLimit: 5,
            doctorPrice: 275000m);
        var (d3, s3, _) = await CreateDoctorAsync(
            _hospitalId, _departmentId, "SVC03", serviceId, dailyLimit: 10, shiftLimit: 5);
        var (d4, s4, _) = await CreateDoctorAsync(
            _hospitalId, _departmentId, "SVC04", serviceId, dailyLimit: 2, shiftLimit: 2);
        var (d5, s5, _) = await CreateDoctorAsync(
            _hospitalId, _departmentId, "SVC05", serviceId: null, dailyLimit: 10, shiftLimit: 5);

        var appointments = new List<(long AppointmentId, long SlotId)>();
        try
        {
            appointments.Add(await CreateAppointmentAsync(serviceId, d2, MorningAppointment));
            appointments.Add(await CreateAppointmentAsync(serviceId, d3, MorningAppointment.AddMinutes(5)));
            appointments.Add(await CreateAppointmentAsync(serviceId, d3, MorningAppointment.AddMinutes(10)));
            appointments.Add(await CreateAppointmentAsync(serviceId, d4, MorningAppointment.AddMinutes(15)));
            appointments.Add(await CreateAppointmentAsync(serviceId, d4, MorningAppointment.AddMinutes(20)));

            var page1Url =
                $"{ServiceModeRoute}/{serviceCode}/doctors" +
                $"?scheduledAt={Uri.EscapeDataString(MorningSchedule)}&page=1&pageSize=2";
            var page1 = await GetJsonAsync<ReceptionServiceDoctorsResponseDto>(page1Url, tokens.Reception);

            Assert.Equal("SERVICE", page1.Mode);
            Assert.Equal(serviceId, page1.Service.ServiceId);
            Assert.Equal(1, page1.Page);
            Assert.Equal(2, page1.PageSize);
            Assert.Equal(3, page1.Total);
            Assert.Equal(2, page1.TotalPages);
            Assert.Equal(2, page1.Items.Count);
            Assert.Equal(d1, page1.Items[0].DoctorId);
            Assert.Equal(0, page1.Items[0].Capacity.ShiftUsed);
            Assert.Equal("SERVICE_DEFAULT", page1.Items[0].EstimatedPrice!.PriceSource);
            Assert.Equal(200000m, page1.Items[0].EstimatedPrice!.Amount);
            Assert.Equal(d2, page1.Items[1].DoctorId);
            Assert.Equal(1, page1.Items[1].Capacity.ShiftUsed);
            Assert.Equal("DOCTOR_SERVICE", page1.Items[1].EstimatedPrice!.PriceSource);
            Assert.Equal(275000m, page1.Items[1].EstimatedPrice!.Amount);

            var excluded = Assert.Single(page1.ExcludedDoctors);
            Assert.Equal(d4, excluded.DoctorId);
            Assert.False(excluded.IsEligible);
            Assert.True(excluded.Capacity.IsOverCapacity);
            Assert.False(string.IsNullOrWhiteSpace(excluded.ExclusionReason));
            Assert.Contains("không còn chỗ", excluded.ExclusionReason);

            var allReturnedIds = page1.Items.Select(item => item.DoctorId)
                .Concat(page1.ExcludedDoctors.Select(item => item.DoctorId))
                .ToList();
            Assert.DoesNotContain(d5, allReturnedIds);

            var page2Url =
                $"{ServiceModeRoute}/{serviceId}/doctors" +
                $"?scheduledAt={Uri.EscapeDataString(MorningSchedule)}&page=2&pageSize=2";
            var page2 = await GetJsonAsync<ReceptionServiceDoctorsResponseDto>(page2Url, tokens.Reception);
            var single = Assert.Single(page2.Items);
            Assert.Equal(d3, single.DoctorId);

            var page3Url =
                $"{ServiceModeRoute}/{serviceId}/doctors" +
                $"?scheduledAt={Uri.EscapeDataString(MorningSchedule)}&page=3&pageSize=2";
            var page3 = await GetJsonAsync<ReceptionServiceDoctorsResponseDto>(page3Url, tokens.Reception);
            Assert.Empty(page3.Items);
            Assert.Equal(3, page3.Total);
            Assert.Equal(2, page3.TotalPages);

            Assert.Equal(
                HttpStatusCode.BadRequest,
                await GetStatusAsync(
                    $"{ServiceModeRoute}/{serviceId}/doctors?scheduledAt={Uri.EscapeDataString(MorningSchedule)}&page=0&pageSize=2",
                    tokens.Reception));
            Assert.Equal(
                HttpStatusCode.BadRequest,
                await GetStatusAsync(
                    $"{ServiceModeRoute}/{serviceId}/doctors?scheduledAt={Uri.EscapeDataString(MorningSchedule)}&page=1&pageSize=101",
                    tokens.Reception));
        }
        finally
        {
            await CleanupAsync(
                doctorIds: [d1, d2, d3, d4, d5],
                staffIds: [s1, s2, s3, s4, s5],
                serviceIds: [serviceId],
                appointmentIds: appointments.Select(a => a.AppointmentId).ToList(),
                slotIds: appointments.Select(a => a.SlotId).ToList());
        }
    }

    [Fact]
    public async Task Dispatch_RejectsDisallowedRoles_AndCrossHospitalReferences()
    {
        await EnsureSeedRefsAsync();
        var tokens = await LoginTokensAsync();
        _otherDepartmentId = await CreateDepartmentAsync(_otherHospitalId, "OTHER");
        var (hospitalServiceId, _) = await CreateServiceAsync(_hospitalId, _departmentId, "AUTHZ");
        var (hospitalDoctorId, hospitalStaffId, _) = await CreateDoctorAsync(
            _hospitalId,
            _departmentId,
            "AUTHZ",
            hospitalServiceId,
            dailyLimit: 10,
            shiftLimit: 5);

        var (otherServiceId, _) = await CreateServiceAsync(_otherHospitalId, _otherDepartmentId, "OTHER");
        var (otherDoctorId, otherStaffId, _) = await CreateDoctorAsync(
            _otherHospitalId,
            _otherDepartmentId,
            "OTHER",
            otherServiceId,
            dailyLimit: 10,
            shiftLimit: 5);

        try
        {
            var serviceUrl =
                $"{ServiceModeRoute}/{hospitalServiceId}/doctors" +
                $"?scheduledAt={Uri.EscapeDataString(MorningSchedule)}";

            Assert.Equal(HttpStatusCode.Forbidden, await GetStatusAsync(serviceUrl, tokens.Patient));
            Assert.Equal(HttpStatusCode.Forbidden, await GetStatusAsync(serviceUrl, tokens.SystemAdmin));
            Assert.Equal(HttpStatusCode.OK, await GetStatusAsync(serviceUrl, tokens.Reception));
            Assert.Equal(HttpStatusCode.OK, await GetStatusAsync(serviceUrl, tokens.HospitalAdmin));

            var crossHospitalDoctorUrl =
                $"{DoctorModeRoute}/{otherDoctorId}?serviceId={hospitalServiceId}" +
                $"&scheduledAt={Uri.EscapeDataString(MorningSchedule)}";
            Assert.Equal(
                HttpStatusCode.NotFound,
                await GetStatusAsync(crossHospitalDoctorUrl, tokens.Reception));

            var crossHospitalServiceUrl =
                $"{ServiceModeRoute}/{otherServiceId}/doctors" +
                $"?scheduledAt={Uri.EscapeDataString(MorningSchedule)}";
            Assert.Equal(
                HttpStatusCode.NotFound,
                await GetStatusAsync(crossHospitalServiceUrl, tokens.Reception));

            var crossHospitalServiceForLocalDoctorUrl =
                $"{DoctorModeRoute}/{hospitalDoctorId}?serviceId={otherServiceId}" +
                $"&scheduledAt={Uri.EscapeDataString(MorningSchedule)}";
            Assert.Equal(
                HttpStatusCode.NotFound,
                await GetStatusAsync(crossHospitalServiceForLocalDoctorUrl, tokens.Reception));

            Assert.Equal(
                HttpStatusCode.Unauthorized,
                await GetStatusAsync(serviceUrl, token: null));
        }
        finally
        {
            await CleanupAsync(
                doctorIds: [hospitalDoctorId, otherDoctorId],
                staffIds: [hospitalStaffId, otherStaffId],
                serviceIds: [hospitalServiceId, otherServiceId],
                departmentIds: [_otherDepartmentId]);
        }
    }

    private async Task EnsureSeedRefsAsync()
    {
        if (_seedRefsLoaded)
        {
            return;
        }

        _hospitalId = await Db.Hospitals.AsNoTracking()
            .Where(h => h.IsActive != false)
            .OrderBy(h => h.Id)
            .Select(h => h.Id)
            .FirstAsync();
        // Test-isolation: the cross-hospital fixture needs a second active hospital.
        // The minimal CI seed only has one, so create it instead of assuming seed data.
        _otherHospitalId = await Db.Hospitals.AsNoTracking()
            .Where(h => h.IsActive != false && h.Id != _hospitalId)
            .OrderBy(h => h.Id)
            .Select(h => h.Id)
            .FirstOrDefaultAsync();
        if (_otherHospitalId == 0)
        {
            var otherHospital = new Hospital
            {
                HospitalCode = $"HOSPX{Guid.NewGuid():N}"[..12].ToUpperInvariant(),
                Name = "Bệnh viện đối chứng cross-hospital",
                IsActive = true,
            };
            Db.Hospitals.Add(otherHospital);
            await Db.SaveChangesAsync();
            _otherHospitalId = otherHospital.Id;
        }
        _departmentId = await Db.Departments.AsNoTracking()
            .Where(d => d.HospitalId == _hospitalId && d.DepartmentCode == "GI")
            .Select(d => d.Id)
            .FirstAsync();
        _specialtyId = await Db.Doctors.AsNoTracking()
            .Where(d => d.DoctorCode == "DOC-001" && d.SpecialtyId != null)
            .Select(d => d.SpecialtyId!.Value)
            .FirstAsync();
        _roomId = await Db.HospitalRooms.AsNoTracking()
            .Where(r => r.HospitalId == _hospitalId && r.RoomCode == "RM-001")
            .Select(r => r.Id)
            .FirstAsync();
        _patientId = await Db.Patients.AsNoTracking()
            .Where(p => p.PatientCode == "PAT-0001")
            .Select(p => p.Id)
            .FirstOrDefaultAsync();
        if (_patientId == 0)
        {
            _patientId = await Db.Patients.AsNoTracking()
                .OrderBy(p => p.Id)
                .Select(p => p.Id)
                .FirstAsync();
        }

        _receptionUserId = await Db.Users.AsNoTracking()
            .Where(u => u.Email == ReceptionEmail)
            .Select(u => u.Id)
            .FirstAsync();
        _seedRefsLoaded = true;
    }

    private async Task<long> CreateDepartmentAsync(long hospitalId, string tag)
    {
        var suffix = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var department = new Department
        {
            HospitalId = hospitalId,
            DepartmentCode = $"DSP-{tag}-{suffix}",
            Name = $"Khoa điều phối {tag} {suffix}",
            IsActive = true,
        };
        Db.Departments.Add(department);
        await Db.SaveChangesAsync();
        return department.Id;
    }

    private async Task<(long ServiceId, string ServiceCode)> CreateServiceAsync(
        long hospitalId,
        long departmentId,
        string tag,
        decimal defaultPrice = 200000m)
    {
        var suffix = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var service = new Service
        {
            HospitalId = hospitalId,
            DepartmentId = departmentId,
            ServiceCode = $"DSP-{tag}-{suffix}",
            Name = $"Dịch vụ điều phối {tag} {suffix}",
            ServiceType = "EXAMINATION",
            IsActive = true,
            AllowsOnlineBooking = true,
        };
        Db.Services.Add(service);
        await Db.SaveChangesAsync();

        Db.ServicePrices.Add(new ServicePrice
        {
            ServiceId = service.Id,
            PriceAmount = defaultPrice,
            EffectiveFrom = ReceptionDispatchFixture.PinnedLocal.AddDays(-1),
            EffectiveTo = null,
        });
        Db.ExaminationPriceRanges.Add(new ExaminationPriceRange
        {
            ServiceId = service.Id,
            MinPrice = 100000m,
            MaxPrice = 1000000m,
            EffectiveFrom = ReceptionDispatchFixture.PinnedLocal.AddDays(-1),
            EffectiveTo = null,
            CreatedByUserId = _receptionUserId,
            Reason = "Integration test frame",
            CreatedAt = ReceptionDispatchFixture.PinnedLocal.AddDays(-1),
        });
        await Db.SaveChangesAsync();

        return (service.Id, service.ServiceCode);
    }

    private async Task<(long DoctorId, long StaffId, string DoctorCode)> CreateDoctorAsync(
        long hospitalId,
        long departmentId,
        string tag,
        long? serviceId,
        int? dailyLimit,
        int? shiftLimit,
        decimal? doctorPrice = null)
    {
        var suffix = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var staff = new Staff
        {
            HospitalId = hospitalId,
            DepartmentId = departmentId,
            StaffCode = $"DSP-{tag}-{suffix}",
            FullName = $"BS Điều phối {tag} {suffix}",
            Status = "ACTIVE",
        };
        Db.Staff.Add(staff);
        await Db.SaveChangesAsync();

        var doctor = new Doctor
        {
            StaffId = staff.Id,
            HospitalId = hospitalId,
            DoctorCode = $"DSP-{tag}-{suffix}",
            SpecialtyId = _specialtyId,
            ProfessionalTitle = "BS",
            IsActive = true,
        };
        Db.Doctors.Add(doctor);
        await Db.SaveChangesAsync();

        if (serviceId.HasValue)
        {
            Db.DoctorServiceAuthorizations.Add(new DoctorServiceAuthorization
            {
                DoctorId = doctor.Id,
                ServiceId = serviceId.Value,
                IsActive = true,
            });
        }

        if (dailyLimit.HasValue || shiftLimit.HasValue)
        {
            Db.DoctorCapacitySettings.Add(new DoctorCapacitySetting
            {
                HospitalId = hospitalId,
                DoctorId = doctor.Id,
                DailyLimit = dailyLimit,
                ShiftLimit = shiftLimit,
                Version = 1,
                EffectiveFrom = ReceptionDispatchFixture.PinnedLocal.AddDays(-1),
                EffectiveTo = null,
            });
        }

        if (doctorPrice.HasValue && serviceId.HasValue)
        {
            Db.DoctorServicePrices.Add(new DoctorServicePrice
            {
                DoctorId = doctor.Id,
                ServiceId = serviceId.Value,
                PriceAmount = doctorPrice.Value,
                EffectiveFrom = ReceptionDispatchFixture.PinnedLocal.AddDays(-1),
                EffectiveTo = null,
                CreatedAt = ReceptionDispatchFixture.PinnedLocal.AddDays(-1),
                Reason = "Integration test doctor price",
            });
        }

        await Db.SaveChangesAsync();
        return (doctor.Id, staff.Id, doctor.DoctorCode);
    }

    private async Task<(long AppointmentId, long SlotId)> CreateAppointmentAsync(
        long serviceId,
        long doctorId,
        DateTime startsAt)
    {
        var slot = new ExaminationSlot
        {
            ServiceId = serviceId,
            DoctorId = doctorId,
            RoomId = _roomId,
            StartsAt = startsAt,
            EndsAt = startsAt.AddMinutes(30),
            Capacity = 5,
            Status = "OPEN",
        };
        Db.ExaminationSlots.Add(slot);
        await Db.SaveChangesAsync();

        var appointment = new Appointment
        {
            PatientId = _patientId,
            SlotId = slot.Id,
            BookingChannel = "ONLINE",
            Status = "BOOKED",
            BookedByUserId = _receptionUserId,
            BookedAt = ReceptionDispatchFixture.PinnedLocal.AddDays(-1),
        };
        Db.Appointments.Add(appointment);
        await Db.SaveChangesAsync();

        return (appointment.Id, slot.Id);
    }

    private async Task<DispatchTokens> LoginTokensAsync()
        => new(
            Reception: await LoginTokenAsync(ReceptionEmail),
            HospitalAdmin: await LoginTokenAsync(HospitalAdminEmail),
            Patient: await LoginTokenAsync(PatientEmail),
            SystemAdmin: await LoginTokenAsync(SystemAdminEmail));

    private async Task<string> LoginTokenAsync(string email)
    {
        var response = await _client.PostAsJsonAsync(
            "/api/v1/auth/login",
            new LoginRequest { Email = email, Password = Password });
        response.EnsureSuccessStatusCode();
        var login = await response.Content.ReadFromJsonAsync<LoginResponse>();
        return login!.AccessToken;
    }

    private async Task<T> GetJsonAsync<T>(string url, string token)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, url);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        using var response = await _client.SendAsync(request);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<T>();
        Assert.NotNull(body);
        return body!;
    }

    private async Task<HttpStatusCode> GetStatusAsync(string url, string? token)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, url);
        if (!string.IsNullOrWhiteSpace(token))
        {
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        }

        using var response = await _client.SendAsync(request);
        return response.StatusCode;
    }

    private async Task CleanupAsync(
        IReadOnlyCollection<long>? doctorIds = null,
        IReadOnlyCollection<long>? staffIds = null,
        IReadOnlyCollection<long>? serviceIds = null,
        IReadOnlyCollection<long>? departmentIds = null,
        IReadOnlyCollection<long>? appointmentIds = null,
        IReadOnlyCollection<long>? slotIds = null)
    {
        Db.ChangeTracker.Clear();
        var doctorIdList = doctorIds?.ToList() ?? [];
        var staffIdList = staffIds?.ToList() ?? [];
        var serviceIdList = serviceIds?.ToList() ?? [];
        var departmentIdList = departmentIds?.ToList() ?? [];
        var appointmentIdList = appointmentIds?.ToList() ?? [];
        var slotIdList = slotIds?.ToList() ?? [];

        if (appointmentIdList.Count > 0)
        {
            await Db.QueueEntries
                .Where(q => q.AppointmentId != null && appointmentIdList.Contains(q.AppointmentId.Value))
                .ExecuteDeleteAsync();
            await Db.Appointments.Where(a => appointmentIdList.Contains(a.Id)).ExecuteDeleteAsync();
        }

        if (slotIdList.Count > 0)
        {
            await Db.ExaminationSlots.Where(s => slotIdList.Contains(s.Id)).ExecuteDeleteAsync();
        }

        if (doctorIdList.Count > 0)
        {
            await Db.DoctorServicePrices.Where(p => doctorIdList.Contains(p.DoctorId)).ExecuteDeleteAsync();
            await Db.DoctorServiceAuthorizations.Where(a => doctorIdList.Contains(a.DoctorId)).ExecuteDeleteAsync();
            await Db.DoctorCapacitySettings.Where(s => doctorIdList.Contains(s.DoctorId)).ExecuteDeleteAsync();
            await Db.Doctors.Where(d => doctorIdList.Contains(d.Id)).ExecuteDeleteAsync();
        }

        if (serviceIdList.Count > 0)
        {
            await Db.ServicePrices
                .Where(p => p.ServiceId != null && serviceIdList.Contains(p.ServiceId.Value))
                .ExecuteDeleteAsync();
            await Db.ExaminationPriceRanges
                .Where(r => serviceIdList.Contains(r.ServiceId))
                .ExecuteDeleteAsync();
            await Db.Services.Where(s => serviceIdList.Contains(s.Id)).ExecuteDeleteAsync();
        }

        if (staffIdList.Count > 0)
        {
            await Db.Staff.Where(s => staffIdList.Contains(s.Id)).ExecuteDeleteAsync();
        }

        if (departmentIdList.Count > 0)
        {
            await Db.Departments.Where(d => departmentIdList.Contains(d.Id)).ExecuteDeleteAsync();
        }
    }

    private sealed record DispatchTokens(
        string Reception,
        string HospitalAdmin,
        string Patient,
        string SystemAdmin);
}
