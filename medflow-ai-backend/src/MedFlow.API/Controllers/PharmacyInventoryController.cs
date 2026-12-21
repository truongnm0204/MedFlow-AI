using System.Security.Claims;
using MedFlow.Application.DTOs.Pharmacy;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace MedFlow.API.Controllers;

[ApiController]
[Route("api/v1/pharmacy/inventory")]
[Authorize(Roles = RoleNames.PharmacyStaff)]
public sealed class PharmacyInventoryController(IPharmacyInventoryService service) : ControllerBase
{
    /// <summary>
    /// GET /api/v1/pharmacy/inventory/batches — Danh sách lô thuốc trong kho (tab "Lô thuốc &amp; hạn dùng"),
    /// phân trang DB, kèm tồn khả dụng = tồn kho − giữ chỗ ACTIVE còn hiệu lực. Chỉ đọc.
    /// </summary>
    [HttpGet("batches")]
    [ProducesResponseType<PharmacyInventoryBatchesResponseDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    public async Task<ActionResult<PharmacyInventoryBatchesResponseDto>> GetBatches(
        [FromQuery] GetPharmacyInventoryBatchesRequest request,
        CancellationToken ct)
        => Ok(await service.GetBatchesAsync(GetUserId(), request, ct));

    /// <summary>
    /// GET /api/v1/pharmacy/inventory/reservations — Danh sách giữ chỗ thuốc đang ACTIVE (tab "Giữ chỗ"),
    /// join đơn thuốc/bệnh nhân/thuốc/lô, phân trang DB. Chỉ đọc.
    /// </summary>
    [HttpGet("reservations")]
    [ProducesResponseType<PharmacyInventoryReservationsResponseDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    public async Task<ActionResult<PharmacyInventoryReservationsResponseDto>> GetReservations(
        [FromQuery] GetPharmacyInventoryReservationsRequest request,
        CancellationToken ct)
        => Ok(await service.GetReservationsAsync(GetUserId(), request, ct));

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
