using System.Security.Claims;
using MedFlow.Application.DTOs.Kpi;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace MedFlow.API.Controllers;

[ApiController]
public sealed class KpiDashboardController(
    IKpiDashboardService kpiDashboardService) : ControllerBase
{
    /// <summary>GET /api/v1/doctor/kpi-dashboard — KPI bác sĩ theo ngày/tuần (giờ server).</summary>
    [HttpGet("/api/v1/doctor/kpi-dashboard")]
    [Authorize(Roles = RoleNames.Doctor)]
    [ProducesResponseType<DoctorKpiDashboardResponseDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<DoctorKpiDashboardResponseDto>> GetDoctorKpis(
        [FromQuery] GetKpiDashboardRequest request,
        CancellationToken ct)
        => Ok(await kpiDashboardService.GetDoctorKpisAsync(GetUserId(), request, ct));

    /// <summary>GET /api/v1/reception/kpi-dashboard — KPI lễ tân theo ngày/tuần (giờ server).</summary>
    [HttpGet("/api/v1/reception/kpi-dashboard")]
    [Authorize(Roles = $"{RoleNames.Reception},{RoleNames.HospitalAdmin}")]
    [ProducesResponseType<ReceptionKpiDashboardResponseDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<ReceptionKpiDashboardResponseDto>> GetReceptionKpis(
        [FromQuery] GetKpiDashboardRequest request,
        CancellationToken ct)
        => Ok(await kpiDashboardService.GetReceptionKpisAsync(GetUserId(), request, ct));

    /// <summary>GET /api/v1/admin/kpi-dashboard — KPI quản trị bệnh viện theo ngày/tuần (giờ server).</summary>
    [HttpGet("/api/v1/admin/kpi-dashboard")]
    [Authorize(Roles = RoleNames.HospitalAdmin)]
    [ProducesResponseType<AdminKpiDashboardResponseDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<AdminKpiDashboardResponseDto>> GetAdminKpis(
        [FromQuery] GetKpiDashboardRequest request,
        CancellationToken ct)
        => Ok(await kpiDashboardService.GetAdminKpisAsync(GetUserId(), request, ct));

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
