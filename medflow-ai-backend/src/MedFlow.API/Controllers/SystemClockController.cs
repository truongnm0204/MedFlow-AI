using System.Globalization;
using System.Net;
using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.System;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Configuration;

namespace MedFlow.API.Controllers;

/// <summary>
/// Business clock contract for FE offset calculation plus the Development-only demo clock switch.
/// The business <see cref="TimeProvider"/> is the unkeyed registration, so when DemoClock is active
/// this endpoint reports the shifted time; auth/audit keep real time via the keyed system provider.
/// </summary>
[ApiController]
public sealed class SystemClockController : ControllerBase
{
    public const string DemoClockChangedAuditAction = "DEMO_CLOCK_CHANGED";
    private const string UtcResponseFormat = "yyyy-MM-dd'T'HH:mm:ss'Z'";
    private const string InvalidAtMessage = "Tham số at phải theo định dạng yyyy-MM-ddTHH:mm (giờ Việt Nam).";

    private readonly TimeProvider _timeProvider;
    private readonly IHostEnvironment _environment;
    private readonly IConfiguration _configuration;
    private readonly IAuditLogger _auditLogger;
    private readonly IApplicationDbContext _db;

    public SystemClockController(
        TimeProvider timeProvider,
        IHostEnvironment environment,
        IConfiguration configuration,
        IAuditLogger auditLogger,
        IApplicationDbContext db)
    {
        _timeProvider = timeProvider;
        _environment = environment;
        _configuration = configuration;
        _auditLogger = auditLogger;
        _db = db;
    }

    /// <summary>GET /api/v1/system/clock — giờ nghiệp vụ hiện tại + offset demo (anonymous).</summary>
    [HttpGet("/api/v1/system/clock")]
    [AllowAnonymous]
    [ProducesResponseType<SystemClockResponse>(StatusCodes.Status200OK)]
    public ActionResult<SystemClockResponse> Get() => Ok(BuildResponse(_timeProvider));

    /// <summary>
    /// PUT /api/v1/dev/clock — dời giờ nghiệp vụ. Chỉ tồn tại ở Development + <c>DemoClock:Enabled=true</c>
    /// và chỉ chấp nhận loopback; mọi trường hợp khác trả 404.
    /// </summary>
    [HttpPut("/api/v1/dev/clock")]
    [AllowAnonymous]
    [ProducesResponseType<SystemClockResponse>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<SystemClockResponse>> Change(
        [FromBody] DemoClockChangeRequest request, CancellationToken ct)
    {
        if (!_environment.IsDevelopment()
            || !_configuration.GetValue<bool>("DemoClock:Enabled")
            || _timeProvider is not DemoTimeProvider demo
            || !IsLoopback(HttpContext.Connection.RemoteIpAddress))
        {
            return NotFound();
        }

        if (request.Reset == true)
        {
            demo.Reset();
        }
        else if (!string.IsNullOrWhiteSpace(request.At))
        {
            if (!DateTime.TryParseExact(
                    request.At.Trim(),
                    DemoTimeProvider.VietnamLocalDateTimeFormat,
                    CultureInfo.InvariantCulture,
                    DateTimeStyles.None,
                    out var hospitalLocalTime))
            {
                return BadRequest(new ProblemDetails { Status = 400, Title = "Lỗi xác thực", Detail = InvalidAtMessage });
            }

            demo.SetVietnamLocalTime(hospitalLocalTime);
        }
        else
        {
            return BadRequest(new ProblemDetails
            {
                Status = 400,
                Title = "Lỗi xác thực",
                Detail = "Cần truyền at (yyyy-MM-ddTHH:mm) hoặc reset=true.",
            });
        }

        _auditLogger.Add(
            actorUserId: null,
            action: DemoClockChangedAuditAction,
            entityType: "SystemClock",
            entityId: null,
            changeData: new
            {
                at = request.At,
                reset = request.Reset == true,
                offsetSeconds = (long)Math.Round(demo.Offset.TotalSeconds, MidpointRounding.AwayFromZero),
            },
            ipAddress: HttpContext.Connection.RemoteIpAddress?.ToString());
        await _db.SaveChangesAsync(ct);

        return Ok(BuildResponse(demo));
    }

    private static SystemClockResponse BuildResponse(TimeProvider timeProvider)
    {
        var demo = timeProvider as DemoTimeProvider;
        var offset = demo?.Offset ?? TimeSpan.Zero;
        return new SystemClockResponse(
            timeProvider.GetUtcNow().UtcDateTime.ToString(UtcResponseFormat, CultureInfo.InvariantCulture),
            (long)Math.Round(offset.TotalSeconds, MidpointRounding.AwayFromZero),
            demo is not null);
    }

    private static bool IsLoopback(IPAddress? remoteIp)
        => remoteIp is not null && IPAddress.IsLoopback(remoteIp);
}
