using System.Security.Claims;
using MedFlow.Application.DTOs.Doctors;
using MedFlow.Application.Services.Doctors;
using MedFlow.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace MedFlow.API.Controllers;

[ApiController]
[Route("api/v1/doctor/me")]
[Authorize(Roles = RoleNames.Doctor)]
public sealed class DoctorDutyRoomController : ControllerBase
{
    private readonly IDoctorDutyRoomService _service;

    public DoctorDutyRoomController(IDoctorDutyRoomService service)
    {
        _service = service;
    }

    /// <summary>GET /api/v1/doctor/me/duty-room — Phòng/điểm dịch vụ bác sĩ đang trực theo slot hiện tại.</summary>
    [HttpGet("duty-room")]
    [ProducesResponseType<DoctorDutyRoomDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    public async Task<ActionResult<DoctorDutyRoomDto?>> GetDutyRoom(CancellationToken ct)
        => Ok(await _service.GetMyDutyRoomAsync(GetUserId(), ct));

    private long GetUserId()
    {
        var sub = User.FindFirstValue(ClaimTypes.NameIdentifier)
            ?? User.FindFirstValue("sub")
            ?? throw new UnauthorizedAccessException("Token không hợp lệ");
        return long.Parse(sub);
    }
}
