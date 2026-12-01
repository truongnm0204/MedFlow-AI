namespace MedFlow.Application.DTOs.Reception;

/// <summary>
/// POST /api/v1/reception/appointments/{idOrCode}/cancel — hủy lịch tại quầy khi bệnh nhân
/// không đồng ý khung giờ thay thế. reason bắt buộc (1-500 ký tự).
/// </summary>
public sealed record ReceptionCancelAppointmentRequest(string? Reason);

public sealed record ReceptionCancelAppointmentResponseDto(
    long AppointmentId,
    string AppointmentCode,
    string Status,
    DateTime CancelledAt,
    string Reason);
