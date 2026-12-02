using MedFlow.Application.DTOs.Visits;
using MedFlow.Domain.Entities;

namespace MedFlow.Application.Interfaces.Services;

public interface IVisitJourneyService
{
    /// <summary>
    /// Dựng journey cho nhiều lượt khám bằng bộ truy vấn batch cố định (không N+1).
    /// Lượt khám không có dữ liệu vẫn trả journey tối thiểu (WAITING_CONSULTATION).
    /// </summary>
    Task<IReadOnlyDictionary<long, VisitJourneyDto>> GetJourneysAsync(
        IReadOnlyCollection<Visit> visits,
        CancellationToken ct = default);

    /// <summary>Dựng journey cho một lượt khám; null khi lượt khám không tồn tại trong input.</summary>
    Task<VisitJourneyDto?> GetJourneyAsync(
        Visit visit,
        CancellationToken ct = default);

    /// <summary>
    /// Dựng timeline giai đoạn cho một lượt khám. CurrentStep lấy từ cùng một lần Build với journey
    /// để timeline và journey không suy luận hai nơi.
    /// </summary>
    Task<VisitTimelineDto> GetTimelineAsync(
        Visit visit,
        CancellationToken ct = default);

    /// <summary>
    /// Tổng hợp khoản chưa thanh toán (khám/CLS/thuốc chưa thu) cho nhiều lượt khám bằng query batch.
    /// Trả dictionary theo visitId; lượt không có khoản chưa trả có mặt với Amount=0.
    /// </summary>
    Task<IReadOnlyDictionary<long, VisitUnpaidSummaryDto>> GetUnpaidSummariesAsync(
        IReadOnlyCollection<long> visitIds,
        CancellationToken ct = default);
}
