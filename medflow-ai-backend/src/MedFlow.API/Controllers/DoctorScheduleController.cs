using System.Security.Claims;
using MedFlow.Application.DTOs.DoctorSchedule;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace MedFlow.API.Controllers;

/// <summary>
/// Doctor self-service read-only endpoints. A DOCTOR can only read their own schedule and profile;
/// a HOSPITAL_ADMIN can read doctors belonging to their own hospital (SYSTEM_ADMIN may read any).
/// </summary>
[ApiController]
[Route("api/v1/doctor/me")]
[Authorize(Roles = $"{RoleNames.Doctor},{RoleNames.HospitalAdmin},{RoleNames.SystemAdmin}")]
public sealed class DoctorScheduleController : ControllerBase
{
    private readonly IDoctorScheduleService _scheduleService;

    public DoctorScheduleController(IDoctorScheduleService scheduleService)
    {
        _scheduleService = scheduleService;
    }

    /// <summary>GET /api/v1/doctor/me/schedule — Lịch ca làm việc của bác sĩ theo khoảng ngày (giờ Việt Nam).</summary>
    [HttpGet("schedule")]
    [ProducesResponseType<DoctorScheduleResponseDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<DoctorScheduleResponseDto>> GetSchedule(
        [FromQuery] GetDoctorScheduleRequest request,
        CancellationToken ct)
        => Ok(await _scheduleService.GetScheduleAsync(GetUserId(), request, ct));

    /// <summary>GET /api/v1/doctor/me/schedule/{shiftId}/patients — Danh sách bệnh nhân đăng ký một ca khám.</summary>
    [HttpGet("schedule/{shiftId:long}/patients")]
    [ProducesResponseType<ShiftPatientListResponseDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<ShiftPatientListResponseDto>> GetShiftPatients(
        [FromRoute] long shiftId,
        [FromQuery] GetShiftPatientsRequest request,
        CancellationToken ct)
        => Ok(await _scheduleService.GetShiftPatientsAsync(GetUserId(), shiftId, request, ct));

    /// <summary>GET /api/v1/doctor/me/profile — Hồ sơ cá nhân của bác sĩ (học hàm/học vị, chuyên khoa, khoa phòng, liên hệ cơ bản).</summary>
    [HttpGet("profile")]
    [ProducesResponseType<DoctorSelfProfileDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<DoctorSelfProfileDto>> GetProfile(
        [FromQuery] GetDoctorProfileRequest request,
        CancellationToken ct)
        => Ok(await _scheduleService.GetProfileAsync(GetUserId(), request, ct));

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
