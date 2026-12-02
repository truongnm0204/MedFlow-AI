using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using MedFlow.Application.DTOs.Appointments;
using MedFlow.Application.Services.Policies;
using MedFlow.Domain.Entities;
using MedFlow.IntegrationTests.Auth;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.IntegrationTests.Appointments;

[CollectionDefinition("ArrivalFieldsSerial", DisableParallelization = true)]
public sealed class ArrivalFieldsSerialCollection
{
}

[Collection("ArrivalFieldsSerial")]
public sealed class MyAppointmentsEndpointTests : AuthTestBase
{
    private const string Endpoint = "/api/v1/appointments/me";

    public MyAppointmentsEndpointTests(TestWebAppFactory factory)
        : base(factory)
    {
    }

    [Fact]
    public async Task GetMyAppointments_Anonymous_Returns401()
    {
        var response = await Client.GetAsync(Endpoint);

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task GetMyAppointments_HospitalAdminRole_Returns403()
    {
        var tokens = await LoginAsync("hospital_admin01@medflow.test", "Demo@12345");

        using var request = new HttpRequestMessage(HttpMethod.Get, Endpoint);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);

        var response = await Client.SendAsync(request);

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Fact]
    public async Task GetMyAppointments_Patient01DefaultQuery_Returns200WithSeededCompletedAppointmentsAndMemberCounts()
    {
        var tokens = await LoginAsync("patient01@medflow.test", "Demo@12345");

        using var request = new HttpRequestMessage(HttpMethod.Get, Endpoint);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);

        var response = await Client.SendAsync(request);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var dto = await response.Content.ReadFromJsonAsync<AppointmentListResponse>();
        Assert.NotNull(dto);

        var apt1 = Assert.Single(dto.Items, i => i.AppointmentCode == "APT-202610-0001");
        Assert.Equal("COMPLETED", apt1.Status);
        Assert.Equal("PAID_VIETQR", apt1.PaymentStatus);
        Assert.Equal(1, apt1.VisitId);
        Assert.Equal("VIS-202610-0001", apt1.VisitCode);

        Assert.DoesNotContain(dto.Items, i => i.AppointmentCode == "APT-202610-0002");

