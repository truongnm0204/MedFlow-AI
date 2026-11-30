using System.Security.Claims;
using MedFlow.Application.DTOs.Scan;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;

namespace MedFlow.API.Controllers;

/// <summary>
/// Quét mã phiếu (RS/AP/VS/DO). Lớp 1 authz là role; lớp 2 (role theo từng loại phiếu,
/// permission khi có + cùng bệnh viện) nằm trong <see cref="IScanResolveService"/>.
/// DOCTOR chỉ hợp lệ cho mã VS — service chặn các loại còn lại nên vẫn giữ least privilege.
/// </summary>
[ApiController]
[Authorize(Roles = $"{RoleNames.Reception},{RoleNames.DiagnosticStaff},{RoleNames.Doctor}")]
public sealed class ScanController : ControllerBase
{
    private readonly IScanResolveService _service;

    public ScanController(IScanResolveService service)
    {
        _service = service;
    }

    /// <summary>GET /api/v1/scan/resolve?code=RS-XXXXXXXXXX — Resolve mã quét.</summary>
    [HttpGet("/api/v1/scan/resolve")]
    [EnableRateLimiting("scan-resolve")]
    [ProducesResponseType<ScanResolveResponseDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status429TooManyRequests)]
    public async Task<ActionResult<ScanResolveResponseDto>> Resolve(
        [FromQuery] string? code,
        CancellationToken ct)
        => Ok(await _service.ResolveAsync(GetUserId(), code, GetIp(), ct));

    private long GetUserId()
    {
        var sub = User.FindFirstValue(ClaimTypes.NameIdentifier)
            ?? User.FindFirstValue("sub");

        if (string.IsNullOrWhiteSpace(sub) || !long.TryParse(sub, out var userId))
        {
            throw new UnauthorizedAccessException("Token không hợp lệ");
        }

        return userId;
    }

    private string? GetIp() =>
        HttpContext.Request.Headers["X-Forwarded-For"].FirstOrDefault()?.Split(',')[0].Trim()
        ?? HttpContext.Connection.RemoteIpAddress?.ToString();
}
