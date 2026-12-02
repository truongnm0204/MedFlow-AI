namespace MedFlow.Application.DTOs.Pharmacy;

/// <summary>Body for marking a hospital prescription as not collected at the hospital pharmacy.</summary>
public sealed record MarkPrescriptionNotCollectedRequest(
    string? Reason,
    string? Note = null);

/// <summary>
/// Result of the not-collected transition. <paramref name="PrescriptionId"/> stays nullable so the
/// contract is usable even if the id cannot be resolved from a legacy code path.
/// </summary>
public sealed record PrescriptionNotCollectedResponseDto(
    long? PrescriptionId,
    string PrescriptionCode,
    string Status,
    string? QueueEntryStatus,
    string? VisitStatus,
    DateTime? ClosedAt);
