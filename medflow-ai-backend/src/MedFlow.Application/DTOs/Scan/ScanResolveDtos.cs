namespace MedFlow.Application.DTOs.Scan;

/// <summary>
/// Kết quả quét mã (contract chốt cho FE — plan mục 3).
/// <c>type</c> là union: RETURN_SCHEDULE / APPOINTMENT / VISIT / DIAGNOSTIC_ORDER.
/// Không trả SĐT, ngày sinh, địa chỉ, kết quả CLS hay chẩn đoán.
/// </summary>
public sealed record ScanResolveResponseDto(
    string Type,
    string Code,
    string State,
    string? StateMessage,
    ScanResolveTargetDto? Target,
    IReadOnlyList<string> AllowedActions);

/// <summary>
/// Target dùng chung một shape phẳng cho cả 4 loại phiếu; chỉ các field tương ứng được populate,
/// còn lại null. Nhờ vậy FE không cần union type cho <c>target</c>.
/// <list type="bullet">
/// <item>Mọi loại: <c>patientCode</c>, <c>patientName</c>, <c>status</c>, <c>statusLabel</c>.</item>
/// <item>RETURN_SCHEDULE: <c>scheduleCode</c>, <c>visitCode</c>, <c>scheduledReturnAt</c>, <c>expectedResultAt</c>.</item>
/// <item>APPOINTMENT: <c>appointmentId</c>, <c>appointmentCode</c>, <c>visitCode</c>, <c>scheduledAt</c>,
/// <c>scheduledTimeRange</c>, <c>serviceName</c>, <c>roomName</c>, <c>lateAfter</c>, <c>slotEndsAt</c>,
/// <c>checkInOpensAt</c>.</item>
/// <item>VISIT: <c>visitCode</c>, <c>presenceState</c>, <c>assignedDoctorDisplay</c>, <c>roomName</c>.</item>
/// <item>DIAGNOSTIC_ORDER: <c>diagnosticOrderId</c>, <c>orderCode</c>, <c>visitCode</c>, <c>serviceName</c>,
/// <c>servicePointName</c>, <c>roomName</c>, <c>queueTicketNo</c>.</item>
/// </list>
/// <para>
/// <c>lateAfter</c> = hạn đến muộn = <c>scheduledAt</c> + grace của queue policy (cùng nguồn với check-in),
/// <c>slotEndsAt</c> = giờ kết thúc slot nguyên bản, <c>checkInOpensAt</c> = giờ mở check-in sớm =
/// <c>scheduledAt</c> - N phút (<c>APPOINTMENT/checkin_early_minutes</c>, mặc định 120). Các field này chỉ
/// có khi quét mã lịch hẹn (APPOINTMENT) và lịch hẹn có slot; loại phiếu khác / lịch hẹn không slot trả
/// <c>null</c>.
/// </para>
/// </summary>
public sealed record ScanResolveTargetDto(
    string? ScheduleCode = null,
    string? VisitCode = null,
    string? PatientCode = null,
    string? PatientName = null,
    string? Status = null,
    string? StatusLabel = null,
    DateTime? ScheduledReturnAt = null,
    DateTime? ExpectedResultAt = null,
    long? AppointmentId = null,
    string? AppointmentCode = null,
    DateTime? ScheduledAt = null,
    string? ScheduledTimeRange = null,
    string? ServiceName = null,
    string? RoomName = null,
    string? PresenceState = null,
    string? AssignedDoctorDisplay = null,
    long? DiagnosticOrderId = null,
    string? OrderCode = null,
    string? ServicePointName = null,
    string? QueueTicketNo = null,
    DateTime? LateAfter = null,
    DateTime? SlotEndsAt = null,
    DateTime? CheckInOpensAt = null);
