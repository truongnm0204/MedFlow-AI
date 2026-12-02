using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using MedFlow.Application.DTOs.DoctorSchedule;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Enums;
using MedFlow.Infrastructure.Persistence;
using MedFlow.IntegrationTests.Auth;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace MedFlow.IntegrationTests.Doctors;

/// <summary>
/// Serial API tests for the doctor schedule/profile endpoints. Runs against the dedicated
/// <c>medflow_test_sched</c> database; every row is created with a unique suffix and removed in
/// <see cref="DisposeAsync"/>. Doctor/admin/hospital ids are never hardcoded.
/// </summary>
public sealed class DoctorScheduleEndpointTests : IClassFixture<TestWebAppFactory>, IAsyncLifetime, IDisposable
{
    private readonly TestWebAppFactory _factory;
    private readonly HttpClient _client;
    private readonly IServiceScope _scope;
    private readonly DateTime _slotStart;
    private readonly DateTime _outsideSlotStart;
    private readonly DateOnly _today;
    private readonly DateOnly _from;
    private readonly DateOnly _to;
    private bool _seeded;

    private Hospital _hospitalA = null!;
    private Hospital _hospitalB = null!;
    private Department _departmentA = null!;
    private Department _departmentB = null!;
    private Specialty _specialty = null!;
    private HospitalRoom _roomA = null!;
    private HospitalRoom _roomB = null!;
    private Service _serviceA = null!;
    private Service _serviceB = null!;
    private User _doctorAUser = null!;
    private User _doctorBUser = null!;
    private User _adminAUser = null!;
    private User _adminBUser = null!;
    private Staff _doctorAStaff = null!;
    private Staff _doctorBStaff = null!;
    private Staff _adminAStaff = null!;
    private Staff _adminBStaff = null!;
    private Doctor _doctorA = null!;
    private Doctor _doctorB = null!;
    private Patient _patient1 = null!;
    private Patient _patient2 = null!;
    private Patient _patient3 = null!;
    private ExaminationSlot _slotA = null!;
    private ExaminationSlot _outsideSlot = null!;
    private ExaminationSlot _slotB = null!;
    private Appointment _appointment1 = null!;
    private Appointment _appointment2 = null!;
    private Appointment _cancelledAppointment = null!;
    private Visit _visit1 = null!;

    public DoctorScheduleEndpointTests(TestWebAppFactory factory)
    {
        _factory = factory;
        _client = factory.CreateClient();
        _scope = factory.Services.CreateScope();

        _today = DateOnly.FromDateTime(DateTime.UtcNow.AddHours(7));
        _from = _today;
        _to = _today.AddDays(2);
        _slotStart = _today.AddDays(1).ToDateTime(new TimeOnly(9, 0));
        _outsideSlotStart = _today.AddDays(5).ToDateTime(new TimeOnly(9, 0));
    }

    private MedFlowDbContext Db => _scope.ServiceProvider.GetRequiredService<MedFlowDbContext>();

