using System.Security.Claims;
using MedFlow.Application.DTOs.Diagnostic;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace MedFlow.API.Controllers;

[ApiController]
[Authorize(Roles = $"{RoleNames.Doctor},{RoleNames.Reception},{RoleNames.HospitalAdmin}")]
public sealed class VisitDiagnosticRequestSlipController : ControllerBase
{
    private readonly IDiagnosticRequestSlipService _slipService;

    public VisitDiagnosticRequestSlipController(IDiagnosticRequestSlipService slipService)
    {
        _slipService = slipService;
    }

    /// <summary>
    /// GET /api/v1/visits/{idOrCode}/diagnostic-request-slip — Dữ liệu phiếu chỉ định CLS để bác sĩ in:
    /// bệnh nhân, bác sĩ, dịch vụ/phòng thực hiện/số tiền, trạng thái thanh toán và QR đang chờ (nếu có).
    /// Chỉ bác sĩ phụ trách lượt khám hoặc lễ tân/quản lý bệnh viện cùng cơ sở được đọc.
    /// </summary>
    [HttpGet("/api/v1/visits/{idOrCode}/diagnostic-request-slip")]
    [HttpGet("/api/v1/doctor/visits/{idOrCode}/diagnostic-request-slip")]
    [HttpGet("/api/v1/reception/visits/{idOrCode}/diagnostic-request-slip")]
    [ProducesResponseType<DiagnosticRequestSlipDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<DiagnosticRequestSlipDto>> GetSlip(
        [FromRoute] string idOrCode,
        CancellationToken ct)
        => Ok(await _slipService.GetSlipAsync(GetUserId(), idOrCode, ct));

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
}
