using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using MedFlow.Application.DTOs.Auth;
using MedFlow.Application.DTOs.Capacity;
using MedFlow.Application.DTOs.Reception;
using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Capacity;
using MedFlow.Application.Services.Reception;
using MedFlow.Application.Services.Visits;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Exceptions;
using MedFlow.Infrastructure.Persistence;
using MedFlow.IntegrationTests.Auth;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace MedFlow.IntegrationTests.Capacity;

[CollectionDefinition("DoctorCapacitySerial", DisableParallelization = true)]
public sealed class DoctorCapacitySerialCollection
{
}

/// <summary>
/// Real PostgreSQL (<c>medflow_test_cap</c>) capacity tests. Rows are unique and
/// cleaned in finally; business clock is pinned so day/shift buckets are deterministic.
/// </summary>
public sealed class DoctorCapacityFixture : IDisposable
{
    public static readonly DateTime PinnedLocal = new(2026, 12, 3, 8, 0, 0, DateTimeKind.Unspecified);

    public TestWebAppFactory Factory { get; } =
        new TestWebAppFactory().UseBusinessClock(new FixedBusinessClock(PinnedLocal));

    public void Dispose() => Factory.Dispose();
}

[Collection("DoctorCapacitySerial")]
public sealed class DoctorCapacityEndpointTests : IClassFixture<DoctorCapacityFixture>, IDisposable
{
    private const string Endpoint = "/api/v1/admin/doctor-capacities";
    private const string ReceptionEmail = "reception01@medflow.test";

    private readonly DoctorCapacityFixture _fixture;
    private readonly HttpClient _client;
    private readonly IServiceScope _scope;

    private long _hospitalId;
    private long _departmentId;
    private long _serviceId;
    private long _roomId;
    private long _specialtyId;
    private long _sourceDoctorId;
    private long _targetDoctorId;
    private long _receptionUserId;
    private long _receptionStaffId;

    public DoctorCapacityEndpointTests(DoctorCapacityFixture fixture)
    {
        _fixture = fixture;
        _client = fixture.Factory.CreateClient();
        _scope = fixture.Factory.Services.CreateScope();
    }

    private MedFlowDbContext Db => _scope.ServiceProvider.GetRequiredService<MedFlowDbContext>();

    private DoctorCapacityGuard Guard => new(Db, new FixedBusinessClock(DoctorCapacityFixture.PinnedLocal));

    private async Task ResolveSeedRefsAsync()
    {
        _hospitalId = await Db.Hospitals.AsNoTracking()
            .Where(h => h.IsActive != false)
            .OrderBy(h => h.Id)
            .Select(h => h.Id)
            .FirstAsync();
        _departmentId = await Db.Departments.AsNoTracking()
            .Where(d => d.HospitalId == _hospitalId && d.DepartmentCode == "GI")
            .Select(d => d.Id)
            .FirstAsync();
        _serviceId = await Db.Services.AsNoTracking()
            .Where(s => s.HospitalId == _hospitalId && s.ServiceCode == "EX-GI-01")
            .Select(s => s.Id)
            .FirstAsync();
        _roomId = await Db.HospitalRooms.AsNoTracking()
            .Where(r => r.HospitalId == _hospitalId && r.RoomCode == "RM-001")
            .Select(r => r.Id)
            .FirstAsync();
        _specialtyId = await Db.Doctors.AsNoTracking()
            .Where(d => d.DoctorCode == "DOC-001" && d.SpecialtyId != null)
            .Select(d => d.SpecialtyId!.Value)
            .FirstAsync();
        _sourceDoctorId = await Db.Doctors.AsNoTracking()
            .Where(d => d.DoctorCode == "DOC-001")
            .Select(d => d.Id)
            .FirstAsync();
        _targetDoctorId = await Db.Doctors.AsNoTracking()
            .Where(d => d.DoctorCode == "DOC-003")
            .Select(d => d.Id)
            .FirstAsync();
        _receptionUserId = await Db.Users.AsNoTracking()
            .Where(u => u.Email == ReceptionEmail)
            .Select(u => u.Id)
            .FirstAsync();
        _receptionStaffId = await Db.Staff.AsNoTracking()
            .Where(s => s.UserId == _receptionUserId && s.HospitalId == _hospitalId)
            .Select(s => s.Id)
            .FirstAsync();
    }

