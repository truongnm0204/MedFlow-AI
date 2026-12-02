namespace MedFlow.Application.DTOs.DoctorDashboard;

public sealed record AssignedPatientEntryDto(
    string Id,
    string QueueNo,
    string PatientName,
    string PatientCode,
    int Age,
    string Gender,
    string ChiefComplaint,
    string AssignedAt,
    string Date,
    string Priority,
    string QueueType,
    string Status,
    string? ArrivalClass = null,
    DateTime? CheckedInAt = null,
    string? PresenceStatus = null,
    bool PresenceConfirmed = false
);
