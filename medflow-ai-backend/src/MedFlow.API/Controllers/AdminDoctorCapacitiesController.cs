using System.Security.Claims;
using MedFlow.Application.DTOs.Capacity;
using MedFlow.Application.Services.Capacity;
using MedFlow.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace MedFlow.API.Controllers;

[ApiController]
[Route("api/v1/admin")]
[Authorize(Roles = RoleNames.HospitalAdmin)]
public sealed class AdminDoctorCapacitiesController : ControllerBase
{
    private readonly IDoctorCapacityAdminService _service;

    public AdminDoctorCapacitiesController(IDoctorCapacityAdminService service)
    {
        _service = service;
    }

    /// <summary>GET /api/v1/admin/doctor-capacities — Cấu hình công suất của các bác sĩ thuộc bệnh viện quản trị.</summary>
    [HttpGet("doctor-capacities")]
    [ProducesResponseType(typeof(DoctorCapacityListResponseDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(StatusCodes.Status403Forbidden)]
    public async Task<ActionResult<DoctorCapacityListResponseDto>> GetList(CancellationToken ct)
        => Ok(await _service.GetListAsync(GetUserId(), ct));

    /// <summary>GET /api/v1/admin/doctors/{doctorId}/capacity — Cấu hình hiệu lực + mức sử dụng hôm nay.</summary>
    [HttpGet("doctors/{doctorId:long}/capacity")]
    [ProducesResponseType(typeof(DoctorCapacitySettingDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(StatusCodes.Status403Forbidden)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<DoctorCapacitySettingDto>> Get(long doctorId, CancellationToken ct)
        => Ok(await _service.GetAsync(GetUserId(), doctorId, ct));

    /// <summary>PUT /api/v1/admin/doctors/{doctorId}/capacity — Sửa giới hạn ngày/ca (append version + audit).</summary>
    [HttpPut("doctors/{doctorId:long}/capacity")]
    [ProducesResponseType(typeof(DoctorCapacitySettingDto), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<DoctorCapacitySettingDto>> Update(
        long doctorId,
        [FromBody] UpdateDoctorCapacityRequest request,
        CancellationToken ct)
        => Ok(await _service.UpdateAsync(GetUserId(), doctorId, request, GetIp(), ct));

    /// <summary>DELETE /api/v1/admin/doctors/{doctorId}/capacity — Bỏ giới hạn hiện hành (giữ lịch sử + audit).</summary>
    [HttpDelete("doctors/{doctorId:long}/capacity")]
    [ProducesResponseType(typeof(DoctorCapacitySettingDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<DoctorCapacitySettingDto>> Delete(long doctorId, CancellationToken ct)
        => Ok(await _service.DeleteAsync(GetUserId(), doctorId, GetIp(), ct));

    private long GetUserId()
    {
        var sub = User.FindFirstValue(ClaimTypes.NameIdentifier)
            ?? User.FindFirstValue("sub")
            ?? throw new UnauthorizedAccessException("Token không hợp lệ");
        return long.Parse(sub);
    }

    private string? GetIp()
        => Request.Headers.TryGetValue("X-Forwarded-For", out var ff)
            ? ff.ToString().Split(',')[0].Trim()
            : HttpContext.Connection.RemoteIpAddress?.ToString();
}
