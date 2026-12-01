namespace MedFlow.Domain.Constants;

/// <summary>
/// Payment exception lifecycle (#872, BF-04 §6 / BR-BF04-10). An exception is the durable hand-off
/// of a financial anomaly (late/duplicate/overpaid gateway transfer, cancelled paid charge, or an
/// unpaid debt explicitly moved to the financial-exception process) to Hospital Admin.
/// Once opened it is only ever resolved — the source payment row is never deleted or overwritten.
/// </summary>
public static class PaymentExceptionStatuses
{
    public const string Open = "OPEN";
    public const string Resolved = "RESOLVED";
}

public static class PaymentExceptionCategories
{
    /// <summary>Extra/late bank transfer against a payment that is already PAID.</summary>
    public const string GatewayLateDuplicate = "GATEWAY_LATE_DUPLICATE";

    /// <summary>Received amount exceeds the expected amount of the target charge(s).</summary>
    public const string GatewayOverpaid = "GATEWAY_OVERPAID";

    /// <summary>Received amount is short of the expected amount of the target charge(s).</summary>
    public const string GatewayUnderpaid = "GATEWAY_UNDERPAID";

    /// <summary>Transfer arrived after the service/order/charge was cancelled (refund required).</summary>
    public const string GatewayCancelledService = "GATEWAY_CANCELLED_SERVICE";

    /// <summary>Paid charge cancelled/skipped afterwards; manual refund decision required.</summary>
    public const string CancelledPaidCharge = "CANCELLED_PAID_CHARGE";

    /// <summary>Unpaid charge explicitly moved by Hospital Admin to the exception process.</summary>
    public const string ManualDebtTransfer = "MANUAL_DEBT_TRANSFER";
}

/// <summary>How the exception was settled. Recorded with amount, receipt code and note.</summary>
public static class PaymentExceptionResolutionMethods
{
    public const string RefundCash = "REFUND_CASH";
    public const string RefundTransfer = "REFUND_TRANSFER";
    public const string AppliedToOtherCharge = "APPLIED_TO_OTHER_CHARGE";
    public const string NoRefundRequired = "NO_REFUND_REQUIRED";
    public const string Other = "OTHER";

    public static readonly string[] All =
    [
        RefundCash,
        RefundTransfer,
        AppliedToOtherCharge,
        NoRefundRequired,
        Other,
    ];

    public static readonly string[] RefundMethods =
    [
        RefundCash,
        RefundTransfer,
    ];
}

public static class VisitAdministrativeStatuses
{
    public const string Pending = "PENDING";
    public const string CheckedOut = "CHECKED_OUT";
}
