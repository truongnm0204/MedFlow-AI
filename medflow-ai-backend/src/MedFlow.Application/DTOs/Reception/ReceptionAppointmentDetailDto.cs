namespace MedFlow.Application.DTOs.Reception;

/// <summary>
/// Chi tiết lịch hẹn tối thiểu để lễ tân đối chiếu và check-in tại quầy.
/// Không chứa PII ngoài các field cần cho bước check-in; CCCD chỉ trả bản che.
/// </summary>
public sealed record ReceptionAppointmentDetailDto(
    long AppointmentId,
    string AppointmentCode,
    string PatientCode,
    string PatientName,
    string Gender,
    int? BirthYear,
    string IdentityCard,
    string PhoneNumber,
    string DoctorName,
    string Department,
    string RoomName,
    DateTime? ScheduledAt,
    string TimeRange,
    string Status,
    bool RescheduleRequired);
