using System.Security.Claims;
using MedFlow.Application.DTOs.Hospitals;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace MedFlow.API.Controllers;

[ApiController]
[Route("api/v1/admin/hospitals")]
[Route("api/v1/system-admin/hospitals")]
[Authorize(Roles = $"{RoleNames.SystemAdmin},{RoleNames.HospitalAdmin}")]
public sealed class AdminHospitalsController : ControllerBase
{
    private readonly IAdminHospitalService _hospitalService;

    public AdminHospitalsController(IAdminHospitalService hospitalService)
    {
        _hospitalService = hospitalService;
    }

    /// <summary>GET /api/v1/admin/hospitals/scoped — Danh sách cơ sở y tế trong phạm vi quyền của admin (SYSTEM_ADMIN / HOSPITAL_ADMIN).</summary>
    [HttpGet("scoped")]
    [ProducesResponseType<IReadOnlyList<HospitalDto>>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    public async Task<ActionResult<IReadOnlyList<HospitalDto>>> GetScopedHospitals(CancellationToken ct)
    {
        var result = await _hospitalService.GetScopedHospitalsAsync(GetUserId(), ct);
        return Ok(result);
    }

    /// <summary>GET /api/v1/admin/hospitals — Danh sách cơ sở y tế toàn hệ thống (chỉ SYSTEM_ADMIN).</summary>
    [HttpGet]
    [Authorize(Roles = RoleNames.SystemAdmin)]
    [ProducesResponseType<AdminHospitalListResponseDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    public async Task<ActionResult<AdminHospitalListResponseDto>> GetHospitals(
        [FromQuery] GetAdminHospitalsRequest request,
        CancellationToken ct)
    {
        var result = await _hospitalService.GetHospitalsAsync(GetUserId(), request, ct);
        return Ok(result);
    }

    /// <summary>GET /api/v1/admin/hospitals/{id} — Chi tiết một cơ sở y tế.</summary>
    [HttpGet("{id:long}")]
    [Authorize(Roles = RoleNames.SystemAdmin)]
    [ProducesResponseType<AdminHospitalItemDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<AdminHospitalItemDto>> GetHospitalById(
        [FromRoute] long id,
        CancellationToken ct)
    {
        var result = await _hospitalService.GetHospitalByIdAsync(GetUserId(), id, ct);
        return Ok(result);
    }

    /// <summary>POST /api/v1/admin/hospitals — Khởi tạo cơ sở y tế mới.</summary>
    [HttpPost]
    [Authorize(Roles = RoleNames.SystemAdmin)]
    [ProducesResponseType<AdminHospitalItemDto>(StatusCodes.Status201Created)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<AdminHospitalItemDto>> CreateHospital(
        [FromBody] CreateHospitalRequest request,
        CancellationToken ct)
    {
        var result = await _hospitalService.CreateHospitalAsync(GetUserId(), request, ct, GetIp());
        return CreatedAtAction(nameof(GetHospitalById), new { id = result.Id }, result);
    }

    /// <summary>PUT /api/v1/admin/hospitals/{id} — Cập nhật thông tin cơ sở y tế.</summary>
    [HttpPut("{id:long}")]
    [Authorize(Roles = RoleNames.SystemAdmin)]
    [ProducesResponseType<AdminHospitalItemDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<AdminHospitalItemDto>> UpdateHospital(
        [FromRoute] long id,
        [FromBody] UpdateHospitalRequest request,
        CancellationToken ct)
    {
        var result = await _hospitalService.UpdateHospitalAsync(GetUserId(), id, request, ct, GetIp());
        return Ok(result);
    }

    /// <summary>GET /api/v1/admin/hospitals/{id}/dependencies — Kiểm tra đơn vị trực thuộc đang hoạt động trước khi ngừng cơ sở.</summary>
    [HttpGet("{id:long}/dependencies")]
    [Authorize(Roles = RoleNames.SystemAdmin)]
    [ProducesResponseType<AdminHospitalDependencySummaryDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<AdminHospitalDependencySummaryDto>> CheckDependencies(
        [FromRoute] long id,
        CancellationToken ct)
    {
        var result = await _hospitalService.CheckDependenciesAsync(GetUserId(), id, ct);
        return Ok(result);
    }

    /// <summary>PATCH /api/v1/admin/hospitals/{id}/deactivate — Ngừng hoạt động cơ sở y tế.</summary>
    [HttpPatch("{id:long}/deactivate")]
    [Authorize(Roles = RoleNames.SystemAdmin)]
    [ProducesResponseType<AdminHospitalItemDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<AdminHospitalItemDto>> DeactivateHospital(
        [FromRoute] long id,
        CancellationToken ct)
    {
        var result = await _hospitalService.DeactivateHospitalAsync(GetUserId(), id, ct, GetIp());
        return Ok(result);
    }

    /// <summary>PATCH /api/v1/admin/hospitals/{id}/reactivate — Kích hoạt lại cơ sở y tế.</summary>
    [HttpPatch("{id:long}/reactivate")]
    [Authorize(Roles = RoleNames.SystemAdmin)]
    [ProducesResponseType<AdminHospitalItemDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<AdminHospitalItemDto>> ReactivateHospital(
        [FromRoute] long id,
        CancellationToken ct)
    {
        var result = await _hospitalService.ReactivateHospitalAsync(GetUserId(), id, ct, GetIp());
        return Ok(result);
    }

    private string? GetIp() =>
        HttpContext.Request.Headers["X-Forwarded-For"].FirstOrDefault()?.Split(',')[0].Trim()
        ?? HttpContext.Connection.RemoteIpAddress?.ToString();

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
