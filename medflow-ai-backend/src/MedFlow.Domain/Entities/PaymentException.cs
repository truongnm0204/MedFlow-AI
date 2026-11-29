using MedFlow.Domain.Constants;

namespace MedFlow.Domain.Entities;

/// <summary>
/// Financial exception (#872). Opened from a late/duplicate/overpaid gateway transfer, from a
/// cancellation of an already-paid charge, or when Hospital Admin moves an unpaid debt into the
/// financial-exception process. Source payment/payment_allocations rows are never deleted or
/// mutated: the exception carries the refund evidence (method, amount, receipt code, note) and
/// resolves to RESOLVED after Hospital Admin handles it manually.
/// </summary>
public class PaymentException
{
    public long Id { get; set; }
    public string ExceptionCode { get; set; } = string.Empty;
    public long? HospitalId { get; set; }
    public long? VisitId { get; set; }
    public long? VisitChargeId { get; set; }
    public long? PaymentId { get; set; }
    public long? PaymentGatewayEventId { get; set; }
    public string Category { get; set; } = string.Empty;
    public string Status { get; set; } = PaymentExceptionStatuses.Open;
    public decimal Amount { get; set; }
    public string Currency { get; set; } = "VND";
    public string Reason { get; set; } = string.Empty;
    public DateTime OpenedAt { get; set; }
    public long? OpenedByUserId { get; set; }
    public DateTime? ResolvedAt { get; set; }
    public long? ResolvedByUserId { get; set; }
    public string? ResolutionMethod { get; set; }
    public decimal? RefundAmount { get; set; }
    public string? RefundReceiptCode { get; set; }
    public DateTime? RefundedAt { get; set; }
    public string? ResolutionNote { get; set; }
    public DateTime UpdatedAt { get; set; }

    public static PaymentException CreateGateway(
        long? hospitalId,
        long? visitId,
        long? visitChargeId,
        long paymentId,
        long paymentGatewayEventId,
        string category,
        decimal amount,
        string reason,
        DateTime openedAtLocal)
    {
        if (paymentId <= 0)
            throw new ArgumentOutOfRangeException(nameof(paymentId));
        if (paymentGatewayEventId <= 0)
            throw new ArgumentOutOfRangeException(nameof(paymentGatewayEventId));
        if (amount <= 0m)
            throw new ArgumentOutOfRangeException(nameof(amount));
        ArgumentException.ThrowIfNullOrWhiteSpace(category);
        ArgumentException.ThrowIfNullOrWhiteSpace(reason);

        return new PaymentException
        {
            ExceptionCode = NewCode(),
            HospitalId = hospitalId,
            VisitId = visitId,
            VisitChargeId = visitChargeId,
            PaymentId = paymentId,
            PaymentGatewayEventId = paymentGatewayEventId,
            Category = category.Trim().ToUpperInvariant(),
            Status = PaymentExceptionStatuses.Open,
            Amount = amount,
            Reason = TrimTo(reason, 500)!,
            OpenedAt = openedAtLocal,
            UpdatedAt = openedAtLocal,
        };
    }

    public static PaymentException CreateForCancelledPaidCharge(
        long? hospitalId,
        long visitId,
        long visitChargeId,
        long? paymentId,
        string category,
        decimal amount,
        string reason,
        DateTime openedAtLocal)
    {
        if (visitId <= 0)
            throw new ArgumentOutOfRangeException(nameof(visitId));
        if (visitChargeId <= 0)
            throw new ArgumentOutOfRangeException(nameof(visitChargeId));
        if (amount <= 0m)
            throw new ArgumentOutOfRangeException(nameof(amount));
        ArgumentException.ThrowIfNullOrWhiteSpace(category);
        ArgumentException.ThrowIfNullOrWhiteSpace(reason);

        return new PaymentException
        {
            ExceptionCode = NewCode(),
            HospitalId = hospitalId,
            VisitId = visitId,
            VisitChargeId = visitChargeId,
            PaymentId = paymentId is > 0 ? paymentId : null,
            Category = category.Trim().ToUpperInvariant(),
            Status = PaymentExceptionStatuses.Open,
            Amount = amount,
            Reason = TrimTo(reason, 500)!,
            OpenedAt = openedAtLocal,
            UpdatedAt = openedAtLocal,
        };
    }

    public static PaymentException CreateManualDebtTransfer(
        long hospitalId,
        long visitId,
        long visitChargeId,
        decimal amount,
        string reason,
        long openedByUserId,
        DateTime openedAtLocal)
    {
        if (hospitalId <= 0)
            throw new ArgumentOutOfRangeException(nameof(hospitalId));
        if (visitId <= 0)
            throw new ArgumentOutOfRangeException(nameof(visitId));
        if (visitChargeId <= 0)
            throw new ArgumentOutOfRangeException(nameof(visitChargeId));
        if (amount <= 0m)
            throw new ArgumentOutOfRangeException(nameof(amount));
        if (openedByUserId <= 0)
            throw new ArgumentOutOfRangeException(nameof(openedByUserId));
        ArgumentException.ThrowIfNullOrWhiteSpace(reason);

        return new PaymentException
        {
            ExceptionCode = NewCode(),
            HospitalId = hospitalId,
            VisitId = visitId,
            VisitChargeId = visitChargeId,
            Category = PaymentExceptionCategories.ManualDebtTransfer,
            Status = PaymentExceptionStatuses.Open,
            Amount = amount,
            Reason = TrimTo(reason, 500)!,
            OpenedAt = openedAtLocal,
            OpenedByUserId = openedByUserId,
            UpdatedAt = openedAtLocal,
        };
    }

    private static string NewCode() =>
        "PEX-" + Guid.NewGuid().ToString("N")[..10].ToUpperInvariant();

    private static string? TrimTo(string? value, int maxLength)
    {
        if (string.IsNullOrWhiteSpace(value))
            return null;
        var trimmed = value.Trim();
        return trimmed.Length <= maxLength ? trimmed : trimmed[..maxLength];
    }
}
