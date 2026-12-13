namespace MedFlow.Application.DTOs.Visits;

/// <summary>
/// Bộ lọc danh sách rà soát visit chưa hoàn tất (#1006).
/// <c>Status</c> chỉ nhận các trạng thái chưa kết thúc; null = tất cả.
/// </summary>
public sealed record GetPendingVisitReviewRequest(
    int? Page = null,
    int? PageSize = null,
    string? Status = null);

/// <summary>
/// Một visit treo cần lễ tân/quản trị rà soát. KHÔNG phải hành động đóng visit — endpoint chỉ đọc.
/// </summary>
public sealed record PendingVisitReviewItemDto(
    long VisitId,
    string? VisitCode,
    long? PatientId,
    string? PatientCode,
    string? PatientName,
    string Status,
    string StatusLabel,
    string PresenceState,
    DateTime? CheckedInAt,
    DateTime LastActivityAt,
    int DaysPending,
    string? AssignedDoctorName,
    string? ExaminationRoomName,
    PendingVisitReviewQueueTicketDto? QueueTicket);

/// <summary>
/// Vé hàng đợi gần nhất của visit (nếu có), đủ để FE hiển thị số vé/phòng đang gắn.
/// </summary>
public sealed record PendingVisitReviewQueueTicketDto(
    long QueueEntryId,
    string? TicketNo,
    int? QueueNumber,
    string? QueueType,
    string? Status,
    DateOnly? QueueDate,
    string? ServicePointName,
    string? RoomCode,
    string? RoomName);

public sealed record PendingVisitReviewListResponseDto(
    IReadOnlyList<PendingVisitReviewItemDto> Items,
    int Total,
    int Page,
    int PageSize,
    int ThresholdDays,
    DateTime GeneratedAt);