        Assert.Contains(dto.MemberCounts, m => m.PatientCode == "PAT-0001");
        Assert.Contains(dto.MemberCounts, m => m.PatientCode == "PAT-0003");
    }

    [Fact]
    public async Task GetMyAppointments_ForbiddenAndInvalidQueryParameters_ReturnsExpectedStatusCodes()
    {
        var tokens = await LoginAsync("patient01@medflow.test", "Demo@12345");

        using var forbiddenReq = new HttpRequestMessage(HttpMethod.Get, $"{Endpoint}?memberId=2");
        forbiddenReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
        var forbiddenRes = await Client.SendAsync(forbiddenReq);
        Assert.Equal(HttpStatusCode.Forbidden, forbiddenRes.StatusCode);

        using var badMemberReq = new HttpRequestMessage(HttpMethod.Get, $"{Endpoint}?memberId=abc");
        badMemberReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
        var badMemberRes = await Client.SendAsync(badMemberReq);
        Assert.Equal(HttpStatusCode.BadRequest, badMemberRes.StatusCode);

        using var badTabReq = new HttpRequestMessage(HttpMethod.Get, $"{Endpoint}?tab=FOO");
        badTabReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
        var badTabRes = await Client.SendAsync(badTabReq);
        Assert.Equal(HttpStatusCode.BadRequest, badTabRes.StatusCode);
    }

    [Fact]
    public async Task GetMyAppointments_WithInsertedTomorrowBookedAppointment_AppearsInUpcomingTab()
    {
        var vnNow = DateTime.SpecifyKind(DateTime.UtcNow.AddHours(7), DateTimeKind.Unspecified);
        var tomorrow = DateOnly.FromDateTime(vnNow).AddDays(1);

        var slot = new ExaminationSlot
        {
            ServiceId = 1,
            DoctorId = 1,
            RoomId = 1,
            StartsAt = tomorrow.ToDateTime(new TimeOnly(6, 0), DateTimeKind.Unspecified),
            EndsAt = tomorrow.ToDateTime(new TimeOnly(6, 30), DateTimeKind.Unspecified),
            Capacity = 2,
            Status = "OPEN",
        };

        Db.ExaminationSlots.Add(slot);
        await Db.SaveChangesAsync();

        var apptCode = $"APT-U-{Guid.NewGuid():N}"[..30];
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

            using var request = new HttpRequestMessage(HttpMethod.Get, $"{Endpoint}?tab=UPCOMING");
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);

            var response = await Client.SendAsync(request);

            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var dto = await response.Content.ReadFromJsonAsync<AppointmentListResponse>();
            Assert.NotNull(dto);

            var inserted = Assert.Single(dto.Items, i => i.AppointmentCode == apptCode);
            Assert.Equal("BOOKED", inserted.Status);
        }
        finally
        {
            await Db.Appointments.Where(a => a.Id == appointment.Id).ExecuteDeleteAsync();
            await Db.ExaminationSlots.Where(s => s.Id == slot.Id).ExecuteDeleteAsync();
        }
    }

    [Fact]
    public async Task GetMyAppointments_Patient02_DoesNotContainPatient01Appointments()
    {
        var tokens = await LoginAsync("patient02@medflow.test", "Demo@12345");

        using var request = new HttpRequestMessage(HttpMethod.Get, Endpoint);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);

        var response = await Client.SendAsync(request);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var dto = await response.Content.ReadFromJsonAsync<AppointmentListResponse>();
        Assert.NotNull(dto);

        Assert.DoesNotContain(dto.Items, i => i.AppointmentCode == "APT-202610-0001");
    }

    [Fact]
    public async Task List_KeywordSearch_MatchesAppointmentCode()
    {
        var vnNow = DateTime.SpecifyKind(DateTime.UtcNow.AddHours(7), DateTimeKind.Unspecified);
        var tomorrow = DateOnly.FromDateTime(vnNow).AddDays(1);

        var slot = new ExaminationSlot
        {
            ServiceId = 1,
            DoctorId = 1,
            RoomId = 1,
            StartsAt = tomorrow.ToDateTime(new TimeOnly(18, 0), DateTimeKind.Unspecified),
            EndsAt = tomorrow.ToDateTime(new TimeOnly(18, 30), DateTimeKind.Unspecified),
            Capacity = 2,
            Status = "OPEN",
        };

        Db.ExaminationSlots.Add(slot);
        await Db.SaveChangesAsync();

        var apptCode = $"APT-KW-{Guid.NewGuid():N}"[..24].ToUpperInvariant();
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

            using var request = new HttpRequestMessage(HttpMethod.Get, $"{Endpoint}?keyword={Uri.EscapeDataString(apptCode)}");
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);

            var response = await Client.SendAsync(request);

            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var dto = await response.Content.ReadFromJsonAsync<AppointmentListResponse>();
            Assert.NotNull(dto);

            var matched = Assert.Single(dto.Items);
            Assert.Equal(apptCode, matched.AppointmentCode);
        }
        finally
        {
            await Db.Appointments.Where(a => a.Id == appointment.Id).ExecuteDeleteAsync();
            await Db.ExaminationSlots.Where(s => s.Id == slot.Id).ExecuteDeleteAsync();
        }
    }

    [Fact]
    public async Task List_PastBooked_StillCountsAsUpcoming()
    {
        var vnNow = DateTime.SpecifyKind(DateTime.UtcNow.AddHours(7), DateTimeKind.Unspecified);
        var pastDate = DateOnly.FromDateTime(vnNow).AddDays(-2);

        var slot = new ExaminationSlot
        {
            ServiceId = 1,
            DoctorId = 1,
            RoomId = 1,
            StartsAt = pastDate.ToDateTime(new TimeOnly(9, 0), DateTimeKind.Unspecified),
            EndsAt = pastDate.ToDateTime(new TimeOnly(9, 30), DateTimeKind.Unspecified),
            Capacity = 2,
            Status = "OPEN",
        };

        Db.ExaminationSlots.Add(slot);
        await Db.SaveChangesAsync();

        var apptCode = $"APT-PB-{Guid.NewGuid():N}"[..24].ToUpperInvariant();
        var appointment = new Appointment
        {
            PatientId = 1,
            SlotId = slot.Id,
            AppointmentCode = apptCode,
            BookingChannel = "ONLINE",
            Status = "BOOKED",
            BookedAt = DateTime.SpecifyKind(DateTime.UtcNow.AddDays(-3), DateTimeKind.Unspecified),
        };

        Db.Appointments.Add(appointment);
        await Db.SaveChangesAsync();

        try
        {
            var tokens = await LoginAsync("patient01@medflow.test", "Demo@12345");

            using var request = new HttpRequestMessage(HttpMethod.Get, $"{Endpoint}?tab=UPCOMING&pageSize=50");
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);

            var response = await Client.SendAsync(request);

            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var dto = await response.Content.ReadFromJsonAsync<AppointmentListResponse>();
            Assert.NotNull(dto);

            var matched = Assert.Single(dto.Items, i => i.AppointmentCode == apptCode);
            Assert.Equal("BOOKED", matched.Status);
        }
        finally
        {
            await Db.Appointments.Where(a => a.Id == appointment.Id).ExecuteDeleteAsync();
            await Db.ExaminationSlots.Where(s => s.Id == slot.Id).ExecuteDeleteAsync();
        }
    }

    [Fact]
    public async Task GetMyAppointments_WithSlot_ReturnsScheduledAtSlotEndsAtAndLateAfterFromQueuePolicy()
    {
        var vnNow = DateTime.SpecifyKind(DateTime.UtcNow.AddHours(7), DateTimeKind.Unspecified);
        var targetDate = DateOnly.FromDateTime(vnNow).AddDays(2);
        var startsAt = targetDate.ToDateTime(new TimeOnly(6, 15), DateTimeKind.Unspecified);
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

        var apptCode = $"APT-LA-{Guid.NewGuid():N}"[..30];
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
            PolicyValue = "{\"minutes\":9}",
            PolicyVersion = 424242,
            EffectiveFrom = DateTime.UtcNow.AddDays(-1),
        };
        Db.HospitalPolicies.Add(graceOverride);
        await Db.SaveChangesAsync();

        try
        {
            var tokens = await LoginAsync("patient01@medflow.test", "Demo@12345");

            using var request = new HttpRequestMessage(HttpMethod.Get, $"{Endpoint}?tab=UPCOMING&pageSize=50");
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);

            var response = await Client.SendAsync(request);

            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var dto = await response.Content.ReadFromJsonAsync<AppointmentListResponse>();
            Assert.NotNull(dto);

            var matched = Assert.Single(dto.Items, i => i.AppointmentCode == apptCode);
            Assert.Equal(startsAt, matched.ScheduledAt);
            Assert.Equal(endsAt, matched.SlotEndsAt);
            Assert.Equal(startsAt.AddMinutes(9), matched.LateAfter);
        }
        finally
        {
            await Db.Appointments.Where(a => a.Id == appointment.Id).ExecuteDeleteAsync();
            await Db.ExaminationSlots.Where(s => s.Id == slot.Id).ExecuteDeleteAsync();
            await Db.HospitalPolicies.Where(p => p.Id == graceOverride.Id).ExecuteDeleteAsync();
        }
    }

    [Fact]
    public async Task GetMyAppointments_CheckInOpensAt_TracksCheckinEarlyPolicyValue()
    {
        var vnNow = DateTime.SpecifyKind(DateTime.UtcNow.AddHours(7), DateTimeKind.Unspecified);
        var startsAt = DateOnly.FromDateTime(vnNow).AddDays(2)
            .ToDateTime(new TimeOnly(12, 7), DateTimeKind.Unspecified)
            .AddMilliseconds(Guid.NewGuid().ToByteArray()[0]);
        var endsAt = startsAt.AddMinutes(30);
        var apptCode = $"APT-COA-{Guid.NewGuid():N}"[..30];

        ExaminationSlot? slot = null;
        Appointment? appointment = null;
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
                AppointmentCode = apptCode,
                BookingChannel = "ONLINE",
                Status = "BOOKED",
                BookedAt = DateTime.SpecifyKind(DateTime.UtcNow, DateTimeKind.Unspecified),
            };
            Db.Appointments.Add(appointment);

            policy45 = new HospitalPolicy
            {
                HospitalId = 1,
                PolicyType = "APPOINTMENT",
                PolicyKey = "checkin_early_minutes",
                PolicyValue = "{\"minutes\":45}",
                PolicyVersion = 424245,
                EffectiveFrom = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc),
            };
            Db.HospitalPolicies.Add(policy45);
            await Db.SaveChangesAsync();

            var tokens = await LoginAsync("patient01@medflow.test", "Demo@12345");

            using var firstRequest = new HttpRequestMessage(HttpMethod.Get, $"{Endpoint}?tab=UPCOMING&pageSize=50");
            firstRequest.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
            var firstResponse = await Client.SendAsync(firstRequest);

            Assert.Equal(HttpStatusCode.OK, firstResponse.StatusCode);
            var firstDto = await firstResponse.Content.ReadFromJsonAsync<AppointmentListResponse>();
            Assert.NotNull(firstDto);
            var firstItem = Assert.Single(firstDto.Items, i => i.AppointmentCode == apptCode);
            Assert.Equal(startsAt, firstItem.ScheduledAt);
            Assert.Equal(startsAt.AddMinutes(-45), firstItem.CheckInOpensAt);

            policy15 = new HospitalPolicy
            {
                HospitalId = 1,
                PolicyType = "APPOINTMENT",
                PolicyKey = "checkin_early_minutes",
                PolicyValue = "{\"minutes\":15}",
                PolicyVersion = 424246,
                EffectiveFrom = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc),
            };
            Db.HospitalPolicies.Add(policy15);
            await Db.SaveChangesAsync();

            using var changedRequest = new HttpRequestMessage(HttpMethod.Get, $"{Endpoint}?tab=UPCOMING&pageSize=50");
            changedRequest.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
            var changedResponse = await Client.SendAsync(changedRequest);

            Assert.Equal(HttpStatusCode.OK, changedResponse.StatusCode);
            var changedDto = await changedResponse.Content.ReadFromJsonAsync<AppointmentListResponse>();
            Assert.NotNull(changedDto);
            var changedItem = Assert.Single(changedDto.Items, i => i.AppointmentCode == apptCode);
            Assert.Equal(startsAt.AddMinutes(-15), changedItem.CheckInOpensAt);
        }
        finally
        {
            if (appointment is not null)
            {
                await Db.Appointments.Where(a => a.Id == appointment.Id).ExecuteDeleteAsync();
            }

            if (slot is not null)
            {
                await Db.ExaminationSlots.Where(s => s.Id == slot.Id).ExecuteDeleteAsync();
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
