using System.Security.Claims;
using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace MedFlow.API.Controllers;

/// <summary>
/// Danh sách rà soát visit chưa hoàn tất (#1006). Chỉ đọc — không đổi trạng thái/không huỷ chỉ định.
/// </summary>
[ApiController]
[Authorize(Roles = $"{RoleNames.Reception},{RoleNames.HospitalAdmin},{RoleNames.SystemAdmin}")]
public sealed class VisitReviewController : ControllerBase
{
    private readonly IVisitReviewService _service;

    public VisitReviewController(IVisitReviewService service)
    {
        _service = service;
    }

    /// <summary>
    /// GET /api/v1/visits/review/pending — Danh sách visit treo quá mốc cấu hình, phân trang.
    /// Query: page (default 1), pageSize (default 20, max 100), status (tuỳ chọn).
    /// </summary>
    [HttpGet("/api/v1/visits/review/pending")]
    [HttpGet("/api/v1/reception/visits/review/pending")]
    [ProducesResponseType<PendingVisitReviewListResponseDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    public async Task<ActionResult<PendingVisitReviewListResponseDto>> GetPendingReviewList(
        [FromQuery] GetPendingVisitReviewRequest? request = null,
        CancellationToken ct = default)
        => Ok(await _service.GetPendingReviewListAsync(GetUserId(), request, ct));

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
