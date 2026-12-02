using System.Security.Claims;
using MedFlow.Application.DTOs.Services;
using MedFlow.Application.Services.Services;
using MedFlow.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace MedFlow.API.Controllers;

/// <summary>
/// Hospital Admin configuration of examination price frames and doctor-specific prices (B3 / #98).
/// Only Hospital Admin (and system admin) may configure; no doctor-proposal workflow.
/// </summary>
[ApiController]
[Route("api/v1/admin")]
[Authorize(Roles = $"{RoleNames.HospitalAdmin},{RoleNames.SystemAdmin}")]
public sealed class AdminExaminationPricingController(IExaminationPricingAdminService service) : ControllerBase
{
    /// <summary>GET /api/v1/admin/examination-services/{idOrCode}/price-range — current frame + history.</summary>
    [HttpGet("examination-services/{idOrCode}/price-range")]
    [ProducesResponseType<ExaminationPriceRangeDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<ExaminationPriceRangeDto>> GetPriceRange(
        [FromRoute] string idOrCode,
        [FromQuery] long? hospitalId = null,
        CancellationToken ct = default)
        => Ok(await service.GetServicePriceRangeAsync(RequireUserId(), idOrCode, hospitalId, ct));

    /// <summary>POST|PUT /api/v1/admin/examination-services/{idOrCode}/price-range — set the min/max frame.</summary>
    [HttpPost("examination-services/{idOrCode}/price-range")]
    [HttpPut("examination-services/{idOrCode}/price-range")]
    [ProducesResponseType<ExaminationPriceRangeDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<ExaminationPriceRangeDto>> SetPriceRange(
        [FromRoute] string idOrCode,
        [FromBody] SetExaminationPriceRangeRequest request,
        [FromQuery] long? hospitalId = null,
        CancellationToken ct = default)
        => Ok(await service.SetServicePriceRangeAsync(RequireUserId(), idOrCode, request, hospitalId, GetIp(), ct));

    /// <summary>GET /api/v1/admin/examination-services/{idOrCode}/doctor-prices — doctor prices for one service.</summary>
    [HttpGet("examination-services/{idOrCode}/doctor-prices")]
    [ProducesResponseType<DoctorServicePriceListDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<DoctorServicePriceListDto>> GetDoctorPrices(
        [FromRoute] string idOrCode,
        [FromQuery] long? hospitalId = null,
        CancellationToken ct = default)
        => Ok(await service.GetDoctorServicePricesAsync(RequireUserId(), idOrCode, hospitalId, ct));

    /// <summary>GET /api/v1/admin/doctors/{doctorIdOrCode}/service-prices — FE B3 contract: prices per service for one doctor.</summary>
    [HttpGet("doctors/{doctorIdOrCode}/service-prices")]
    [ProducesResponseType<DoctorServicePriceByDoctorDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<DoctorServicePriceByDoctorDto>> GetDoctorServicePricesByDoctor(
        [FromRoute] string doctorIdOrCode,
        [FromQuery] long? hospitalId = null,
        CancellationToken ct = default)
        => Ok(await service.GetDoctorServicePricesByDoctorAsync(RequireUserId(), doctorIdOrCode, hospitalId, ct));

    /// <summary>PUT|POST /api/v1/admin/doctors/{doctorIdOrCode}/service-prices — FE B3 contract: set/update a doctor price.</summary>
    [HttpPut("doctors/{doctorIdOrCode}/service-prices")]
    [HttpPost("doctors/{doctorIdOrCode}/service-prices")]
    [ProducesResponseType<DoctorServicePriceEntryDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<DoctorServicePriceEntryDto>> SetDoctorServicePriceByDoctor(
        [FromRoute] string doctorIdOrCode,
        [FromBody] SetDoctorServicePriceByDoctorRequest request,
        [FromQuery] long? hospitalId = null,
        CancellationToken ct = default)
        => Ok(await service.SetDoctorServicePriceForDoctorAsync(RequireUserId(), doctorIdOrCode, request, hospitalId, GetIp(), ct));

    /// <summary>POST|PUT /api/v1/admin/examination-services/{idOrCode}/doctor-prices/{doctorIdOrCode} — set a doctor price.</summary>
    [HttpPost("examination-services/{idOrCode}/doctor-prices/{doctorIdOrCode}")]
    [HttpPut("examination-services/{idOrCode}/doctor-prices/{doctorIdOrCode}")]
    [ProducesResponseType<DoctorServicePriceItemDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<DoctorServicePriceItemDto>> SetDoctorPrice(
        [FromRoute] string idOrCode,
        [FromRoute] string doctorIdOrCode,
        [FromBody] SetDoctorServicePriceRequest request,
        [FromQuery] long? hospitalId = null,
        CancellationToken ct = default)
        => Ok(await service.SetDoctorServicePriceAsync(RequireUserId(), idOrCode, doctorIdOrCode, request, hospitalId, GetIp(), ct));

    private long RequireUserId()
    {
        var sub = User.FindFirstValue(ClaimTypes.NameIdentifier) ?? User.FindFirstValue("sub");
        if (string.IsNullOrWhiteSpace(sub) || !long.TryParse(sub, out var userId) || userId <= 0)
        {
            throw new UnauthorizedAccessException("Token không hợp lệ.");
        }

        return userId;
    }

    private string? GetIp() =>
        HttpContext.Request.Headers["X-Forwarded-For"].FirstOrDefault()?.Split(',')[0].Trim()
        ?? HttpContext.Connection.RemoteIpAddress?.ToString();
}
