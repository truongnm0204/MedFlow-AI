using System.Security.Claims;
using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Interfaces.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace MedFlow.API.Controllers;

[ApiController]
[Authorize]
public sealed class VisitTimelineController : ControllerBase
{
    private readonly IVisitTimelineService _timelineService;

    public VisitTimelineController(IVisitTimelineService timelineService)
    {
        _timelineService = timelineService;
    }

    /// <summary>
    /// GET /api/v1/visits/{idOrCode}/timeline — Timeline các giai đoạn của lượt khám.
    /// Chỉ bệnh nhân/người thân có quyền, lễ tân cùng cơ sở hoặc bác sĩ phụ trách được xem.
    /// </summary>
    [HttpGet("/api/v1/visits/{idOrCode}/timeline")]
    [ProducesResponseType<VisitTimelineDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<VisitTimelineDto>> GetVisitTimeline(
        string idOrCode,
        CancellationToken ct = default)
        => Ok(await _timelineService.GetVisitTimelineAsync(GetUserId(), idOrCode, ct));

    /// <summary>
    /// GET /api/v1/appointments/{idOrCode}/timeline — Alias theo lịch hẹn; trả timeline của lượt khám gắn lịch.
    /// </summary>
    [HttpGet("/api/v1/appointments/{idOrCode}/timeline")]
    [ProducesResponseType<VisitTimelineDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<VisitTimelineDto>> GetAppointmentTimeline(
        string idOrCode,
        CancellationToken ct = default)
        => Ok(await _timelineService.GetAppointmentTimelineAsync(GetUserId(), idOrCode, ct));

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
