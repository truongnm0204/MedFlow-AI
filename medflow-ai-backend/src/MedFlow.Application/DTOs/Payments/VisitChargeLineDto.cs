using MedFlow.Domain.Constants;

namespace MedFlow.Application.DTOs.Payments;

public sealed record VisitChargeLineDto(
    long? ChargeId,
    string ChargeSource,
    long? ServiceId,
    string? ServiceCode,
    string? ServiceName,
    long? DiagnosticOrderId,
    decimal? UnitPrice,
    string? PaymentRequirement,
    bool? Payable,
    string ChargeDataStatus,
    string ChargeType = "EXAMINATION",
    string ChargeStatus = "ACTIVE",
    string LineSettlementStatus = "UNPAID",
    long? PaymentId = null,
    string? PaymentCode = null,
    string? PaymentStatus = null,
    bool CanPayByQr = false,
    string? DiagnosticOrderCode = null,
    bool? RequiredForConclusion = null,
    string? SelectionStatus = null,
    bool CanSelect = false,
    bool CanDecline = false,
    bool CanSkipPaid = false,
    long? PrescriptionId = null,
    long? PrescriptionItemId = null,
    long? MedicineId = null,
    string? MedicineCode = null,
    string? MedicineName = null,
    decimal? Quantity = null,
    decimal? MedicineUnitPrice = null)
{
    /// <summary>Business-baseline projection: UNPAID / PAID / CANCELLED (ADR-0063).</summary>
    public string BaselineStatus => VisitChargeBaselineStatuses.Resolve(ChargeStatus, LineSettlementStatus);
}
