using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using MedFlow.Application.Common.Time;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Domain.Entities;
using MedFlow.Infrastructure.Persistence;
using MedFlow.IntegrationTests.Auth;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace MedFlow.IntegrationTests.Visits;

/// <summary>
/// #1006 — danh sách rà soát visit chưa hoàn tất:
/// GET /api/v1/visits/review/pending. Kiểm allowlist status, mốc cấu hình, loại trừ CLS chưa có
/// kết quả và phiếu hẹn quay lại tương lai. Tất cả ngày tính tương đối theo HospitalClock cố định.
/// </summary>
public sealed class VisitReviewEndpointTests : IClassFixture<TestWebAppFactory>, IDisposable
{
    private static readonly DateTime FixedVietnamNow = new(2026, 11, 17, 9, 0, 0, DateTimeKind.Unspecified);
    private const long HospitalId = 1;
    private const long ReceptionUserId = 5;

    private readonly TestWebAppFactory _factory;
    private readonly FixedBusinessClock _clock = new(FixedVietnamNow);
    private readonly WebApplicationFactory<Program> _app;
    private readonly HttpClient _client;
    private readonly IServiceScope _scope;

    public VisitReviewEndpointTests(TestWebAppFactory factory)
    {
        _factory = factory;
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
        // Dọn dữ liệu VIS-REV-* để không làm nhiễu các test khác dùng chung live DB (patient 1):
        // vé DIAGNOSTIC IN_PROGRESS là active serving ticket, nếu sót lại sẽ chặn single-active
        // guard của return-to-doctor (Stage E2/Option-3).
        try
        {
            if (Db.Database.CanConnect())
            {
                var visitIds = Db.Visits
                    .Where(v => v.VisitCode != null && v.VisitCode.StartsWith("VIS-REV-"))
                    .Select(v => v.Id)
                    .ToList();
                if (visitIds.Count > 0)
                {
                    Db.QueueEntries.Where(q => q.VisitId.HasValue && visitIds.Contains(q.VisitId.Value)).ExecuteDelete();
                    var orderIds = Db.DiagnosticOrders
                        .Where(o => o.VisitId.HasValue && visitIds.Contains(o.VisitId.Value))
                        .Select(o => o.Id)
                        .ToList();
                    if (orderIds.Count > 0)
                    {
                        var resultIds = Db.DiagnosticResults
                            .Where(r => r.DiagnosticOrderId.HasValue && orderIds.Contains(r.DiagnosticOrderId.Value))
                            .Select(r => r.Id)
                            .ToList();
                        if (resultIds.Count > 0)
                        {
                            Db.DiagnosticResultVersions.Where(ver => ver.DiagnosticResultId.HasValue && resultIds.Contains(ver.DiagnosticResultId.Value)).ExecuteDelete();
                            Db.DiagnosticResults.Where(r => resultIds.Contains(r.Id)).ExecuteDelete();
                        }

                        Db.DiagnosticOrders.Where(o => orderIds.Contains(o.Id)).ExecuteDelete();
                    }

                    Db.VisitReturnSchedules.Where(s => visitIds.Contains(s.VisitId)).ExecuteDelete();
                    Db.Visits.Where(v => visitIds.Contains(v.Id)).ExecuteDelete();
                }
            }
        }
        catch
        {
            // Cleanup tốt nhất có thể; không được che kết quả test.
        }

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

    private HttpRequestMessage AuthedGet(string url)
    {
        var token = GenerateToken(ReceptionUserId, "reception01@medflow.test", "RECEPTION");
        var request = new HttpRequestMessage(HttpMethod.Get, url);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return request;
    }

    private async Task<bool> DatabaseReadyAsync()
        => await Db.Database.CanConnectAsync();

    private async Task<long> GetHospitalRoomIdAsync()
    {
        var roomId = await Db.HospitalRooms
            .AsNoTracking()
            .Where(r => r.HospitalId == HospitalId)
            .OrderBy(r => r.Id)
            .Select(r => (long?)r.Id)
            .FirstOrDefaultAsync();

        Assert.NotNull(roomId);
        return roomId!.Value;
    }

    private async Task<Visit> InsertVisitAsync(
        string status,
        DateTime lastActivityAt,
        long? examinationRoomId = null)
    {
        var roomId = examinationRoomId ?? await GetHospitalRoomIdAsync();
        var visit = new Visit
        {
            VisitCode = ($"VIS-REV-{Guid.NewGuid():N}")[..24].ToUpperInvariant(),
            PatientId = 1,
            ExaminationRoomId = roomId,
            Status = status,
            CheckedInAt = lastActivityAt,
            PresenceState = "PRESENT",
        };
        Db.Visits.Add(visit);
        await Db.SaveChangesAsync();
        return visit;
    }

    private async Task InsertQueueEntryAsync(long visitId, int queueNumber)
    {
        var entry = new QueueEntry
        {
            VisitId = visitId,
            QueueDate = DateOnly.FromDateTime(FixedVietnamNow),
            QueueNumber = queueNumber,
            QueueType = "EXAMINATION",
            Status = "WAITING",
            PresenceStatus = "PRESENT",
            ArrivedAt = FixedVietnamNow.AddHours(-1),
            StateVersion = 1,
        };
        Db.QueueEntries.Add(entry);
        await Db.SaveChangesAsync();
    }

    private async Task<DiagnosticOrder> InsertDiagnosticOrderAsync(long visitId, string status)
    {
        var order = new DiagnosticOrder
        {
            OrderCode = ($"CLS-REV-{Guid.NewGuid():N}")[..20].ToUpperInvariant(),
            VisitId = visitId,
            Status = status,
            OrderedAt = FixedVietnamNow.AddDays(-10),
        };
        Db.DiagnosticOrders.Add(order);
        await Db.SaveChangesAsync();
        return order;
    }

    private async Task InsertDiagnosticQueueEntryAsync(
        long visitId,
        long diagnosticOrderId,
        string status,
        DateOnly queueDate,
        DateTime? startedAt = null,
        string presenceStatus = "PRESENT")
    {
        var entry = new QueueEntry
        {
            VisitId = visitId,
            DiagnosticOrderId = diagnosticOrderId,
            QueueDate = queueDate,
            QueueNumber = Random.Shared.Next(100, 9999),
            QueueType = "DIAGNOSTIC",
            Status = status,
            PresenceStatus = presenceStatus,
            ArrivedAt = queueDate.ToDateTime(TimeOnly.MinValue, DateTimeKind.Unspecified).AddHours(8),
            StartedAt = startedAt,
            StateVersion = 1,
        };
        Db.QueueEntries.Add(entry);
        await Db.SaveChangesAsync();
    }

    /// <summary>
    /// Ca "đang chờ kết quả" chuẩn: kỹ thuật ĐÃ bắt đầu thực hiện (vé IN_PROGRESS, đã StartedAt
    /// hôm nay) nhưng chưa có kết quả finalized/verified.
    /// </summary>
    private async Task<DiagnosticOrder> InsertStartedDiagnosticOrderAsync(long visitId)
    {
        var order = await InsertDiagnosticOrderAsync(visitId, "IN_PROGRESS");
        await InsertDiagnosticQueueEntryAsync(
            visitId,
            order.Id,
            status: "IN_PROGRESS",
            queueDate: DateOnly.FromDateTime(FixedVietnamNow),
            startedAt: FixedVietnamNow.AddHours(-1));
        return order;
    }

    private async Task InsertReturnScheduleAsync(long visitId, string status, DateTime scheduledReturnAt)
    {
        var schedule = new VisitReturnSchedule
        {
            HospitalId = HospitalId,
            VisitId = visitId,
            ScheduleCode = ($"RTS-REV-{Guid.NewGuid():N}")[..27].ToUpperInvariant(),
            ExpectedResultAt = scheduledReturnAt.AddDays(-1),
            ScheduledReturnAt = scheduledReturnAt,
            Status = status,
            CreatedAt = FixedVietnamNow,
            CreatedByUserId = ReceptionUserId,
            LastStatusChangedAt = FixedVietnamNow,
            Version = 1,
        };
        Db.VisitReturnSchedules.Add(schedule);
        await Db.SaveChangesAsync();
    }

    private async Task<List<JsonElement>> CollectAllPendingItemsAsync(
        HttpClient client,
        string extraQuery = "")
    {
        var items = new List<JsonElement>();
        var page = 1;
        while (true)
        {
            using var request = AuthedGet(
                $"/api/v1/visits/review/pending?page={page}&pageSize=100{extraQuery}");
            var response = await client.SendAsync(request);
            var body = await response.Content.ReadAsStringAsync();
            Assert.True(response.StatusCode == HttpStatusCode.OK, body);

            var payload = JsonSerializer.Deserialize<JsonElement>(body);
            foreach (var item in payload.GetProperty("items").EnumerateArray())
            {
                items.Add(item.Clone());
            }

            var total = payload.GetProperty("total").GetInt32();
            var pageSize = payload.GetProperty("pageSize").GetInt32();
            if (page * pageSize >= total)
            {
                return items;
            }

            page++;
        }
    }

    [Fact]
    public async Task PendingVisit_PastThreshold_IsListedWithDaysAndStatus()
    {
        if (!await DatabaseReadyAsync())
        {
            return;
        }

        var visit = await InsertVisitAsync("WAITING", FixedVietnamNow.AddDays(-10));
        await InsertQueueEntryAsync(visit.Id, queueNumber: 900);

        var items = await CollectAllPendingItemsAsync(_client);
        var item = Assert.Single(items, i => i.GetProperty("visitId").GetInt64() == visit.Id);

        Assert.Equal("WAITING", item.GetProperty("status").GetString());
        Assert.Equal("Đang chờ khám", item.GetProperty("statusLabel").GetString());
        Assert.True(item.GetProperty("daysPending").GetInt32() >= 10);
        Assert.False(string.IsNullOrWhiteSpace(item.GetProperty("visitCode").GetString()));

        var ticket = item.GetProperty("queueTicket");
        Assert.Equal(900, ticket.GetProperty("queueNumber").GetInt32());
        Assert.Equal("A900", ticket.GetProperty("ticketNo").GetString());
        Assert.Equal("EXAMINATION", ticket.GetProperty("queueType").GetString());
        Assert.Equal("WAITING", ticket.GetProperty("status").GetString());
    }

    [Fact]
    public async Task Response_CarriesConfiguredThresholdDays()
    {
        if (!await DatabaseReadyAsync())
        {
            return;
        }

        using var request = AuthedGet("/api/v1/visits/review/pending?page=1&pageSize=20");
        var response = await _client.SendAsync(request);
        var body = await response.Content.ReadAsStringAsync();
        Assert.True(response.StatusCode == HttpStatusCode.OK, body);

        var payload = JsonSerializer.Deserialize<JsonElement>(body);
        Assert.Equal(7, payload.GetProperty("thresholdDays").GetInt32());
        Assert.Equal(1, payload.GetProperty("page").GetInt32());
        Assert.Equal(20, payload.GetProperty("pageSize").GetInt32());
    }

    [Fact]
    public async Task PendingVisit_WithinThreshold_IsNotListed()
    {
        if (!await DatabaseReadyAsync())
        {
            return;
        }

        var visit = await InsertVisitAsync("WAITING", FixedVietnamNow.AddDays(-2));

        var items = await CollectAllPendingItemsAsync(_client);
        Assert.DoesNotContain(items, i => i.GetProperty("visitId").GetInt64() == visit.Id);
    }

    [Fact]
    public async Task VisitAwaitingDiagnosticResult_IsNotListed()
    {
        if (!await DatabaseReadyAsync())
        {
            return;
        }

        var visit = await InsertVisitAsync("AWAITING_RESULTS", FixedVietnamNow.AddDays(-10));
        await InsertStartedDiagnosticOrderAsync(visit.Id);

        var items = await CollectAllPendingItemsAsync(_client, "&status=AWAITING_RESULTS");
        Assert.DoesNotContain(items, i => i.GetProperty("visitId").GetInt64() == visit.Id);
    }

    [Fact]
    public async Task UnstartedDiagnosticOrder_DoesNotHideVisit()
    {
        if (!await DatabaseReadyAsync())
        {
            return;
        }

        // Chỉ định chưa hề thực hiện (chưa start, vé còn WAITING) không được che visit — đúng ca
        // bệnh nhân bỏ về giữa CLS cần rà soát.
        var visit = await InsertVisitAsync("AWAITING_DIAGNOSTIC", FixedVietnamNow.AddDays(-10));
        var order = await InsertDiagnosticOrderAsync(visit.Id, "ORDERED");
        await InsertDiagnosticQueueEntryAsync(
            visit.Id,
            order.Id,
            status: "WAITING",
            queueDate: DateOnly.FromDateTime(FixedVietnamNow));

        var items = await CollectAllPendingItemsAsync(_client);
        Assert.Contains(items, i => i.GetProperty("visitId").GetInt64() == visit.Id);
    }

    [Fact]
    public async Task DeferredDiagnosticOrder_DoesNotHideVisit()
    {
        if (!await DatabaseReadyAsync())
        {
            return;
        }

        var visit = await InsertVisitAsync("AWAITING_DIAGNOSTIC", FixedVietnamNow.AddDays(-10));
        var order = await InsertDiagnosticOrderAsync(visit.Id, "DEFERRED");
        await InsertDiagnosticQueueEntryAsync(
            visit.Id,
            order.Id,
            status: "DEFERRED",
            queueDate: DateOnly.FromDateTime(FixedVietnamNow),
            startedAt: FixedVietnamNow.AddHours(-1));

        var items = await CollectAllPendingItemsAsync(_client);
        Assert.Contains(items, i => i.GetProperty("visitId").GetInt64() == visit.Id);
    }

    [Fact]
    public async Task CrossDayStaleDiagnosticQueue_DoesNotHideVisit()
    {
        if (!await DatabaseReadyAsync())
        {
            return;
        }

        // Vé CLS đã start nhưng của ngày cũ (cross-day treo): chỉ định quá hạn, không còn "đang chờ
        // kết quả" hợp lệ — visit phải vào danh sách rà soát.
        var visit = await InsertVisitAsync("AWAITING_RESULTS", FixedVietnamNow.AddDays(-10));
        var order = await InsertDiagnosticOrderAsync(visit.Id, "IN_PROGRESS");
        await InsertDiagnosticQueueEntryAsync(
            visit.Id,
            order.Id,
            status: "IN_PROGRESS",
            queueDate: DateOnly.FromDateTime(FixedVietnamNow.AddDays(-5)),
            startedAt: FixedVietnamNow.AddDays(-5));

        var items = await CollectAllPendingItemsAsync(_client);
        Assert.Contains(items, i => i.GetProperty("visitId").GetInt64() == visit.Id);
    }

    [Fact]
    public async Task VisitWithFutureReturnSchedule_IsNotListed()
    {
        if (!await DatabaseReadyAsync())
        {
            return;
        }

        var visit = await InsertVisitAsync("AWAITING_RESULTS", FixedVietnamNow.AddDays(-10));
        await InsertReturnScheduleAsync(visit.Id, "SCHEDULED", FixedVietnamNow.AddDays(2));

        var items = await CollectAllPendingItemsAsync(_client, "&status=AWAITING_RESULTS");
        Assert.DoesNotContain(items, i => i.GetProperty("visitId").GetInt64() == visit.Id);
    }

    [Fact]
    public async Task VisitWithRescheduledReturnToday_IsNotListed()
    {
        if (!await DatabaseReadyAsync())
        {
            return;
        }

        var visit = await InsertVisitAsync("AWAITING_RESULTS", FixedVietnamNow.AddDays(-10));
        await InsertReturnScheduleAsync(visit.Id, "RESCHEDULED", FixedVietnamNow.Date.AddHours(14));

        var items = await CollectAllPendingItemsAsync(_client, "&status=AWAITING_RESULTS");
        Assert.DoesNotContain(items, i => i.GetProperty("visitId").GetInt64() == visit.Id);
    }

    [Theory]
    [InlineData("COMPLETED")]
    [InlineData("CANCELLED")]
    [InlineData("NO_SHOW")]
    public async Task TerminalVisit_IsNotListed(string terminalStatus)
    {
        if (!await DatabaseReadyAsync())
        {
            return;
        }

        var visit = await InsertVisitAsync(terminalStatus, FixedVietnamNow.AddDays(-10));

        var items = await CollectAllPendingItemsAsync(_client);
        Assert.DoesNotContain(items, i => i.GetProperty("visitId").GetInt64() == visit.Id);
    }

    [Fact]
    public async Task ThresholdIsConfigurable_ThreeDaysListsVisitThatSevenDaysHides()
    {
        if (!await DatabaseReadyAsync())
        {
            return;
        }

        var visit = await InsertVisitAsync("WAITING", FixedVietnamNow.AddDays(-5));

        var defaultItems = await CollectAllPendingItemsAsync(_client);
        Assert.DoesNotContain(defaultItems, i => i.GetProperty("visitId").GetInt64() == visit.Id);

        using var threeDayApp = BuildAppWithThreshold(3);
        using var threeDayClient = threeDayApp.CreateClient();
        using var threeDayScope = threeDayApp.Services.CreateScope();
        var threeDayItems = await CollectAllPendingItemsAsync(threeDayClient);

        var listed = Assert.Single(threeDayItems, i => i.GetProperty("visitId").GetInt64() == visit.Id);
        Assert.True(listed.GetProperty("daysPending").GetInt32() >= 5);
    }

    private WebApplicationFactory<Program> BuildAppWithThreshold(int thresholdDays)
        => _factory.WithWebHostBuilder(builder =>
        {
            builder.ConfigureAppConfiguration((_, config) =>
                config.AddInMemoryCollection(new Dictionary<string, string?>
                {
                    ["VisitReview:PendingThresholdDays"] = thresholdDays.ToString(),
                }));
            builder.ConfigureTestServices(services =>
            {
                services.RemoveAll<TimeProvider>();
                services.AddSingleton<TimeProvider>(_clock);
            });
        });

    [Fact]
    public async Task InvalidStatusFilter_Returns400()
    {
        if (!await DatabaseReadyAsync())
        {
            return;
        }

        using var request = AuthedGet("/api/v1/visits/review/pending?status=COMPLETED");
        var response = await _client.SendAsync(request);
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task PatientRole_Returns403()
    {
        if (!await DatabaseReadyAsync())
        {
            return;
        }

        var token = GenerateToken(1, "patient01@medflow.test", "PATIENT");
        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/visits/review/pending");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);

        var response = await _client.SendAsync(request);
        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }
}
