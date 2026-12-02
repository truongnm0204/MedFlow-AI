using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using MedFlow.Application.Common.Time;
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

namespace MedFlow.IntegrationTests.Visits;

/// <summary>
/// A5: the reception queue list and the reception dashboard must share the same server-side
/// "today" scope, and the queue endpoint must paginate server-side after date/filter scoping.
/// Uses a unique hospital/date and cleans every seeded row up afterwards.
/// </summary>
public sealed class ExaminationQueuePaginationAndStatsScopeEndpointTests
    : IClassFixture<TestWebAppFactory>, IDisposable
{
    private const string QueueUrl = "/api/v1/reception/examination-queue";
    private const string DashboardUrl = "/api/v1/reception/dashboard-summary";

    private static readonly DateTime QueueDayLocal = new(2031, 6, 15, 9, 0, 0, DateTimeKind.Unspecified);
    private static readonly DateOnly QueueDay = DateOnly.FromDateTime(QueueDayLocal);
    private static readonly DateOnly PreviousDay = QueueDay.AddDays(-1);

    private readonly TestWebAppFactory _factory;
    private readonly WebApplicationFactory<Program> _queueDayApp;
    private readonly HttpClient _client;
    private readonly List<WebApplicationFactory<Program>> _extraApps = [];

    private string _tag = string.Empty;
    private long _hospitalId;
    private long _departmentId;
    private long _roomId;
    private long _doctorStaffId;
    private long _doctorId;
    private long _servicePointId;
    private long _receptionUserId;
    private long _receptionStaffId;
    private readonly List<long> _patientIds = [];
    private readonly List<long> _visitIds = [];
    private readonly List<long> _queueEntryIds = [];

    public ExaminationQueuePaginationAndStatsScopeEndpointTests(TestWebAppFactory factory)
    {
        _factory = factory;
        _queueDayApp = CreateClockApp(QueueDayLocal);
        _client = _queueDayApp.CreateClient();
    }

    private WebApplicationFactory<Program> CreateClockApp(DateTime vietnamLocalTime)
    {
        var app = _factory.WithWebHostBuilder(builder =>
            builder.ConfigureTestServices(services =>
            {
                services.RemoveAll<TimeProvider>();
                services.AddSingleton<TimeProvider>(new FixedBusinessClock(vietnamLocalTime));
            }));
        return app;
    }

    [Fact]
    public async Task QueueListAndDashboard_ShareServerTodayScope_AndQueueEndpointPaginates()
    {
        if (!await CanConnectAsync())
        {
            return;
        }

        await SeedAsync();

        var token = GenerateToken();
        using var defaultQueueRequest = AuthedGet(QueueUrl, token);
        var defaultQueueResponse = await _client.SendAsync(defaultQueueRequest);
        Assert.Equal(HttpStatusCode.OK, defaultQueueResponse.StatusCode);

        var defaultQueue = await defaultQueueResponse.Content.ReadFromJsonAsync<ExaminationQueueResponseDto>();
        Assert.NotNull(defaultQueue);
        Assert.Equal(QueueDay.ToString("yyyy-MM-dd"), defaultQueue.QueueDate);
        Assert.Equal(5, defaultQueue.Total);
        Assert.Equal(1, defaultQueue.Page);
        Assert.Equal(20, defaultQueue.PageSize);
        Assert.Equal(5, defaultQueue.Stats.TotalEntries);
        Assert.Equal(5, defaultQueue.Stats.WaitingCount);
        Assert.All(
            defaultQueue.ServicePoints.SelectMany(sp => sp.Entries),
            entry => Assert.Equal(QueueDay.ToString("yyyy-MM-dd"), entry.Date));

        using var dashboardRequest = AuthedGet(DashboardUrl, token);
        var dashboardResponse = await _client.SendAsync(dashboardRequest);
        Assert.Equal(HttpStatusCode.OK, dashboardResponse.StatusCode);
        var dashboard = await dashboardResponse.Content.ReadFromJsonAsync<ReceptionDashboardSummaryDto>();
        Assert.NotNull(dashboard);
        Assert.Equal(defaultQueue.Stats.WaitingCount, dashboard.InQueue);

        var firstPage = await GetQueueAsync($"?date={QueueDay:yyyy-MM-dd}&page=1&pageSize=2", token);
        Assert.Equal(5, firstPage.Total);
        Assert.Equal(1, firstPage.Page);
        Assert.Equal(2, firstPage.PageSize);
        Assert.Equal(2, firstPage.ServicePoints.SelectMany(sp => sp.Entries).Count());

        var thirdPage = await GetQueueAsync($"?date={QueueDay:yyyy-MM-dd}&page=3&pageSize=2", token);
        Assert.Equal(5, thirdPage.Total);
        Assert.Single(thirdPage.ServicePoints.SelectMany(sp => sp.Entries));

        var beyondLastPage = await GetQueueAsync($"?date={QueueDay:yyyy-MM-dd}&page=99&pageSize=2", token);
        Assert.Equal(5, beyondLastPage.Total);
        Assert.Empty(beyondLastPage.ServicePoints.SelectMany(sp => sp.Entries));

        var previousDay = await GetQueueAsync($"?date={PreviousDay:yyyy-MM-dd}", token);
        Assert.Equal(PreviousDay.ToString("yyyy-MM-dd"), previousDay.QueueDate);
        Assert.Equal(1, previousDay.Total);
        Assert.All(
            previousDay.ServicePoints.SelectMany(sp => sp.Entries),
            entry => Assert.Equal(PreviousDay.ToString("yyyy-MM-dd"), entry.Date));

        var legacyAlias = await GetQueueAsync($"?queueDate={QueueDay:yyyy-MM-dd}&pageSize=100", token);
        Assert.Equal(5, legacyAlias.Total);

        var nextDayApp = CreateClockApp(QueueDayLocal.AddDays(1).Date.AddHours(9));
        _extraApps.Add(nextDayApp);
        using var nextDayClient = nextDayApp.CreateClient();
        using var nextDayRequest = AuthedGet(QueueUrl, token);
        var nextDayResponse = await nextDayClient.SendAsync(nextDayRequest);
        Assert.Equal(HttpStatusCode.OK, nextDayResponse.StatusCode);

        var nextDayQueue = await nextDayResponse.Content.ReadFromJsonAsync<ExaminationQueueResponseDto>();
        Assert.NotNull(nextDayQueue);
        Assert.Equal(QueueDay.AddDays(1).ToString("yyyy-MM-dd"), nextDayQueue.QueueDate);
        Assert.Equal(0, nextDayQueue.Total);
        Assert.Empty(nextDayQueue.ServicePoints.SelectMany(sp => sp.Entries));

        using var nextDayDashboardRequest = AuthedGet(DashboardUrl, token);
        var nextDayDashboardResponse = await nextDayClient.SendAsync(nextDayDashboardRequest);
        Assert.Equal(HttpStatusCode.OK, nextDayDashboardResponse.StatusCode);
        var nextDayDashboard = await nextDayDashboardResponse.Content
            .ReadFromJsonAsync<ReceptionDashboardSummaryDto>();
        Assert.NotNull(nextDayDashboard);
        Assert.Equal(new ReceptionDashboardSummaryDto(0, 0, 0, 0), nextDayDashboard);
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

    private HttpRequestMessage AuthedGet(string url, string token)
    {
        var request = new HttpRequestMessage(HttpMethod.Get, url);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return request;
    }

    private string GenerateToken()
    {
        using var scope = _queueDayApp.Services.CreateScope();
        var jwtService = scope.ServiceProvider.GetRequiredService<IJwtTokenService>();
        return jwtService
            .GenerateAccessToken(
                new User { Id = _receptionUserId, Email = $"a5-reception-{_tag}@medflow.test" },
                [RoleNames.Reception])
            .AccessToken;
    }

    private async Task<bool> CanConnectAsync()
    {
        using var scope = _queueDayApp.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<MedFlowDbContext>();
        return await db.Database.CanConnectAsync();
    }

    private async Task SeedAsync()
    {
        _tag = Guid.NewGuid().ToString("N")[..10].ToUpperInvariant();

        using var scope = _queueDayApp.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<MedFlowDbContext>();

        var receptionRole = await db.Roles.AsNoTracking()
            .FirstAsync(r => r.Code == RoleNames.Reception);
        var now = QueueDayLocal;

        var hospital = new Hospital
        {
            HospitalCode = $"A5H-{_tag}",
            Name = $"Bệnh viện A5 {_tag}",
            IsActive = true,
        };
        db.Hospitals.Add(hospital);
        await db.SaveChangesAsync();
        _hospitalId = hospital.Id;

        var department = new Department
        {
            HospitalId = hospital.Id,
            DepartmentCode = $"A5D-{_tag}",
            Name = $"Khoa A5 {_tag}",
            IsActive = true,
        };
        db.Departments.Add(department);
        await db.SaveChangesAsync();
        _departmentId = department.Id;

        var room = new HospitalRoom
        {
            HospitalId = hospital.Id,
            DepartmentId = department.Id,
            RoomCode = $"A5R-{_tag}",
            Name = $"Phòng A5 {_tag}",
            RoomType = "EXAMINATION",
            Capacity = 5,
            Status = "ACTIVE",
        };
        db.HospitalRooms.Add(room);
        await db.SaveChangesAsync();
        _roomId = room.Id;

        var doctorStaff = new Staff
        {
            HospitalId = hospital.Id,
            DepartmentId = department.Id,
            StaffCode = $"A5DS{_tag}",
            FullName = $"Bác sĩ A5 {_tag}",
            Status = "ACTIVE",
        };
        var receptionStaff = new Staff
        {
            HospitalId = hospital.Id,
            DepartmentId = department.Id,
            StaffCode = $"A5RS{_tag}",
            FullName = $"Lễ tân A5 {_tag}",
            Status = "ACTIVE",
        };
        db.Staff.AddRange(doctorStaff, receptionStaff);
        await db.SaveChangesAsync();
        _doctorStaffId = doctorStaff.Id;
        _receptionStaffId = receptionStaff.Id;

        var doctor = new Doctor
        {
            HospitalId = hospital.Id,
            StaffId = doctorStaff.Id,
            DoctorCode = $"A5DC-{_tag}",
            ProfessionalTitle = "BS.",
            IsActive = true,
        };
        db.Doctors.Add(doctor);
        await db.SaveChangesAsync();
        _doctorId = doctor.Id;

        var servicePoint = new QueueServicePoint
        {
            HospitalId = hospital.Id,
            RoomId = room.Id,
            DoctorId = doctor.Id,
            PointType = "EXAMINATION",
            Name = $"Điểm khám A5 {_tag}",
            IsActive = true,
        };
        db.QueueServicePoints.Add(servicePoint);
        await db.SaveChangesAsync();
        _servicePointId = servicePoint.Id;

        var receptionUser = new User
        {
            Email = $"a5-reception-{_tag}@medflow.test",
            AuthProvider = "LOCAL",
            AccountStatus = AccountStatus.ACTIVE,
        };
        db.Users.Add(receptionUser);
        await db.SaveChangesAsync();
        _receptionUserId = receptionUser.Id;

        db.UserRoles.Add(new UserRole { UserId = receptionUser.Id, RoleId = receptionRole.Id });
        receptionStaff.UserId = receptionUser.Id;
        await db.SaveChangesAsync();

        for (var i = 1; i <= 6; i++)
        {
            var patient = new Patient
            {
                PatientCode = $"A5{_tag[..6]}{i:D2}",
                FullName = $"Bệnh nhân A5 {i} {_tag}",
                DateOfBirth = new DateOnly(1990, 1, i),
                Gender = "MALE",
                Status = "ACTIVE",
            };
            db.Patients.Add(patient);
            await db.SaveChangesAsync();
            _patientIds.Add(patient.Id);

            var isToday = i <= 5;
            var visitDay = isToday ? QueueDay : PreviousDay;
            var checkedInAt = visitDay.ToDateTime(TimeOnly.MinValue).AddHours(8).AddMinutes(i);

            var visit = new Visit
            {
                VisitCode = $"VIS-A5-{_tag}-{i}",
                PatientId = patient.Id,
                AssignedDoctorId = doctor.Id,
                ExaminationRoomId = room.Id,
                CheckedInByStaffId = receptionStaff.Id,
                ReasonForVisit = $"A5 queue scope {i}",
                Status = "WAITING",
                CheckedInAt = checkedInAt,
                LastPresentDate = visitDay,
                PresenceState = "PRESENT",
            };
            db.Visits.Add(visit);
            await db.SaveChangesAsync();
            _visitIds.Add(visit.Id);

            var queueEntry = new QueueEntry
            {
                VisitId = visit.Id,
                ServicePointId = servicePoint.Id,
                CurrentServicePointId = servicePoint.Id,
                QueueDate = visitDay,
                QueueNumber = i,
                QueueType = "EXAMINATION",
                Status = "WAITING",
                PresenceStatus = "PRESENT",
                ArrivedAt = checkedInAt.AddMinutes(-5),
                ArrivalClass = "WALK_IN",
                ManualPriority = "NORMAL",
                StateVersion = 1,
            };
            db.QueueEntries.Add(queueEntry);
            await db.SaveChangesAsync();
            _queueEntryIds.Add(queueEntry.Id);
        }
    }

    public void Dispose()
    {
        try
        {
            if (_hospitalId > 0)
            {
                using var scope = _queueDayApp.Services.CreateScope();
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

                if (_patientIds.Count > 0)
                {
                    db.Patients.Where(p => _patientIds.Contains(p.Id)).ExecuteDelete();
                }

                if (_servicePointId > 0)
                {
                    db.QueueServicePoints.Where(sp => sp.Id == _servicePointId).ExecuteDelete();
                }

                if (_doctorId > 0)
                {
                    db.Doctors.Where(d => d.Id == _doctorId).ExecuteDelete();
                }

                if (_doctorStaffId > 0 || _receptionStaffId > 0)
                {
                    var staffIds = new[] { _doctorStaffId, _receptionStaffId }
                        .Where(id => id > 0)
                        .ToList();
                    db.Staff.Where(s => staffIds.Contains(s.Id)).ExecuteDelete();
                }

                if (_receptionUserId > 0)
                {
                    db.UserRoles.Where(ur => ur.UserId == _receptionUserId).ExecuteDelete();
                    db.Users.Where(u => u.Id == _receptionUserId).ExecuteDelete();
                }

                if (_roomId > 0)
                {
                    db.HospitalRooms.Where(r => r.Id == _roomId).ExecuteDelete();
                }

                if (_departmentId > 0)
                {
                    db.Departments.Where(d => d.Id == _departmentId).ExecuteDelete();
                }

                db.Hospitals.Where(h => h.Id == _hospitalId).ExecuteDelete();
            }
        }
        finally
        {
            _client.Dispose();
            _queueDayApp.Dispose();
            foreach (var app in _extraApps)
            {
                app.Dispose();
            }
        }
    }
}
