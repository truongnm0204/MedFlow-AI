using System.Security.Claims;
using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Domain.Constants;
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
    /// GET /api/v1/visits/{idOrCode}/timeline — Canonical timeline for staff:
    /// reception, attending doctor, or diagnostic staff scoped to the visit's service point.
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
        => Ok(await _timelineService.GetVisitTimelineAsync(
            GetUserId(),
            idOrCode,
            VisitTimelineAudience.StaffOnly,
            ct));

    /// <summary>GET /api/v1/doctor/visits/{idOrCode}/timeline — Alias bác sĩ phụ trách.</summary>
    [HttpGet("/api/v1/doctor/visits/{idOrCode}/timeline")]
    [Authorize(Roles = RoleNames.Doctor)]
    [ProducesResponseType<VisitTimelineDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<VisitTimelineDto>> GetDoctorTimeline(
        string idOrCode,
        CancellationToken ct = default)
        => Ok(await _timelineService.GetVisitTimelineAsync(
            GetUserId(),
            idOrCode,
            VisitTimelineAudience.DoctorOnly,
            ct));

    /// <summary>GET /api/v1/reception/visits/{idOrCode}/timeline — Alias lễ tân cùng cơ sở.</summary>
    [HttpGet("/api/v1/reception/visits/{idOrCode}/timeline")]
    [Authorize(Roles = RoleNames.Reception)]
    [ProducesResponseType<VisitTimelineDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<VisitTimelineDto>> GetReceptionTimeline(
        string idOrCode,
        CancellationToken ct = default)
        => Ok(await _timelineService.GetVisitTimelineAsync(
            GetUserId(),
            idOrCode,
            VisitTimelineAudience.ReceptionOnly,
            ct));

    /// <summary>GET /api/v1/patients/me/visits/{idOrCode}/timeline — Alias bệnh nhân/người thân.</summary>
    [HttpGet("/api/v1/patients/me/visits/{idOrCode}/timeline")]
    [Authorize(Roles = RoleNames.Patient)]
    [ProducesResponseType<VisitTimelineDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<VisitTimelineDto>> GetPatientTimeline(
        string idOrCode,
        CancellationToken ct = default)
        => Ok(await _timelineService.GetVisitTimelineAsync(
            GetUserId(),
            idOrCode,
            VisitTimelineAudience.PatientOnly,
            ct));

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