    public async Task InitializeAsync()
    {
        var suffix = Guid.NewGuid().ToString("N")[..10];

        var roleIds = await Db.Roles
            .Where(r => r.Code == "DOCTOR" || r.Code == "HOSPITAL_ADMIN")
            .ToDictionaryAsync(r => r.Code, r => r.Id);

        Db.Hospitals.AddRange(
            _hospitalA = new Hospital
            {
                HospitalCode = $"HOS-SCH-A-{suffix}",
                Name = "Bệnh viện Lịch A",
                IsActive = true,
            },
            _hospitalB = new Hospital
            {
                HospitalCode = $"HOS-SCH-B-{suffix}",
                Name = "Bệnh viện Lịch B",
                IsActive = true,
            });
        await Db.SaveChangesAsync();

        Db.Departments.AddRange(
            _departmentA = new Department
            {
                HospitalId = _hospitalA.Id,
                DepartmentCode = $"DEP-SCH-A-{suffix}",
                Name = "Khoa Lịch A",
                IsActive = true,
            },
            _departmentB = new Department
            {
                HospitalId = _hospitalB.Id,
                DepartmentCode = $"DEP-SCH-B-{suffix}",
                Name = "Khoa Lịch B",
                IsActive = true,
            });
        _specialty = new Specialty
        {
            SpecialtyCode = $"SPC-SCH-{suffix}",
            Name = "Chuyên khoa Lịch",
            IsActive = true,
        };
        Db.Specialties.Add(_specialty);
        await Db.SaveChangesAsync();

        Db.HospitalRooms.AddRange(
            _roomA = new HospitalRoom
            {
                HospitalId = _hospitalA.Id,
                DepartmentId = _departmentA.Id,
                RoomCode = $"RM-SCH-A-{suffix}",
                Name = $"Phòng Lịch A {suffix}",
                RoomType = "EXAMINATION",
                Location = "Tầng 1",
                Capacity = 5,
                Status = "ACTIVE",
            },
            _roomB = new HospitalRoom
            {
                HospitalId = _hospitalB.Id,
                DepartmentId = _departmentB.Id,
                RoomCode = $"RM-SCH-B-{suffix}",
                Name = $"Phòng Lịch B {suffix}",
                RoomType = "EXAMINATION",
                Location = "Tầng 2",
                Capacity = 5,
                Status = "ACTIVE",
            });
        Db.Services.AddRange(
            _serviceA = new Service
            {
                HospitalId = _hospitalA.Id,
                DepartmentId = _departmentA.Id,
                SpecialtyId = _specialty.Id,
                ServiceCode = $"SVC-SCH-A-{suffix}",
                Name = $"Dịch vụ Lịch A {suffix}",
                ServiceType = "EXAMINATION",
                IsActive = true,
            },
            _serviceB = new Service
            {
                HospitalId = _hospitalB.Id,
                DepartmentId = _departmentB.Id,
                SpecialtyId = _specialty.Id,
                ServiceCode = $"SVC-SCH-B-{suffix}",
                Name = $"Dịch vụ Lịch B {suffix}",
                ServiceType = "EXAMINATION",
                IsActive = true,
            });
        await Db.SaveChangesAsync();

        Db.Users.AddRange(
            _doctorAUser = NewUser($"doctor-sch-a-{suffix}@medflow.test"),
            _doctorBUser = NewUser($"doctor-sch-b-{suffix}@medflow.test"),
            _adminAUser = NewUser($"admin-sch-a-{suffix}@medflow.test"),
            _adminBUser = NewUser($"admin-sch-b-{suffix}@medflow.test"));
        await Db.SaveChangesAsync();

        Db.UserRoles.AddRange(
            new UserRole { UserId = _doctorAUser.Id, RoleId = roleIds["DOCTOR"] },
            new UserRole { UserId = _doctorBUser.Id, RoleId = roleIds["DOCTOR"] },
            new UserRole { UserId = _adminAUser.Id, RoleId = roleIds["HOSPITAL_ADMIN"] },
            new UserRole { UserId = _adminBUser.Id, RoleId = roleIds["HOSPITAL_ADMIN"] });

        Db.Staff.AddRange(
            _doctorAStaff = NewStaff(_doctorAUser, _hospitalA, _departmentA, $"STF-SCH-A-{suffix}", "BS Lê Lịch A"),
            _doctorBStaff = NewStaff(_doctorBUser, _hospitalB, _departmentB, $"STF-SCH-B-{suffix}", "BS Lê Lịch B"),
            _adminAStaff = NewStaff(_adminAUser, _hospitalA, _departmentA, $"STF-ADM-A-{suffix}", "QL Lịch A"),
            _adminBStaff = NewStaff(_adminBUser, _hospitalB, _departmentB, $"STF-ADM-B-{suffix}", "QL Lịch B"));
        await Db.SaveChangesAsync();

        Db.Doctors.AddRange(
            _doctorA = new Doctor
            {
                StaffId = _doctorAStaff.Id,
                HospitalId = _hospitalA.Id,
                DoctorCode = $"DOC-SCH-A-{suffix}",
                SpecialtyId = _specialty.Id,
                ProfessionalTitle = "BS.CKI",
                QualificationsSummary = "Bác sĩ chuyên khoa I",
                LicenseNumber = $"LIC-SCH-A-{suffix}",
                YearsOfExperience = 8,
                IsActive = true,
            },
            _doctorB = new Doctor
            {
                StaffId = _doctorBStaff.Id,
                HospitalId = _hospitalB.Id,
                DoctorCode = $"DOC-SCH-B-{suffix}",
                SpecialtyId = _specialty.Id,
                ProfessionalTitle = "ThS",
                IsActive = true,
            });
        await Db.SaveChangesAsync();

        Db.Patients.AddRange(
            _patient1 = new Patient { PatientCode = $"P-SCH-1-{suffix}", FullName = "Bệnh nhân Một", Status = "ACTIVE" },
            _patient2 = new Patient { PatientCode = $"P-SCH-2-{suffix}", FullName = "Bệnh nhân Hai", Status = "ACTIVE" },
            _patient3 = new Patient { PatientCode = $"P-SCH-3-{suffix}", FullName = "Bệnh nhân Ba", Status = "ACTIVE" });
        await Db.SaveChangesAsync();

        Db.ExaminationSlots.AddRange(
            _slotA = new ExaminationSlot
            {
                DoctorId = _doctorA.Id,
                ServiceId = _serviceA.Id,
                RoomId = _roomA.Id,
                StartsAt = _slotStart,
                EndsAt = _slotStart.AddMinutes(30),
                Capacity = 3,
                Status = "OPEN",
            },
            _outsideSlot = new ExaminationSlot
            {
                DoctorId = _doctorA.Id,
                ServiceId = _serviceA.Id,
                RoomId = _roomA.Id,
                StartsAt = _outsideSlotStart,
                EndsAt = _outsideSlotStart.AddMinutes(30),
                Capacity = 3,
                Status = "OPEN",
            },
            _slotB = new ExaminationSlot
            {
                DoctorId = _doctorB.Id,
                ServiceId = _serviceB.Id,
                RoomId = _roomB.Id,
                StartsAt = _slotStart,
                EndsAt = _slotStart.AddMinutes(30),
                Capacity = 3,
                Status = "OPEN",
            });
        await Db.SaveChangesAsync();

        Db.Appointments.AddRange(
            _appointment1 = new Appointment
            {
                AppointmentCode = $"APT-SCH-1-{suffix}",
                PatientId = _patient1.Id,
                SlotId = _slotA.Id,
                Status = "CONFIRMED",
                BookedAt = _slotStart.AddDays(-1),
            },
            _appointment2 = new Appointment
            {
                AppointmentCode = $"APT-SCH-2-{suffix}",
                PatientId = _patient2.Id,
                SlotId = _slotA.Id,
                Status = "BOOKED",
                BookedAt = _slotStart.AddDays(-1).AddMinutes(5),
            },
            _cancelledAppointment = new Appointment
            {
                AppointmentCode = $"APT-SCH-3-{suffix}",
                PatientId = _patient3.Id,
                SlotId = _slotA.Id,
                Status = "CANCELLED",
                BookedAt = _slotStart.AddDays(-1).AddMinutes(10),
            });
        await Db.SaveChangesAsync();

        Db.Visits.Add(_visit1 = new Visit
        {
            VisitCode = $"VIS-SCH-1-{suffix}",
            PatientId = _patient1.Id,
            AppointmentId = _appointment1.Id,
            AssignedDoctorId = _doctorA.Id,
            ExaminationRoomId = _roomA.Id,
            Status = "IN_CONSULTATION",
            CheckedInAt = _slotStart.AddMinutes(-10),
        });
        await Db.SaveChangesAsync();

        _seeded = true;
    }

