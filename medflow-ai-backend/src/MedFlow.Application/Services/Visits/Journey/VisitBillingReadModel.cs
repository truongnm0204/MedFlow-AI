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

        // Legacy pre-charge payment: one PAID payment for the whole visit, no VisitChargeId.
        if (activeVisitCharges.Count == 1 &&
            activeVisitCharges[0].Id == charge.Id &&
            !chargeAllocations.Any())
        {
            var legacyPaid = visitPayments
                .Where(p =>
                    !p.VisitChargeId.HasValue &&
                    Normalize(p.Status) == PaymentStatuses.Paid &&
                    p.Amount == charge.UnitPrice)
                .OrderByDescending(p => p.PaidAt)
                .ThenByDescending(p => p.Id)
                .FirstOrDefault();
            if (legacyPaid is not null)
            {
                return new ChargeSettlement(
                    VisitJourneyDiagnosticPaymentStatuses.Paid,
                    false,
                    legacyPaid.PaymentCode,
                    null);
            }
        }

        return new ChargeSettlement(VisitJourneyDiagnosticPaymentStatuses.Unpaid, false, null, null);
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
