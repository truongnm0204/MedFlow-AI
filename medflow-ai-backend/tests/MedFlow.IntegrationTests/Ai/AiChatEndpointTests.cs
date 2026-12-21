using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using MedFlow.Domain.Entities;
using MedFlow.IntegrationTests.Auth;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace MedFlow.IntegrationTests.Ai;

/// <summary>
/// Endpoint integration test cho POST /api/v1/ai/chat với ai-service GIẢ chạy trên HttpListener
/// loopback (port ephemeral) — kiểm chứng end-to-end: auth patient → typed HttpClient qua DI →
/// upstream contract → enrich doctor cards từ DB thật (medflow_test) → JSON camelCase đúng hợp
/// đồng với FE. Không đụng demo DB; mọi dữ liệu test insert vào medflow_test và dọn sau test.
/// </summary>
public sealed class AiChatEndpointTests : IClassFixture<AiChatEndpointTests.AiChatWebAppFactory>, IDisposable
{
    /// <summary>ai-service giả: trả JSON cố định cho mọi POST /chat, ghi lại body request cuối.</summary>
    public sealed class FakeAiServiceServer : IDisposable
    {
        private readonly HttpListener _listener;
        private readonly CancellationTokenSource _cts = new();
        private readonly Task _loop;

        public int Port { get; }
        public string? LastRequestBody { get; private set; }

        public string ResponseJson { get; set; } = """
            {
              "answer": "Bạn nên khám khoa Tiêu hóa.",
              "answer_source": "llm",
              "sources": ["department:GI"],
              "analysis": {
                "safety": { "urgent_warning": false, "requires_clarification": false },
                "ml": { "predictions": [] }
              }
            }
            """;

        public FakeAiServiceServer()
        {
            // TcpListener port 0 lấy port rảnh rồi nhả ra cho HttpListener — race nhỏ nhưng đủ
            // an toàn cho test loopback; retry một lần nếu xung đột.
            Port = FindFreePort();
            _listener = new HttpListener();
            _listener.Prefixes.Add($"http://127.0.0.1:{Port}/");
            _listener.Start();
            _loop = Task.Run(LoopAsync);
        }

        private static int FindFreePort()
        {
            var probe = new System.Net.Sockets.TcpListener(IPAddress.Loopback, 0);
            probe.Start();
            var port = ((IPEndPoint)probe.LocalEndpoint).Port;
            probe.Stop();
            return port;
        }

        private async Task LoopAsync()
        {
            while (!_cts.IsCancellationRequested)
            {
                HttpListenerContext context;
                try
                {
                    context = await _listener.GetContextAsync().WaitAsync(_cts.Token);
                }
                catch (OperationCanceledException)
                {
                    break;
                }
                catch (HttpListenerException)
                {
                    break;
                }

                try
                {
                    using var reader = new StreamReader(context.Request.InputStream, Encoding.UTF8);
                    LastRequestBody = await reader.ReadToEndAsync(_cts.Token);

                    var bytes = Encoding.UTF8.GetBytes(ResponseJson);
                    context.Response.StatusCode = 200;
                    context.Response.ContentType = "application/json";
                    context.Response.ContentLength64 = bytes.Length;
                    await context.Response.OutputStream.WriteAsync(bytes, _cts.Token);
                    context.Response.Close();
                }
                catch (Exception)
                {
                    // Test double — nuốt lỗi từng request để vòng lặp sống tiếp.
                    try { context.Response.Abort(); } catch { /* ignore */ }
                }
            }
        }

        public void Dispose()
        {
            _cts.Cancel();
            try { _listener.Stop(); } catch { /* ignore */ }
            try { _loop.Wait(TimeSpan.FromSeconds(2)); } catch { /* ignore */ }
            _cts.Dispose();
        }
    }

    /// <summary>
    /// Factory riêng (TestWebAppFactory là sealed): cùng pattern trỏ medflow_test + env Test,
    /// thêm override <c>AiService:BaseUrl</c> sang fake ai-service loopback.
    /// </summary>
    public sealed class AiChatWebAppFactory : WebApplicationFactory<Program>
    {
        private const string DefaultTestConnection =
            "Host=localhost;Port=5433;Database=medflow_test;Username=postgres;Password=medflow_dev";

        private readonly FakeAiServiceServer _aiServer = new();

        public FakeAiServiceServer AiServer => _aiServer;

        public AiChatWebAppFactory()
        {
            if (string.IsNullOrEmpty(Environment.GetEnvironmentVariable("ConnectionStrings__DefaultConnection")))
            {
                var conn = Environment.GetEnvironmentVariable("MEDFLOW_TEST_DB") ?? DefaultTestConnection;
                Environment.SetEnvironmentVariable("ConnectionStrings__DefaultConnection", conn);
            }
        }