    public void Dispose()
    {
        _client.Dispose();
        _scope.Dispose();
    }

    [Fact]
    public async Task AdminCrud_UpdatesHistoryAndAudit_AndRejectsOtherRoles()
    {
        await ResolveSeedRefsAsync();
        var (doctorId, staffId) = await CreateDoctorAsync("ADMIN");
        var patientToken = await LoginAsync("patient01@medflow.test", "Demo@12345");
        var adminToken = await LoginAsync("hospital_admin01@medflow.test", "Demo@12345");
        var systemToken = await LoginAsync("system_admin01@medflow.test", "Demo@12345");

        try
        {
            using (var forbidden = AuthedGet(Endpoint, patientToken.AccessToken))
            {
                Assert.Equal(HttpStatusCode.Forbidden, (await _client.SendAsync(forbidden)).StatusCode);
            }

            using (var systemForbidden = AuthedGet(Endpoint, systemToken.AccessToken))
            {
                Assert.Equal(HttpStatusCode.Forbidden, (await _client.SendAsync(systemForbidden)).StatusCode);
            }

            using (var listReq = AuthedGet(Endpoint, adminToken.AccessToken))
            {
                var listRes = await _client.SendAsync(listReq);
                Assert.Equal(HttpStatusCode.OK, listRes.StatusCode);
                var list = await listRes.Content.ReadFromJsonAsync<DoctorCapacityListResponseDto>();
                Assert.NotNull(list);
                Assert.Contains(list.Items, i => i.DoctorId == doctorId);
            }

            var maxAuditId = await Db.AuditLogs.AsNoTracking().MaxAsync(a => (long?)a.Id) ?? 0L;

            using (var put = AuthedJson(HttpMethod.Put, DoctorCapacityUrl(doctorId), adminToken.AccessToken,
                       new { doctorId, dailyPatientLimit = 2, shiftPatientLimit = 1 }))
            {
                var res = await _client.SendAsync(put);
                Assert.Equal(HttpStatusCode.OK, res.StatusCode);
                var dto = await res.Content.ReadFromJsonAsync<DoctorCapacitySettingDto>();
                Assert.NotNull(dto);
                Assert.Equal(2, dto.DailyPatientLimit);
                Assert.Equal(1, dto.ShiftPatientLimit);
                Assert.Equal(1, dto.Version);
            }

            Assert.True(await Db.DoctorCapacitySettings.AsNoTracking().AnyAsync(s =>
                s.DoctorId == doctorId && s.EffectiveTo == null && s.DailyLimit == 2 && s.ShiftLimit == 1));
            Assert.True(await Db.AuditLogs.AsNoTracking().AnyAsync(a =>
                a.Id > maxAuditId &&
                a.Action == "DOCTOR_CAPACITY_SETTING_UPDATED" &&
                a.EntityType == "DOCTOR_CAPACITY_SETTING" &&
                a.EntityId == doctorId.ToString()));

            using (var put2 = AuthedJson(HttpMethod.Put, DoctorCapacityUrl(doctorId), adminToken.AccessToken,
                       new { doctorId, dailyPatientLimit = 3, shiftPatientLimit = (int?)null }))
            {
                var res = await _client.SendAsync(put2);
                Assert.Equal(HttpStatusCode.OK, res.StatusCode);
                var dto = await res.Content.ReadFromJsonAsync<DoctorCapacitySettingDto>();
                Assert.NotNull(dto);
                Assert.Equal(3, dto.DailyPatientLimit);
                Assert.Null(dto.ShiftPatientLimit);
                Assert.Equal(2, dto.Version);
            }

            var rows = await Db.DoctorCapacitySettings.AsNoTracking()
                .Where(s => s.DoctorId == doctorId)
                .OrderBy(s => s.Version)
                .ToListAsync();
            Assert.Equal(2, rows.Count);
            Assert.NotNull(rows[0].EffectiveTo);
            Assert.Null(rows[1].EffectiveTo);
            Assert.Equal(3, rows[1].DailyLimit);

            using (var get = AuthedGet(DoctorCapacityUrl(doctorId), adminToken.AccessToken))
            {
                var res = await _client.SendAsync(get);
                Assert.Equal(HttpStatusCode.OK, res.StatusCode);
                var dto = await res.Content.ReadFromJsonAsync<DoctorCapacitySettingDto>();
                Assert.NotNull(dto);
                Assert.Equal(3, dto.DailyPatientLimit);
            }

            using (var delete = AuthedJson(HttpMethod.Delete, DoctorCapacityUrl(doctorId), adminToken.AccessToken, null))
            {
                var res = await _client.SendAsync(delete);
                Assert.Equal(HttpStatusCode.OK, res.StatusCode);
                var dto = await res.Content.ReadFromJsonAsync<DoctorCapacitySettingDto>();
                Assert.NotNull(dto);
                Assert.Null(dto.DailyPatientLimit);
                Assert.Null(dto.ShiftPatientLimit);
            }

            Assert.False(await Db.DoctorCapacitySettings.AsNoTracking().AnyAsync(s =>
                s.DoctorId == doctorId && s.EffectiveTo == null));
        }
        finally
        {
            await CleanupAsync(doctorIds: [doctorId], staffIds: [staffId]);
        }
    }

