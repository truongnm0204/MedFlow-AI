using MedFlow.Application.DTOs.Visits;

namespace MedFlow.Application.Interfaces.Services;

public interface IQueueStatusService
{
    Task<QueueEntryStatusDetailDto> GetQueueEntryStatusAsync(
        long actorUserId,
        string idOrCode,
        CancellationToken ct = default);

    Task<UpdateQueueStatusResponseDto> UpdateQueueEntryStatusAsync(
        long actorUserId,
        string idOrCode,
        UpdateQueueStatusRequest request,
        string? ipAddress = null,
        CancellationToken ct = default);

    /// <summary>Gọi một lượt cụ thể (kể cả chưa tới lượt) vào phòng khám — manual early call.</summary>
    Task<CallQueueEntryResponseDto> CallQueueEntryManuallyAsync(
        long actorUserId,
        string idOrCode,
        CallQueueEntryRequest? request = null,
        string? ipAddress = null,
        CancellationToken ct = default);

    Task<UpdateQueuePriorityResponseDto> UpdateQueueEntryPriorityAsync(
        long actorUserId,
        string idOrCode,
        UpdateQueuePriorityRequest request,
        string? ipAddress = null,
        CancellationToken ct = default);

    Task<UpdateQueueStatusResponseDto> CancelQueueEntryAsync(
        long actorUserId,
        string idOrCode,
        CancelQueueEntryRequest request,
        string? ipAddress = null,
        CancellationToken ct = default);
}
