using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Domain.Entities;
using MedFlow.Infrastructure.Persistence;
using MedFlow.IntegrationTests.Auth;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace MedFlow.IntegrationTests.Visits;

/// <summary>
/// #1007 — endpoint huỷ phiếu hẹn trả kết quả: POST /api/v1/visit-return-schedules/{idOrCode}/cancel.
/// Xác nhận đúng contract đã chốt với FE: quyền reception/diagnostic-staff, body camelCase
/// { reason, note? }, 200 trả phiếu CANCELLED kèm cancelledAt/reason, 400 khi thiếu reason,
/// 403 khi sai quyền, 409 [INVALID_STATE] khi phiếu không còn ở SCHEDULED/RESCHEDULED.
/// </summary>
public sealed class VisitReturnScheduleCancelEndpointTests : IClassFixture<TestWebAppFactory>, IDisposable
{
    private static readonly DateTime FixedVietnamNow = new(2026, 11, 17, 9, 0, 0, DateTimeKind.Unspecified);

    private readonly FixedBusinessClock _clock = new(FixedVietnamNow);
    private readonly WebApplicationFactory<Program> _app;
    private readonly HttpClient _client;
    private readonly IServiceScope _scope;

    public VisitReturnScheduleCancelEndpointTests(TestWebAppFactory factory)
    {
        _app = factory.WithWebHostBuilder(builder =>
        {
            builder.ConfigureTestServices(services =>
            {
                services.RemoveAll<TimeProvider>();
                services.AddSingleton<TimeProvider>(_clock);
            });
        });
        _client = _app.CreateClient();
        _scope = _app.Services.CreateScope();
    }

    private MedFlowDbContext Db => _scope.ServiceProvider.GetRequiredService<MedFlowDbContext>();

    public void Dispose()
    {
        _client.Dispose();
        _scope.Dispose();
        _app.Dispose();
        GC.SuppressFinalize(this);
    }

    private string GenerateToken(long userId, string email, params string[] roles)
    {
        using var scope = _app.Services.CreateScope();
        var jwtService = scope.ServiceProvider.GetRequiredService<IJwtTokenService>();
        var user = new User { Id = userId, Email = email };
        return jwtService.GenerateAccessToken(user, roles).AccessToken;
    }

    private HttpRequestMessage AuthedPost<TBody>(
        string url,
        TBody body,
        long userId,
        string email,
        string role)
    {
        var token = GenerateToken(userId, email, role);
        var request = new HttpRequestMessage(HttpMethod.Post, url)
        {
            Content = JsonContent.Create(body),
        };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return request;
    }

    /// <summary>Tạo phiếu hẹn trực tiếp trong DB của visit đang mở (seed hospital 1).</summary>
    private async Task<VisitReturnSchedule> InsertScheduleAsync(long visitId, string status)
    {
        var schedule = new VisitReturnSchedule
        {
            HospitalId = 1,
            VisitId = visitId,
            ScheduleCode = ($"RTS-{Guid.NewGuid():N}")[..27].ToUpperInvariant(),
            ExpectedResultAt = FixedVietnamNow.AddDays(1),
            ScheduledReturnAt = FixedVietnamNow.AddDays(2),
            Status = status,
            CreatedAt = FixedVietnamNow,
            CreatedByUserId = 5,
            LastStatusChangedAt = FixedVietnamNow,
            Version = 1,
        };
        Db.VisitReturnSchedules.Add(schedule);
        await Db.SaveChangesAsync();
        return schedule;
    }

    private async Task<Visit> InsertOpenVisitAsync()
    {
        var visit = new Visit
        {
            VisitCode = $"VIS-CXL-{Guid.NewGuid():N}"[..20].ToUpperInvariant(),
            PatientId = 1,
            CheckedInAt = FixedVietnamNow.AddHours(-2),
            Status = "AWAITING_RESULTS",
        };
        Db.Visits.Add(visit);
        await Db.SaveChangesAsync();
        return visit;
    }

