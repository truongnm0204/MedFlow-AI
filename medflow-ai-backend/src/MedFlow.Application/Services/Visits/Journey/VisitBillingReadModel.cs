using System.Globalization;
using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Services.Payments;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;

namespace MedFlow.Application.Services.Visits.Journey;

/// <summary>
/// Đọc trạng thái thanh toán của một visit_charge từ charge + payment_allocations + payments thật.
/// Chỉ chiếu hiển thị; không ghi hay tạo payment.
/// </summary>
internal static class VisitBillingReadModel
{
    internal sealed record ChargeSettlement(
        string Status,
        bool HasQr,
        string? PaymentCode,
        Payment? PendingPayment);

    public static ChargeSettlement Resolve(
        VisitCharge? charge,
        IReadOnlyList<EffectiveChargeAllocation> effectiveAllocations,
        IReadOnlyList<VisitCharge> activeVisitCharges,
        IReadOnlyList<Payment> visitPayments,
        DateTime nowLocal)
    {
        if (charge is null)
            return new ChargeSettlement(VisitJourneyDiagnosticPaymentStatuses.Unpaid, false, null, null);

        var chargeStatus = Normalize(charge.Status);
        if (chargeStatus is VisitChargeStatuses.Cancelled or VisitChargeStatuses.CancelledRefundPending ||
            chargeStatus == VisitChargeStatuses.PaidNotPerformed)
        {
            return new ChargeSettlement(VisitJourneyDiagnosticPaymentStatuses.Cancelled, false, null, null);
        }

        var requirement = Normalize(charge.PaymentRequirement);
        if (requirement == "WAIVED" || charge.UnitPrice is null or <= 0m)
            return new ChargeSettlement(VisitJourneyDiagnosticPaymentStatuses.Waived, false, null, null);

        var chargeAllocations = effectiveAllocations
            .Where(a => a.VisitChargeId == charge.Id)
            .OrderByDescending(a => a.AllocationId ?? a.PaymentId)
            .ToList();

        var paid = chargeAllocations.FirstOrDefault(a =>
            Normalize(a.Status) == PaymentAllocationStatuses.Paid ||
            Normalize(a.Payment?.Status) == PaymentStatuses.Paid);
        if (paid is not null)
        {
            return new ChargeSettlement(
                VisitJourneyDiagnosticPaymentStatuses.Paid,
                false,
                paid.Payment?.PaymentCode,
                null);
        }

        var pending = chargeAllocations
            .Where(a =>
                Normalize(a.Status) == PaymentAllocationStatuses.Pending &&
                Normalize(a.Payment?.Status) == PaymentStatuses.Pending &&
                IsQrPaymentActive(a.Payment, nowLocal) &&
                IsQrPaymentMethod(a.Payment?.PaymentMethod) &&
                !string.IsNullOrWhiteSpace(a.Payment?.PaymentCode))
            .OrderByDescending(a => a.Payment!.CreatedAt ?? DateTime.MinValue)
            .ThenByDescending(a => a.PaymentId)
            .FirstOrDefault();
        if (pending is not null)
        {
            return new ChargeSettlement(
                VisitJourneyDiagnosticPaymentStatuses.PaymentPending,
                true,
                pending.Payment!.PaymentCode,
                pending.Payment);
        }

        var legacyPaid = FindLegacyPaidPayment(
            charge,
            effectiveAllocations,
            activeVisitCharges,
            visitPayments);
        if (legacyPaid is not null)
        {
            return new ChargeSettlement(
                VisitJourneyDiagnosticPaymentStatuses.Paid,
                false,
                legacyPaid.PaymentCode,
                null);
        }

        return new ChargeSettlement(VisitJourneyDiagnosticPaymentStatuses.Unpaid, false, null, null);
    }

