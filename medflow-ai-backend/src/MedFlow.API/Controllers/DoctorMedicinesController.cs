using System.Security.Claims;
using MedFlow.Application.DTOs.Doctors;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace MedFlow.API.Controllers;

[ApiController]
[Route("api/v1/doctor/medicines")]
[Authorize(Roles = RoleNames.Doctor)]
public sealed class DoctorMedicinesController : ControllerBase
{
    private readonly IDoctorMedicineCatalogService _medicineCatalogService;

    public DoctorMedicinesController(IDoctorMedicineCatalogService medicineCatalogService)
    {
        _medicineCatalogService = medicineCatalogService;
    }

    /// <summary>
    /// GET /api/v1/doctor/medicines — Tra cứu danh mục thuốc đang hoạt động phục vụ kê đơn (read-only, vai trò Bác sĩ).
    /// </summary>
    [HttpGet]
    [ProducesResponseType<DoctorMedicineCatalogResponseDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    public async Task<ActionResult<DoctorMedicineCatalogResponseDto>> SearchMedicines(
        [FromQuery] string? q = null,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 20,
        CancellationToken ct = default)
    {
        var result = await _medicineCatalogService.SearchAsync(
            GetUserId(),
            new GetDoctorMedicinesRequest(q, page, pageSize),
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
}