    [Fact]
    public async Task Cancel_ReceptionRole_ScheduledSchedule_Returns200WithCancelledPayload()
    {
        if (!await Db.Database.CanConnectAsync())
        {
            return;
        }

        var visit = await InsertOpenVisitAsync();
        var schedule = await InsertScheduleAsync(visit.Id, "SCHEDULED");

        using var request = AuthedPost(
            $"/api/v1/visit-return-schedules/{schedule.ScheduleCode}/cancel",
            new { reason = "Bệnh nhân xin huỷ hẹn vì chuyển tỉnh.", note = "Đã gọi xác nhận" },
            userId: 5,
            email: "reception01@medflow.test",
            role: "RECEPTION");
        var response = await _client.SendAsync(request);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var payload = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(schedule.Id, payload.GetProperty("id").GetInt64());
        Assert.Equal("CANCELLED", payload.GetProperty("status").GetString());
        Assert.False(string.IsNullOrWhiteSpace(payload.GetProperty("cancelledAt").GetString()));
        Assert.Equal("Bệnh nhân xin huỷ hẹn vì chuyển tỉnh.", payload.GetProperty("cancellationReason").GetString());

        var dbRow = await Db.VisitReturnSchedules.AsNoTracking().SingleAsync(s => s.Id == schedule.Id);
        Assert.Equal("CANCELLED", dbRow.Status);
        Assert.Equal(5, dbRow.CancelledByUserId);
        Assert.NotNull(dbRow.CancelledAt);

        // Huỷ theo id số cũng hoạt động (idOrCode nhận cả hai dạng).
        var visit2 = await InsertOpenVisitAsync();
        var schedule2 = await InsertScheduleAsync(visit2.Id, "SCHEDULED");
        using var byIdRequest = AuthedPost(
            $"/api/v1/visit-return-schedules/{schedule2.Id}/cancel",
            new { reason = "Huỷ theo id số." },
            userId: 5,
            email: "reception01@medflow.test",
            role: "RECEPTION");
        var byIdResponse = await _client.SendAsync(byIdRequest);
        Assert.Equal(HttpStatusCode.OK, byIdResponse.StatusCode);
    }

    [Fact]
    public async Task Cancel_MissingReason_Returns400()
    {
        if (!await Db.Database.CanConnectAsync())
        {
            return;
        }

        var visit = await InsertOpenVisitAsync();
        var schedule = await InsertScheduleAsync(visit.Id, "SCHEDULED");

        using var request = AuthedPost(
            $"/api/v1/visit-return-schedules/{schedule.ScheduleCode}/cancel",
            new { note = "không có reason" },
            userId: 5,
            email: "reception01@medflow.test",
            role: "RECEPTION");
        var response = await _client.SendAsync(request);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);

        var unchanged = await Db.VisitReturnSchedules.AsNoTracking().SingleAsync(s => s.Id == schedule.Id);
        Assert.Equal("SCHEDULED", unchanged.Status);
    }

    [Fact]
    public async Task Cancel_WrongRole_Returns403_AndNoTokenReturns401()
    {
        if (!await Db.Database.CanConnectAsync())
        {
            return;
        }

        var visit = await InsertOpenVisitAsync();
        var schedule = await InsertScheduleAsync(visit.Id, "SCHEDULED");

        // Không token -> 401.
        var anonymous = await _client.PostAsJsonAsync(
            $"/api/v1/visit-return-schedules/{schedule.ScheduleCode}/cancel",
            new { reason = "test" });
        Assert.Equal(HttpStatusCode.Unauthorized, anonymous.StatusCode);

        // PATIENT -> 403 ngay layer [Authorize].
        using var patientReq = AuthedPost(
            $"/api/v1/visit-return-schedules/{schedule.ScheduleCode}/cancel",
            new { reason = "Bệnh nhân tự huỷ." },
            userId: 1,
            email: "patient01@medflow.test",
            role: "PATIENT");
        var patientRes = await _client.SendAsync(patientReq);
        Assert.Equal(HttpStatusCode.Forbidden, patientRes.StatusCode);

        // DOCTOR -> 403 (không thuộc reception/diagnostic-staff).
        using var doctorReq = AuthedPost(
            $"/api/v1/visit-return-schedules/{schedule.ScheduleCode}/cancel",
            new { reason = "Bác sĩ huỷ." },
            userId: 3,
            email: "doctor01@medflow.test",
            role: "DOCTOR");
        var doctorRes = await _client.SendAsync(doctorReq);
        Assert.Equal(HttpStatusCode.Forbidden, doctorRes.StatusCode);

        var unchanged = await Db.VisitReturnSchedules.AsNoTracking().SingleAsync(s => s.Id == schedule.Id);
        Assert.Equal("SCHEDULED", unchanged.Status);
    }

    [Fact]
    public async Task Cancel_ArrivedSchedule_Returns409WithInvalidStateCode()
    {
        if (!await Db.Database.CanConnectAsync())
        {
            return;
        }

        var visit = await InsertOpenVisitAsync();
        var schedule = await InsertScheduleAsync(visit.Id, "ARRIVED");

        using var request = AuthedPost(
            $"/api/v1/visit-return-schedules/{schedule.ScheduleCode}/cancel",
            new { reason = "Thử huỷ phiếu đã arrive." },
            userId: 5,
            email: "reception01@medflow.test",
            role: "RECEPTION");
        var response = await _client.SendAsync(request);

        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        var problem = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(409, problem.GetProperty("status").GetInt32());
        Assert.True(problem.TryGetProperty("code", out var code));
        Assert.Equal("INVALID_STATE", code.GetString());

        var unchanged = await Db.VisitReturnSchedules.AsNoTracking().SingleAsync(s => s.Id == schedule.Id);
        Assert.Equal("ARRIVED", unchanged.Status);
        Assert.Null(unchanged.CancelledAt);
    }
}
