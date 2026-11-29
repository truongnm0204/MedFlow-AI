namespace MedFlow.Domain.Constants;

public static class VisitChargeTypes
{
    public const string Examination = "EXAMINATION";
    public const string Diagnostic = "DIAGNOSTIC";

    /// <summary>Medicine dispensed by the hospital pharmacy (#866, BF-03 CL-4/CL-5, owner decision D1).</summary>
    public const string Medicine = "MEDICINE";
}

public static class VisitChargeStatuses
{
    public const string Active = "ACTIVE";
    public const string Cancelled = "CANCELLED";
    public const string PaidNotPerformed = "PAID_NOT_PERFORMED";
    public const string CancelledRefundPending = "CANCELLED_REFUND_PENDING";
}

/// <summary>
/// Projection of the richer charge lifecycle + settlement model onto the business-baseline
/// UNPAID / PAID / CANCELLED vocabulary (ADR-0063, owner 12a). The persisted fields remain the
/// source of truth; this type only maps for baseline-facing reporting/contracts.
/// </summary>
public static class VisitChargeBaselineStatuses
{
    public const string Unpaid = "UNPAID";
    public const string Paid = "PAID";
    public const string Cancelled = "CANCELLED";

    public static string Resolve(string? chargeStatus, string? lineSettlementStatus)
    {
        var charge = Normalize(chargeStatus);
        var settlement = Normalize(lineSettlementStatus);

        if (charge is VisitChargeStatuses.Cancelled or VisitChargeStatuses.CancelledRefundPending ||
            settlement == VisitChargeStatuses.Cancelled)
        {
            return Cancelled;
        }

        if (charge == VisitChargeStatuses.PaidNotPerformed ||
            settlement is "PAID" or "PAID_LEGACY" or "WAIVED")
        {
            return Paid;
        }

        return Unpaid;
    }

    private static string Normalize(string? value)
        => string.IsNullOrWhiteSpace(value) ? string.Empty : value.Trim().ToUpperInvariant();
}

public static class PaymentScopes
{
    public const string Charge = "CHARGE";
    public const string Allocated = "ALLOCATED";
    public const string LegacyVisit = "LEGACY_VISIT";
}

public static class PaymentMethods
{
    public const string VietQr = "VIETQR";
    public const string Cash = "CASH";
}

public static class PaymentAllocationStatuses
{
    public const string Pending = "PENDING";
    public const string Paid = "PAID";
    public const string Expired = "EXPIRED";
    public const string Cancelled = "CANCELLED";
    public const string Reconcile = "RECONCILE";
}

public static class DiagnosticSelectionStatuses
{
    public const string Undecided = "UNDECIDED";
    public const string Accepted = "ACCEPTED";
    public const string Declined = "DECLINED";
    public const string ReviewRequired = "REVIEW_REQUIRED";
    public const string SkippedAfterPaid = "SKIPPED_AFTER_PAID";
}
