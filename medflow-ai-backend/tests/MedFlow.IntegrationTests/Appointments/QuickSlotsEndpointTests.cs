using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Domain.Entities;
using MedFlow.IntegrationTests.Auth;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace MedFlow.IntegrationTests.Appointments;

public sealed class QuickSlotsEndpointTests : IClassFixture<TestWebAppFactory>
{
    private const string Url = "/api/v1/appointments/quick-slots";

    private readonly TestWebAppFactory _factory;
    private readonly HttpClient _client;

    public QuickSlotsEndpointTests(TestWebAppFactory factory)
    {
        _factory = factory;
        _client = factory.CreateClient();
    }

    [Fact]
    public async Task QuickSlots_Anonymous_Returns401()
    {
        var response = await _client.PostAsJsonAsync(Url, new
        {
            specialtyId = "1",
            doctorId = "1",
            dateOption = "tomorrow",
        });

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task QuickSlots_NonPatientRole_Returns403()
    {
        var token = GenerateToken(5, "RECEPTION");
        using var request = new HttpRequestMessage(HttpMethod.Post, Url)
        {
            Content = JsonContent.Create(new { specialtyId = "1", doctorId = "1", dateOption = "tomorrow" }),
        };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);

        var response = await _client.SendAsync(request);

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Fact]
    public async Task QuickSlots_ReturnsItemsMatchingFeShape()
    {
        var slot = await SeedSlotAsync(capacity: 3);
        try
        {
            var response = await PostAsPatientAsync(new
            {
                specialtyId = "1",
                doctorId = "1",
                dateOption = "tomorrow",
            });

            Assert.Equal(HttpStatusCode.OK, response.StatusCode);

            using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
            var item = json.RootElement
                .EnumerateArray()
                .Single(s => s.GetProperty("id").GetString() == slot.Id.ToString());

            Assert.Equal("00:03 - 00:33", item.GetProperty("timeRange").GetString());
            Assert.Equal("BS.CKI Nguyễn Minh Đức", item.GetProperty("doctorName").GetString());
            Assert.Equal("Tiêu hóa", item.GetProperty("specialtyName").GetString());
            Assert.Equal("Khám Tiêu hóa 101", item.GetProperty("roomName").GetString());
            Assert.Equal("200.000 VNĐ", item.GetProperty("feeLabel").GetString());
            Assert.Equal(3, item.GetProperty("availableSeats").GetInt32());
        }
        finally
        {
            await CleanupAsync(slot.Id);
        }
    }

    [Fact]
    public async Task QuickSlots_SubtractsBookedAppointments()
    {
        var slot = await SeedSlotAsync(capacity: 3);
        var appointment = new Appointment
        {
            PatientId = 1,
            SlotId = slot.Id,
            AppointmentCode = $"APT-QS-{Guid.NewGuid():N}"[..22],
            Status = "BOOKED",
        };
        await WithDbAsync(async db =>
        {
            db.Appointments.Add(appointment);
            await db.SaveChangesAsync();
        });

        try
        {
            var response = await PostAsPatientAsync(new
            {
                specialtyId = "1",
                doctorId = "1",
                dateOption = "tomorrow",
            });

            using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
            var item = json.RootElement
                .EnumerateArray()
                .Single(s => s.GetProperty("id").GetString() == slot.Id.ToString());

            Assert.Equal(2, item.GetProperty("availableSeats").GetInt32());
        }
        finally
        {
            await CleanupAsync(slot.Id);
        }
    }

    [Fact]
    public async Task QuickSlots_FePlaceholderSlugFilters_AreAppliedLax()
    {
        var slot = await SeedSlotAsync(capacity: 2);
        try
        {
            var response = await PostAsPatientAsync(new
            {
                specialtyId = "gastro",
                doctorId = "all",
                dateOption = "tomorrow",
                symptomNote = "đau bụng",
            });

            Assert.Equal(HttpStatusCode.OK, response.StatusCode);

            using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
            Assert.Contains(
                json.RootElement.EnumerateArray(),
                s => s.GetProperty("id").GetString() == slot.Id.ToString());
        }
        finally
        {
            await CleanupAsync(slot.Id);
        }
    }

    [Fact]
    public async Task QuickSlots_InvalidDateOption_Returns400()
    {
        var response = await PostAsPatientAsync(new
        {
            specialtyId = "1",
            doctorId = "1",
            dateOption = "next-month",
        });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    private async Task<ExaminationSlot> SeedSlotAsync(int capacity)
    {
        var vnNow = DateTime.SpecifyKind(DateTime.UtcNow.AddHours(7), DateTimeKind.Unspecified);
        var targetDate = DateOnly.FromDateTime(vnNow).AddDays(1);
        var slot = new ExaminationSlot
        {
            ServiceId = 1,
            DoctorId = 1,
            RoomId = 1,
            StartsAt = targetDate.ToDateTime(new TimeOnly(0, 3), DateTimeKind.Unspecified),
            EndsAt = targetDate.ToDateTime(new TimeOnly(0, 33), DateTimeKind.Unspecified),
            Capacity = capacity,
            Status = "OPEN",
        };
        await WithDbAsync(async db =>
        {
            db.ExaminationSlots.Add(slot);
            await db.SaveChangesAsync();
        });
        return slot;
    }

    private Task CleanupAsync(long slotId) => WithDbAsync(async db =>
    {
        await db.Appointments.Where(a => a.SlotId == slotId).ExecuteDeleteAsync();
        await db.ExaminationSlots.Where(s => s.Id == slotId).ExecuteDeleteAsync();
    });

    private async Task<HttpResponseMessage> PostAsPatientAsync(object body)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, Url)
        {
            Content = JsonContent.Create(body),
        };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", GenerateToken(1, "PATIENT"));
        return await _client.SendAsync(request);
    }

    private async Task WithDbAsync(Func<MedFlow.Infrastructure.Persistence.MedFlowDbContext, Task> action)
    {
        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<MedFlow.Infrastructure.Persistence.MedFlowDbContext>();
        await action(db);
    }

    private string GenerateToken(long userId, string role)
    {
        using var scope = _factory.Services.CreateScope();
        var jwt = scope.ServiceProvider.GetRequiredService<IJwtTokenService>();
        return jwt.GenerateAccessToken(new User { Id = userId, Email = $"{role}@medflow.test" }, [role]).AccessToken;
    }
}
