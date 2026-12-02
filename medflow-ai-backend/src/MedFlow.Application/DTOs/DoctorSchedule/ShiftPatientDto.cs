namespace MedFlow.Application.DTOs.DoctorSchedule;

/// <summary>
/// Minimal patient information for a registered shift appointment. Deliberately excludes
/// national ID, phone, email, address and clinical notes (PHI/PII minimisation).
/// </summary>
public sealed record ShiftPatientDto(
    long AppointmentId,
    string AppointmentCode,
    long? VisitId,
    string PatientCode,
    string PatientName,
    string Status,
    string AppointmentStatus,
    string? VisitStatus,
    string ScheduledTime);
