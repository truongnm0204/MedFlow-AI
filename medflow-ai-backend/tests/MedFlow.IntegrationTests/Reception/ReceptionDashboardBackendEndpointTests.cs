using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using MedFlow.Application.DTOs.Reception;
using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Enums;
using MedFlow.Infrastructure.Persistence;
using MedFlow.IntegrationTests.Auth;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace MedFlow.IntegrationTests.Reception;

/// <summary>
/// Reception dashboard backend options: queue department/active filters, check-in sort,
/// room summary grid, and upcoming appointments ordered by scheduled time ascending.
/// Seeds a unique hospital/date and removes every row afterwards.
/// </summary>
public sealed class ReceptionDashboardBackendEndpointTests
    : IClassFixture<TestWebAppFactory>, IDisposable
{
    private const string QueueUrl = "/api/v1/reception/examination-queue";
    private const string RoomSummaryUrl = "/api/v1/reception/room-summary";
    private const string UpcomingUrl = "/api/v1/reception/upcoming-appointments";

    private static readonly DateTime ClockLocal = new(2031, 7, 10, 9, 0, 0, DateTimeKind.Unspecified);
    private static readonly DateOnly QueueDay = DateOnly.FromDateTime(ClockLocal);

    private readonly WebApplicationFactory<Program> _app;
    private readonly HttpClient _client;

    private string _tag = string.Empty;
    private long _hospitalId;
    private long _department1Id;
    private long _department2Id;
    private long _room1Id;
    private long _room2Id;
    private long _room3Id;
    private long _doctor1StaffId;
    private long _doctor2StaffId;
    private long _receptionStaffId;
    private long _doctor1Id;
    private long _doctor2Id;
    private long _servicePoint1Id;
    private long _servicePoint2Id;
    private long _receptionUserId;
    private readonly List<long> _patientIds = [];
    private readonly List<long> _visitIds = [];
    private readonly List<long> _queueEntryIds = [];
    private readonly List<long> _appointmentIds = [];
    private readonly List<long> _slotIds = [];

    public ReceptionDashboardBackendEndpointTests(TestWebAppFactory factory)
    {
        _app = factory.WithWebHostBuilder(builder =>
            builder.ConfigureTestServices(services =>
            {
                services.RemoveAll<TimeProvider>();
                services.AddSingleton<TimeProvider>(new FixedBusinessClock(ClockLocal));
            }));
        _client = _app.CreateClient();
    }

    [Fact]
    public async Task QueueFiltersActiveOnlyAndCheckInSort_RoomSummary_AndUpcomingAppointments()
    {
        if (!await CanConnectAsync())
        {
            return;
        }

        await SeedAsync();
        var token = GenerateToken();

        var defaultQueue = await GetQueueAsync($"?date={QueueDay:yyyy-MM-dd}&pageSize=100", token);
        Assert.Equal(4, defaultQueue.Total);
        Assert.Equal(2, defaultQueue.ServicePoints.Count);
        Assert.Equal(1, defaultQueue.Stats.CompletedCount);

        var department1 = await GetQueueAsync(
            $"?date={QueueDay:yyyy-MM-dd}&departmentId={_department1Id}&pageSize=100",
            token);
        Assert.Equal(3, department1.Total);
        var room1Queue = Assert.Single(department1.ServicePoints);
        Assert.Equal("RM-A", room1Queue.RoomCode);

        var department2 = await GetQueueAsync(
            $"?date={QueueDay:yyyy-MM-dd}&departmentId={_department2Id}&pageSize=100",
            token);
        Assert.Equal(1, department2.Total);
        Assert.Equal("RM-B", Assert.Single(department2.ServicePoints).RoomCode);

        var activeOnly = await GetQueueAsync(
            $"?date={QueueDay:yyyy-MM-dd}&activeOnly=true&pageSize=100",
            token);
        Assert.Equal(3, activeOnly.Total);
        Assert.Equal(0, activeOnly.Stats.CompletedCount);
        Assert.All(
            activeOnly.ServicePoints.SelectMany(sp => sp.Entries),
            entry => Assert.Contains(entry.Status, new[] { "WAITING", "READY", "CALLED", "IN_PROGRESS" }));

        var activeByState = await GetQueueAsync(
            $"?date={QueueDay:yyyy-MM-dd}&state=active&pageSize=100",
            token);
        Assert.Equal(activeOnly.Total, activeByState.Total);

        var activeFirstPage = await GetQueueAsync(
            $"?date={QueueDay:yyyy-MM-dd}&activeOnly=true&page=1&pageSize=2",
            token);
        Assert.Equal(3, activeFirstPage.Total);
        Assert.Equal(2, activeFirstPage.ServicePoints.SelectMany(sp => sp.Entries).Count());
        var activeSecondPage = await GetQueueAsync(
            $"?date={QueueDay:yyyy-MM-dd}&activeOnly=true&page=2&pageSize=2",
            token);
        Assert.Equal(3, activeSecondPage.Total);
        Assert.Single(activeSecondPage.ServicePoints.SelectMany(sp => sp.Entries));

        var sorted = await GetQueueAsync(
            $"?date={QueueDay:yyyy-MM-dd}&sort=checkin&pageSize=100",
            token);
        var sortedRoom1 = Assert.Single(sorted.ServicePoints, sp => sp.RoomCode == "RM-A");
        Assert.Equal(["A003", "A002", "A001"], sortedRoom1.Entries.Select(e => e.TicketNo).ToArray());
        Assert.Equal([1, 2, 3], sortedRoom1.Entries.Select(e => e.ServingOrder).ToArray());

        var sortedPage1 = await GetQueueAsync(
            $"?date={QueueDay:yyyy-MM-dd}&orderBy=checkin&page=1&pageSize=2",
            token);
        Assert.Equal(4, sortedPage1.Total);
        Assert.Equal(
            ["A003", "A002"],
            sortedPage1.ServicePoints.SelectMany(sp => sp.Entries).Select(e => e.TicketNo).ToArray());

        var roomSummary = await GetRoomSummaryAsync($"?date={QueueDay:yyyy-MM-dd}", token);
        Assert.Equal(3, roomSummary.TotalRooms);
        Assert.Equal(2, roomSummary.ActiveRooms);
        Assert.Equal(1, roomSummary.SuspendedRooms);
        Assert.Equal(1, roomSummary.WaitingCount);
        Assert.Equal(2, roomSummary.InProgressCount);
        Assert.Equal(1, roomSummary.CompletedCount);

        var summaryRoom1 = Assert.Single(roomSummary.Rooms, r => r.RoomCode == "RM-A");
        Assert.Equal("Doctor Alpha", summaryRoom1.DoctorName);
        Assert.Equal("Patient Two", summaryRoom1.CurrentPatientName);
        Assert.Equal("A002", summaryRoom1.CurrentTicketNo);
        Assert.Equal("Patient One", summaryRoom1.NextPatientName);
        Assert.Equal("A001", summaryRoom1.NextTicketNo);
        Assert.Equal(1, summaryRoom1.WaitingCount);
        Assert.Equal(1, summaryRoom1.InProgressCount);
        Assert.Equal(1, summaryRoom1.CompletedCount);

        var suspendedRoom = Assert.Single(roomSummary.Rooms, r => r.RoomCode == "RM-C");
        Assert.False(suspendedRoom.IsActive);
        Assert.Equal("SUSPENDED", suspendedRoom.Status);
        Assert.Null(suspendedRoom.CurrentPatientName);

        var summaryDepartment1 = await GetRoomSummaryAsync(
            $"?date={QueueDay:yyyy-MM-dd}&departmentId={_department1Id}",
            token);
        Assert.Equal("RM-A", Assert.Single(summaryDepartment1.Rooms).RoomCode);

        var upcoming = await GetUpcomingAsync($"?days=2", token);
        Assert.Equal(3, upcoming.Total);
        Assert.Equal(
            [QueueDay.ToDateTime(TimeOnly.MinValue).AddHours(10),
             QueueDay.ToDateTime(TimeOnly.MinValue).AddHours(11),
             QueueDay.AddDays(1).ToDateTime(TimeOnly.MinValue).AddHours(9)],
            upcoming.Items.Select(i => i.ScheduledAt!.Value).ToArray());
        Assert.DoesNotContain(upcoming.Items, i => i.PatientId == _patientIds[3]);
        Assert.Equal("Doctor Alpha", upcoming.Items[0].DoctorName);
        Assert.Equal("Khoa A", upcoming.Items[0].DepartmentName);
        Assert.Equal("Phòng A", upcoming.Items[0].RoomName);

        var upcomingOneDay = await GetUpcomingAsync("?days=1", token);
        Assert.Equal(2, upcomingOneDay.Total);
    }

    [Fact]
    public async Task NewEndpoints_RequireReceptionRole_AndValidateQueryOptions()
    {
        var unauthorizedQueue = await _client.GetAsync(RoomSummaryUrl);
        Assert.Equal(HttpStatusCode.Unauthorized, unauthorizedQueue.StatusCode);
        var unauthorizedUpcoming = await _client.GetAsync(UpcomingUrl);
        Assert.Equal(HttpStatusCode.Unauthorized, unauthorizedUpcoming.StatusCode);

        using var scope = _app.Services.CreateScope();
        var jwtService = scope.ServiceProvider.GetRequiredService<IJwtTokenService>();
        var patientToken = jwtService
            .GenerateAccessToken(new User { Id = 1, Email = "patient@medflow.test" }, [RoleNames.Patient])
            .AccessToken;
        var receptionToken = jwtService
            .GenerateAccessToken(new User { Id = 2, Email = "reception@medflow.test" }, [RoleNames.Reception])
            .AccessToken;

        using var patientQueueRequest = AuthedGet(RoomSummaryUrl, patientToken);
        Assert.Equal(
            HttpStatusCode.Forbidden,
            (await _client.SendAsync(patientQueueRequest)).StatusCode);
        using var patientUpcomingRequest = AuthedGet(UpcomingUrl, patientToken);
        Assert.Equal(
            HttpStatusCode.Forbidden,
            (await _client.SendAsync(patientUpcomingRequest)).StatusCode);

        using var badDepartment = AuthedGet(QueueUrl + "?departmentId=0", receptionToken);
        Assert.Equal(
            HttpStatusCode.BadRequest,
            (await _client.SendAsync(badDepartment)).StatusCode);
        using var badState = AuthedGet(QueueUrl + "?state=bogus", receptionToken);
        Assert.Equal(
            HttpStatusCode.BadRequest,
            (await _client.SendAsync(badState)).StatusCode);
        using var badSort = AuthedGet(QueueUrl + "?sort=bogus", receptionToken);
        Assert.Equal(
            HttpStatusCode.BadRequest,
            (await _client.SendAsync(badSort)).StatusCode);
        using var badDays = AuthedGet(UpcomingUrl + "?days=0", receptionToken);
        Assert.Equal(
            HttpStatusCode.BadRequest,
            (await _client.SendAsync(badDays)).StatusCode);
    }

    private async Task<bool> CanConnectAsync()
    {
        using var scope = _app.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<MedFlowDbContext>();
        return await db.Database.CanConnectAsync();
    }

    private async Task<ExaminationQueueResponseDto> GetQueueAsync(string query, string token)
    {
        using var request = AuthedGet(QueueUrl + query, token);
        var response = await _client.SendAsync(request);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<ExaminationQueueResponseDto>();
        Assert.NotNull(body);
        return body;
    }

    private async Task<RoomSummaryResponseDto> GetRoomSummaryAsync(string query, string token)
    {
        using var request = AuthedGet(RoomSummaryUrl + query, token);
        var response = await _client.SendAsync(request);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<RoomSummaryResponseDto>();
        Assert.NotNull(body);
        return body;
    }

    private async Task<ReceptionUpcomingAppointmentsResponseDto> GetUpcomingAsync(string query, string token)
    {
        using var request = AuthedGet(UpcomingUrl + query, token);
        var response = await _client.SendAsync(request);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<ReceptionUpcomingAppointmentsResponseDto>();
        Assert.NotNull(body);
        return body;
    }

    private static HttpRequestMessage AuthedGet(string url, string token)
    {
        var request = new HttpRequestMessage(HttpMethod.Get, url);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return request;
    }

    private string GenerateToken()
    {
        using var scope = _app.Services.CreateScope();
        var jwtService = scope.ServiceProvider.GetRequiredService<IJwtTokenService>();
        return jwtService
            .GenerateAccessToken(
                new User { Id = _receptionUserId, Email = $"recept-backend-{_tag}@medflow.test" },
                [RoleNames.Reception])
            .AccessToken;
    }

    private async Task SeedAsync()
    {
        _tag = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();

        using var scope = _app.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<MedFlowDbContext>();

        var receptionRole = await db.Roles.AsNoTracking()
            .FirstAsync(r => r.Code == RoleNames.Reception);
        var day = QueueDay.ToDateTime(TimeOnly.MinValue);

        var hospital = new Hospital
        {
            HospitalCode = $"RBH-{_tag}",
            Name = $"Bệnh viện Recept {_tag}",
            IsActive = true,
        };
        db.Hospitals.Add(hospital);
        await db.SaveChangesAsync();
        _hospitalId = hospital.Id;

        var dept1 = new Department
        {
            HospitalId = hospital.Id,
            DepartmentCode = $"RBD1-{_tag}",
            Name = "Khoa A",
            IsActive = true,
        };
        var dept2 = new Department
        {
            HospitalId = hospital.Id,
            DepartmentCode = $"RBD2-{_tag}",
            Name = "Khoa B",
            IsActive = true,
        };
        db.Departments.AddRange(dept1, dept2);
        await db.SaveChangesAsync();
        _department1Id = dept1.Id;
        _department2Id = dept2.Id;

        var room1 = new HospitalRoom
        {
            HospitalId = hospital.Id,
            DepartmentId = dept1.Id,
            RoomCode = "RM-A",
            Name = "Phòng A",
            RoomType = "EXAMINATION",
            Capacity = 5,
            Status = "ACTIVE",
        };
        var room2 = new HospitalRoom
        {
            HospitalId = hospital.Id,
            DepartmentId = dept2.Id,
            RoomCode = "RM-B",
            Name = "Phòng B",
            RoomType = "EXAMINATION",
            Capacity = 5,
            Status = "ACTIVE",
        };
        var room3 = new HospitalRoom
        {
            HospitalId = hospital.Id,
            DepartmentId = dept2.Id,
            RoomCode = "RM-C",
            Name = "Phòng C",
            RoomType = "EXAMINATION",
            Capacity = 5,
            Status = "SUSPENDED",
        };
        db.HospitalRooms.AddRange(room1, room2, room3);
        await db.SaveChangesAsync();
        _room1Id = room1.Id;
        _room2Id = room2.Id;
        _room3Id = room3.Id;

        var doctor1Staff = new Staff
        {
            HospitalId = hospital.Id,
            DepartmentId = dept1.Id,
            StaffCode = $"RBDS1{_tag}",
            FullName = "Doctor Alpha",
            Status = "ACTIVE",
        };
        var doctor2Staff = new Staff
        {
            HospitalId = hospital.Id,
            DepartmentId = dept2.Id,
            StaffCode = $"RBDS2{_tag}",
            FullName = "Doctor Beta",
            Status = "ACTIVE",
        };
        var receptionStaff = new Staff
        {
            HospitalId = hospital.Id,
            DepartmentId = dept1.Id,
            StaffCode = $"RBRS{_tag}",
            FullName = "Reception Backend",
            Status = "ACTIVE",
        };
        db.Staff.AddRange(doctor1Staff, doctor2Staff, receptionStaff);
        await db.SaveChangesAsync();
        _doctor1StaffId = doctor1Staff.Id;
        _doctor2StaffId = doctor2Staff.Id;
        _receptionStaffId = receptionStaff.Id;

        var doctor1 = new Doctor
        {
            HospitalId = hospital.Id,
            StaffId = doctor1Staff.Id,
            DoctorCode = $"RBDC1-{_tag}",
            IsActive = true,
        };
        var doctor2 = new Doctor
        {
            HospitalId = hospital.Id,
            StaffId = doctor2Staff.Id,
            DoctorCode = $"RBDC2-{_tag}",
            IsActive = true,
        };
        db.Doctors.AddRange(doctor1, doctor2);
        await db.SaveChangesAsync();
        _doctor1Id = doctor1.Id;
        _doctor2Id = doctor2.Id;

        var sp1 = new QueueServicePoint
        {
            HospitalId = hospital.Id,
            RoomId = room1.Id,
            DoctorId = doctor1.Id,
            PointType = "EXAMINATION",
            Name = "Điểm khám A",
            IsActive = true,
        };
        var sp2 = new QueueServicePoint
        {
            HospitalId = hospital.Id,
            RoomId = room2.Id,
            DoctorId = doctor2.Id,
            PointType = "EXAMINATION",
            Name = "Điểm khám B",
            IsActive = true,
        };
        db.QueueServicePoints.AddRange(sp1, sp2);
        await db.SaveChangesAsync();
        _servicePoint1Id = sp1.Id;
        _servicePoint2Id = sp2.Id;

        var receptionUser = new User
        {
            Email = $"recept-backend-{_tag}@medflow.test",
            AuthProvider = "LOCAL",
            AccountStatus = AccountStatus.ACTIVE,
        };
        db.Users.Add(receptionUser);
        await db.SaveChangesAsync();
        _receptionUserId = receptionUser.Id;
        db.UserRoles.Add(new UserRole { UserId = receptionUser.Id, RoleId = receptionRole.Id });
        receptionStaff.UserId = receptionUser.Id;
        await db.SaveChangesAsync();

        var patientNames = new[] { "Patient One", "Patient Two", "Patient Three", "Patient Four" };
        for (var i = 0; i < patientNames.Length; i++)
        {
            var patient = new Patient
            {
                PatientCode = $"RB{_tag[..4]}{i + 1:D2}",
                FullName = patientNames[i],
                DateOfBirth = new DateOnly(1990, 1, i + 1),
                Gender = "MALE",
                Status = "ACTIVE",
            };
            db.Patients.Add(patient);
            await db.SaveChangesAsync();
            _patientIds.Add(patient.Id);
        }

        var visit1 = new Visit
        {
            VisitCode = $"VIS-RB-{_tag}-1",
            PatientId = _patientIds[0],
            AssignedDoctorId = doctor1.Id,
            ExaminationRoomId = room1.Id,
            CheckedInByStaffId = receptionStaff.Id,
            Status = "WAITING",
            CheckedInAt = day.AddHours(8).AddMinutes(5),
        };
        var visit2 = new Visit
        {
            VisitCode = $"VIS-RB-{_tag}-2",
            PatientId = _patientIds[1],
            AssignedDoctorId = doctor1.Id,
            ExaminationRoomId = room1.Id,
            CheckedInByStaffId = receptionStaff.Id,
            Status = "IN_CONSULTATION",
            CheckedInAt = day.AddHours(7).AddMinutes(50),
        };
        var visit3 = new Visit
        {
            VisitCode = $"VIS-RB-{_tag}-3",
            PatientId = _patientIds[2],
            AssignedDoctorId = doctor1.Id,
            ExaminationRoomId = room1.Id,
            CheckedInByStaffId = receptionStaff.Id,
            Status = "COMPLETED",
            CheckedInAt = day.AddHours(7).AddMinutes(30),
            CompletedAt = day.AddHours(8),
        };
        var visit4 = new Visit
        {
            VisitCode = $"VIS-RB-{_tag}-4",
            PatientId = _patientIds[3],
            AssignedDoctorId = doctor2.Id,
            ExaminationRoomId = room2.Id,
            CheckedInByStaffId = receptionStaff.Id,
            Status = "CALLED",
            CheckedInAt = day.AddHours(8).AddMinutes(15),
        };
        db.Visits.AddRange(visit1, visit2, visit3, visit4);
        await db.SaveChangesAsync();
        _visitIds.AddRange(visit1.Id, visit2.Id, visit3.Id, visit4.Id);

        var q1 = NewQueueEntry(visit1.Id, sp1.Id, day, 1, "WAITING", day.AddHours(8).AddMinutes(5));
        var q2 = NewQueueEntry(visit2.Id, sp1.Id, day, 2, "IN_PROGRESS", day.AddHours(7).AddMinutes(50));
        q2.CalledAt = day.AddHours(8);
        q2.StartedAt = day.AddHours(8).AddMinutes(2);
        var q3 = NewQueueEntry(visit3.Id, sp1.Id, day, 3, "COMPLETED", day.AddHours(7).AddMinutes(30));
        q3.StartedAt = day.AddHours(7).AddMinutes(35);
        q3.CompletedAt = day.AddHours(8);
        var q4 = NewQueueEntry(visit4.Id, sp2.Id, day, 1, "CALLED", day.AddHours(8).AddMinutes(15));
        q4.CalledAt = day.AddHours(8).AddMinutes(20);
        db.QueueEntries.AddRange(q1, q2, q3, q4);
        await db.SaveChangesAsync();
        _queueEntryIds.AddRange(q1.Id, q2.Id, q3.Id, q4.Id);

        var slot1 = new ExaminationSlot
        {
            ServiceId = null,
            DoctorId = doctor1.Id,
            RoomId = room1.Id,
            StartsAt = day.AddHours(10),
            EndsAt = day.AddHours(10).AddMinutes(30),
            Capacity = 1,
            Status = "OPEN",
        };
        var slot2 = new ExaminationSlot
        {
            ServiceId = null,
            DoctorId = doctor1.Id,
            RoomId = room1.Id,
            StartsAt = day.AddHours(11),
            EndsAt = day.AddHours(11).AddMinutes(30),
            Capacity = 1,
            Status = "OPEN",
        };
        var slot3 = new ExaminationSlot
        {
            ServiceId = null,
            DoctorId = doctor1.Id,
            RoomId = room1.Id,
            StartsAt = day.AddDays(1).AddHours(9),
            EndsAt = day.AddDays(1).AddHours(9).AddMinutes(30),
            Capacity = 1,
            Status = "OPEN",
        };
        var slot4 = new ExaminationSlot
        {
            ServiceId = null,
            DoctorId = doctor1.Id,
            RoomId = room1.Id,
            StartsAt = day.AddHours(12),
            EndsAt = day.AddHours(12).AddMinutes(30),
            Capacity = 1,
            Status = "OPEN",
        };
        db.ExaminationSlots.AddRange(slot1, slot2, slot3, slot4);
        await db.SaveChangesAsync();
        _slotIds.AddRange(slot1.Id, slot2.Id, slot3.Id, slot4.Id);

        db.Appointments.AddRange(
            new Appointment { AppointmentCode = $"RBAP-{_tag}-1", PatientId = _patientIds[0], SlotId = slot1.Id, Status = "BOOKED" },
            new Appointment { AppointmentCode = $"RBAP-{_tag}-2", PatientId = _patientIds[1], SlotId = slot2.Id, Status = "CONFIRMED" },
            new Appointment { AppointmentCode = $"RBAP-{_tag}-3", PatientId = _patientIds[2], SlotId = slot3.Id, Status = "BOOKED" },
            new Appointment { AppointmentCode = $"RBAP-{_tag}-4", PatientId = _patientIds[3], SlotId = slot4.Id, Status = "CANCELLED" });
        await db.SaveChangesAsync();

        _appointmentIds.AddRange(
            await db.Appointments
                .Where(a => a.AppointmentCode != null && a.AppointmentCode.StartsWith($"RBAP-{_tag}"))
                .Select(a => a.Id)
                .ToListAsync());
    }

    private static QueueEntry NewQueueEntry(
        long visitId,
        long servicePointId,
        DateTime day,
        int queueNumber,
        string status,
        DateTime arrivedAt)
        => new()
        {
            VisitId = visitId,
            ServicePointId = servicePointId,
            CurrentServicePointId = servicePointId,
            QueueDate = DateOnly.FromDateTime(day),
            QueueNumber = queueNumber,
            QueueType = "EXAMINATION",
            Status = status,
            PresenceStatus = "PRESENT",
            ArrivedAt = arrivedAt,
            ArrivalClass = "WALK_IN",
            ManualPriority = "NORMAL",
            StateVersion = 1,
        };

    public void Dispose()
    {
        try
        {
            if (_hospitalId > 0)
            {
                using var scope = _app.Services.CreateScope();
                var db = scope.ServiceProvider.GetRequiredService<MedFlowDbContext>();

                if (_queueEntryIds.Count > 0)
                {
                    db.PaymentEnrollmentIntents
                        .Where(i => i.QueueEntryId.HasValue && _queueEntryIds.Contains(i.QueueEntryId.Value))
                        .ExecuteDelete();
                    db.ClinicalSessionRecoveryRequests
                        .Where(r => _queueEntryIds.Contains(r.QueueEntryId))
                        .ExecuteDelete();
                    db.QueueEntries.Where(q => _queueEntryIds.Contains(q.Id)).ExecuteDelete();
                }

                if (_visitIds.Count > 0)
                {
                    db.Visits.Where(v => _visitIds.Contains(v.Id)).ExecuteDelete();
                }

                if (_appointmentIds.Count > 0)
                {
                    db.Appointments.Where(a => _appointmentIds.Contains(a.Id)).ExecuteDelete();
                }

                if (_slotIds.Count > 0)
                {
                    db.ExaminationSlots.Where(s => _slotIds.Contains(s.Id)).ExecuteDelete();
                }

                if (_patientIds.Count > 0)
                {
                    db.Patients.Where(p => _patientIds.Contains(p.Id)).ExecuteDelete();
                }

                if (_servicePoint1Id > 0 || _servicePoint2Id > 0)
                {
                    var spIds = new[] { _servicePoint1Id, _servicePoint2Id }.Where(id => id > 0).ToList();
                    db.QueueServicePoints.Where(sp => spIds.Contains(sp.Id)).ExecuteDelete();
                }

                if (_doctor1Id > 0 || _doctor2Id > 0)
                {
                    var docIds = new[] { _doctor1Id, _doctor2Id }.Where(id => id > 0).ToList();
                    db.Doctors.Where(d => docIds.Contains(d.Id)).ExecuteDelete();
                }

                if (_doctor1StaffId > 0 || _doctor2StaffId > 0 || _receptionStaffId > 0)
                {
                    var staffIds = new[] { _doctor1StaffId, _doctor2StaffId, _receptionStaffId }
                        .Where(id => id > 0)
                        .ToList();
                    db.Staff.Where(s => staffIds.Contains(s.Id)).ExecuteDelete();
                }

                if (_receptionUserId > 0)
                {
                    db.UserRoles.Where(ur => ur.UserId == _receptionUserId).ExecuteDelete();
                    db.Users.Where(u => u.Id == _receptionUserId).ExecuteDelete();
                }

                if (_room1Id > 0 || _room2Id > 0 || _room3Id > 0)
                {
                    var roomIds = new[] { _room1Id, _room2Id, _room3Id }.Where(id => id > 0).ToList();
                    db.HospitalRooms.Where(r => roomIds.Contains(r.Id)).ExecuteDelete();
                }

                if (_department1Id > 0 || _department2Id > 0)
                {
                    var deptIds = new[] { _department1Id, _department2Id }.Where(id => id > 0).ToList();
                    db.Departments.Where(d => deptIds.Contains(d.Id)).ExecuteDelete();
                }

                db.Hospitals.Where(h => h.Id == _hospitalId).ExecuteDelete();
            }
        }
        finally
        {
            _client.Dispose();
            _app.Dispose();
        }
    }
}