        protected override void ConfigureWebHost(IWebHostBuilder builder)
        {
            builder.UseEnvironment("Test");

            builder.ConfigureAppConfiguration((_, config) =>
                config.AddInMemoryCollection(new Dictionary<string, string?>
                {
                    ["Jwt:Secret"] = "IntegrationTest_JwtSecret_AtLeast32Chars_2026",
                    ["Jwt:Issuer"] = "MedFlow",
                    ["Jwt:Audience"] = "MedFlow",
                    ["Jwt:AccessTokenExpiryMinutes"] = "60",
                    ["Jwt:RefreshTokenExpiryDays"] = "7",
                    ["Auth:OtpSecret"] = "IntegrationTest_OtpHmacSecret_2026",
                    ["Smtp:Host"] = "localhost",
                    ["Identity:HashKey"] = "IntegrationTest_IdentityHash_Key_2026",
                    ["Identity:Mode"] = "dual",
                    ["ScheduleJobs:Enabled"] = "false",
                    ["AiService:BaseUrl"] = $"http://127.0.0.1:{_aiServer.Port}/",
                    ["AiService:TimeoutSeconds"] = "10",
                }));

            builder.ConfigureTestServices(services =>
            {
                services.RemoveAll<MedFlow.Application.Interfaces.Services.IEmailSender>();
                services.AddSingleton<MedFlow.Application.Interfaces.Services.IEmailSender>(new FakeEmailSender());
            });
        }

        protected override void Dispose(bool disposing)
        {
            base.Dispose(disposing);
            if (disposing)
                _aiServer.Dispose();
        }
    }

    private readonly AiChatWebAppFactory _factory;
    private readonly HttpClient _client;
    private readonly IServiceScope _scope;

    public AiChatEndpointTests(AiChatWebAppFactory factory)
    {
        _factory = factory;
        _client = factory.CreateClient();
        _scope = factory.Services.CreateScope();
    }

    private MedFlow.Infrastructure.Persistence.MedFlowDbContext Db
        => _scope.ServiceProvider.GetRequiredService<MedFlow.Infrastructure.Persistence.MedFlowDbContext>();

    public void Dispose()
    {
        _client.Dispose();
        _scope.Dispose();
        GC.SuppressFinalize(this);
    }

    private static readonly JsonSerializerOptions WebJson = new(JsonSerializerDefaults.Web);

    // Payload mặc định (non-urgent, gợi ý khoa GI). Mỗi test PHẢI set lại vì fake server là
    // shared fixture state — test urgent đổi payload xong không trả lại.
    private const string NonUrgentGiPayload = """
        {
          "answer": "Bạn nên khám khoa Tiêu hóa.",
          "answer_source": "llm",
          "sources": ["department:GI"],
          "analysis": {
            "safety": { "urgent_warning": false, "requires_clarification": false },
            "ml": { "predictions": [] }
          }
        }
        """;

