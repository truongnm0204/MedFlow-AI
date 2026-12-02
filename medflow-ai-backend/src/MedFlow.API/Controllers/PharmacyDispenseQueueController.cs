using System.Security.Claims;
using MedFlow.Application.DTOs.Pharmacy;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace MedFlow.API.Controllers;

[ApiController]
[Route("api/v1/pharmacy/dispense-queue")]
[Route("api/v1/pharmacy/dispensing-queue")]
[Authorize(Roles = RoleNames.PharmacyStaff)]
public sealed class PharmacyDispenseQueueController(IPharmacyDispenseQueueService service) : ControllerBase
{
    /// <summary>
    /// GET /api/v1/pharmacy/dispense-queue — Hàng đợi workbench nhà thuốc (phân trang DB, tab, counts).
    /// Alias tương thích: /api/v1/pharmacy/dispensing-queue.
    /// </summary>
    [HttpGet]
    [ProducesResponseType<PharmacyQueueResponseDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    public async Task<ActionResult<PharmacyQueueResponseDto>> GetQueue(
        [FromQuery] GetPharmacyDispenseQueueRequest request,
        CancellationToken ct)
        => Ok(await service.GetQueueAsync(GetUserId(), request, ct));

    private long GetUserId()
    {
        var sub = User.FindFirstValue(ClaimTypes.NameIdentifier) ?? User.FindFirstValue("sub");
        if (!long.TryParse(sub, out var userId) || userId <= 0)
        {
            throw new UnauthorizedAccessException("Token không hợp lệ");
        }

        return userId;
    }
}
