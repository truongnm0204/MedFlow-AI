using System.IdentityModel.Tokens.Jwt;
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

namespace MedFlow.IntegrationTests.Clock;

/// <summary>
/// Demo clock contract: anonymous GET snapshot, Development-only loopback PUT, business time shifted
/// while auth/JWT/audit keep real time, and background/business flows following the demo date.
/// </summary>
public sealed class DemoClockEndpointTests
{
    private const string ClockUrl = "/api/v1/system/clock";
    private const string DevClockUrl = "/api/v1/dev/clock";
    private const string DemoAt = "2030-01-15T08:30";

    private const string DefaultTestConnection =
        "Host=localhost;Port=5433;Database=medflow_test;Username=postgres;Password=medflow_dev";

    private static readonly JsonSerializerOptions WebJson = new(JsonSerializerDefaults.Web);

    [Fact]
    public async Task GetClock_Anonymous_ReportsRealTimeAndPutIs404OutsideDevelopment()
    {
        using var factory = new ClockWebAppFactory("Test", demoEnabled: true, IPAddress.Loopback);
        using var client = factory.CreateClient();

        var getResponse = await client.GetAsync(ClockUrl);
        Assert.Equal(HttpStatusCode.OK, getResponse.StatusCode);

        var clock = await getResponse.Content.ReadFromJsonAsync<ClockDto>(WebJson);
        Assert.NotNull(clock);
        Assert.False(clock!.IsDemo);
        Assert.Equal(0, clock.OffsetSeconds);
        var nowUtc = DateTimeOffset.Parse(clock.NowUtc, System.Globalization.CultureInfo.InvariantCulture);
        Assert.InRange(nowUtc, DateTimeOffset.UtcNow.AddMinutes(-2), DateTimeOffset.UtcNow.AddMinutes(2));

        using var putResponse = await client.PutAsJsonAsync(DevClockUrl, new { at = DemoAt });
        Assert.Equal(HttpStatusCode.NotFound, putResponse.StatusCode);
    }

    [Fact]
    public async Task PutClock_Returns404_WhenDemoClockDisabled()
    {
        using var factory = new ClockWebAppFactory("Development", demoEnabled: false, IPAddress.Loopback);
        using var client = factory.CreateClient();

        using var response = await client.PutAsJsonAsync(DevClockUrl, new { at = DemoAt });

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }

    [Fact]
    public async Task PutClock_Returns404_WhenRequestIsNotLoopback()
    {
        using var factory = new ClockWebAppFactory("Development", demoEnabled: true, IPAddress.Parse("198.51.100.7"));
        using var client = factory.CreateClient();

        using var response = await client.PutAsJsonAsync(DevClockUrl, new { at = DemoAt });

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
        var clockResponse = await client.GetAsync(ClockUrl);
        var clock = await clockResponse.Content.ReadFromJsonAsync<ClockDto>(WebJson);
        Assert.NotNull(clock);
        Assert.True(clock!.IsDemo);
        Assert.Equal(0, clock.OffsetSeconds);
    }

    [Fact]
    public async Task PutClock_ShiftsBusinessClock_Resets_AndAuditsRealTimestamp()
    {
        using var factory = new ClockWebAppFactory("Development", demoEnabled: true, IPAddress.Loopback);
        using var client = factory.CreateClient();

        using var setResponse = await client.PutAsJsonAsync(DevClockUrl, new { at = DemoAt });
        Assert.Equal(HttpStatusCode.OK, setResponse.StatusCode);

        var shifted = await setResponse.Content.ReadFromJsonAsync<ClockDto>(WebJson);
        Assert.NotNull(shifted);
        Assert.True(shifted!.IsDemo);
        Assert.True(shifted.OffsetSeconds > 0);
        Assert.Equal(
            new DateTimeOffset(2030, 1, 15, 1, 30, 0, TimeSpan.Zero),
            DateTimeOffset.Parse(shifted.NowUtc, System.Globalization.CultureInfo.InvariantCulture),
            TimeSpan.FromSeconds(5));

        var getClock = await client.GetFromJsonAsync<ClockDto>(ClockUrl, WebJson);
        Assert.Equal(shifted.OffsetSeconds, getClock!.OffsetSeconds);

        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<MedFlowDbContext>();
            var rows = await db.AuditLogs
                .AsNoTracking()
                .Where(a => a.Action == SystemClockControllerAuditAction)
                .OrderByDescending(a => a.Id)
                .Take(10)
                .ToListAsync();
            var row = rows.First(r => r.ChangeData is not null && r.ChangeData.Contains(DemoAt));
            Assert.True(
                (row.OccurredAt - DateTime.UtcNow).Duration() < TimeSpan.FromMinutes(2),
                $"Audit timestamp must be real time, got {row.OccurredAt:O}.");
        }

