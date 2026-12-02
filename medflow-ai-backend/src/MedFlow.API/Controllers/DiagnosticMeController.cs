using System.Security.Claims;
using MedFlow.Application.DTOs.Diagnostic;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace MedFlow.API.Controllers;

[ApiController]
[Route("api/v1/diagnostic/me")]
[Authorize(Roles = RoleNames.DiagnosticStaff)]
public sealed class DiagnosticMeController : ControllerBase
{
    private readonly IDiagnosticStaffAssignmentService _assignmentService;

    public DiagnosticMeController(IDiagnosticStaffAssignmentService assignmentService)
    {
        _assignmentService = assignmentService;
    }

    /// <summary>GET /api/v1/diagnostic/me/assignment — Phòng/điểm CLS hiện được phân công của nhân viên.</summary>
    [HttpGet("assignment")]
    [ProducesResponseType<DiagnosticMeAssignmentDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    public async Task<ActionResult<DiagnosticMeAssignmentDto>> GetMyAssignment(CancellationToken ct)
        => Ok(await _assignmentService.GetMyAssignmentAsync(GetUserId(), ct));

    private long GetUserId()
    {
        var sub = User.FindFirstValue(ClaimTypes.NameIdentifier)
            ?? User.FindFirstValue("sub")
            ?? throw new UnauthorizedAccessException("Token không hợp lệ");
        return long.Parse(sub);
    }
}
