namespace MedFlow.Application.DTOs.Visits;

/// <summary>Lập phiếu hẹn trả kết quả CLS (#873). Staff CLS nhập cả giờ dự kiến có kết quả và giờ hẹn quay lại.</summary>
public sealed record CreateVisitReturnScheduleRequest(
    string? VisitId,
    string? DiagnosticOrderId,
    DateTime ExpectedResultAt,
    DateTime ScheduledReturnAt,
    string? Instructions = null,
    string? Note = null);

public sealed record RescheduleVisitReturnScheduleRequest(
    DateTime ScheduledReturnAt,
    DateTime? ExpectedResultAt = null,
    string? Reason = null);

public sealed record ArriveVisitReturnScheduleRequest(string? Note = null);

public sealed record MarkVisitReturnScheduleNoShowRequest(string? Reason = null);

/// <summary>Huỷ phiếu hẹn trả kết quả (#1007). <c>Reason</c> bắt buộc; <c>Note</c> bổ sung tuỳ chọn.</summary>
public sealed record CancelVisitReturnScheduleRequest(
    string? Reason,
    string? Note = null);

public sealed record PrintVisitReturnScheduleTicketRequest(
    int? Copies = 1,
    string? Reason = null);

public sealed record GetVisitReturnSchedulesRequest(
    string? VisitId = null,
    string? Status = null,
    DateOnly? Date = null,
    DateOnly? FromDate = null,
    DateOnly? ToDate = null,
    int? Limit = null);

public sealed record VisitReturnScheduleDto(
    long Id,
    string ScheduleCode,
    long HospitalId,
    long VisitId,
    string? VisitCode,
    long? PatientId,
    string? PatientCode,
    string? PatientName,
    long? DiagnosticOrderId,
    string? DiagnosticOrderCode,
    DateTime ExpectedResultAt,
    DateTime ScheduledReturnAt,
    string Status,
    string StatusLabel,
    string? Instructions,
    string? Note,
    DateTime? ArrivedAt,
    DateTime? NoShowAt,
    DateTime? IncompleteAt,
    DateTime? CancelledAt,
    string? CancellationReason,
    int RescheduleCount,
    DateTime CreatedAt,
    long? CreatedByUserId,
    string? CreatedByStaffName,
    DateTime? LastStatusChangedAt,
    int Version,
    DateTime IncompleteDeadline,
    bool IsIncompleteDue,
    string? EstimatedCallAt = null,
    string? HoldExpiresAt = null);

public sealed record VisitReturnScheduleListResponseDto(
    IReadOnlyList<VisitReturnScheduleDto> Items,
    int Total);

/// <summary>
/// Dữ liệu in phiếu hẹn trả kết quả theo mẫu Baseline IX.4.
/// Đủ thông tin hành chính + mốc thời gian + hướng dẫn; FE render phiếu, BE không sinh PDF.
/// </summary>
public sealed record VisitReturnScheduleTicketDto(
    string TicketTitle,
    string ScheduleCode,
    string? VisitCode,
    string HospitalName,
    string? HospitalAddress,
    string? DepartmentName,
    string PatientCode,
    string PatientFullName,
    DateOnly? DateOfBirth,
    string? Gender,
    string? Phone,
    string? DoctorName,
    string? DoctorTitle,
    IReadOnlyList<string> OrderCodes,
    IReadOnlyList<string> ServiceNames,
    DateTime ExpectedResultAt,
    DateTime ScheduledReturnAt,
    DateTime IncompleteDeadline,
    string Status,
    string StatusLabel,
    string? Instructions,
    string? Note,
    string ReturnLocation,
    string? CreatedByStaffName,
    DateTime CreatedAt,
    DateTime PrintedAt,
    int Copies,
    string ScanCode,
    string ScanUrl);

public sealed record VisitReturnScheduleSweepSummary(
    int IncompleteMarkedCount,
    int EarlyNotificationCount,
    int DelayedNotificationCount);
