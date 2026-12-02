namespace MedFlow.Application.DTOs.Visits;

public sealed record GetRoomSummaryRequest(
    string? Date = null,
    string? QueueDate = null,
    long? DepartmentId = null);

/// <summary>
/// Tóm tắt theo phòng khám cho lưới thẻ phòng trên dashboard tiếp đón.
/// Tái sử dụng dữ liệu examination-queue (queue entries + visits + rooms), không có bảng mới.
/// </summary>
public sealed record RoomSummaryResponseDto(
    string QueueDate,
    DateTime GeneratedAtUtc,
    int TotalRooms,
    int ActiveRooms,
    int SuspendedRooms,
    int WaitingCount,
    int InProgressCount,
    int CompletedCount,
    IReadOnlyList<RoomSummaryItemDto> Rooms);

public sealed record RoomSummaryItemDto(
    string ServicePointId,
    long? RoomId,
    string RoomCode,
    string RoomName,
    string DepartmentName,
    string DoctorName,
    bool IsActive,
    string Status,
    string? CurrentPatientName,
    string? CurrentTicketNo,
    string? NextPatientName,
    string? NextTicketNo,
    int WaitingCount,
    int InProgressCount,
    int CompletedCount,
    int SkippedCount);
