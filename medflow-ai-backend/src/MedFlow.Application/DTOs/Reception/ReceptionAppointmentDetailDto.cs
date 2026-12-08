namespace MedFlow.Application.DTOs.Reception;

/// <summary>
/// Chi tiết lịch hẹn tối thiểu để lễ tân đối chiếu và check-in tại quầy.
/// Không chứa PII ngoài các field cần cho bước check-in; CCCD chỉ trả bản che,
/// <c>null</c> khi hồ sơ chưa xác thực CCCD.
/// </summary>
public sealed record ReceptionAppointmentDetailDto(
    long AppointmentId,
    string AppointmentCode,
    string PatientCode,
    string PatientName,
    string Gender,
    int? BirthYear,
    string? IdentityCard,
    string PhoneNumber,
    string DoctorName,
    string Department,
    string RoomName,
    DateTime? ScheduledAt,
    string TimeRange,
    string Status,
    bool RescheduleRequired,
    string? Reason = null,
    DateOnly? AppointmentDate = null,
    DateOnly? DateOfBirth = null,
    DateTime? LateAfter = null,
    DateTime? SlotEndsAt = null,
    DateTime? CheckInOpensAt = null,
    DateTime? CheckInClosesAt = null,
    bool? CheckInWindowClosed = null);
