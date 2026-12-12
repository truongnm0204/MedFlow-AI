using System.Security.Claims;
using MedFlow.Application.DTOs.Doctors;
using MedFlow.Application.Services.Doctors;
using MedFlow.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.ModelBinding;

namespace MedFlow.API.Controllers;

[ApiController]
[Route("api/v1/admin/doctors")]
[Authorize(Roles = $"{RoleNames.HospitalAdmin},{RoleNames.SystemAdmin}")]
public sealed class AdminDoctorsController : ControllerBase
{
    private readonly IDoctorAdminService _doctorAdminService;

    public AdminDoctorsController(IDoctorAdminService doctorAdminService)
    {
        _doctorAdminService = doctorAdminService;
    }

    /// <summary>GET /api/v1/admin/doctors — Lấy danh sách bác sĩ quản trị với tìm kiếm, lọc theo khoa phòng/chuyên khoa/trạng thái và phân trang.</summary>
    [HttpGet]
    [ProducesResponseType<DoctorAdminListResponseDto>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(StatusCodes.Status403Forbidden)]
    public async Task<ActionResult<DoctorAdminListResponseDto>> GetDoctorList(
        [FromQuery] GetDoctorListAdminRequest request,
        CancellationToken ct)
    {
        var result = await _doctorAdminService.GetDoctorListAsync(GetRequiredUserId(), request, ct);
        return Ok(result);
    }

    /// <summary>GET /api/v1/admin/doctors/specialties — Lấy danh mục chuyên khoa đang hoạt động từ DB.</summary>
    [HttpGet("specialties")]
    [ProducesResponseType<IReadOnlyList<DoctorSpecialtyOptionDto>>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(StatusCodes.Status403Forbidden)]
    public async Task<ActionResult<IReadOnlyList<DoctorSpecialtyOptionDto>>> GetSpecialties(
        CancellationToken ct)
    {
        var result = await _doctorAdminService.GetSpecialtyOptionsAsync(GetRequiredUserId(), ct);
        return Ok(result);
    }

