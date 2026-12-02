using System.Security.Claims;
using MedFlow.Application.DTOs.Pharmacy;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace MedFlow.API.Controllers;

[ApiController]
[Route("api/v1/pharmacy/dispense-context")]
[Authorize(Roles = RoleNames.PharmacyStaff)]
public sealed class PharmacyDispenseContextController(IPharmacyDispenseContextService service) : ControllerBase
{
    /// <summary>
    /// GET /api/v1/pharmacy/dispense-context/{idOrCode} — Một query trả payment/reservation/stock/items + 4 bước stepper.
    /// </summary>
    [HttpGet("{idOrCode}")]
    [ProducesResponseType<PharmacyDispenseContextDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<PharmacyDispenseContextDto>> GetContext(
        string idOrCode,
        CancellationToken ct)
        => Ok(await service.GetContextAsync(GetUserId(), idOrCode, ct));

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