    /// <summary>
    /// Đồng bộ logic thanh toán legacy (visit-level payment không gắn VisitChargeId) với
    /// <see cref="VisitChargeSettlementReader"/>: nhận diện 1 giao dịch PAID cấp visit khớp
    /// tổng mọi khoản phí active có thể thu khi chưa có thanh toán theo từng khoản phí, hoặc
    /// khớp đúng giá phí khám <c>EXAMINATION</c>.
    /// </summary>
    public static Payment? FindLegacyPaidPayment(
        VisitCharge charge,
        IReadOnlyList<EffectiveChargeAllocation> effectiveAllocations,
        IReadOnlyList<VisitCharge> activeVisitCharges,
        IReadOnlyList<Payment> visitPayments)
    {
        if (charge.UnitPrice is not > 0m || Normalize(charge.PaymentRequirement) == "WAIVED")
            return null;

        if (effectiveAllocations.Any(a => a.VisitChargeId == charge.Id))
            return null;

        var allocatedPaymentIds = effectiveAllocations
            .Select(a => a.PaymentId)
            .ToHashSet();

        var legacyPayments = visitPayments
            .Where(p => !p.VisitChargeId.HasValue && !allocatedPaymentIds.Contains(p.Id))
            .ToList();

        if (legacyPayments.Any(p => Normalize(p.Status) == VisitChargesService.SettlementMismatch))
            return null;

        var legacyPaid = legacyPayments
            .Where(p => Normalize(p.Status) == PaymentStatuses.Paid)
            .GroupBy(DedupePaymentKey, StringComparer.Ordinal)
            .Select(group => group.OrderByDescending(p => p.Id).First())
            .ToList();

        if (legacyPaid.Count != 1 || legacyPaid[0].Amount is not decimal legacyPaidAmount)
            return null;

        var anyChargeScopedPayments =
            effectiveAllocations.Count > 0 || visitPayments.Any(p => p.VisitChargeId.HasValue);

        var allActivePayableTotal = activeVisitCharges
            .Where(IsActivePayableCharge)
            .Sum(c => c.UnitPrice!.Value);

        if (!anyChargeScopedPayments && legacyPaidAmount == allActivePayableTotal)
            return legacyPaid[0];

        if (IsExaminationCharge(charge) && legacyPaidAmount == charge.UnitPrice.Value)
            return legacyPaid[0];

        return null;
    }

    public static string DedupePaymentKey(Payment payment)
    {
        if (!string.IsNullOrWhiteSpace(payment.PaymentCode))
            return "code:" + payment.PaymentCode.Trim();
        if (!string.IsNullOrWhiteSpace(payment.ExternalReference))
            return "ref:" + payment.ExternalReference.Trim();
        return "id:" + payment.Id.ToString(CultureInfo.InvariantCulture);
    }

    private static bool IsActivePayableCharge(VisitCharge charge)
    {
        var status = Normalize(charge.Status);
        if (status.Length > 0 && status != VisitChargeStatuses.Active)
            return false;

        var req = Normalize(charge.PaymentRequirement);
        return (req.Length == 0 || req == "REQUIRED") && charge.UnitPrice is > 0m;
    }

    private static bool IsExaminationCharge(VisitCharge charge)
    {
        var chargeType = Normalize(charge.ChargeType);
        return chargeType.Length == 0
            ? !charge.DiagnosticOrderId.HasValue
            : chargeType == VisitChargeTypes.Examination;
    }

    public static Payment? FindActivePendingQr(
        IReadOnlyList<EffectiveChargeAllocation> effectiveAllocations,
        DateTime nowLocal)
        => effectiveAllocations
            .Where(a =>
                Normalize(a.Status) == PaymentAllocationStatuses.Pending &&
                Normalize(a.Payment?.Status) == PaymentStatuses.Pending &&
                IsQrPaymentActive(a.Payment, nowLocal) &&
                IsQrPaymentMethod(a.Payment?.PaymentMethod) &&
                !string.IsNullOrWhiteSpace(a.Payment?.PaymentCode))
            .Select(a => a.Payment!)
            .DistinctBy(p => p.Id)
            .OrderByDescending(p => p.CreatedAt ?? DateTime.MinValue)
            .ThenByDescending(p => p.Id)
            .FirstOrDefault();

    public static bool IsQrPaymentActive(Payment? payment, DateTime nowLocal)
        => payment is not null &&
           (payment.CreatedAt ?? nowLocal).AddMinutes(GenerateQrPaymentService.PendingExpiryMinutes) > nowLocal;

    public static bool IsQrPaymentMethod(string? paymentMethod)
        => string.IsNullOrWhiteSpace(paymentMethod) ||
           string.Equals(paymentMethod.Trim(), PaymentMethods.VietQr, StringComparison.OrdinalIgnoreCase);

    public static string PaymentStatusLabel(string status) => status switch
    {
        VisitJourneyDiagnosticPaymentStatuses.Paid => "Đã thanh toán",
        VisitJourneyDiagnosticPaymentStatuses.PaymentPending => "Đã tạo mã QR, chờ thanh toán",
        VisitJourneyDiagnosticPaymentStatuses.Waived => "Miễn phí",
        VisitJourneyDiagnosticPaymentStatuses.Cancelled => "Đã hủy",
        _ => "Chưa thanh toán"
    };

    public static string Normalize(string? value)
        => string.IsNullOrWhiteSpace(value) ? string.Empty : value.Trim().ToUpperInvariant();
}