    /// <summary>POST /api/v1/admin/doctors — Tạo mới hồ sơ bác sĩ dựa trên nhân sự (Staff) hợp lệ.</summary>
    [HttpPost]
    [ProducesResponseType<DoctorAdminListItemDto>(StatusCodes.Status201Created)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<DoctorAdminListItemDto>> CreateDoctor(
        [FromBody] CreateDoctorRequest request,
        CancellationToken ct)
    {
        try
        {
            var result = await _doctorAdminService.CreateDoctorAsync(GetRequiredUserId(), request, ct);
            return StatusCode(StatusCodes.Status201Created, result);
        }
        catch (KeyNotFoundException ex)
        {
            return NotFound(new ProblemDetails
            {
                Title = "Không tìm thấy dữ liệu liên quan",
                Detail = ex.Message,
                Status = StatusCodes.Status404NotFound
            });
        }
        catch (ArgumentException ex)
        {
            return BadRequest(new ProblemDetails
            {
                Title = "Dữ liệu không hợp lệ",
                Detail = ex.Message,
                Status = StatusCodes.Status400BadRequest
            });
        }
        catch (InvalidOperationException ex)
        {
            return Conflict(new ProblemDetails
            {
                Title = "Xung đột dữ liệu",
                Detail = ex.Message,
                Status = StatusCodes.Status409Conflict
            });
        }
    }

    /// <summary>PUT /api/v1/admin/doctors/{id} — Cập nhật thông tin chuyên khoa, khoa phòng, học vị, hồ sơ hành nghề và trạng thái hoạt động của bác sĩ.</summary>
    [HttpPut("{id}")]
    [ProducesResponseType<DoctorAdminListItemDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<DoctorAdminListItemDto>> UpdateDoctor(
        [FromRoute] string id,
        [FromBody] UpdateDoctorAdminRequest request,
        CancellationToken ct)
    {
        var result = await _doctorAdminService.UpdateDoctorAsync(
            GetRequiredUserId(),
            id,
            request,
            GetIp(),
            ct);
        return Ok(result);
    }

    /// <summary>GET /api/v1/admin/doctors/{idOrCode}/services — Lấy danh sách dịch vụ khám và trạng thái phân quyền của bác sĩ.</summary>
    [HttpGet("{idOrCode}/services")]
    [ProducesResponseType<DoctorServiceAuthorizationsResponseDto>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<DoctorServiceAuthorizationsResponseDto>> GetDoctorServices(
        [FromRoute] string idOrCode,
        CancellationToken ct)
    {
        var result = await _doctorAdminService.GetDoctorServiceAuthorizationsAsync(
            GetRequiredUserId(),
            idOrCode,
            ct);
        return Ok(result);
    }

    /// <summary>PUT /api/v1/admin/doctors/{idOrCode}/services — Cập nhật danh sách dịch vụ khám bác sĩ được phép thực hiện.</summary>
    [HttpPut("{idOrCode}/services")]
    [ProducesResponseType<DoctorServiceAuthorizationsResponseDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<DoctorServiceAuthorizationsResponseDto>> UpdateDoctorServices(
        [FromRoute] string idOrCode,
        [FromBody(EmptyBodyBehavior = EmptyBodyBehavior.Allow)] UpdateDoctorServiceAuthorizationsRequest? request,
        CancellationToken ct)
    {
        var result = await _doctorAdminService.UpdateDoctorServiceAuthorizationsAsync(
            GetRequiredUserId(),
            idOrCode,
            request,
            GetIp(),
            ct);
        return Ok(result);
    }

    /// <summary>POST|PATCH|PUT /api/v1/admin/doctors/{idOrCode}/deactivate hoặc DELETE {idOrCode} — Ngừng hoạt động bác sĩ (UC49 / #188).</summary>
    [HttpPost("{idOrCode}/deactivate")]
    [HttpPatch("{idOrCode}/deactivate")]
    [HttpPut("{idOrCode}/deactivate")]
    [HttpDelete("{idOrCode}")]
    [ProducesResponseType<DeactivateDoctorResponseDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<DeactivateDoctorResponseDto>> DeactivateDoctor(
        [FromRoute] string idOrCode,
        [FromBody(EmptyBodyBehavior = EmptyBodyBehavior.Allow)] DeactivateDoctorRequest? request = null,
        CancellationToken ct = default)
    {
        var result = await _doctorAdminService.DeactivateDoctorAsync(
            GetRequiredUserId(),
            idOrCode,
            request ?? new DeactivateDoctorRequest(),
            GetIp(),
            ct);
        return Ok(result);
    }

    /// <summary>POST|PATCH|PUT /api/v1/admin/doctors/{idOrCode}/reactivate — Kích hoạt lại bác sĩ đã ngừng hoạt động (UC49 / #188).</summary>
    [HttpPost("{idOrCode}/reactivate")]
    [HttpPatch("{idOrCode}/reactivate")]
    [HttpPut("{idOrCode}/reactivate")]
    [ProducesResponseType<DeactivateDoctorResponseDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<DeactivateDoctorResponseDto>> ReactivateDoctor(
        [FromRoute] string idOrCode,
        [FromBody(EmptyBodyBehavior = EmptyBodyBehavior.Allow)] ReactivateDoctorRequest? request = null,
        CancellationToken ct = default)
    {
        var result = await _doctorAdminService.ReactivateDoctorAsync(
            GetRequiredUserId(),
            idOrCode,
            request,
            GetIp(),
            ct);
        return Ok(result);
    }

    private long? GetUserId()
    {
        var sub = User.FindFirstValue(ClaimTypes.NameIdentifier)
            ?? User.FindFirstValue("sub");

        if (string.IsNullOrWhiteSpace(sub) || !long.TryParse(sub, out var userId))
        {
            return null;
        }

        return userId;
    }

    private long GetRequiredUserId()
    {
        return GetUserId() ?? throw new UnauthorizedAccessException("Token không hợp lệ");
    }

    private string? GetIp() =>
        HttpContext.Request.Headers["X-Forwarded-For"].FirstOrDefault()?.Split(',')[0].Trim()
        ?? HttpContext.Connection.RemoteIpAddress?.ToString();
}
