namespace MedFlow.Application.DTOs.Reception;

public sealed record ReceptionUpcomingAppointmentDto(
    long AppointmentId,
    string? AppointmentCode,
    long PatientId,
    string PatientCode,
    string PatientName,
    string? Phone,
    DateTime? ScheduledAt,
    string? DoctorName,
    string? DepartmentName,
    string? RoomName,
    string Status);

public sealed record ReceptionUpcomingAppointmentsResponseDto(
    DateTime GeneratedAt,
    DateTime From,
    DateTime To,
    int Days,
    int Total,
    IReadOnlyList<ReceptionUpcomingAppointmentDto> Items);
