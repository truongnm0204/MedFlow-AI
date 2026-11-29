namespace MedFlow.Application.DTOs.Payments;

/// <summary>Payment exception list/detail projection (#872).</summary>
public sealed record PaymentExceptionDto(
    long Id,
    string ExceptionCode,
    string Category,
    string Status,
    decimal Amount,
    string Currency,
    string Reason,
    long? HospitalId,
    long? VisitId,
    string? VisitCode,
    long? VisitChargeId,
    long? PaymentId,
    string? PaymentCode,
    long? PaymentGatewayEventId,
    string? GatewayExternalId,
    string? GatewayOutcome,
    DateTime OpenedAt,
    long? OpenedByUserId,
    string? OpenedByStaffName,
    DateTime? ResolvedAt,
    long? ResolvedByUserId,
    string? ResolvedByStaffName,
    string? ResolutionMethod,
    decimal? RefundAmount,
    string? RefundReceiptCode,
    DateTime? RefundedAt,
    string? ResolutionNote);

public sealed record PaymentExceptionListResponseDto(
    int Page,
    int PageSize,
    int TotalItems,
    IReadOnlyList<PaymentExceptionDto> Items);

/// <summary>
/// Moves an unpaid charge into the financial-exception process (#872 -> #876 linkage).
/// The charge must still be ACTIVE and UNPAID.
/// </summary>
public sealed record CreatePaymentExceptionFromChargeRequestDto(
    string? VisitIdOrCode,
    long? VisitChargeId,
    string? Reason);

/// <summary>
/// Manual refund / settlement evidence. Owner D5 requires reason + amount + method + receipt code.
/// </summary>
public sealed record ResolvePaymentExceptionRequestDto(
    string? Method,
    decimal? RefundAmount,
    string? ReceiptCode,
    string? Note);