    [Fact]
    public async Task Chat_PatientAskingSymptom_ReturnsDoctorCardsWithAgreedContract()
    {
        _factory.AiServer.ResponseJson = NonUrgentGiPayload;

        // Insert ca tối bookable cho DOC-001 (khoa GI trong medflow_test) — now + 4h để thỏa
        // lead-time 2h bất kể giờ chạy test thật. Dọn cả slot lẫn appointment sau test.
        var vnNow = DateTime.SpecifyKind(DateTime.UtcNow.AddHours(7), DateTimeKind.Unspecified);
        var slotStart = vnNow.Date.AddHours(20); // 20:00 tối nay giờ VN — chắc chắn quá lead-time.
        if (slotStart <= vnNow.AddHours(2))
            slotStart = slotStart.AddDays(1);

        var slot = new ExaminationSlot
        {
            ServiceId = 1, // EX-GI-01 trong medflow_test seed.
            DoctorId = 1,  // DOC-001.
            RoomId = 1,
            StartsAt = slotStart,
            EndsAt = slotStart.AddMinutes(30),
            Capacity = 3,
            Status = "OPEN",
        };
        Db.ExaminationSlots.Add(slot);
        await Db.SaveChangesAsync();

        try
        {
            var tokens = await LoginPatientAsync();
            using var request = new HttpRequestMessage(HttpMethod.Post, "/api/v1/ai/chat");
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens);
            request.Content = JsonContent.Create(new { message = "tôi đau bụng thượng vị nên khám khoa nào" });

            var response = await _client.SendAsync(request);

            Assert.Equal(HttpStatusCode.OK, response.StatusCode);

            var json = await response.Content.ReadAsStringAsync();
            using var doc = JsonDocument.Parse(json);
            var root = doc.RootElement;

            Assert.True(root.TryGetProperty("doctors", out var doctors), $"response thiếu doctors[]: {json}");
            Assert.Equal(JsonValueKind.Array, doctors.ValueKind);
            Assert.True(doctors.GetArrayLength() >= 1, "doctors[] phải có ít nhất 1 thẻ");

            var first = doctors[0];
            Assert.Equal(JsonValueKind.String, first.GetProperty("doctorId").ValueKind);
            Assert.Equal(JsonValueKind.String, first.GetProperty("doctorCode").ValueKind);
            Assert.Equal(JsonValueKind.String, first.GetProperty("fullName").ValueKind);
            Assert.Equal(JsonValueKind.String, first.GetProperty("departmentName").ValueKind);
            Assert.Equal(JsonValueKind.String, first.GetProperty("serviceId").ValueKind);

            var shifts = first.GetProperty("nextShifts");
            Assert.True(shifts.GetArrayLength() >= 1, "nextShifts phải có ít nhất 1 ca");
            var shift = shifts[0];
            Assert.Equal(JsonValueKind.String, shift.GetProperty("date").ValueKind);
            Assert.Equal(JsonValueKind.String, shift.GetProperty("shiftId").ValueKind);
            Assert.Equal(JsonValueKind.String, shift.GetProperty("label").ValueKind);
            Assert.Equal(JsonValueKind.Number, shift.GetProperty("remaining").ValueKind);

            // shiftId phải parse được thành long (examination_slots PK) — đúng shape SlotOrShiftId.
            Assert.True(long.TryParse(shift.GetProperty("shiftId").GetString(), out var shiftPk) && shiftPk > 0);

            // Phần dữ kiện template trong answer (không phụ thuộc LLM) — khi có doctors[] thì
            // answer là template cố định, không chứa văn bản LLM gốc.
            var answer = root.GetProperty("answer").GetString() ?? string.Empty;
            Assert.Contains("Dưới đây là các bác sĩ và ca khám còn chỗ:", answer);
            Assert.DoesNotContain("không có thông tin", answer);

            // Upstream đã được gọi đúng contract snake_case {"text": ...}.
            Assert.NotNull(_factory.AiServer.LastRequestBody);
            using var upstreamDoc = JsonDocument.Parse(_factory.AiServer.LastRequestBody!);
            Assert.True(upstreamDoc.RootElement.TryGetProperty("text", out _));
        }
        finally
        {
            // Dọn slot test — appointments không có vì chat không bao giờ tạo lịch.
            Db.ExaminationSlots.Remove(slot);
            await Db.SaveChangesAsync();
        }
    }

    [Fact]
    public async Task Chat_Anonymous_Returns401()
    {
        var response = await _client.PostAsJsonAsync("/api/v1/ai/chat", new { message = "xin chào" });

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task Chat_UrgentQuestion_ReturnsSafetyAndNoDoctors()
    {
        _factory.AiServer.ResponseJson = """
            {
              "answer": "Triệu chứng có thể nguy hiểm. Hãy gọi 115 hoặc tới cấp cứu ngay.",
              "answer_source": "llm",
              "sources": ["department:CARD"],
              "analysis": {
                "safety": { "urgent_warning": true, "requires_clarification": false },
                "ml": { "predictions": [] }
              }
            }
            """;

        var tokens = await LoginPatientAsync();
        using var request = new HttpRequestMessage(HttpMethod.Post, "/api/v1/ai/chat");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens);
        request.Content = JsonContent.Create(new { message = "tôi đau ngực dữ dội khó thở" });

        var response = await _client.SendAsync(request);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        Assert.Equal("safety", doc.RootElement.GetProperty("answerSource").GetString());
        Assert.True(doc.RootElement.GetProperty("isUrgent").GetBoolean());
        // Không có thẻ bác sĩ khi urgent — trường doctors phải null hoặc vắng mặt.
        if (doc.RootElement.TryGetProperty("doctors", out var doctors) && doctors.ValueKind == JsonValueKind.Array)
        {
            Assert.Equal(0, doctors.GetArrayLength());
        }
    }

    /// <summary>Login bằng patient seed sẵn của medflow_test (Demo@12345 theo convention repo).</summary>
    private async Task<string> LoginPatientAsync()
    {
        var response = await _client.PostAsJsonAsync("/api/v1/auth/login", new
        {
            email = "patient01@medflow.test",
            password = "Demo@12345",
        });
        response.EnsureSuccessStatusCode();

        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        return doc.RootElement.GetProperty("accessToken").GetString()!;
    }
}
