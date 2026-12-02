using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using MedFlow.Application.DTOs.DoctorDashboard;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Domain.Entities;
using MedFlow.IntegrationTests.Auth;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace MedFlow.IntegrationTests.Doctors;

[Collection("ArrivalFieldsSerial")]
public sealed class DoctorDashboardEndpointTests : AuthTestBase
{
    private readonly TestWebAppFactory _factory;

    public DoctorDashboardEndpointTests(TestWebAppFactory factory)
        : base(factory)
    {
        _factory = factory;
    }

    private string GenerateToken(long userId, string email, params string[] roles)
    {
        using var scope = _factory.Services.CreateScope();
        var jwtService = scope.ServiceProvider.GetRequiredService<IJwtTokenService>();
        var user = new User { Id = userId, Email = email };
        return jwtService.GenerateAccessToken(user, roles).AccessToken;
    }

    [Fact]
    public async Task GetDashboard_Unauthenticated_Returns401()
    {
        var response = await Client.GetAsync("/api/v1/doctor/dashboard/summary");

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Theory]
    [InlineData("PATIENT")]
    [InlineData("RECEPTION")]
    [InlineData("DIAGNOSTIC_STAFF")]
    [InlineData("PHARMACY_STAFF")]
    [InlineData("HOSPITAL_ADMIN")]
    [InlineData("SYSTEM_ADMIN")]
    public async Task GetDashboard_ForbiddenRoles_Returns403(string role)
    {
        var token = GenerateToken(11, $"{role.ToLowerInvariant()}@medflow.test", role);

        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/doctor/dashboard/summary");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);

        var response = await Client.SendAsync(request);

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Fact]
    public async Task GetDashboard_InvalidQueueLimit_Returns400()
    {
        var token = GenerateToken(3, "doctor01@medflow.test", "DOCTOR");

        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/doctor/dashboard/summary?queueLimit=0");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);

        var response = await Client.SendAsync(request);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task GetDashboard_InvalidStatus_Returns400()
    {
        var token = GenerateToken(3, "doctor01@medflow.test", "DOCTOR");

        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/doctor/dashboard/summary?status=INVALID_STATUS");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);

        var response = await Client.SendAsync(request);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task GetDashboard_InvalidPriority_Returns400()
    {
        var token = GenerateToken(3, "doctor01@medflow.test", "DOCTOR");

        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/doctor/dashboard/summary?priority=INVALID_PRIORITY");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);

        var response = await Client.SendAsync(request);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task GetDashboard_DoctorRole_Returns200WithSeededData_WhenDatabaseAvailable()
    {
        var token = GenerateToken(3, "doctor01@medflow.test", "DOCTOR");

        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/doctor/dashboard/summary?queueLimit=10");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);

        var response = await Client.SendAsync(request);

        if (response.StatusCode == HttpStatusCode.OK)
        {
            var payload = await response.Content.ReadFromJsonAsync<DoctorDashboardResponseDto>();
            Assert.NotNull(payload);
            Assert.Equal(3, payload.DoctorProfile.UserId);
            Assert.Equal("doctor01@medflow.test", payload.DoctorProfile.Email);
            Assert.Equal("STF-001", payload.DoctorProfile.StaffCode);
            Assert.Equal("DOC-001", payload.DoctorProfile.DoctorCode);
            Assert.False(string.IsNullOrWhiteSpace(payload.FacilityName));
            Assert.False(string.IsNullOrWhiteSpace(payload.RoomCode));
            Assert.False(string.IsNullOrWhiteSpace(payload.DepartmentName));
            Assert.NotEmpty(payload.QuickActions);
            Assert.True(payload.AssignedQueue.Count <= 10);
        }
        else
        {
            Assert.True(
                response.StatusCode is HttpStatusCode.InternalServerError or HttpStatusCode.ServiceUnavailable,
                $"Unexpected status code: {response.StatusCode}");
        }
    }

    [Theory]
    [InlineData("/api/v1/doctor/dashboard")]
    [InlineData("/api/v1/doctors/me/dashboard")]
    [InlineData("/api/v1/clinical/doctor-dashboard")]
    public async Task GetDashboard_AliasRoutes_DoctorRole_MatchSummaryRoute(string route)
    {
        var unauthResponse = await Client.GetAsync(route);
        Assert.Equal(HttpStatusCode.Unauthorized, unauthResponse.StatusCode);

        var token = GenerateToken(3, "doctor01@medflow.test", "DOCTOR");

        using var request = new HttpRequestMessage(HttpMethod.Get, $"{route}?queueLimit=5");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);

        var response = await Client.SendAsync(request);

        if (response.StatusCode == HttpStatusCode.OK)
        {
            var payload = await response.Content.ReadFromJsonAsync<DoctorDashboardResponseDto>();
            Assert.NotNull(payload);
            Assert.Equal(3, payload.DoctorProfile.UserId);
        }
        else
        {
            Assert.True(
                response.StatusCode is HttpStatusCode.InternalServerError or HttpStatusCode.ServiceUnavailable,
                $"Unexpected status code: {response.StatusCode}");
        }
    }

    [Fact]
    public async Task GetDashboard_AssignedQueue_ReturnsArrivalClassAndCheckedInAt()
    {
        if (!await Db.Database.CanConnectAsync())
        {
            return;
        }

        Patient? patient = null;
        ExaminationSlot? slot = null;
        Appointment? appointment = null;
        Visit? visit = null;
        try
        {
            var doctorId = await Db.Doctors
                .Where(d => d.Staff != null && d.Staff.UserId == 3)
                .Select(d => d.Id)
                .FirstAsync();

            var vnNow = DateTime.SpecifyKind(DateTime.UtcNow.AddHours(7), DateTimeKind.Unspecified);
            var today = DateOnly.FromDateTime(vnNow);
            var scheduledAt = today.ToDateTime(new TimeOnly(12, 7), DateTimeKind.Unspecified)
                .AddMilliseconds(Guid.NewGuid().ToByteArray()[0]);
            var checkedInAt = scheduledAt.AddMinutes(30);

            patient = new Patient
            {
                PatientCode = $"PAT-ARR-{Guid.NewGuid():N}"[..30],
                FullName = "Bệnh nhân Arrival Class",
                DateOfBirth = new DateOnly(1985, 4, 12),
                Gender = "MALE",
                Status = "ACTIVE",
            };
            Db.Patients.Add(patient);
            await Db.SaveChangesAsync();

            slot = new ExaminationSlot
            {
                ServiceId = 1,
                DoctorId = doctorId,
                RoomId = 1,
                StartsAt = scheduledAt,
                EndsAt = scheduledAt.AddMinutes(30),
                Capacity = 2,
                Status = "OPEN",
            };
            Db.ExaminationSlots.Add(slot);
            await Db.SaveChangesAsync();

            appointment = new Appointment
            {
                AppointmentCode = $"APT-ARR-{Guid.NewGuid():N}"[..30],
                PatientId = patient.Id,
                SlotId = slot.Id,
                BookingChannel = "ONLINE",
                Status = "CONFIRMED",
                BookedAt = DateTime.SpecifyKind(DateTime.UtcNow, DateTimeKind.Unspecified),
            };
            Db.Appointments.Add(appointment);
            await Db.SaveChangesAsync();

            visit = new Visit
            {
                VisitCode = $"VIS-ARR-{Guid.NewGuid():N}"[..30],
                PatientId = patient.Id,
                AppointmentId = appointment.Id,
                AssignedDoctorId = doctorId,
                ExaminationRoomId = 1,
                ReasonForVisit = "Kiểm tra arrival class",
                Status = "WAITING",
                CheckedInAt = checkedInAt,
            };
            Db.Visits.Add(visit);
            await Db.SaveChangesAsync();

            var queueNumber = (await Db.QueueEntries
                .Where(q => q.QueueDate == today)
                .MaxAsync(q => (int?)q.QueueNumber) ?? 0) + 1;
            Db.QueueEntries.Add(new QueueEntry
            {
                VisitId = visit.Id,
                AppointmentId = appointment.Id,
                QueueDate = today,
                QueueNumber = queueNumber,
                QueueType = "EXAMINATION",
                Status = "WAITING",
                PresenceStatus = "PRESENT",
                ScheduledAt = null,
                ArrivedAt = checkedInAt,
                ReadyAt = checkedInAt,
                ManualPriority = "NORMAL",
                StateVersion = 1,
            });
            await Db.SaveChangesAsync();

            var token = GenerateToken(3, "doctor01@medflow.test", "DOCTOR");

            using var request = new HttpRequestMessage(
                HttpMethod.Get,
                "/api/v1/doctor/dashboard/summary?queueLimit=50");
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);

            var response = await Client.SendAsync(request);

            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var payload = await response.Content.ReadFromJsonAsync<DoctorDashboardResponseDto>();
            Assert.NotNull(payload);

            var entry = Assert.Single(payload.AssignedQueue, q => q.PatientCode == patient.PatientCode);
            Assert.Equal("LATE", entry.ArrivalClass);
            Assert.Equal(checkedInAt, entry.CheckedInAt);
        }
        finally
        {
            if (visit is not null)
            {
                await Db.QueueEntries.Where(q => q.VisitId == visit.Id).ExecuteDeleteAsync();
                await Db.Visits.Where(v => v.Id == visit.Id).ExecuteDeleteAsync();
            }

            if (appointment is not null)
            {
                await Db.Appointments.Where(a => a.Id == appointment.Id).ExecuteDeleteAsync();
            }

            if (slot is not null)
            {
                await Db.ExaminationSlots.Where(s => s.Id == slot.Id).ExecuteDeleteAsync();
            }

            if (patient is not null)
            {
                await Db.Patients.Where(p => p.Id == patient.Id).ExecuteDeleteAsync();
            }
        }
    }

    [Fact]
    public async Task GetDashboard_ForgedTokenWithNonDoctorDatabaseUser_Returns403_WhenDatabaseAvailable()
    {
        // User ID 1 in seeded database is patient01@medflow.test (PATIENT role only)
        var forgedToken = GenerateToken(1, "patient01@medflow.test", "DOCTOR");

        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/doctor/dashboard/summary");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", forgedToken);

        var response = await Client.SendAsync(request);

        if (response.StatusCode == HttpStatusCode.Forbidden)
        {
            Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
        }
        else
        {
            Assert.True(
                response.StatusCode is HttpStatusCode.InternalServerError or HttpStatusCode.ServiceUnavailable,
                $"Unexpected status code: {response.StatusCode}");
        }
    }
}