    [Fact]
    public async Task WalkIn_IsBlockedByDailyCapacity()
    {
        await ResolveSeedRefsAsync();
        var (doctorId, staffId) = await CreateDoctorAsync("WALKIN");
        var bookedPatientId = await CreatePatientAsync("BOOKED");
        var walkInPatientId = await CreatePatientAsync("WALKIN");
        var slotId = await CreateSlotAsync(doctorId, DoctorCapacityFixture.PinnedLocal.Date.AddHours(6));
        var appointmentId = await CreateAppointmentAsync(bookedPatientId, slotId, "BOOKED");
        var settingId = await AddSettingAsync(doctorId, dailyLimit: 1, shiftLimit: null);

        try
        {
            var service = new CreateWalkInVisitService(
                Db,
                new FixedBusinessClock(DoctorCapacityFixture.PinnedLocal),
                capacityGuard: Guard);

            var ex = await Assert.ThrowsAsync<ConflictException>(() => service.CreateWalkInVisitAsync(
                _receptionUserId,
                new CreateWalkInVisitRequest(
                    PatientId: walkInPatientId.ToString(),
                    DepartmentId: _departmentId.ToString(),
                    ServiceId: _serviceId.ToString(),
                    DoctorId: doctorId.ToString(),
                    IsIdentityVerified: true,
                    ReasonForVisit: "Khám vãng lai kiểm tra công suất.")));

            Assert.Contains(DoctorCapacityGuard.DailyCapacityReachedCode, ex.Message);
            Assert.False(await Db.Visits.AsNoTracking().AnyAsync(v => v.PatientId == walkInPatientId));
        }
        finally
        {
            await CleanupAsync(
                doctorIds: [doctorId],
                staffIds: [staffId],
                patientIds: [bookedPatientId, walkInPatientId],
                slotIds: [slotId],
                appointmentIds: [appointmentId],
                settingIds: [settingId]);
        }
    }

