using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using MedFlow.Application.DTOs.Appointments;
using MedFlow.Application.Services.Policies;
using MedFlow.Application.Services.Scan;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.IntegrationTests.Auth;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.IntegrationTests.Appointments;

[Collection("ArrivalFieldsSerial")]
public sealed class AppointmentDetailEndpointTests : AuthTestBase
{
    private const string BasePath = "/api/v1/appointments";

    public AppointmentDetailEndpointTests(TestWebAppFactory factory)
        : base(factory)
    {
    }

    [Fact]
    public async Task GetDetail_Anonymous_Returns401()
    {
        var response = await Client.GetAsync($"{BasePath}/1");

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task GetDetail_HospitalAdminRole_Returns403()
    {
        var tokens = await LoginAsync("hospital_admin01@medflow.test", "Demo@12345");

        using var request = new HttpRequestMessage(HttpMethod.Get, $"{BasePath}/1");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);

        var response = await Client.SendAsync(request);

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Fact]
    public async Task GetDetail_Patient01ById1_Returns200WithCompletedDetailsPhiAndActions()
    {
        var tokens = await LoginAsync("patient01@medflow.test", "Demo@12345");

        using var request = new HttpRequestMessage(HttpMethod.Get, $"{BasePath}/1");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);

        var response = await Client.SendAsync(request);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var dto = await response.Content.ReadFromJsonAsync<AppointmentDetailDto>();
        Assert.NotNull(dto);

