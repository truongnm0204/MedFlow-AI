namespace MedFlow.Application.DTOs.Capacity;

public sealed record DoctorCapacitySettingDto(
    long DoctorId,
    string DoctorCode,
    string? DoctorName,
    long HospitalId,
    int? DailyPatientLimit,
    int? ShiftPatientLimit,
    int? Version,
    DateTime? EffectiveFrom,
    int? TodayDailyUsed,
    int? TodayShiftUsed,
    string? TodayShiftCode);

public sealed record DoctorCapacityListResponseDto(
    IReadOnlyList<DoctorCapacitySettingDto> Items);

public sealed record UpdateDoctorCapacityRequest(
    long? DoctorId = null,
    int? DailyPatientLimit = null,
    int? ShiftPatientLimit = null);
