namespace MedFlow.Application.DTOs.Payments;

public sealed record PaymentReceiptLineDto(
    long? VisitChargeId,
    string ChargeType,
    string? ServiceCode,
    string? ServiceName,
    decimal Amount);

/// <summary>Printable payment receipt (#875, BF-04 CL-8). Derived from the payment + allocations only.</summary>
public sealed record PaymentReceiptDto(
    long PaymentId,
    string ReceiptNumber,
    string ReceiptKind,
    DateTime? IssuedAt,
    string Currency,
    long? HospitalId,
    string? HospitalCode,
    string? HospitalName,
    string? VisitCode,
    string? PatientCode,
    string? PatientName,
    IReadOnlyList<PaymentReceiptLineDto> Lines,
    decimal TotalAmount,
    string? PaymentMethod,
    string? PaymentMethodLabel,
    string? CollectedByStaffName,
    string? ExternalReference);
