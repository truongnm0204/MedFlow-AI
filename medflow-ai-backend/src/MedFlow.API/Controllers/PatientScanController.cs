using System.Security.Claims;
using MedFlow.Application.DTOs.Scan;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;

namespace MedFlow.API.Controllers;

/// <summary>
/// GET /api/v1/patient/scan/{code} — bệnh nhân tự quét phiếu của mình trên trang <c>/s/{code}</c>.
/// Endpoint riêng cho PATIENT, không dùng chung <c>/scan/resolve</c> của staff.
/// Ownership (chủ hồ sơ hoặc người thân VERIFIED) nằm trong <see cref="IPatientScanResolveService"/>;
/// không thuộc sở hữu trả 404 cùng message với mã không tồn tại.
/// </summary>
[ApiController]
[Authorize(Roles = RoleNames.Patient)]
public sealed class PatientScanController : ControllerBase
{
    private readonly IPatientScanResolveService _service;

    public PatientScanController(IPatientScanResolveService service)
    {
        _service = service;
    }

    /// <summary>GET /api/v1/patient/scan/RS-XXXXXXXXXX — Resolve mã quét cho bệnh nhân.</summary>
    [HttpGet("/api/v1/patient/scan/{code}")]
    [EnableRateLimiting("scan-resolve")]
    [ProducesResponseType<PatientScanResolveResponseDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status429TooManyRequests)]
    public async Task<ActionResult<PatientScanResolveResponseDto>> Resolve(
        [FromRoute] string? code,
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