    public async Task DisposeAsync()
    {
        if (!_seeded)
        {
            return;
        }

        var slotIds = new[] { _slotA.Id, _outsideSlot.Id, _slotB.Id };
        var appointmentIds = new[] { _appointment1.Id, _appointment2.Id, _cancelledAppointment.Id };
        var roomIds = new[] { _roomA.Id, _roomB.Id };
        var serviceIds = new[] { _serviceA.Id, _serviceB.Id };
        var departmentIds = new[] { _departmentA.Id, _departmentB.Id };
        var hospitalIds = new[] { _hospitalA.Id, _hospitalB.Id };
        var staffIds = new[] { _doctorAStaff.Id, _doctorBStaff.Id, _adminAStaff.Id, _adminBStaff.Id };
        var doctorIds = new[] { _doctorA.Id, _doctorB.Id };
        var patientIds = new[] { _patient1.Id, _patient2.Id, _patient3.Id };
        var userIds = new[] { _doctorAUser.Id, _doctorBUser.Id, _adminAUser.Id, _adminBUser.Id };

        await Db.Visits.Where(v => appointmentIds.Contains(v.AppointmentId!.Value)).ExecuteDeleteAsync();
        await Db.Appointments.Where(a => appointmentIds.Contains(a.Id)).ExecuteDeleteAsync();
        await Db.ExaminationSlots.Where(s => slotIds.Contains(s.Id)).ExecuteDeleteAsync();
        await Db.Doctors.Where(d => doctorIds.Contains(d.Id)).ExecuteDeleteAsync();
        await Db.Staff.Where(s => staffIds.Contains(s.Id)).ExecuteDeleteAsync();
        await Db.Patients.Where(p => patientIds.Contains(p.Id)).ExecuteDeleteAsync();
        await Db.Services.Where(s => serviceIds.Contains(s.Id)).ExecuteDeleteAsync();
        await Db.HospitalRooms.Where(r => roomIds.Contains(r.Id)).ExecuteDeleteAsync();
        await Db.Departments.Where(d => departmentIds.Contains(d.Id)).ExecuteDeleteAsync();
        await Db.Specialties.Where(s => s.Id == _specialty.Id).ExecuteDeleteAsync();
        await Db.Hospitals.Where(h => hospitalIds.Contains(h.Id)).ExecuteDeleteAsync();
        await Db.UserRoles.Where(ur => userIds.Contains(ur.UserId)).ExecuteDeleteAsync();
        await Db.Users.Where(u => userIds.Contains(u.Id)).ExecuteDeleteAsync();
    }

