namespace MedFlow.Application.DTOs.DoctorSchedule;

public sealed record ShiftPatientListResponseDto(
    long SlotId,
    string SlotCode,
    string Date,
    string StartTime,
    string EndTime,
    long DoctorId,
    string DoctorName,
    long? RoomId,
    string? RoomCode,
    string? RoomName,
    long? ServiceId,
    string? ServiceName,
    IReadOnlyList<ShiftPatientDto> Patients);
