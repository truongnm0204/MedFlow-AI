using System.Security.Claims;
using MedFlow.Application.DTOs.Payments;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.ModelBinding;

namespace MedFlow.API.Controllers;

/// <summary>
/// Payment exception handling (#872). Owner D5: Hospital Admin resolves financial exceptions and
/// records manual refund evidence; the original gateway/payment rows are never deleted.
/// Owner #876: RECEPTION may create (move debt into) an exception during check-out, but cannot
/// list/view/resolve — those remain Hospital Admin / System Admin.
/// </summary>
[ApiController]
[Route("api/v1/admin/payment-exceptions")]
public sealed class AdminPaymentExceptionsController : ControllerBase
{
    private readonly IPaymentExceptionService _service;

    public AdminPaymentExceptionsController(IPaymentExceptionService service)
    {
        _service = service;
    }

    /// <summary>GET /api/v1/admin/payment-exceptions — Danh sách ngoại lệ thanh toán theo cơ sở (mặc định OPEN).</summary>
    [HttpGet]
    [Authorize(Roles = $"{RoleNames.HospitalAdmin},{RoleNames.SystemAdmin}")]
    [ProducesResponseType<PaymentExceptionListResponseDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    public async Task<ActionResult<PaymentExceptionListResponseDto>> List(
        [FromQuery] string? status,
        [FromQuery] long? visitId,
        [FromQuery] int? page,
        [FromQuery] int? pageSize,
        CancellationToken ct)
        => Ok(await _service.ListAsync(GetUserId(), status, visitId, page, pageSize, ct));

    /// <summary>GET /api/v1/admin/payment-exceptions/{idOrCode} — Chi tiết ngoại lệ kèm chứng từ xử lý.</summary>
    [HttpGet("{idOrCode}")]
    [Authorize(Roles = $"{RoleNames.HospitalAdmin},{RoleNames.SystemAdmin}")]
    [ProducesResponseType<PaymentExceptionDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<PaymentExceptionDto>> Get(
        [FromRoute] string idOrCode,
        CancellationToken ct)
        => Ok(await _service.GetAsync(GetUserId(), idOrCode, ct));

    /// <summary>
    /// POST /api/v1/admin/payment-exceptions — Chuyển khoản phí chưa thanh toán sang quy trình ngoại lệ (#876 linkage).
    /// </summary>
    [HttpPost]
    [Authorize(Roles = $"{RoleNames.Reception},{RoleNames.HospitalAdmin},{RoleNames.SystemAdmin}")]
    [ProducesResponseType<PaymentExceptionDto>(StatusCodes.Status201Created)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<PaymentExceptionDto>> CreateFromCharge(
        [FromBody(EmptyBodyBehavior = EmptyBodyBehavior.Allow)] CreatePaymentExceptionFromChargeRequestDto? request,
        CancellationToken ct)
    {
        var created = await _service.CreateFromChargeAsync(GetUserId(), request, GetIp(), ct);
        return StatusCode(StatusCodes.Status201Created, created);
    }

    /// <summary>
    /// POST /api/v1/admin/payment-exceptions/{idOrCode}/resolve — Ghi nhận hoàn tiền thủ công
    /// (cách hoàn, số tiền, mã chứng từ, lý do) và đóng ngoại lệ OPEN -> RESOLVED.
    /// </summary>
    [HttpPost("{idOrCode}/resolve")]
    [HttpPut("{idOrCode}/resolve")]
    [Authorize(Roles = $"{RoleNames.HospitalAdmin},{RoleNames.SystemAdmin}")]
    [ProducesResponseType<PaymentExceptionDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<PaymentExceptionDto>> Resolve(
        [FromRoute] string idOrCode,
        [FromBody(EmptyBodyBehavior = EmptyBodyBehavior.Allow)] ResolvePaymentExceptionRequestDto? request,
        CancellationToken ct)
        => Ok(await _service.ResolveAsync(GetUserId(), idOrCode, request, GetIp(), ct));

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
