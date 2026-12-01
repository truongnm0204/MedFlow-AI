using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.DoctorDashboard;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Consultation;
using MedFlow.Application.Services.Doctors;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Exceptions;
using MedFlow.Infrastructure.Persistence;
using MedFlow.IntegrationTests.Auth;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace MedFlow.IntegrationTests.Consultation;

[CollectionDefinition("A4DoctorQueueSerial", DisableParallelization = true)]
public sealed class A4DoctorQueueSerialCollection
{
}

/// <summary>
/// A4 — Doctor assigned-queue RESERVED_NOT_ARRIVED + workspace PATIENT_NOT_CHECKED_IN.
/// Uses real PostgreSQL (medflow_test_a4 when configured via env) with unique rows removed in finally.
/// </summary>
[Collection("A4DoctorQueueSerial")]
public sealed class A4DoctorQueueAndWorkspacePostgresTests : IClassFixture<TestWebAppFactory>, IDisposable
{
    private readonly TestWebAppFactory _factory;
    private readonly HttpClient _client;
    private readonly IServiceScope _scope;

    public A4DoctorQueueAndWorkspacePostgresTests(TestWebAppFactory factory)
    {
        _factory = factory;
        _client = factory.CreateClient();
        _scope = factory.Services.CreateScope();
    }

    private MedFlowDbContext Db => _scope.ServiceProvider.GetRequiredService<MedFlowDbContext>();

    public void Dispose()
    {
        _client.Dispose();
        _scope.Dispose();
    }

    [Fact]
    public async Task Dashboard_ReservedAppointmentNotArrived_ReturnsDedicatedStatusWithTodayDate_AndExcludesPreviousDay()
    {
        var fx = await CreateScheduledAppointmentFixtureAsync("DQ");
        try
        {
            var service = new DoctorDashboardService(Db, TimeProvider.System);

            var result = await service.GetDashboardAsync(
                fx.DoctorUserId,
                new GetDoctorDashboardRequest(QueueLimit: 50));

            var reserved = Assert.Single(
                result.AssignedQueue,
                q => q.Id == $"apt-{fx.TodayAppointmentId}");
            Assert.Equal("RESERVED_NOT_ARRIVED", reserved.Status);
            Assert.Equal(fx.Today.ToString("yyyy-MM-dd"), reserved.Date);
            Assert.NotEqual("WAITING", reserved.Status);

            Assert.DoesNotContain(
                result.AssignedQueue,
                q => q.Id == $"apt-{fx.YesterdayAppointmentId}");
        }
        finally
        {
            await CleanupAsync(fx);
        }
    }

    [Fact]
    public async Task OpenWorkspace_ScheduledAppointmentWithoutVisit_Returns409WithPatientNotCheckedInCode()
    {
        var fx = await CreateScheduledAppointmentFixtureAsync("WS");
        try
        {
            using var tokenScope = _factory.Services.CreateScope();
            var jwt = tokenScope.ServiceProvider.GetRequiredService<IJwtTokenService>();
            var user = await Db.Users.AsNoTracking().SingleAsync(u => u.Id == fx.DoctorUserId);
            var token = jwt.GenerateAccessToken(user, [RoleNames.Doctor]).AccessToken;

            using var request = new HttpRequestMessage(
                HttpMethod.Post,
                $"/api/v1/doctor/consultation/{fx.TodayAppointmentCode}/open");
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
            request.Content = new StringContent("{}", Encoding.UTF8, "application/json");

            var response = await _client.SendAsync(request);

            Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
            var problem = await response.Content.ReadFromJsonAsync<ProblemDetails>();
            Assert.NotNull(problem);
            Assert.Equal(409, problem.Status);
            Assert.Equal("PATIENT_NOT_CHECKED_IN", problem.Extensions["code"]!.ToString());
            Assert.Equal(ConsultationWorkspaceService.PatientNotCheckedInMessage, problem.Detail);

            var service = new ConsultationWorkspaceService(Db, TimeProvider.System);
            var viaQueue = await Assert.ThrowsAsync<ConflictException>(
                () => service.OpenWorkspaceAsync(fx.DoctorUserId, $"q-{fx.TodayQueueId}"));
            Assert.Equal(ConsultationWorkspaceService.PatientNotCheckedInMessage, viaQueue.Message);
        }
        finally
        {
            await CleanupAsync(fx);
        }
    }

    private sealed record Fixture(
        string Suffix,
        DateOnly Today,
        long DoctorUserId,
        long PatientId,
        long TodaySlotId,
        long YesterdaySlotId,
        long TodayAppointmentId,
        string TodayAppointmentCode,
        long TodayQueueId,
        long YesterdayAppointmentId,
        long YesterdayQueueId);

