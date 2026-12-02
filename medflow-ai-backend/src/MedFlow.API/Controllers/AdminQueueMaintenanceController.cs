using System.Security.Claims;
using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace MedFlow.API.Controllers;

[ApiController]
[Authorize(Roles = $"{RoleNames.HospitalAdmin},{RoleNames.SystemAdmin}")]
public sealed class AdminQueueMaintenanceController : ControllerBase
{
    private readonly IReturnAutoEnrollmentService _returnAutoEnrollmentService;

    public AdminQueueMaintenanceController(IReturnAutoEnrollmentService returnAutoEnrollmentService)
    {
        _returnAutoEnrollmentService = returnAutoEnrollmentService;
    }

    /// <summary>
    /// POST /api/v1/admin/queue-entries/sweep-return — Quét các lượt AWAITING_RESULTS đã đủ
    /// kết quả bắt buộc nhưng chưa có phiếu RETURN_CONSULTATION và chạy lại enroller (idempotent).
    /// </summary>
    [HttpPost("/api/v1/admin/queue-entries/sweep-return")]
    [ProducesResponseType<ReturnQueueSweepResultDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    public async Task<ActionResult<ReturnQueueSweepResultDto>> SweepReturnQueue(CancellationToken ct)
        => Ok(await _returnAutoEnrollmentService.SweepAsync(GetUserId(), GetIp(), ct));

    private long GetUserId()
    {
        var sub = User.FindFirstValue(ClaimTypes.NameIdentifier)
            ?? User.FindFirstValue("sub")
            ?? throw new UnauthorizedAccessException("Token không hợp lệ");
        return long.Parse(sub);
    }

    private string? GetIp() =>
        HttpContext.Request.Headers["X-Forwarded-For"].FirstOrDefault()?.Split(',')[0].Trim()
        ?? HttpContext.Connection.RemoteIpAddress?.ToString();
}
