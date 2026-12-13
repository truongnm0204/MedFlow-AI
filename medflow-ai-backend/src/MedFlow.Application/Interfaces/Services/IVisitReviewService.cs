using MedFlow.Application.DTOs.Visits;

namespace MedFlow.Application.Interfaces.Services;

/// <summary>
/// Danh sách rà soát visit chưa hoàn tất (#1006), độc lập với phiếu hẹn trả kết quả.
/// Chỉ đọc: KHÔNG tự đổi status, KHÔNG huỷ chỉ định, KHÔNG auto-close visit.
/// </summary>
public interface IVisitReviewService
{
    Task<PendingVisitReviewListResponseDto> GetPendingReviewListAsync(
        long actorUserId,
        GetPendingVisitReviewRequest? request = null,
        CancellationToken ct = default);
}
