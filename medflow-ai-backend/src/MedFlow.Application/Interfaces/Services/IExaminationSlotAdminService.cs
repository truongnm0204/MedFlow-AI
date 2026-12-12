using MedFlow.Application.DTOs.ExaminationSlots;

namespace MedFlow.Application.Interfaces.Services;

public interface IExaminationSlotAdminService
{
    Task<ExaminationSlotAdminListResponseDto> GetExaminationSlotListAsync(
        long actorUserId,
        GetExaminationSlotListRequest request,
        CancellationToken ct = default);

    Task<ExaminationSlotAdminItemDto> CreateExaminationSlotAsync(
        long actorUserId,
        CreateExaminationSlotRequest request,
        CancellationToken ct = default,
        string? ipAddress = null);

    Task<ExaminationSlotAdminItemDto> UpdateExaminationSlotAsync(
        long actorUserId,
        long id,
        UpdateExaminationSlotRequest request,
        CancellationToken ct = default,
        string? ipAddress = null);

    Task<CloseExaminationSlotResponseDto> CloseExaminationSlotAsync(
        long? actorUserId,
        string idOrCode,
        CloseExaminationSlotRequest request,
        string? ipAddress = null,
        CancellationToken ct = default);

    Task<BatchCloseExaminationSlotsResponseDto> BatchCloseExaminationSlotsAsync(
        long? actorUserId,
        BatchCloseExaminationSlotsRequest request,
        string? ipAddress = null,
        CancellationToken ct = default);

    Task<BulkAffectedBookingsResponseDto> BulkCancelAffectedBookingsAsync(
        long? actorUserId,
        BulkCancelAffectedBookingsRequest request,
        string? ipAddress = null,
        CancellationToken ct = default);

    Task<BulkAffectedBookingsResponseDto> BulkRescheduleAffectedBookingsAsync(
        long? actorUserId,
        BulkRescheduleAffectedBookingsRequest request,
        string? ipAddress = null,
        CancellationToken ct = default);

    Task<CloseExaminationSlotResponseDto> ReopenExaminationSlotAsync(
        long? actorUserId,
        string idOrCode,
        ReopenExaminationSlotRequest? request = null,
        string? ipAddress = null,
        CancellationToken ct = default);
}

