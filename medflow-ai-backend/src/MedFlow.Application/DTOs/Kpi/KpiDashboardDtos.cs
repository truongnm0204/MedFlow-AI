namespace MedFlow.Application.DTOs.Kpi;

/// <summary>
/// Query options for KPI dashboards. <see cref="Period"/> accepts DAY or WEEK (default DAY);
/// <see cref="Date"/> anchors the period and defaults to the current hospital date.
/// </summary>
public sealed record GetKpiDashboardRequest(
    string? Period = null,
    DateOnly? Date = null,
    long? DepartmentId = null);

public sealed record KpiRangeDto(
    DateOnly FromDate,
    DateOnly ToDate,
    string Period,
    DateTime GeneratedAtUtc,
    DateTime GeneratedAtLocal);

public sealed record KpiHourlyPointDto(
    int Hour,
    string Label,
    int Count);

public sealed record DoctorKpiStatsDto(
    int AssignedPatients,
    int WaitingNow,
    int InDiagnosticsNow,
    double? AverageConsultationMinutes,
    double? AverageWaitMinutes,
    int CompletedInPeriod,
    double DiagnosticOrderRatePercent,
    int DiagnosticVisitCount,
    int AssignedVisitCount,
    IReadOnlyList<KpiHourlyPointDto> VisitsByHour);

public sealed record DoctorKpiDashboardResponseDto(
    long DoctorId,
    string DoctorCode,
    string DoctorName,
    long HospitalId,
    string HospitalCode,
    string HospitalName,
    KpiRangeDto Range,
    DoctorKpiStatsDto Stats);

public sealed record ReceptionIntakeCapacityDto(
    int SlotCapacity,
    int BookedAppointments,
    int IntakeVisits,
    double UtilizationPercent);

public sealed record ReceptionArrivalBreakdownDto(
    int Early,
    int OnTimeOrGrace,
    int Late);

public sealed record ReceptionPaymentsCollectedDto(
    int Count,
    decimal TotalAmount,
    decimal CashAmount,
    decimal VietQrAmount,
    decimal OtherAmount);

public sealed record ReceptionKpiStatsDto(
    int AppointmentsAwaitingCheckIn,
    ReceptionIntakeCapacityDto IntakeCapacity,
    int EarlyBackfillCount,
    int LateRecoveryCount,
    int DueAppointments,
    int NoShowAppointments,
    double NoShowRatePercent,
    int WalkInVisits,
    int ScheduledVisits,
    ReceptionArrivalBreakdownDto ArrivalBreakdown,
    IReadOnlyList<KpiHourlyPointDto> CheckInsByHour,
    ReceptionPaymentsCollectedDto PaymentsCollected);

public sealed record ReceptionKpiDashboardResponseDto(
    long HospitalId,
    string HospitalCode,
    string HospitalName,
    KpiRangeDto Range,
    ReceptionKpiStatsDto Stats);

public sealed record AdminRoomUtilizationDto(
    int ActiveRooms,
    int RoomsUsed,
    double UtilizationPercent);

public sealed record AdminDoctorCapacityDto(
    int ActiveDoctors,
    int DoctorsWithSlots,
    int SlotCapacity,
    int BookedAppointments,
    double SlotUtilizationPercent,
    int CompletedVisits,
    double CompletedVisitsPerDoctor);

public sealed record AdminKpiStatsDto(
    AdminRoomUtilizationDto RoomUtilization,
    AdminDoctorCapacityDto DoctorCapacity,
    IReadOnlyList<KpiHourlyPointDto>? VisitsByHour = null);

public sealed record AdminKpiDashboardResponseDto(
    long HospitalId,
    string HospitalCode,
    string HospitalName,
    KpiRangeDto Range,
    AdminKpiStatsDto Stats);
