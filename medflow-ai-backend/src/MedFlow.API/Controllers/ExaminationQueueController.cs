using System.Security.Claims;
using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace MedFlow.API.Controllers;

[ApiController]
[Authorize(Roles = $"{RoleNames.Reception},{RoleNames.HospitalAdmin},{RoleNames.SystemAdmin}")]
public sealed class ExaminationQueueController : ControllerBase
{
    private readonly IExaminationQueueService _examinationQueueService;

    public ExaminationQueueController(IExaminationQueueService examinationQueueService)
    {
        _examinationQueueService = examinationQueueService;
    }

    /// <summary>
    /// GET /api/v1/reception/examination-queue — Hiển thị hàng đợi khám bệnh theo điểm dịch vụ / buồng khám cùng trạng thái và thứ tự phục vụ hiện tại (UC28).
    /// Query: <c>date</c> (yyyy-MM-dd, mặc định hôm nay theo giờ server), <c>page</c> (mặc định 1), <c>pageSize</c> (mặc định 20, tối đa 100).
    /// <c>queueDate</c> vẫn được chấp nhận như bí danh cũ của <c>date</c>.
    /// Lọc thêm: <c>departmentId</c> (khoa phòng), <c>activeOnly=true</c> hoặc <c>state=active</c>
    /// (chỉ WAITING/READY/CALLED/IN_PROGRESS). Sắp xếp dashboard: <c>sort=checkin</c> hoặc
    /// <c>orderBy=checkin</c> (giờ check-in tăng dần); mặc định giữ nguyên thứ tự phục vụ.
    /// </summary>
    [HttpGet("/api/v1/reception/examination-queue")]
    [HttpGet("/api/v1/examination-queue")]
    [HttpGet("/api/v1/queues/examination")]
    [HttpGet("/api/v1/reception/queues/examination")]
    [ProducesResponseType<ExaminationQueueResponseDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<ExaminationQueueResponseDto>> GetExaminationQueue(
        [FromQuery] GetExaminationQueueRequest request,
        CancellationToken ct)
    {
        var result = await _examinationQueueService.GetExaminationQueueAsync(GetUserId(), request, ct);
        return Ok(result);
    }

    /// <summary>
    /// GET /api/v1/reception/room-summary — Tóm tắt theo từng phòng khám cho lưới thẻ phòng trên dashboard tiếp đón:
    /// bác sĩ phụ trách, bệnh nhân đang khám, bệnh nhân kế tiếp, đếm waiting/inProgress/completed và phòng tạm ngưng.
    /// Query: <c>date</c> (yyyy-MM-dd, mặc định hôm nay), <c>departmentId</c> (tùy chọn).
    /// </summary>
    [HttpGet("/api/v1/reception/room-summary")]
    [ProducesResponseType<RoomSummaryResponseDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<RoomSummaryResponseDto>> GetRoomSummary(
        [FromQuery] GetRoomSummaryRequest request,
        CancellationToken ct)
        => Ok(await _examinationQueueService.GetRoomSummaryAsync(GetUserId(), request, ct));

    /// <summary>
    /// POST /api/v1/reception/queue-entries/{idOrCode}/early-arrival-backfill — Điều phối bệnh nhân đến sớm / Safe Backfill hoặc giữ chờ khung giờ hẹn (UC28 / M2-044).
    /// </summary>
    [HttpPost("/api/v1/reception/queue-entries/{idOrCode}/early-arrival-backfill")]
    [HttpPost("/api/v1/reception/examination-queue/entries/{idOrCode}/early-arrival-backfill")]
    [ProducesResponseType<EarlyArrivalBackfillResponseDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<EarlyArrivalBackfillResponseDto>> ApplyEarlyArrivalBackfill(
        string idOrCode,
        [FromBody] EarlyArrivalBackfillRequest request,
        CancellationToken ct)
        => Ok(await _examinationQueueService.ApplyEarlyArrivalBackfillAsync(GetUserId(), idOrCode, request, GetIp(), ct));

    /// <summary>
    /// POST /api/v1/reception/queue-entries/{idOrCode}/missed-turn — Đánh dấu Qua lượt (SKIPPED) khi gọi tên nhưng bệnh nhân vắng mặt (UC28 / M2-046).
    /// </summary>
    [HttpPost("/api/v1/reception/queue-entries/{idOrCode}/missed-turn")]
    [HttpPost("/api/v1/reception/examination-queue/entries/{idOrCode}/missed-turn")]
    [ProducesResponseType<QueueTurnActionResponseDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<QueueTurnActionResponseDto>> MarkMissedTurn(
        string idOrCode,
        [FromBody] MarkMissedTurnRequest request,
        CancellationToken ct)
        => Ok(await _examinationQueueService.MarkMissedTurnAsync(GetUserId(), idOrCode, request, GetIp(), ct));

    /// <summary>
    /// POST /api/v1/reception/queue-entries/{idOrCode}/restore-turn — Khôi phục lượt khám từ Qua lượt (SKIPPED) về Sẵn sàng (READY) sau khi xác nhận bệnh nhân có mặt (UC28 / M2-046).
    /// </summary>
    [HttpPost("/api/v1/reception/queue-entries/{idOrCode}/restore-turn")]
    [HttpPost("/api/v1/reception/examination-queue/entries/{idOrCode}/restore-turn")]
    [ProducesResponseType<QueueTurnActionResponseDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<QueueTurnActionResponseDto>> RestoreSkippedTurn(
        string idOrCode,
        [FromBody] RestoreQueueTurnRequest request,
        CancellationToken ct)
        => Ok(await _examinationQueueService.RestoreSkippedTurnAsync(GetUserId(), idOrCode, request, GetIp(), ct));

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

    private string? GetIp() =>
        HttpContext.Request.Headers["X-Forwarded-For"].FirstOrDefault()?.Split(',')[0].Trim()
        ?? HttpContext.Connection.RemoteIpAddress?.ToString();
}
