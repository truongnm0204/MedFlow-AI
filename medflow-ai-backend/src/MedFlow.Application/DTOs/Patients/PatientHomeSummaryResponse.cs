namespace MedFlow.Application.DTOs.Patients;

public sealed record PatientHomeMetricsDto(
    int UpcomingAppointmentsCount,
    int FamilyMembersCount,
    int CompletedVisitsCount,
    int ActivePrescriptionsCount);

public sealed record PatientHomeUpcomingAppointmentDto(
    string Id,
    string AppointmentCode,
    string SpecialtyName,
    string DoctorName,
    string RoomName,
    string ScheduledDate,
    string ScheduledTime,
    string PatientName,
    string Status);

public sealed record PatientHomeSummaryResponse(
    string PatientCode,
    string FullName,
    bool IsVerified,
    PatientHomeMetricsDto Metrics,
    IReadOnlyList<PatientHomeUpcomingAppointmentDto> UpcomingAppointments,
    string LastUpdatedLabel);
