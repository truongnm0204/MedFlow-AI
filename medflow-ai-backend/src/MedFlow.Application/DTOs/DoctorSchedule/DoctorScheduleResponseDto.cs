namespace MedFlow.Application.DTOs.DoctorSchedule;

public sealed record DoctorScheduleResponseDto(
    long DoctorId,
    string DoctorCode,
    string DoctorName,
    string? DepartmentName,
    string? SpecialtyName,
    string FromDate,
    string ToDate,
    DateTime GeneratedAtUtc,
    IReadOnlyList<DoctorScheduleShiftDto> Shifts);
