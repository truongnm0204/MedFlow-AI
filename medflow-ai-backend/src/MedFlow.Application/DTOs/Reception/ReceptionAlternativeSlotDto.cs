namespace MedFlow.Application.DTOs.Reception;

/// <summary>
/// Khung giờ thay thế cùng ngày/cùng dịch vụ cho lễ tân đổi bác sĩ trước check-in.
/// Không chứa PII bệnh nhân.
/// </summary>
public sealed record ReceptionAlternativeSlotDto(
    long SlotId,
    long DoctorId,
    string DoctorName,
    string RoomCode,
    string RoomName,
    DateTime StartsAt,
    string TimeRange,
    string Shift,
    int? RemainingSlots);
