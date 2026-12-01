using System.Globalization;
using System.Security.Claims;
using MedFlow.Application.DTOs.Reception;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Appointments;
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
    private readonly IReceptionAppointmentReassignService _appointmentReassignService;
    private readonly IAppointmentCancelService _appointmentCancelService;

    public ReceptionCheckInController(
        ICheckInScheduledPatientService checkInService,
        IReceptionAppointmentDetailService appointmentDetailService,
        IReceptionAppointmentReassignService appointmentReassignService,
        IAppointmentCancelService appointmentCancelService)
    {
        _checkInService = checkInService;
        _appointmentDetailService = appointmentDetailService;
        _appointmentReassignService = appointmentReassignService;
        _appointmentCancelService = appointmentCancelService;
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
    /// GET /api/v1/reception/appointments/{idOrCode}/alternative-slots — Gợi ý khung giờ/bác sĩ thay thế
    /// cùng ngày, cùng dịch vụ, cùng cơ sở, khác bác sĩ hiện tại. 200 kể cả khi rỗng.
    /// </summary>
    [HttpGet("api/v1/reception/appointments/{idOrCode}/alternative-slots")]
    [Authorize(Roles = RoleNames.Reception)]
    [ProducesResponseType<IReadOnlyList<ReceptionAlternativeSlotDto>>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<IReadOnlyList<ReceptionAlternativeSlotDto>>> GetAlternativeSlots(
        [FromRoute] string idOrCode,
        CancellationToken ct = default)
    {
        var result = await _appointmentReassignService.GetAlternativeSlotsAsync(
            GetUserId(),
            idOrCode,
            ct);
        return Ok(result);
    }

    /// <summary>
    /// POST /api/v1/reception/appointments/{idOrCode}/reassign-slot — Lễ tân đổi bác sĩ/khung giờ
    /// trong cùng ngày hẹn, cùng dịch vụ, trước khi check-in.
    /// </summary>
    [HttpPost("api/v1/reception/appointments/{idOrCode}/reassign-slot")]
    [Authorize(Roles = RoleNames.Reception)]
    [ProducesResponseType<ReceptionReassignSlotResponseDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<ReceptionReassignSlotResponseDto>> ReassignSlot(
        [FromRoute] string idOrCode,
        [FromBody] ReceptionReassignSlotRequest request,
        CancellationToken ct = default)
    {
        var result = await _appointmentReassignService.ReassignSlotAsync(
            GetUserId(),
            idOrCode,
            request,
            GetIp(),
            ct);
        return Ok(result);
    }

    /// <summary>
    /// POST /api/v1/reception/appointments/{idOrCode}/cancel — Lễ tân hủy lịch tại quầy khi bệnh nhân
    /// không đồng ý khung giờ thay thế. Chỉ áp dụng cho lịch BOOKED/CONFIRMED chưa check-in.
    /// </summary>
    [HttpPost("api/v1/reception/appointments/{idOrCode}/cancel")]
    [Authorize(Roles = RoleNames.Reception)]
    [ProducesResponseType<ReceptionCancelAppointmentResponseDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<ReceptionCancelAppointmentResponseDto>> CancelAtReception(
        [FromRoute] string idOrCode,
        [FromBody] ReceptionCancelAppointmentRequest request,
        CancellationToken ct = default)
    {
        var result = await _appointmentCancelService.CancelAppointmentAtReceptionAsync(
            GetUserId(),
            idOrCode,
            request,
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