    public void Dispose()
    {
        _client.Dispose();
        _scope.Dispose();
    }

    private static User NewUser(string email) => new()
    {
        Email = email,
        AuthProvider = "LOCAL",
        AccountStatus = AccountStatus.ACTIVE,
    };

    private static Staff NewStaff(User user, Hospital hospital, Department department, string code, string fullName)
        => new()
        {
            UserId = user.Id,
            HospitalId = hospital.Id,
            DepartmentId = department.Id,
            StaffCode = code,
            FullName = fullName,
            Status = "ACTIVE",
        };

    private string GenerateToken(User user, params string[] roles)
    {
        using var scope = _factory.Services.CreateScope();
        var jwtService = scope.ServiceProvider.GetRequiredService<IJwtTokenService>();
        return jwtService.GenerateAccessToken(user, roles).AccessToken;
    }

    private HttpRequestMessage AuthedGet(string path, string token)
    {
        var request = new HttpRequestMessage(HttpMethod.Get, path);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return request;
    }

    private string DoctorToken() => GenerateToken(_doctorAUser, "DOCTOR");

    private string AdminAToken() => GenerateToken(_adminAUser, "HOSPITAL_ADMIN");

    [Fact]
    public async Task GetSchedule_Unauthenticated_Returns401()
    {
        var response = await _client.GetAsync("/api/v1/doctor/me/schedule");

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task GetSchedule_OwnDoctor_ReturnsOnlyRangeShiftsWithRoomServiceStatus()
    {
        using var request = AuthedGet(
            $"/api/v1/doctor/me/schedule?fromDate={_from:yyyy-MM-dd}&toDate={_to:yyyy-MM-dd}",
            DoctorToken());

        var response = await _client.SendAsync(request);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var dto = await response.Content.ReadFromJsonAsync<DoctorScheduleResponseDto>();
        Assert.NotNull(dto);
        Assert.Equal(_doctorA.Id, dto.DoctorId);
        Assert.Equal(_doctorA.DoctorCode, dto.DoctorCode);
        Assert.Equal("BS.CKI Lê Lịch A", dto.DoctorName);
        Assert.Equal("Khoa Lịch A", dto.DepartmentName);
        Assert.Equal("Chuyên khoa Lịch", dto.SpecialtyName);
        Assert.Equal(_from.ToString("yyyy-MM-dd"), dto.FromDate);
        Assert.Equal(_to.ToString("yyyy-MM-dd"), dto.ToDate);

        var shift = Assert.Single(dto.Shifts, s => s.ShiftId == _slotA.Id);
        Assert.Equal("09:00", shift.StartTime);
        Assert.Equal("09:30", shift.EndTime);
        Assert.Equal(_roomA.RoomCode, shift.RoomCode);
        Assert.Equal(_serviceA.ServiceCode, shift.ServiceCode);
        Assert.Equal(_serviceA.Name, shift.ServiceName);
        Assert.Equal(3, shift.Capacity);
        Assert.Equal(2, shift.BookedCount);
        Assert.Equal("OPEN", shift.Status);
        Assert.Equal("Đang mở", shift.StatusLabel);
        Assert.DoesNotContain(dto.Shifts, s => s.ShiftId == _outsideSlot.Id);
        Assert.DoesNotContain(dto.Shifts, s => s.ShiftId == _slotB.Id);
    }

    [Fact]
    public async Task GetSchedule_DoctorRequestsAnotherDoctor_Returns403()
    {
        using var request = AuthedGet(
            $"/api/v1/doctor/me/schedule?doctorId={_doctorB.Id}&fromDate={_from:yyyy-MM-dd}&toDate={_to:yyyy-MM-dd}",
            DoctorToken());

        var response = await _client.SendAsync(request);

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Fact]
    public async Task GetSchedule_HospitalAdminSameHospitalAllowed_OtherHospitalBlocked()
    {
        using var allowed = AuthedGet(
            $"/api/v1/doctor/me/schedule?doctorId={_doctorA.Id}&fromDate={_from:yyyy-MM-dd}&toDate={_to:yyyy-MM-dd}",
            AdminAToken());

        var allowedResponse = await _client.SendAsync(allowed);
        Assert.Equal(HttpStatusCode.OK, allowedResponse.StatusCode);
        var dto = await allowedResponse.Content.ReadFromJsonAsync<DoctorScheduleResponseDto>();
        Assert.NotNull(dto);
        Assert.Equal(_doctorA.Id, dto.DoctorId);

        using var blocked = AuthedGet(
            $"/api/v1/doctor/me/schedule?doctorId={_doctorB.Id}&fromDate={_from:yyyy-MM-dd}&toDate={_to:yyyy-MM-dd}",
            AdminAToken());

        var blockedResponse = await _client.SendAsync(blocked);
        Assert.Equal(HttpStatusCode.Forbidden, blockedResponse.StatusCode);
    }

    [Fact]
    public async Task GetSchedule_InvalidDateRange_Returns400()
    {
        using var request = AuthedGet(
            $"/api/v1/doctor/me/schedule?fromDate={_to:yyyy-MM-dd}&toDate={_from:yyyy-MM-dd}",
            DoctorToken());

        var response = await _client.SendAsync(request);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        var problem = await response.Content.ReadFromJsonAsync<ProblemDetails>();
        Assert.NotNull(problem);
        Assert.Equal(400, problem.Status);
    }

    [Fact]
    public async Task GetSchedule_UnknownDoctorForAdmin_Returns404()
    {
        using var request = AuthedGet(
            "/api/v1/doctor/me/schedule?doctorId=999999999",
            AdminAToken());

        var response = await _client.SendAsync(request);

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }

    [Fact]
    public async Task GetShiftPatients_OwnSlot_ReturnsMinimalRegisteredPatients()
    {
        using var request = AuthedGet(
            $"/api/v1/doctor/me/schedule/{_slotA.Id}/patients",
            DoctorToken());

        var response = await _client.SendAsync(request);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var dto = await response.Content.ReadFromJsonAsync<ShiftPatientListResponseDto>();
        Assert.NotNull(dto);
        Assert.Equal(_slotA.Id, dto.ShiftId);
        Assert.Equal(_doctorA.Id, dto.DoctorId);
        Assert.Equal(_roomA.RoomCode, dto.RoomCode);
        Assert.Equal(_serviceA.Name, dto.ServiceName);
        Assert.Equal(2, dto.Patients.Count);
        Assert.DoesNotContain(dto.Patients, p => p.AppointmentId == _cancelledAppointment.Id);

        var first = Assert.Single(dto.Patients, p => p.AppointmentId == _appointment1.Id);
        Assert.Equal(_appointment1.AppointmentCode, first.AppointmentCode);
        Assert.Equal(_patient1.PatientCode, first.PatientCode);
        Assert.Equal(_patient1.FullName, first.PatientName);
        Assert.Equal("IN_CONSULTATION", first.Status);
        Assert.Equal("CONFIRMED", first.AppointmentStatus);
        Assert.Equal("IN_CONSULTATION", first.VisitStatus);
        Assert.Equal(_visit1.Id, first.VisitId);
        Assert.Equal("09:00", first.ScheduledTime);

        var second = Assert.Single(dto.Patients, p => p.AppointmentId == _appointment2.Id);
        Assert.Equal(_patient2.PatientCode, second.PatientCode);
        Assert.Equal("BOOKED", second.Status);
        Assert.Null(second.VisitStatus);
    }

    [Fact]
    public async Task GetShiftPatients_SlotOfAnotherDoctor_Returns403()
    {
        using var request = AuthedGet(
            $"/api/v1/doctor/me/schedule/{_slotB.Id}/patients",
            DoctorToken());

        var response = await _client.SendAsync(request);

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Fact]
    public async Task GetShiftPatients_HospitalAdminSameHospitalAllowed_OtherHospitalBlocked()
    {
        using var allowed = AuthedGet(
            $"/api/v1/doctor/me/schedule/{_slotA.Id}/patients?doctorId={_doctorA.Id}",
            AdminAToken());

        var allowedResponse = await _client.SendAsync(allowed);
        Assert.Equal(HttpStatusCode.OK, allowedResponse.StatusCode);
        var dto = await allowedResponse.Content.ReadFromJsonAsync<ShiftPatientListResponseDto>();
        Assert.NotNull(dto);
        Assert.Equal(_doctorA.Id, dto.DoctorId);
        Assert.Equal(2, dto.Patients.Count);

        using var blocked = AuthedGet(
            $"/api/v1/doctor/me/schedule/{_slotB.Id}/patients?doctorId={_doctorB.Id}",
            AdminAToken());

        var blockedResponse = await _client.SendAsync(blocked);
        Assert.Equal(HttpStatusCode.Forbidden, blockedResponse.StatusCode);
    }

    [Fact]
    public async Task GetProfile_OwnDoctor_ReturnsProfessionalAndContactFields()
    {
        using var request = AuthedGet("/api/v1/doctor/me/profile", DoctorToken());

        var response = await _client.SendAsync(request);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var dto = await response.Content.ReadFromJsonAsync<DoctorSelfProfileDto>();
        Assert.NotNull(dto);
        Assert.Equal(_doctorA.Id, dto.DoctorId);
        Assert.Equal(_doctorAUser.Id, dto.UserId);
        Assert.Equal(_doctorA.DoctorCode, dto.DoctorCode);
        Assert.Equal(_doctorAStaff.StaffCode, dto.StaffCode);
        Assert.Equal("BS Lê Lịch A", dto.FullName);
        Assert.Equal("BS.CKI Lê Lịch A", dto.DisplayName);
        Assert.Equal("BS.CKI", dto.ProfessionalTitle);
        Assert.Equal("Chuyên khoa Lịch", dto.SpecialtyName);
        Assert.Equal("Khoa Lịch A", dto.DepartmentName);
        Assert.Equal(_hospitalA.HospitalCode, dto.HospitalCode);
        Assert.Equal(_hospitalA.Name, dto.HospitalName);
        Assert.Equal(_doctorAUser.Email, dto.Email);
        Assert.Null(dto.Phone);
        Assert.Equal(_doctorA.LicenseNumber, dto.LicenseNumber);
    }

    [Fact]
    public async Task GetProfile_HospitalAdminSameHospitalAllowed_OtherHospitalBlocked()
    {
        using var allowed = AuthedGet(
            $"/api/v1/doctor/me/profile?doctorId={_doctorA.Id}",
            AdminAToken());

        var allowedResponse = await _client.SendAsync(allowed);
        Assert.Equal(HttpStatusCode.OK, allowedResponse.StatusCode);
        var dto = await allowedResponse.Content.ReadFromJsonAsync<DoctorSelfProfileDto>();
        Assert.NotNull(dto);
        Assert.Equal(_doctorA.Id, dto.DoctorId);

        using var blocked = AuthedGet(
            $"/api/v1/doctor/me/profile?doctorId={_doctorB.Id}",
            AdminAToken());

        var blockedResponse = await _client.SendAsync(blocked);
        Assert.Equal(HttpStatusCode.Forbidden, blockedResponse.StatusCode);
    }
}