    private async Task<Fixture> CreateScheduledAppointmentFixtureAsync(string tag)
    {
        var suffix = $"{tag}{Guid.NewGuid():N}"[..10].ToUpperInvariant();
        var today = HospitalClock.GetToday(TimeProvider.System);
        var yesterday = today.AddDays(-1);

        var hospital = await Db.Hospitals.AsNoTracking()
            .SingleAsync(h => h.HospitalCode == "HOS-DEMO-01");
        var doctor = await Db.Doctors.AsNoTracking()
            .Include(d => d.Staff)
            .SingleAsync(d => d.DoctorCode == "DOC-001");
        var doctorUserId = doctor.Staff!.UserId!.Value;
        var room = await Db.HospitalRooms.AsNoTracking()
            .FirstAsync(r => r.HospitalId == hospital.Id && r.RoomType == "EXAMINATION");
        var service = await Db.Services.AsNoTracking()
            .FirstAsync(s => s.HospitalId == hospital.Id && s.ServiceType == "EXAMINATION");

        var patient = new Patient
        {
            PatientCode = $"A4PT{suffix}",
            FullName = $"Bệnh nhân A4 {suffix}",
            Gender = "FEMALE",
            Status = "ACTIVE",
        };
        Db.Patients.Add(patient);
        await Db.SaveChangesAsync();

        var slotMinute = Random.Shared.Next(1, 46);
        if (slotMinute == 30)
        {
            slotMinute = 31;
        }

        var slotSecond = Random.Shared.Next(1, 60);
        var slotStartTime = new TimeOnly(0, slotMinute, slotSecond);
        var slotEndTime = slotStartTime.AddMinutes(30);

        var todaySlot = new ExaminationSlot
        {
            ServiceId = service.Id,
            DoctorId = doctor.Id,
            RoomId = room.Id,
            StartsAt = today.ToDateTime(slotStartTime),
            EndsAt = today.ToDateTime(slotEndTime),
            Capacity = 1,
            Status = "OPEN",
        };
        var yesterdaySlot = new ExaminationSlot
        {
            ServiceId = service.Id,
            DoctorId = doctor.Id,
            RoomId = room.Id,
            StartsAt = yesterday.ToDateTime(slotStartTime),
            EndsAt = yesterday.ToDateTime(slotEndTime),
            Capacity = 1,
            Status = "OPEN",
        };
        Db.ExaminationSlots.AddRange(todaySlot, yesterdaySlot);
        await Db.SaveChangesAsync();

        var todayAppointmentCode = $"APT-A4{suffix}T";
        var yesterdayAppointmentCode = $"APT-A4{suffix}Y";
        var todayAppointment = new Appointment
        {
            AppointmentCode = todayAppointmentCode,
            PatientId = patient.Id,
            SlotId = todaySlot.Id,
            ReasonForVisit = "Lịch hẹn hôm nay đã giữ số thứ tự nhưng chưa check-in",
            Status = "CONFIRMED",
            BookedAt = DateTime.SpecifyKind(DateTime.UtcNow.AddDays(-1), DateTimeKind.Unspecified),
        };
        var yesterdayAppointment = new Appointment
        {
            AppointmentCode = yesterdayAppointmentCode,
            PatientId = patient.Id,
            SlotId = yesterdaySlot.Id,
            ReasonForVisit = "Lịch hẹn hôm qua đã giữ số thứ tự nhưng chưa check-in",
            Status = "CONFIRMED",
            BookedAt = DateTime.SpecifyKind(DateTime.UtcNow.AddDays(-2), DateTimeKind.Unspecified),
        };
        Db.Appointments.AddRange(todayAppointment, yesterdayAppointment);
        await Db.SaveChangesAsync();

        var todayQueue = new QueueEntry
        {
            AppointmentId = todayAppointment.Id,
            QueueDate = today,
            QueueNumber = Random.Shared.Next(1_000_000, 2_000_000),
            QueueType = "EXAMINATION",
            Status = "RESERVED",
            PresenceStatus = "NOT_ARRIVED",
            ArrivalClass = "ON_TIME",
            ManualPriority = "NORMAL",
            ScheduledAt = today.ToDateTime(new TimeOnly(12, 17)),
            StateVersion = 1,
        };
        var yesterdayQueue = new QueueEntry
        {
            AppointmentId = yesterdayAppointment.Id,
            QueueDate = yesterday,
            QueueNumber = Random.Shared.Next(2_000_000, 3_000_000),
            QueueType = "EXAMINATION",
            Status = "RESERVED",
            PresenceStatus = "NOT_ARRIVED",
            ArrivalClass = "ON_TIME",
            ManualPriority = "NORMAL",
            ScheduledAt = yesterday.ToDateTime(new TimeOnly(12, 17)),
            StateVersion = 1,
        };
        Db.QueueEntries.AddRange(todayQueue, yesterdayQueue);
        await Db.SaveChangesAsync();

        return new Fixture(
            suffix,
            today,
            doctorUserId,
            patient.Id,
            todaySlot.Id,
            yesterdaySlot.Id,
            todayAppointment.Id,
            todayAppointmentCode,
            todayQueue.Id,
            yesterdayAppointment.Id,
            yesterdayQueue.Id);
    }

    private async Task CleanupAsync(Fixture fx)
    {
        await Db.QueueEntries
            .Where(q => q.Id == fx.TodayQueueId || q.Id == fx.YesterdayQueueId)
            .ExecuteDeleteAsync();
        await Db.Appointments
            .Where(a => a.Id == fx.TodayAppointmentId || a.Id == fx.YesterdayAppointmentId)
            .ExecuteDeleteAsync();
        await Db.ExaminationSlots
            .Where(s => s.Id == fx.TodaySlotId || s.Id == fx.YesterdaySlotId)
            .ExecuteDeleteAsync();
        await Db.Patients
            .Where(p => p.Id == fx.PatientId)
            .ExecuteDeleteAsync();
    }
}