    [Fact]
    public async Task AssignDoctor_IsBlockedByShiftCapacity()
    {
        await ResolveSeedRefsAsync();
        var (doctorId, staffId) = await CreateDoctorAsync("ASSIGN");
        var existingPatientId = await CreatePatientAsync("EXIST");
        var candidatePatientId = await CreatePatientAsync("CAND");
        var existingVisitId = await CreateVisitAsync(existingPatientId, doctorId, "CHECKED_IN", new DateTime(2026, 12, 3, 8, 30, 0));
        var candidateVisitId = await CreateVisitAsync(candidatePatientId, null, "CHECKED_IN", new DateTime(2026, 12, 3, 8, 45, 0));
        var settingId = await AddSettingAsync(doctorId, dailyLimit: null, shiftLimit: 1);

        try
        {
            var service = new VisitDoctorAssignmentService(
                Db,
                new FixedBusinessClock(DoctorCapacityFixture.PinnedLocal),
                capacityGuard: Guard);

            var ex = await Assert.ThrowsAsync<ConflictException>(() => service.AssignDoctorAsync(
                _receptionUserId,
                candidateVisitId.ToString(),
                new AssignDoctorToVisitRequest(DoctorId: doctorId, Reason: "Kiểm tra công suất ca")));

            Assert.Contains(DoctorCapacityGuard.ShiftCapacityReachedCode, ex.Message);

            Db.ChangeTracker.Clear();
            var candidate = await Db.Visits.AsNoTracking().FirstAsync(v => v.Id == candidateVisitId);
            Assert.Null(candidate.AssignedDoctorId);
        }
        finally
        {
            await CleanupAsync(
                doctorIds: [doctorId],
                staffIds: [staffId],
                patientIds: [existingPatientId, candidatePatientId],
                visitIds: [existingVisitId, candidateVisitId],
                settingIds: [settingId]);
        }
    }

    [Fact]
    public async Task ReceptionReassign_IsBlockedByTargetDoctorDailyCapacity()
    {
        await ResolveSeedRefsAsync();
        var targetDoctorId = _targetDoctorId;
        var sourcePatientId = await CreatePatientAsync("SOURCE");
        var fillerPatientId = await CreatePatientAsync("FILLER");
        var sourceSlotId = await CreateSlotAsync(_sourceDoctorId, new DateTime(2026, 12, 3, 16, 30, 0));
        var targetSlotId = await CreateSlotAsync(targetDoctorId, new DateTime(2026, 12, 3, 17, 0, 0));
        var fillerSlotId = await CreateSlotAsync(targetDoctorId, new DateTime(2026, 12, 3, 17, 30, 0));
        var sourceAppointmentId = await CreateAppointmentAsync(sourcePatientId, sourceSlotId, "BOOKED");
        var fillerAppointmentId = await CreateAppointmentAsync(fillerPatientId, fillerSlotId, "BOOKED");
        var settingId = await AddSettingAsync(targetDoctorId, dailyLimit: 1, shiftLimit: null);

        try
        {
            var service = new ReceptionAppointmentReassignService(
                Db,
                new FixedBusinessClock(DoctorCapacityFixture.PinnedLocal),
                Guard);

            var ex = await Assert.ThrowsAsync<ConflictException>(() => service.ReassignSlotAsync(
                _receptionUserId,
                sourceAppointmentId.ToString(),
                new ReceptionReassignSlotRequest(targetSlotId, "Đổi bác sĩ do quá tải.")));

            Assert.Contains(DoctorCapacityGuard.DailyCapacityReachedCode, ex.Message);

            Db.ChangeTracker.Clear();
            var source = await Db.Appointments.AsNoTracking().FirstAsync(a => a.Id == sourceAppointmentId);
            Assert.Equal("BOOKED", source.Status);
            Assert.False(await Db.Appointments.AsNoTracking().AnyAsync(a =>
                a.RescheduledFromAppointmentId == sourceAppointmentId));
        }
        finally
        {
            await CleanupAsync(
                patientIds: [sourcePatientId, fillerPatientId],
                slotIds: [sourceSlotId, targetSlotId, fillerSlotId],
                appointmentIds: [sourceAppointmentId, fillerAppointmentId],
                settingIds: [settingId]);
        }
    }

