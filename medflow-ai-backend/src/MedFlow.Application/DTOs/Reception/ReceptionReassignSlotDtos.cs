namespace MedFlow.Application.DTOs.Reception;

/// <summary>
/// POST /api/v1/reception/appointments/{idOrCode}/reassign-slot.
/// targetSlotId là slotId (long) lấy từ alternative-slots.
/// </summary>
public sealed record ReceptionReassignSlotRequest(
    long? TargetSlotId,
    string? Reason);

public sealed record ReceptionReassignSlotResponseDto(
    long AppointmentId,
    string AppointmentCode,
    long NewAppointmentId,
    string NewAppointmentCode,
    long TargetSlotId,
    long DoctorId,
    string DoctorName,
    string RoomCode,
    string RoomName,
    DateTime StartsAt,
    string TimeRange,
    string Status);