        using var resetResponse = await client.PutAsJsonAsync(DevClockUrl, new { reset = true });
        Assert.Equal(HttpStatusCode.OK, resetResponse.StatusCode);
        var reset = await resetResponse.Content.ReadFromJsonAsync<ClockDto>(WebJson);
        Assert.NotNull(reset);
        Assert.Equal(0, reset!.OffsetSeconds);
        Assert.InRange(
            DateTimeOffset.Parse(reset.NowUtc, System.Globalization.CultureInfo.InvariantCulture),
            DateTimeOffset.UtcNow.AddMinutes(-2),
            DateTimeOffset.UtcNow.AddMinutes(2));
    }

    [Fact]
    public async Task PutClock_StartAtConfig_AppliesOffsetAtStartup()
    {
        using var factory = new ClockWebAppFactory(
            "Development", demoEnabled: true, IPAddress.Loopback, startAt: "2030-02-01T09:00");
        using var client = factory.CreateClient();

        var clock = await client.GetFromJsonAsync<ClockDto>(ClockUrl, WebJson);

        Assert.NotNull(clock);
        Assert.True(clock!.IsDemo);
        Assert.Equal(
            new DateTimeOffset(2030, 2, 1, 2, 0, 0, TimeSpan.Zero),
            DateTimeOffset.Parse(clock.NowUtc, System.Globalization.CultureInfo.InvariantCulture),
            TimeSpan.FromSeconds(5));
    }

    [Fact]
    public async Task DemoShift_MovesBusinessDateAndQuickSlots_ButJwtKeepsRealExpiry()
    {
        using var factory = new ClockWebAppFactory("Development", demoEnabled: true, IPAddress.Loopback);
        using var client = factory.CreateClient();

        using var setResponse = await client.PutAsJsonAsync(DevClockUrl, new { at = DemoAt });
        Assert.Equal(HttpStatusCode.OK, setResponse.StatusCode);

        var demoLocal = new DateTime(2030, 1, 15, 8, 30, 0, DateTimeKind.Unspecified);
        using (var scope = factory.Services.CreateScope())
        {
            var businessClock = scope.ServiceProvider.GetRequiredService<TimeProvider>();
            Assert.IsType<DemoTimeProvider>(businessClock);
            Assert.True(Math.Abs((HospitalClock.GetNow(businessClock) - demoLocal).TotalSeconds) < 2);
        }

        var slot = new ExaminationSlot
        {
            ServiceId = 1,
            DoctorId = 1,
            RoomId = 1,
            StartsAt = new DateTime(2030, 1, 16, 0, 3, 0, DateTimeKind.Unspecified),
            EndsAt = new DateTime(2030, 1, 16, 0, 33, 0, DateTimeKind.Unspecified),
            Capacity = 2,
            Status = "OPEN",
        };

        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<MedFlowDbContext>();
            db.ExaminationSlots.Add(slot);
            await db.SaveChangesAsync();
        }

        try
        {
            string token;
            using (var scope = factory.Services.CreateScope())
            {
                var jwt = scope.ServiceProvider.GetRequiredService<IJwtTokenService>();
                var realNowUtc = DateTime.UtcNow;
                token = jwt.GenerateAccessToken(
                    new User { Id = 1, Email = "patient@medflow.test" }, ["PATIENT"]).AccessToken;

                var parsed = new JwtSecurityTokenHandler().ReadJwtToken(token);
                var minutesFromRealNow = (parsed.ValidTo - realNowUtc).TotalMinutes;
                Assert.InRange(minutesFromRealNow, 58, 62);
            }

            using var request = new HttpRequestMessage(HttpMethod.Post, "/api/v1/appointments/quick-slots")
            {
                Content = JsonContent.Create(new { specialtyId = "1", doctorId = "1", dateOption = "tomorrow" }),
            };
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);

            using var response = await client.SendAsync(request);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);

            using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
            Assert.Contains(
                json.RootElement.EnumerateArray(),
                item => item.GetProperty("id").GetString() == slot.Id.ToString());
        }
        finally
        {
            using var scope = factory.Services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<MedFlowDbContext>();
            await db.Appointments.Where(a => a.SlotId == slot.Id).ExecuteDeleteAsync();
            await db.ExaminationSlots.Where(s => s.Id == slot.Id).ExecuteDeleteAsync();
        }
    }

    // Mirrors SystemClockController.DemoClockChangedAuditAction without referencing the API project
    // from the test assembly (action string is the stable contract for operators).
    private const string SystemClockControllerAuditAction = "DEMO_CLOCK_CHANGED";

    private sealed record ClockDto(string NowUtc, long OffsetSeconds, bool IsDemo);

    private sealed class ClockWebAppFactory : WebApplicationFactory<Program>
    {
        private readonly string _environment;
        private readonly bool _demoEnabled;
        private readonly IPAddress? _remoteIp;
        private readonly string? _startAt;

        public FakeEmailSender EmailSender { get; } = new();

        public ClockWebAppFactory(string environment, bool demoEnabled, IPAddress? remoteIp, string? startAt = null)
        {
            _environment = environment;
            _demoEnabled = demoEnabled;
            _remoteIp = remoteIp;
            _startAt = startAt;

            if (string.IsNullOrEmpty(Environment.GetEnvironmentVariable("ConnectionStrings__DefaultConnection")))
            {
                var connection = Environment.GetEnvironmentVariable("MEDFLOW_TEST_DB") ?? DefaultTestConnection;
                Environment.SetEnvironmentVariable("ConnectionStrings__DefaultConnection", connection);
            }
        }

        protected override void ConfigureWebHost(IWebHostBuilder builder)
        {
            builder.UseEnvironment(_environment);

            builder.ConfigureAppConfiguration((_, config) =>
            {
                var settings = new Dictionary<string, string?>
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
                    ["DemoClock:Enabled"] = _demoEnabled ? "true" : "false",
                };

                if (_startAt is not null)
                {
                    settings["DemoClock:StartAt"] = _startAt;
                }

                config.AddInMemoryCollection(settings);
            });

            builder.ConfigureTestServices(services =>
            {
                services.RemoveAll<IEmailSender>();
                services.AddSingleton(EmailSender);
                services.AddSingleton<IEmailSender>(EmailSender);

                if (_remoteIp is not null)
                {
                    services.Insert(0, ServiceDescriptor.Singleton<IStartupFilter>(new RemoteIpStartupFilter(_remoteIp)));
                }
            });
        }

        private sealed class RemoteIpStartupFilter(IPAddress ip) : IStartupFilter
        {
            public Action<Microsoft.AspNetCore.Builder.IApplicationBuilder> Configure(
                Action<Microsoft.AspNetCore.Builder.IApplicationBuilder> next)
                => app =>
                {
                    app.Use(nextMiddleware => ctx =>
                    {
                        ctx.Connection.RemoteIpAddress = ip;
                        return nextMiddleware(ctx);
                    });
                    next(app);
                };
        }
    }
}