    private async Task<(long DoctorId, long StaffId)> CreateDoctorAsync(string tag)
    {
        var suffix = Guid.NewGuid().ToString("N")[..8];
        var staff = new Staff
        {
            HospitalId = _hospitalId,
            DepartmentId = _departmentId,
            StaffCode = $"CAP-{tag}-{suffix}",
            FullName = $"BS Công suất {tag} {suffix}",
            Status = "ACTIVE",
        };
        Db.Staff.Add(staff);
        await Db.SaveChangesAsync();

        var doctor = new Doctor
        {
            StaffId = staff.Id,
            HospitalId = _hospitalId,
            DoctorCode = $"CAP-{tag}-{suffix}",
            SpecialtyId = _specialtyId,
            ProfessionalTitle = "BS",
            IsActive = true,
        };
        Db.Doctors.Add(doctor);
        await Db.SaveChangesAsync();

        foreach (var serviceId in new long[] { 1, 3 })
        {
            Db.DoctorServiceAuthorizations.Add(new DoctorServiceAuthorization
            {
                DoctorId = doctor.Id,
                ServiceId = serviceId,
                IsActive = true,
            });
        }
        await Db.SaveChangesAsync();
        return (doctor.Id, staff.Id);
    }

    private async Task<long> CreatePatientAsync(string tag)
    {
        var suffix = Guid.NewGuid().ToString("N")[..8];
        var patient = new Patient
        {
            PatientCode = $"CAP-{tag}-{suffix}",
            FullName = $"Bệnh nhân công suất {tag}",
            DateOfBirth = new DateOnly(1990, 1, 1),
            Gender = "MALE",
            Phone = "0900000000",
            Status = "ACTIVE",
        };
        Db.Patients.Add(patient);
        await Db.SaveChangesAsync();
        return patient.Id;
    }

    private async Task<long> CreateSlotAsync(long doctorId, DateTime startsAt)
    {
        var slot = new ExaminationSlot
        {
            ServiceId = _serviceId,
            DoctorId = doctorId,
            RoomId = _roomId,
            StartsAt = startsAt,
            EndsAt = startsAt.AddMinutes(30),
            Capacity = 5,
            Status = "OPEN",
        };
        Db.ExaminationSlots.Add(slot);
        await Db.SaveChangesAsync();
        return slot.Id;
    }

    private async Task<long> CreateAppointmentAsync(long patientId, long slotId, string status)
    {
        var appointment = new Appointment
        {
            PatientId = patientId,
            SlotId = slotId,
            BookingChannel = "ONLINE",
            Status = status,
            BookedByUserId = 1,
            BookedAt = new DateTime(2026, 12, 1, 9, 0, 0),
        };
        Db.Appointments.Add(appointment);
        await Db.SaveChangesAsync();
        return appointment.Id;
    }

    private async Task<long> CreateVisitAsync(long patientId, long? doctorId, string status, DateTime checkedInAt)
    {
        var visit = new Visit
        {
            PatientId = patientId,
            AppointmentId = null,
            AssignedDoctorId = doctorId,
            CheckedInByStaffId = _receptionStaffId,
            ReasonForVisit = "Kiểm tra công suất bác sĩ.",
            Status = status,
            CheckedInAt = checkedInAt,
            LastPresentDate = DateOnly.FromDateTime(checkedInAt),
            PresenceState = "PRESENT",
            PresenceSessionNo = 1,
        };
        Db.Visits.Add(visit);
        await Db.SaveChangesAsync();
        return visit.Id;
    }

    private async Task<long> AddSettingAsync(long doctorId, int? dailyLimit, int? shiftLimit)
    {
        var setting = new DoctorCapacitySetting
        {
            HospitalId = _hospitalId,
            DoctorId = doctorId,
            DailyLimit = dailyLimit,
            ShiftLimit = shiftLimit,
            Version = 1,
            EffectiveFrom = DoctorCapacityFixture.PinnedLocal.AddDays(-1),
            EffectiveTo = null,
        };
        Db.DoctorCapacitySettings.Add(setting);
        await Db.SaveChangesAsync();
        return setting.Id;
    }

    private static string DoctorCapacityUrl(long doctorId)
        => $"/api/v1/admin/doctors/{doctorId}/capacity";

    private static HttpRequestMessage AuthedGet(string url, string token)
    {
        var request = new HttpRequestMessage(HttpMethod.Get, url);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return request;
    }

    private static HttpRequestMessage AuthedJson(HttpMethod method, string url, string token, object? body)
    {
        var request = new HttpRequestMessage(method, url);
        if (body is not null)
        {
            request.Content = JsonContent.Create(body);
        }
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return request;
    }

