using MedFlow.Application.Interfaces.Services;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace MedFlow.IntegrationTests.Auth;

/// <summary>
/// WebApplicationFactory trỏ sang DB <c>medflow_test</c> + FakeEmailSender.
/// Rate limiter không bị tắt — các test login/refresh nằm dưới ngưỡng 5/min.
/// Connection string lấy từ env var <c>ConnectionStrings__DefaultConnection</c>;
/// nếu chưa set thì fallback về local dev postgres (medflow_test, không chứa credential thật).
/// </summary>
public sealed class TestWebAppFactory : WebApplicationFactory<Program>
{
    // Docker medflow-postgres trên :5433 — chỉ dùng cho DB test, không phải credential thật.
    // Override bằng env var MEDFLOW_TEST_DB khi cần (CI, password khác).
    private const string DefaultTestConnection =
        "Host=localhost;Port=5433;Database=medflow_test;Username=postgres;Password=medflow_dev";

    public FakeEmailSender EmailSender { get; } = new();

    /// <summary>Per-test-process root for diagnostic result attachments; cleaned by their tests.</summary>
    public static readonly string DiagnosticResultStorageRoot =
        Path.Combine(Path.GetTempPath(), $"medflow-it-diagnostic-results-{Environment.ProcessId}");

    private TimeProvider? _businessClock;

    /// <summary>
    /// Pins the unkeyed business <see cref="TimeProvider"/> for this factory. Must be called before
    /// the first client/scope is created (the host is built lazily), e.g. from a test-class
    /// constructor that needs deterministic reception working hours.
    /// </summary>
    public TestWebAppFactory UseBusinessClock(TimeProvider clock)
    {
        _businessClock = clock;
        return this;
    }

    public TestWebAppFactory()
    {
        // Program.cs đọc config khi host build — env var là cách duy nhất chắc chắn
        // override được (AddInMemoryCollection chạy sau khi Program.cs đã đọc config).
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
                ["Storage:DiagnosticResults"] = DiagnosticResultStorageRoot,
            }));

        builder.ConfigureTestServices(services =>
        {
            services.RemoveAll<IEmailSender>();
            services.AddSingleton(EmailSender);
            services.AddSingleton<IEmailSender>(EmailSender);

            if (_businessClock is not null)
            {
                services.RemoveAll<TimeProvider>();
                services.AddSingleton<TimeProvider>(_businessClock);
            }
        });
    }
}
