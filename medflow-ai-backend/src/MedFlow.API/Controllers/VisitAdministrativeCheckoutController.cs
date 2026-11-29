using System.Security.Claims;
using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.ModelBinding;

namespace MedFlow.API.Controllers;

/// <summary>
/// Administrative check-out (#876). Separate from the clinical lifecycle: clinical Finalize is never
/// blocked. Check-out is blocked while debt remains unless that debt sits in an OPEN payment exception.
/// </summary>
[ApiController]
[Authorize(Roles = $"{RoleNames.Reception},{RoleNames.HospitalAdmin},{RoleNames.SystemAdmin}")]
public sealed class VisitAdministrativeCheckoutController : ControllerBase
{
    private readonly IAdministrativeCheckoutService _service;

    public VisitAdministrativeCheckoutController(IAdministrativeCheckoutService service)
    {
        _service = service;
    }

    /// <summary>GET /api/v1/reception/visits/{idOrCode}/check-out — Xem trạng thái và công nợ trước check-out.</summary>
    [HttpGet("/api/v1/reception/visits/{idOrCode}/check-out")]
    [HttpGet("/api/v1/visits/{idOrCode}/check-out")]
    [ProducesResponseType<AdministrativeCheckoutStatusDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<AdministrativeCheckoutStatusDto>> GetStatus(
        [FromRoute] string idOrCode,
        CancellationToken ct)
        => Ok(await _service.GetStatusAsync(GetUserId(), idOrCode, ct));

    /// <summary>
    /// POST /api/v1/reception/visits/{idOrCode}/check-out — Check-out hành chính (chặn khi còn nợ,
    /// trừ khoản nợ đã chuyển sang ngoại lệ thanh toán OPEN). Không chặn clinical Finalize.
    /// </summary>
    [HttpPost("/api/v1/reception/visits/{idOrCode}/check-out")]
    [HttpPost("/api/v1/visits/{idOrCode}/check-out")]
    [ProducesResponseType<AdministrativeCheckoutStatusDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<AdministrativeCheckoutStatusDto>> Checkout(
        [FromRoute] string idOrCode,
        [FromBody(EmptyBodyBehavior = EmptyBodyBehavior.Allow)] AdministrativeCheckoutRequestDto? request,
        CancellationToken ct)
        => Ok(await _service.CheckoutAsync(GetUserId(), idOrCode, request, GetIp(), ct));

    private long GetUserId()
    {
        var sub = User.FindFirstValue(ClaimTypes.NameIdentifier) ?? User.FindFirstValue("sub");
        if (string.IsNullOrWhiteSpace(sub) || !long.TryParse(sub, out var userId) || userId <= 0)
            throw new UnauthorizedAccessException("Token không hợp lệ");

        return userId;
    }

    private string? GetIp() =>
        HttpContext.Request.Headers["X-Forwarded-For"].FirstOrDefault()?.Split(',')[0].Trim()
        ?? HttpContext.Connection.RemoteIpAddress?.ToString();
}
