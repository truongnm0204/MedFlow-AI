namespace MedFlow.Application.DTOs.Visits;

public sealed record AdministrativeCheckoutStatusDto(
    long VisitId,
    string? VisitCode,
    string? VisitStatus,
    bool ClinicalCompleted,
    DateTime? ClinicalCompletedAt,
    string AdministrativeStatus,
    DateTime? CheckedOutAt,
    long? CheckedOutByUserId,
    string? CheckedOutByStaffName,
    string? Note,
    decimal TotalUnpaidChargeAmount,
    decimal ExceptionCoveredAmount,
    decimal NetOutstandingDebt,
    string Currency,
    bool CanCheckOut,
    bool Blocked,
    IReadOnlyList<string> BlockingReasons,
    IReadOnlyList<long> OpenExceptionIds);

public sealed record AdministrativeCheckoutRequestDto(string? Note);
