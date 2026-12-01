using System.Globalization;
using System.Security.Claims;
using MedFlow.Application.DTOs.Reception;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.ModelBinding;

namespace MedFlow.API.Controllers;

[ApiController]
[Authorize(Roles = $"{RoleNames.Reception},{RoleNames.HospitalAdmin},{RoleNames.SystemAdmin}")]
public sealed class ReceptionCheckInController : ControllerBase
{
    private readonly ICheckInScheduledPatientService _checkInService;
    private readonly IReceptionAppointmentDetailService _appointmentDetailService;

    public ReceptionCheckInController(
        ICheckInScheduledPatientService checkInService,
        IReceptionAppointmentDetailService appointmentDetailService)
    {
        _checkInService = checkInService;
        _appointmentDetailService = appointmentDetailService;
    }

    /// <summary>
    /// GET /api/v1/reception/appointments/{idOrCode} — Xem chi tiết lịch hẹn tối thiểu để lễ tân check-in (UC24).
    /// Role RECEPTION + permission PATIENT_CHECKIN + cùng hospital_id; khác cơ sở trả 404.
    /// </summary>
    [HttpGet("api/v1/reception/appointments/{idOrCode}")]
    [Authorize(Roles = RoleNames.Reception)]
    [ProducesResponseType<ReceptionAppointmentDetailDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<ReceptionAppointmentDetailDto>> GetAppointmentDetail(
        [FromRoute] string idOrCode,
        CancellationToken ct = default)
    {
        var result = await _appointmentDetailService.GetAppointmentDetailAsync(
            GetUserId(),
            idOrCode,
            GetIp(),
            ct);
        return Ok(result);
    }

    /// <summary>
    /// POST /api/v1/reception/appointments/{idOrCode}/check-in — Tiếp nhận (check-in) bệnh nhân có lịch hẹn tại quầy tiếp đón (UC24).
    /// </summary>
    [HttpPost("api/v1/reception/appointments/{idOrCode}/check-in")]
    [HttpPost("api/v1/reception/appointments/{idOrCode}/checkin")]
    [HttpPost("api/v1/appointments/{idOrCode}/check-in")]
    [HttpPost("api/v1/reception/check-in/appointments/{idOrCode}")]
    [ProducesResponseType<CheckInScheduledPatientResponseDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<CheckInScheduledPatientResponseDto>> CheckIn(
        [FromRoute] string idOrCode,
        [FromBody(EmptyBodyBehavior = EmptyBodyBehavior.Allow)] CheckInScheduledPatientRequest? request = null,
        CancellationToken ct = default)
    {
        var result = await _checkInService.CheckInScheduledPatientAsync(
            GetUserId(),
            idOrCode,
            request ?? new CheckInScheduledPatientRequest(),
            GetIp(),
            ct);
        return Ok(result);
    }

    /// <summary>
    /// POST /api/v1/reception/check-in — Tiếp nhận (check-in) bệnh nhân có lịch hẹn qua mã lịch hẹn trong payload (UC24).
    /// </summary>
    [HttpPost("api/v1/reception/check-in")]
    [HttpPost("api/v1/reception/visits/check-in")]
    [HttpPost("api/v1/visits/check-in")]
    [ProducesResponseType<CheckInScheduledPatientResponseDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<CheckInScheduledPatientResponseDto>> CheckInByBody(
        [FromBody(EmptyBodyBehavior = EmptyBodyBehavior.Allow)] CheckInScheduledPatientRequest? request = null,
        CancellationToken ct = default)
    {
        var idOrCode = request?.AppointmentId?.ToString(CultureInfo.InvariantCulture)
            ?? request?.AppointmentCode
            ?? string.Empty;

        var result = await _checkInService.CheckInScheduledPatientAsync(
            GetUserId(),
            idOrCode,
            request ?? new CheckInScheduledPatientRequest(),
            GetIp(),
            ct);
        return Ok(result);
    }

    /// <summary>
    /// GET /api/v1/reception/appointments/{idOrCode}/check-in-result — Xem kết quả tiếp nhận (check-in) của lịch hẹn đã check-in (UC24 / M2-022).
    /// </summary>
    [HttpGet("api/v1/reception/appointments/{idOrCode}/check-in-result")]
    [HttpGet("api/v1/reception/appointments/{idOrCode}/checkin-result")]
    [HttpGet("api/v1/reception/appointments/{idOrCode}/check-in")]
    [HttpGet("api/v1/reception/appointments/{idOrCode}/checkin")]
    [HttpGet("api/v1/appointments/{idOrCode}/check-in-result")]
    [HttpGet("api/v1/appointments/{idOrCode}/check-in")]
    [HttpGet("api/v1/reception/check-in/appointments/{idOrCode}")]
    [ProducesResponseType<CheckInScheduledPatientResponseDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<CheckInScheduledPatientResponseDto>> GetCheckInResultByAppointment(
        [FromRoute] string idOrCode,
        CancellationToken ct = default)
    {
        var result = await _checkInService.GetCheckInResultByAppointmentAsync(
            GetUserId(),
            idOrCode,
            ct);
        return Ok(result);
    }

    /// <summary>
    /// GET /api/v1/reception/visits/{idOrCode}/check-in-result — Xem kết quả tiếp nhận (check-in) theo mã hoặc ID lượt khám (UC24 / M2-022).
    /// </summary>
    [HttpGet("api/v1/reception/visits/{idOrCode}/check-in-result")]
    [HttpGet("api/v1/reception/visits/{idOrCode}/checkin-result")]
    [HttpGet("api/v1/reception/visits/{idOrCode}/check-in")]
    [HttpGet("api/v1/visits/{idOrCode}/check-in-result")]
    [HttpGet("api/v1/visits/{idOrCode}/check-in")]
    [HttpGet("api/v1/reception/check-in/visits/{idOrCode}")]
    [HttpGet("api/v1/reception/check-in/{idOrCode}/result")]
    [HttpGet("api/v1/reception/check-in-result/{idOrCode}")]
    [ProducesResponseType<CheckInScheduledPatientResponseDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<CheckInScheduledPatientResponseDto>> GetCheckInResultByVisit(
        [FromRoute] string idOrCode,
        CancellationToken ct = default)
    {
        var result = await _checkInService.GetCheckInResultByVisitAsync(
            GetUserId(),
            idOrCode,
            ct);
        return Ok(result);
    }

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
