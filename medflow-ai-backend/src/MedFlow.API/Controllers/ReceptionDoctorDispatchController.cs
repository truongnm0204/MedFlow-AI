using System.Security.Claims;
using MedFlow.Application.DTOs.Reception;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace MedFlow.API.Controllers;

/// <summary>
/// Read-only dispatch board used by reception after the patient has registered by doctor or
/// by service. It exposes the registered doctor with capacity warnings, or the eligible doctor
/// list for a service; assignment itself stays on the existing visit/appointment endpoints.
/// </summary>
[ApiController]
[Route("api/v1/reception/dispatch")]
[Authorize(Roles = $"{RoleNames.Reception},{RoleNames.HospitalAdmin}")]
public sealed class ReceptionDoctorDispatchController : ControllerBase
{
    private readonly IReceptionDoctorDispatchService _dispatchService;

    public ReceptionDoctorDispatchController(IReceptionDoctorDispatchService dispatchService)
    {
        _dispatchService = dispatchService;
    }

    /// <summary>
    /// GET /api/v1/reception/dispatch/doctors/{doctorIdOrCode} — Bác sĩ đã đăng ký, công suất
    /// ngày/ca và gợi ý bác sĩ khác chỉ khi bác sĩ này đầy/gần đầy công suất.
    /// </summary>
    [HttpGet("doctors/{doctorIdOrCode}")]
    [ProducesResponseType<ReceptionDoctorModeResponseDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<ReceptionDoctorModeResponseDto>> GetByDoctor(
        [FromRoute] string doctorIdOrCode,
        [FromQuery] ReceptionDoctorDispatchQuery query,
        CancellationToken ct)
    {
        var result = await _dispatchService.GetDoctorModeAsync(GetUserId(), doctorIdOrCode, query, ct);
        return Ok(result);
    }

    /// <summary>
    /// GET /api/v1/reception/dispatch/services/{serviceIdOrCode}/doctors — Bác sĩ được phân
    /// quyền cho dịch vụ và còn công suất, sắp theo tải, có phân trang.
    /// </summary>
    [HttpGet("services/{serviceIdOrCode}/doctors")]
    [ProducesResponseType<ReceptionServiceDoctorsResponseDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<ReceptionServiceDoctorsResponseDto>> GetByService(
        [FromRoute] string serviceIdOrCode,
        [FromQuery] ReceptionServiceDoctorDispatchQuery query,
        CancellationToken ct)
    {
        var result = await _dispatchService.GetServiceModeAsync(GetUserId(), serviceIdOrCode, query, ct);
        return Ok(result);
    }

    private long GetUserId()
    {
        var sub = User.FindFirstValue(ClaimTypes.NameIdentifier)
            ?? User.FindFirstValue("sub");

        if (string.IsNullOrWhiteSpace(sub) || !long.TryParse(sub, out var userId) || userId <= 0)
        {
            throw new UnauthorizedAccessException("Token không hợp lệ");
        }

        return userId;
    }
}
