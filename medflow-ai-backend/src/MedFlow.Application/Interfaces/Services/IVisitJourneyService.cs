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
}
