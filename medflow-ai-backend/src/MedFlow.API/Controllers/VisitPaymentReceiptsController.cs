using System.Security.Claims;
using MedFlow.Application.DTOs.Payments;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace MedFlow.API.Controllers;

/// <summary>
/// Payment receipt view/print (#875). Receipts are generated from the immutable payment +
/// allocation ledger; view/print actions are audited.
/// </summary>
[ApiController]
[Authorize(Roles = $"{RoleNames.Patient},{RoleNames.Doctor},{RoleNames.Reception},{RoleNames.HospitalAdmin},{RoleNames.SystemAdmin}")]
public sealed class VisitPaymentReceiptsController : ControllerBase
{
    private readonly IPaymentReceiptService _service;

    public VisitPaymentReceiptsController(IPaymentReceiptService service)
    {
        _service = service;
    }

    /// <summary>GET /api/v1/visits/{idOrCode}/payments/{paymentIdOrCode}/receipt — Xem biên nhận thanh toán.</summary>
    [HttpGet("/api/v1/visits/{idOrCode}/payments/{paymentIdOrCode}/receipt")]
    [HttpGet("/api/v1/reception/visits/{idOrCode}/payments/{paymentIdOrCode}/receipt")]
    [HttpGet("/api/v1/patients/visits/{idOrCode}/payments/{paymentIdOrCode}/receipt")]
    [ProducesResponseType<PaymentReceiptDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<PaymentReceiptDto>> Get(
        [FromRoute] string idOrCode,
        [FromRoute] string paymentIdOrCode,
        CancellationToken ct)
        => Ok(await _service.GetReceiptAsync(GetUserId(), idOrCode, paymentIdOrCode, GetIp(), ct));

    /// <summary>POST /api/v1/visits/{idOrCode}/payments/{paymentIdOrCode}/receipt/print — Ghi nhận in biên nhận (audit).</summary>
    [HttpPost("/api/v1/visits/{idOrCode}/payments/{paymentIdOrCode}/receipt/print")]
    [HttpPost("/api/v1/reception/visits/{idOrCode}/payments/{paymentIdOrCode}/receipt/print")]
    [HttpPost("/api/v1/patients/visits/{idOrCode}/payments/{paymentIdOrCode}/receipt/print")]
    [ProducesResponseType<PaymentReceiptDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<PaymentReceiptDto>> Print(
        [FromRoute] string idOrCode,
        [FromRoute] string paymentIdOrCode,
        CancellationToken ct)
        => Ok(await _service.PrintReceiptAsync(GetUserId(), idOrCode, paymentIdOrCode, GetIp(), ct));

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
