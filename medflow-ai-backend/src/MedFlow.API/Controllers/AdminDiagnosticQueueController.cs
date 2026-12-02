using System.Security.Claims;
using MedFlow.Application.DTOs.Diagnostic;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace MedFlow.API.Controllers;

[ApiController]
[Route("api/v1/admin/diagnostic-queue")]
[Authorize(Roles = $"{RoleNames.HospitalAdmin},{RoleNames.SystemAdmin}")]
public sealed class AdminDiagnosticQueueController : ControllerBase
{
    private readonly IDiagnosticQueueService _queueService;

    public AdminDiagnosticQueueController(IDiagnosticQueueService queueService)
    {
        _queueService = queueService;
    }

    /// <summary>
    /// POST /api/v1/admin/diagnostic-queue/{idOrCode}/release — Gỡ điểm lượt CLS đang kẹt thanh toán ở trạng thái CALLED/IN_PROGRESS (lý do + audit).
    /// </summary>
    [HttpPost("{idOrCode}/release")]
    [ProducesResponseType<AdminReleaseDiagnosticQueueEntryResponseDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<AdminReleaseDiagnosticQueueEntryResponseDto>> ReleaseStuckEntry(
        string idOrCode,
        [FromBody] AdminReleaseDiagnosticQueueEntryRequest request,
        CancellationToken ct)
        => Ok(await _queueService.AdminReleaseStuckQueueEntryAsync(GetUserId(), idOrCode, request, GetIp(), ct));

    private long GetUserId()
    {
        var sub = User.FindFirstValue(ClaimTypes.NameIdentifier)
            ?? User.FindFirstValue("sub")
            ?? throw new UnauthorizedAccessException("Token không hợp lệ");
        return long.Parse(sub);
    }

    private string? GetIp()
        => HttpContext.Connection.RemoteIpAddress?.ToString();
}