    private async Task<LoginResponse> LoginAsync(string email, string password)
    {
        var response = await _client.PostAsJsonAsync("/api/v1/auth/login",
            new LoginRequest { Email = email, Password = password });
        response.EnsureSuccessStatusCode();
        return (await response.Content.ReadFromJsonAsync<LoginResponse>())!;
    }

    private async Task CleanupAsync(
        IReadOnlyCollection<long>? doctorIds = null,
        IReadOnlyCollection<long>? staffIds = null,
        IReadOnlyCollection<long>? patientIds = null,
        IReadOnlyCollection<long>? slotIds = null,
        IReadOnlyCollection<long>? appointmentIds = null,
        IReadOnlyCollection<long>? visitIds = null,
        IReadOnlyCollection<long>? settingIds = null)
    {
        Db.ChangeTracker.Clear();
        var doctorIdList = doctorIds?.ToList() ?? [];
        var staffIdList = staffIds?.ToList() ?? [];
        var patientIdList = patientIds?.ToList() ?? [];
        var slotIdList = slotIds?.ToList() ?? [];
        var appointmentIdList = appointmentIds?.ToList() ?? [];
        var visitIdList = visitIds?.ToList() ?? [];
        var settingIdList = settingIds?.ToList() ?? [];

        if (settingIdList.Count > 0)
        {
            await Db.DoctorCapacitySettings.Where(s => settingIdList.Contains(s.Id)).ExecuteDeleteAsync();
        }

        if (doctorIdList.Count > 0)
        {
            await Db.DoctorCapacitySettings.Where(s => doctorIdList.Contains(s.DoctorId)).ExecuteDeleteAsync();
            await Db.DoctorServiceAuthorizations.Where(a => doctorIdList.Contains(a.DoctorId)).ExecuteDeleteAsync();
            await Db.AuditLogs.Where(a =>
                a.EntityType == "DOCTOR_CAPACITY_SETTING" &&
                doctorIdList.Select(id => id.ToString()).Contains(a.EntityId!))
                .ExecuteDeleteAsync();
        }

        if (appointmentIdList.Count > 0)
        {
            var derivedAppointments = await Db.Appointments
                .Where(a => a.RescheduledFromAppointmentId != null &&
                            appointmentIdList.Contains(a.RescheduledFromAppointmentId.Value))
                .Select(a => a.Id)
                .ToListAsync();
            if (derivedAppointments.Count > 0)
            {
                appointmentIdList.AddRange(derivedAppointments);
            }

            await Db.QueueEntries.Where(q => q.AppointmentId != null && appointmentIdList.Contains(q.AppointmentId.Value))
                .ExecuteDeleteAsync();
            await Db.Notifications.Where(n => n.AppointmentId != null && appointmentIdList.Contains(n.AppointmentId.Value))
                .ExecuteDeleteAsync();
            await Db.Appointments.Where(a => appointmentIdList.Contains(a.Id)).ExecuteDeleteAsync();
        }

        if (visitIdList.Count > 0)
        {
            await Db.QueueEntries.Where(q => q.VisitId != null && visitIdList.Contains(q.VisitId.Value))
                .ExecuteDeleteAsync();
            await Db.Visits.Where(v => visitIdList.Contains(v.Id)).ExecuteDeleteAsync();
        }

        if (patientIdList.Count > 0)
        {
            await Db.Visits.Where(v => v.PatientId != null && patientIdList.Contains(v.PatientId.Value))
                .ExecuteDeleteAsync();
            await Db.Patients.Where(p => patientIdList.Contains(p.Id)).ExecuteDeleteAsync();
        }

        if (slotIdList.Count > 0)
        {
            await Db.ExaminationSlots.Where(s => slotIdList.Contains(s.Id)).ExecuteDeleteAsync();
        }

        if (doctorIdList.Count > 0)
        {
            await Db.Doctors.Where(d => doctorIdList.Contains(d.Id)).ExecuteDeleteAsync();
        }

        if (staffIdList.Count > 0)
        {
            await Db.Staff.Where(s => staffIdList.Contains(s.Id)).ExecuteDeleteAsync();
        }
    }
}
