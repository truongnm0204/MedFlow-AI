using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Domain.Entities;
using MedFlow.IntegrationTests.Auth;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace MedFlow.IntegrationTests.Patients;

public sealed class PatientHomeEndpointTests : AuthTestBase
{
    private const string HomeUrl = "/api/v1/patients/me/home";

    public PatientHomeEndpointTests(TestWebAppFactory factory)
        : base(factory)
    {
    }

    [Fact]
    public async Task GetMyHome_Anonymous_Returns401()
    {
        var response = await Client.GetAsync(HomeUrl);

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task GetMyHome_NonPatientRole_Returns403()
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, HomeUrl);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", GenerateToken(5, "RECEPTION"));

        var response = await Client.SendAsync(request);

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Fact]
    public async Task GetMyHome_NewPatient_ReturnsEmptyMetricsMatchingFeShape()
    {
        var (_, tokens) = await RegisterVerifyLoginAsync();

        using var request = new HttpRequestMessage(HttpMethod.Get, HomeUrl);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
        var response = await Client.SendAsync(request);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        var root = json.RootElement;

        Assert.Equal(JsonValueKind.String, root.GetProperty("patientCode").ValueKind);
        Assert.False(string.IsNullOrWhiteSpace(root.GetProperty("patientCode").GetString()));
        Assert.Equal(JsonValueKind.String, root.GetProperty("fullName").ValueKind);
        Assert.Equal(JsonValueKind.False, root.GetProperty("isVerified").ValueKind);

        var metrics = root.GetProperty("metrics");
        Assert.Equal(0, metrics.GetProperty("upcomingAppointmentsCount").GetInt32());
        Assert.Equal(0, metrics.GetProperty("familyMembersCount").GetInt32());
        Assert.Equal(0, metrics.GetProperty("completedVisitsCount").GetInt32());
        Assert.Equal(0, metrics.GetProperty("activePrescriptionsCount").GetInt32());

        Assert.Equal(JsonValueKind.Array, root.GetProperty("upcomingAppointments").ValueKind);
        Assert.Empty(root.GetProperty("upcomingAppointments").EnumerateArray());
        Assert.False(string.IsNullOrWhiteSpace(root.GetProperty("lastUpdatedLabel").GetString()));
    }

    [Fact]
    public async Task GetMyHome_Patient01UpcomingAppointment_ReturnsAllFeFields()
    {
        var vnNow = DateTime.SpecifyKind(DateTime.UtcNow.AddHours(7), DateTimeKind.Unspecified);
        var targetDate = DateOnly.FromDateTime(vnNow).AddDays(1);
        var slot = new ExaminationSlot
        {
            ServiceId = 1,
            DoctorId = 1,
            RoomId = 1,
            StartsAt = targetDate.ToDateTime(new TimeOnly(0, 1), DateTimeKind.Unspecified),
            EndsAt = targetDate.ToDateTime(new TimeOnly(0, 31), DateTimeKind.Unspecified),
            Capacity = 5,
            Status = "OPEN",
        };
        Db.ExaminationSlots.Add(slot);
        await Db.SaveChangesAsync();

        var appointment = new Appointment
        {
            PatientId = 1,
            SlotId = slot.Id,
            AppointmentCode = $"APT-HOME-{Guid.NewGuid():N}"[..24],
            BookingChannel = "ONLINE",
            Status = "BOOKED",
            BookedAt = DateTime.SpecifyKind(DateTime.UtcNow, DateTimeKind.Unspecified),
        };
        Db.Appointments.Add(appointment);
        await Db.SaveChangesAsync();

        try
        {
            var tokens = await LoginAsync("patient01@medflow.test", "Demo@12345");
            using var request = new HttpRequestMessage(HttpMethod.Get, HomeUrl);
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
            var response = await Client.SendAsync(request);

            Assert.Equal(HttpStatusCode.OK, response.StatusCode);

            using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
            var root = json.RootElement;

            Assert.Equal("PAT-0001", root.GetProperty("patientCode").GetString());
            Assert.Equal("Nguyễn Văn An", root.GetProperty("fullName").GetString());
            Assert.True(root.GetProperty("metrics").GetProperty("upcomingAppointmentsCount").GetInt32() >= 1);

            var item = root.GetProperty("upcomingAppointments")
                .EnumerateArray()
                .Single(a => a.GetProperty("id").GetString() == appointment.Id.ToString());

            Assert.Equal(appointment.AppointmentCode, item.GetProperty("appointmentCode").GetString());
            Assert.Equal("Tiêu hóa", item.GetProperty("specialtyName").GetString());
            Assert.Equal("BS.CKI Nguyễn Minh Đức", item.GetProperty("doctorName").GetString());
            Assert.Equal("Khám Tiêu hóa 101", item.GetProperty("roomName").GetString());
            Assert.Equal($"Ngày mai, {targetDate:dd/MM/yyyy}", item.GetProperty("scheduledDate").GetString());
            Assert.Equal("00:01 - 00:31", item.GetProperty("scheduledTime").GetString());
            Assert.Equal("Nguyễn Văn An (Bản thân)", item.GetProperty("patientName").GetString());
            Assert.Equal("CONFIRMED", item.GetProperty("status").GetString());
        }
        finally
        {
            await Db.Appointments.Where(a => a.Id == appointment.Id).ExecuteDeleteAsync();
            await Db.ExaminationSlots.Where(s => s.Id == slot.Id).ExecuteDeleteAsync();
        }
    }

    [Fact]
    public async Task GetMeAlias_ReturnsIdAndStatus()
    {
        var tokens = await LoginAsync("patient01@medflow.test", "Demo@12345");

        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/patients/me");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
        var response = await Client.SendAsync(request);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal(JsonValueKind.Number, json.RootElement.GetProperty("id").ValueKind);
        Assert.Equal(1, json.RootElement.GetProperty("id").GetInt64());
        Assert.Equal("ACTIVE", json.RootElement.GetProperty("status").GetString());
    }

    private string GenerateToken(long userId, string role)
    {
        using var scope = Factory.Services.CreateScope();
        var jwt = scope.ServiceProvider.GetRequiredService<IJwtTokenService>();
        return jwt.GenerateAccessToken(new User { Id = userId, Email = $"{role}@medflow.test" }, [role]).AccessToken;
    }
}
