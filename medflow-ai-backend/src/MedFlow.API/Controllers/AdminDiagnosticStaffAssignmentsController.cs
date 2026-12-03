using System.Security.Claims;
using MedFlow.Application.DTOs.Diagnostic;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace MedFlow.API.Controllers;

[ApiController]
[Route("api/v1/admin/diagnostic-staff-assignments")]
[Authorize(Roles = $"{RoleNames.HospitalAdmin},{RoleNames.SystemAdmin}")]
public sealed class AdminDiagnosticStaffAssignmentsController : ControllerBase
{
    private readonly IDiagnosticStaffAssignmentService _service;

    public AdminDiagnosticStaffAssignmentsController(IDiagnosticStaffAssignmentService service)
    {
        _service = service;
    }

    /// <summary>GET /api/v1/admin/diagnostic-staff-assignments/options — danh sách nhân viên CLS và điểm CLS tại cơ sở được gán.</summary>
    [HttpGet("options")]
    [ProducesResponseType<DiagnosticStaffAssignmentOptionsDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    public async Task<ActionResult<DiagnosticStaffAssignmentOptionsDto>> GetOptions(CancellationToken ct)
        => Ok(await _service.GetOptionsAsync(GetUserId(), ct));

    /// <summary>GET /api/v1/admin/diagnostic-staff-assignments — Danh sách phân công CLS (không phân trang).</summary>
    [HttpGet]
    [ProducesResponseType<DiagnosticStaffAssignmentListResponseDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    public async Task<ActionResult<DiagnosticStaffAssignmentListResponseDto>> GetAssignments(
        [FromQuery] long? servicePointId,
        [FromQuery] long? staffId,
        [FromQuery] DateOnly? date,
        CancellationToken ct)
        => Ok(await _service.GetAssignmentsAsync(GetUserId(), servicePointId, staffId, date, ct));

    /// <summary>POST /api/v1/admin/diagnostic-staff-assignments — Gán nhân viên CLS vào phòng/điểm dịch vụ.</summary>
    [HttpPost]
    [ProducesResponseType<DiagnosticStaffAssignmentItemDto>(StatusCodes.Status201Created)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<DiagnosticStaffAssignmentItemDto>> CreateAssignment(
        [FromBody] CreateDiagnosticStaffAssignmentRequest? request,
        CancellationToken ct)
    {
        var result = await _service.CreateAsync(GetUserId(), request, GetIp(), ct);
        return StatusCode(StatusCodes.Status201Created, result);
    }

    /// <summary>PUT /api/v1/admin/diagnostic-staff-assignments/{id} — Sửa phân công CLS.</summary>
    [HttpPut("{id:long}")]
    [ProducesResponseType<DiagnosticStaffAssignmentItemDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<DiagnosticStaffAssignmentItemDto>> UpdateAssignment(
        long id,
        [FromBody] UpdateDiagnosticStaffAssignmentRequest? request,
        CancellationToken ct)
        => Ok(await _service.UpdateAsync(GetUserId(), id, request, GetIp(), ct));

    /// <summary>DELETE /api/v1/admin/diagnostic-staff-assignments/{id} — Bỏ gán (soft delete + audit).</summary>
    [HttpDelete("{id:long}")]
    [ProducesResponseType<DiagnosticStaffAssignmentItemDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<DiagnosticStaffAssignmentItemDto>> DeactivateAssignment(
        long id,
        CancellationToken ct)
        => Ok(await _service.DeactivateAsync(GetUserId(), id, GetIp(), ct));

    private long GetUserId()
    {
        var sub = User.FindFirstValue(ClaimTypes.NameIdentifier)
            ?? User.FindFirstValue("sub")
            ?? throw new UnauthorizedAccessException("Token không hợp lệ");
        return long.Parse(sub);
    }

    private string? GetIp()
        => Request.Headers.TryGetValue("X-Forwarded-For", out var forwarded)
            ? forwarded.ToString().Split(',')[0].Trim()
            : HttpContext.Connection.RemoteIpAddress?.ToString();
}
