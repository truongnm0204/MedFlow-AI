namespace MedFlow.Application.DTOs.Reception;

/// <summary>Query for the reception dispatch screen when the patient registered a specific doctor.</summary>
public sealed class ReceptionDoctorDispatchQuery
{
    /// <summary>Examination service id. Provide this or <see cref="ServiceCode"/>.</summary>
    public string? ServiceId { get; set; }

    /// <summary>Examination service code. Provide this or <see cref="ServiceId"/>.</summary>
    public string? ServiceCode { get; set; }

    /// <summary>Hospital-local timestamp (<c>yyyy-MM-ddTHH:mm:ss</c>), e.g. the registered slot start.</summary>
    public string? ScheduledAt { get; set; }

    /// <summary>When false, the response omits alternative doctors even when capacity is low.</summary>
    public bool? IncludeSuggestions { get; set; }
}

/// <summary>Query for the reception dispatch screen when the patient registered a service.</summary>
public sealed class ReceptionServiceDoctorDispatchQuery
{
    /// <summary>Hospital-local timestamp (<c>yyyy-MM-ddTHH:mm:ss</c>); resolves the date and shift.</summary>
    public string? ScheduledAt { get; set; }

    /// <summary>1-based page number. Default 1.</summary>
    public int? Page { get; set; }

    /// <summary>Page size 1..100. Default 20.</summary>
    public int? PageSize { get; set; }
}

public sealed record DispatchServiceSummaryDto(
    long ServiceId,
    string ServiceCode,
    string ServiceName,
    long? DepartmentId,
    string? DepartmentName);

public sealed record DispatchCapacityDto(
    DateOnly Date,
    string ShiftCode,
    int DailyUsed,
    int? DailyLimit,
    int? DailyRemaining,
    int ShiftUsed,
    int? ShiftLimit,
    int? ShiftRemaining,
    bool IsDailyFull,
    bool IsShiftFull,
    bool IsOverCapacity,
    bool IsNearCapacity);

public sealed record DispatchPriceDto(
    decimal Amount,
    string PriceSource,
    string Version);

/// <summary>
/// One doctor option. <see cref="IsEligible"/> combines the service eligibility gate and
/// remaining capacity; <see cref="EligibilityStatus"/> keeps the raw
/// <c>DoctorServiceEligibilityStatus</c> value so the UI can explain a hard block.
/// </summary>
public sealed record DispatchDoctorDto(
    long DoctorId,
    string DoctorCode,
    string DoctorName,
    string? ProfessionalTitle,
    long? SpecialtyId,
    string? SpecialtyCode,
    string? SpecialtyName,
    long? DepartmentId,
    string? DepartmentCode,
    string? DepartmentName,
    bool IsActive,
    bool IsServiceAuthorized,
    bool IsEligible,
    string EligibilityStatus,
    string? ExclusionReason,
    DispatchCapacityDto Capacity,
    DispatchPriceDto? EstimatedPrice,
    string? Reason);

public sealed record ReceptionDoctorModeResponseDto(
    string Mode,
    long HospitalId,
    DateTime ScheduledAt,
    string ShiftCode,
    DispatchServiceSummaryDto Service,
    DispatchDoctorDto Doctor,
    bool IsOverCapacity,
    bool IsNearCapacity,
    bool RequiresAlternative,
    IReadOnlyList<string> Warnings,
    IReadOnlyList<DispatchDoctorDto> Suggestions);

public sealed record ReceptionServiceDoctorsResponseDto(
    string Mode,
    long HospitalId,
    DateTime ScheduledAt,
    string ShiftCode,
    DispatchServiceSummaryDto Service,
    int Page,
    int PageSize,
    int Total,
    int TotalPages,
    IReadOnlyList<DispatchDoctorDto> Items,
    IReadOnlyList<DispatchDoctorDto> ExcludedDoctors);