        Assert.Equal("APT-202610-0001", dto.AppointmentCode);
        Assert.Equal("COMPLETED", dto.Status);
        Assert.Equal("PAID_VIETQR", dto.PaymentStatus);
        // Payment mới nhất của visit 1 là PAY-RX-0001 (CASH, migration 067 backfill) →
        // label phải nói "tiền mặt", không còn hardcode "VietQR" như trước.
        Assert.Equal("CASH", dto.PaymentMethod);
        Assert.Equal("tiền mặt", dto.PaymentMethodLabel);
        Assert.Equal("Đã thanh toán 210.000 VNĐ qua tiền mặt", dto.PaymentStatusLabel);
        Assert.Equal(1, dto.VisitId);
        Assert.Equal("VIS-202610-0001", dto.VisitCode);
        Assert.Equal("A001", dto.QueueNumber);
        Assert.Equal("0900000001", dto.PatientPhone);
        Assert.Equal("Địa chỉ demo số 1, Hà Nội", dto.PatientAddress);
        Assert.NotNull(dto.PatientBirthDateLabel);
        Assert.StartsWith("02/02/1980 (", dto.PatientBirthDateLabel);
        Assert.EndsWith("• Nam", dto.PatientBirthDateLabel);
        Assert.Equal(["PRINT_SLIP", "REBOOK"], dto.AvailableActions);
        AssertAppointmentScanCode(dto);
    }

    [Fact]
    public async Task GetDetail_Patient01ByFamilyMemberAppointmentCode_Returns200()
    {
        var tokens = await LoginAsync("patient01@medflow.test", "Demo@12345");

        using var request = new HttpRequestMessage(HttpMethod.Get, $"{BasePath}/APT-202610-0003");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);

        var response = await Client.SendAsync(request);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var dto = await response.Content.ReadFromJsonAsync<AppointmentDetailDto>();
        Assert.NotNull(dto);

        Assert.Equal("PAT-0003", dto.PatientCode);
        Assert.Equal("Con", dto.PatientRelationshipLabel);
        AssertAppointmentScanCode(dto);
    }

    [Fact]
    public async Task GetDetail_Patient01ForbiddenNotFoundAndBadRequest_ReturnsExpectedStatusCodes()
    {
        var tokens = await LoginAsync("patient01@medflow.test", "Demo@12345");

        using var forbiddenIdReq = new HttpRequestMessage(HttpMethod.Get, $"{BasePath}/2");
        forbiddenIdReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
        var forbiddenIdRes = await Client.SendAsync(forbiddenIdReq);
        Assert.Equal(HttpStatusCode.Forbidden, forbiddenIdRes.StatusCode);

        using var forbiddenCodeReq = new HttpRequestMessage(HttpMethod.Get, $"{BasePath}/APT-202610-0002");
        forbiddenCodeReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
        var forbiddenCodeRes = await Client.SendAsync(forbiddenCodeReq);
        Assert.Equal(HttpStatusCode.Forbidden, forbiddenCodeRes.StatusCode);

        using var notFoundReq = new HttpRequestMessage(HttpMethod.Get, $"{BasePath}/99999999");
        notFoundReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
        var notFoundRes = await Client.SendAsync(notFoundReq);
        Assert.Equal(HttpStatusCode.NotFound, notFoundRes.StatusCode);

        using var badReq = new HttpRequestMessage(HttpMethod.Get, $"{BasePath}/0");
        badReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
        var badRes = await Client.SendAsync(badReq);
        Assert.Equal(HttpStatusCode.BadRequest, badRes.StatusCode);
    }

    [Fact]
    public async Task GetDetail_OtherPatient_Returns403WithoutScanCode()
    {
        var tokens = await LoginAsync("patient02@medflow.test", "Demo@12345");

        using var request = new HttpRequestMessage(HttpMethod.Get, $"{BasePath}/1");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
        var response = await Client.SendAsync(request);

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
        Assert.DoesNotContain("scanUrl", await response.Content.ReadAsStringAsync(), StringComparison.OrdinalIgnoreCase);
    }

    private static void AssertAppointmentScanCode(AppointmentDetailDto dto)
    {
        Assert.NotNull(dto.ScanCode);
        Assert.True(ScanCodeFormat.TryParse(dto.ScanCode, out var prefix, out _));
        Assert.Equal(ScanCodePrefixes.Appointment, prefix);
        Assert.NotNull(dto.ScanUrl);
        Assert.EndsWith($"/s/{dto.ScanCode}", dto.ScanUrl, StringComparison.Ordinal);
    }

    [Fact]
    public async Task GetDetail_WithInsertedBookedAppointmentPlus3Days_ReturnsAllUpcomingActionsAndComputedQueue()
    {
        var vnNow = DateTime.SpecifyKind(DateTime.UtcNow.AddHours(7), DateTimeKind.Unspecified);
        var targetDate = DateOnly.FromDateTime(vnNow).AddDays(3);

        var slot = new ExaminationSlot
        {
            ServiceId = 1,
            DoctorId = 1,
            RoomId = 1,
            StartsAt = targetDate.ToDateTime(new TimeOnly(6, 0), DateTimeKind.Unspecified),
            EndsAt = targetDate.ToDateTime(new TimeOnly(6, 30), DateTimeKind.Unspecified),
            Capacity = 2,
            Status = "OPEN",
        };

        Db.ExaminationSlots.Add(slot);
        await Db.SaveChangesAsync();

        var apptCode = $"APT-D-{Guid.NewGuid():N}"[..30];
        var appointment = new Appointment
        {
            PatientId = 1,
            SlotId = slot.Id,
            AppointmentCode = apptCode,
            BookingChannel = "ONLINE",
            Status = "BOOKED",
            BookedAt = DateTime.SpecifyKind(DateTime.UtcNow, DateTimeKind.Unspecified),
        };

        Db.Appointments.Add(appointment);
        await Db.SaveChangesAsync();

        try
        {
            var tokens = await LoginAsync("patient01@medflow.test", "Demo@12345");

            using var request = new HttpRequestMessage(HttpMethod.Get, $"{BasePath}/{appointment.Id}");
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);

            var response = await Client.SendAsync(request);

            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var dto = await response.Content.ReadFromJsonAsync<AppointmentDetailDto>();
            Assert.NotNull(dto);

            Assert.Equal("BOOKED", dto.Status);
            Assert.NotNull(dto.QueueNumber);
            Assert.Equal(
                ["CANCEL", "RESCHEDULE", "UPDATE_REASON", "PRINT_SLIP", "TRACK_QUEUE"],
                dto.AvailableActions);
        }
        finally
        {
            await Db.Appointments.Where(a => a.Id == appointment.Id).ExecuteDeleteAsync();
            await Db.ExaminationSlots.Where(s => s.Id == slot.Id).ExecuteDeleteAsync();
        }
    }

    [Fact]
    public async Task GetDetail_WithSlot_ReturnsScheduledAtSlotEndsAtAndLateAfterFromQueuePolicy()
    {
        var vnNow = DateTime.SpecifyKind(DateTime.UtcNow.AddHours(7), DateTimeKind.Unspecified);
        var targetDate = DateOnly.FromDateTime(vnNow).AddDays(2);
        var startsAt = targetDate.ToDateTime(new TimeOnly(6, 45), DateTimeKind.Unspecified);
        var endsAt = startsAt.AddMinutes(30);

        var slot = new ExaminationSlot
        {
            ServiceId = 1,
            DoctorId = 1,
            RoomId = 1,
            StartsAt = startsAt,
            EndsAt = endsAt,
            Capacity = 2,
            Status = "OPEN",
        };
        Db.ExaminationSlots.Add(slot);
        await Db.SaveChangesAsync();

        var apptCode = $"APT-LD-{Guid.NewGuid():N}"[..30];
        var appointment = new Appointment
        {
            PatientId = 1,
            SlotId = slot.Id,
            AppointmentCode = apptCode,
            BookingChannel = "ONLINE",
            Status = "BOOKED",
            BookedAt = DateTime.SpecifyKind(DateTime.UtcNow, DateTimeKind.Unspecified),
        };
        Db.Appointments.Add(appointment);

        var graceOverride = new HospitalPolicy
        {
            HospitalId = 1,
            PolicyType = QueuePolicyKeys.PolicyType,
            PolicyKey = QueuePolicyKeys.GraceMinutes,
            PolicyValue = "{\"minutes\":11}",
            PolicyVersion = 424243,
            EffectiveFrom = DateTime.UtcNow.AddDays(-1),
        };
        Db.HospitalPolicies.Add(graceOverride);
        await Db.SaveChangesAsync();

        try
        {
            var tokens = await LoginAsync("patient01@medflow.test", "Demo@12345");

            using var request = new HttpRequestMessage(HttpMethod.Get, $"{BasePath}/{appointment.Id}");
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);

            var response = await Client.SendAsync(request);

            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var dto = await response.Content.ReadFromJsonAsync<AppointmentDetailDto>();
            Assert.NotNull(dto);

            Assert.Equal(startsAt, dto.ScheduledAt);
            Assert.Equal(endsAt, dto.SlotEndsAt);
            Assert.Equal(startsAt.AddMinutes(11), dto.LateAfter);
        }
        finally
        {
            await Db.Appointments.Where(a => a.Id == appointment.Id).ExecuteDeleteAsync();
            await Db.ExaminationSlots.Where(s => s.Id == slot.Id).ExecuteDeleteAsync();
            await Db.HospitalPolicies.Where(p => p.Id == graceOverride.Id).ExecuteDeleteAsync();
        }
    }

    [Fact]
    public async Task GetDetail_CheckInOpensAt_TracksCheckinEarlyPolicyAndIsNullWithoutHospital()
    {
        var vnNow = DateTime.SpecifyKind(DateTime.UtcNow.AddHours(7), DateTimeKind.Unspecified);
        var startsAt = DateOnly.FromDateTime(vnNow).AddDays(2)
            .ToDateTime(new TimeOnly(12, 7), DateTimeKind.Unspecified)
            .AddMilliseconds(Guid.NewGuid().ToByteArray()[0]);
        var endsAt = startsAt.AddMinutes(30);

        ExaminationSlot? slot = null;
        ExaminationSlot? orphanSlot = null;
        Appointment? appointment = null;
        Appointment? orphanAppointment = null;
        HospitalPolicy? policy45 = null;
        HospitalPolicy? policy15 = null;
        try
        {
            slot = new ExaminationSlot
            {
                ServiceId = 1,
                DoctorId = 1,
                RoomId = 1,
                StartsAt = startsAt,
                EndsAt = endsAt,
                Capacity = 2,
                Status = "OPEN",
            };
            Db.ExaminationSlots.Add(slot);
            await Db.SaveChangesAsync();

            appointment = new Appointment
            {
                PatientId = 1,
                SlotId = slot.Id,
                AppointmentCode = $"APT-COA-{Guid.NewGuid():N}"[..30],
                BookingChannel = "ONLINE",
                Status = "BOOKED",
                BookedAt = DateTime.SpecifyKind(DateTime.UtcNow, DateTimeKind.Unspecified),
            };
            Db.Appointments.Add(appointment);

            orphanSlot = new ExaminationSlot
            {
                ServiceId = null,
                DoctorId = null,
                RoomId = null,
                StartsAt = startsAt.AddHours(2),
                EndsAt = endsAt.AddHours(2),
                Capacity = 1,
                Status = "OPEN",
            };
            Db.ExaminationSlots.Add(orphanSlot);
            await Db.SaveChangesAsync();

            orphanAppointment = new Appointment
            {
                PatientId = 1,
                SlotId = orphanSlot.Id,
                AppointmentCode = $"APT-COA-{Guid.NewGuid():N}"[..30],
                BookingChannel = "ONLINE",
                Status = "BOOKED",
                BookedAt = DateTime.SpecifyKind(DateTime.UtcNow, DateTimeKind.Unspecified),
            };
            Db.Appointments.Add(orphanAppointment);

            policy45 = new HospitalPolicy
            {
                HospitalId = 1,
                PolicyType = "APPOINTMENT",
                PolicyKey = "checkin_early_minutes",
                PolicyValue = "{\"minutes\":45}",
                PolicyVersion = 424247,
                EffectiveFrom = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc),
            };
            Db.HospitalPolicies.Add(policy45);
            await Db.SaveChangesAsync();

            var tokens = await LoginAsync("patient01@medflow.test", "Demo@12345");

            using var firstRequest = new HttpRequestMessage(HttpMethod.Get, $"{BasePath}/{appointment.Id}");
            firstRequest.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
            var firstResponse = await Client.SendAsync(firstRequest);

            Assert.Equal(HttpStatusCode.OK, firstResponse.StatusCode);
            var firstDto = await firstResponse.Content.ReadFromJsonAsync<AppointmentDetailDto>();
            Assert.NotNull(firstDto);
            Assert.Equal(startsAt, firstDto.ScheduledAt);
            Assert.Equal(startsAt.AddMinutes(-45), firstDto.CheckInOpensAt);

            policy15 = new HospitalPolicy
            {
                HospitalId = 1,
                PolicyType = "APPOINTMENT",
                PolicyKey = "checkin_early_minutes",
                PolicyValue = "{\"minutes\":15}",
                PolicyVersion = 424248,
                EffectiveFrom = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc),
            };
            Db.HospitalPolicies.Add(policy15);
            await Db.SaveChangesAsync();

            using var changedRequest = new HttpRequestMessage(HttpMethod.Get, $"{BasePath}/{appointment.Id}");
            changedRequest.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
            var changedResponse = await Client.SendAsync(changedRequest);

            Assert.Equal(HttpStatusCode.OK, changedResponse.StatusCode);
            var changedDto = await changedResponse.Content.ReadFromJsonAsync<AppointmentDetailDto>();
            Assert.NotNull(changedDto);
            Assert.Equal(startsAt.AddMinutes(-15), changedDto.CheckInOpensAt);

            using var orphanRequest = new HttpRequestMessage(HttpMethod.Get, $"{BasePath}/{orphanAppointment.Id}");
            orphanRequest.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
            var orphanResponse = await Client.SendAsync(orphanRequest);

            Assert.Equal(HttpStatusCode.OK, orphanResponse.StatusCode);
            var orphanDto = await orphanResponse.Content.ReadFromJsonAsync<AppointmentDetailDto>();
            Assert.NotNull(orphanDto);
            Assert.Null(orphanDto.CheckInOpensAt);
        }
        finally
        {
            var appointmentIds = new[] { appointment?.Id, orphanAppointment?.Id }
                .Where(id => id.HasValue)
                .Select(id => id!.Value)
                .ToList();
            if (appointmentIds.Count > 0)
            {
                await Db.ScanCodes
                    .Where(s => s.TargetType == ScanCodeTargetTypes.Appointment
                        && appointmentIds.Contains(s.TargetId))
                    .ExecuteDeleteAsync();
                await Db.Appointments.Where(a => appointmentIds.Contains(a.Id)).ExecuteDeleteAsync();
            }

            var slotIds = new[] { slot?.Id, orphanSlot?.Id }
                .Where(id => id.HasValue)
                .Select(id => id!.Value)
                .ToList();
            if (slotIds.Count > 0)
            {
                await Db.ExaminationSlots.Where(s => slotIds.Contains(s.Id)).ExecuteDeleteAsync();
            }

            if (policy45 is not null)
            {
                await Db.HospitalPolicies.Where(p => p.Id == policy45.Id).ExecuteDeleteAsync();
            }

            if (policy15 is not null)
            {
                await Db.HospitalPolicies.Where(p => p.Id == policy15.Id).ExecuteDeleteAsync();
            }
        }
    }
}
