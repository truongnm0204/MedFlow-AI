using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Services.Payments;
using MedFlow.Application.Services.Visits.Journey;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Visits.Queueing;

/// <summary>
/// Kết quả xác định phí khám của một lượt khám: đã đủ (PAID/WAIVED) hay còn phải thu.
/// </summary>
public sealed record ExaminationFeeSettlement(
    bool HasActiveCharge,
    bool IsSettled,
    decimal Amount,
    decimal AmountDue,
    long? ChargeId,
    string Status);

/// <summary>
/// Một nguồn luật duy nhất cho "phí khám đã trả": charge EXAMINATION ACTIVE được settle qua
/// payment_allocations PAID hoặc được miễn (WAIVED). Dùng chung cho check-in gate, hàng đợi
/// khám, journey và auto-enroll sau thanh toán — không lặp lại luật ở nơi khác.
/// </summary>
public static class ExaminationFeeSettlementRules
{
    public const string StatusMissing = "MISSING";
    public const string StatusUnpaid = VisitJourneyDiagnosticPaymentStatuses.Unpaid;
    public const string StatusPaymentPending = VisitJourneyDiagnosticPaymentStatuses.PaymentPending;
    public const string StatusPaid = VisitJourneyDiagnosticPaymentStatuses.Paid;
    public const string StatusWaived = VisitJourneyDiagnosticPaymentStatuses.Waived;

    public static async Task<ExaminationFeeSettlement> LoadAsync(
        IApplicationDbContext db,
        long visitId,
        DateTime nowLocal,
        CancellationToken ct)
    {
        if (visitId <= 0)
        {
            return new ExaminationFeeSettlement(false, false, 0m, 0m, null, StatusMissing);
        }

        List<VisitCharge> charges;
        try
        {
            charges = await db.VisitCharges.AsNoTracking()
                .Where(c => c.VisitId == visitId)
                .OrderBy(c => c.Id)
                .ToListAsync(ct);
        }
        catch (NotSupportedException)
        {
            return new ExaminationFeeSettlement(false, false, 0m, 0m, null, StatusMissing);
        }

        List<Payment> payments;
        try
        {
            payments = await db.Payments.AsNoTracking()
                .Where(p => p.VisitId == visitId)
                .OrderByDescending(p => p.Id)
                .ToListAsync(ct);
        }
        catch (NotSupportedException)
        {
            // Minimal unit-test context without billing DbSets.
            payments = [];
        }

        var allocations = await PaymentAllocationLookup.TryLoadNoTrackingForVisitAsync(db, visitId, ct);
        return Evaluate(visitId, charges, payments, allocations, nowLocal);
    }

    public static ExaminationFeeSettlement Evaluate(
        long visitId,
        IReadOnlyList<VisitCharge> visitCharges,
        IReadOnlyList<Payment> visitPayments,
        IReadOnlyList<PaymentAllocation> visitAllocations,
        DateTime nowLocal)
    {
        var activeCharges = visitCharges
            .Where(c => VisitBillingReadModel.Normalize(c.Status) == VisitChargeStatuses.Active)
            .ToList();
        var activeExamCharges = activeCharges
            .Where(c => VisitBillingReadModel.Normalize(c.ChargeType) == VisitChargeTypes.Examination)
            .ToList();
        if (activeExamCharges.Count == 0)
        {
            return new ExaminationFeeSettlement(false, false, 0m, 0m, null, StatusMissing);
        }

        var (effectiveAllocations, _) =
            PaymentAllocationLookup.BuildEffectiveAllocations(visitId, visitPayments, visitAllocations);

        var amount = activeExamCharges.Sum(c => c.UnitPrice ?? 0m);
        var settledCharge = activeExamCharges
            .Select(c => (Charge: c, Settlement: VisitBillingReadModel.Resolve(
                c,
                effectiveAllocations,
                activeCharges,
                visitPayments,
                nowLocal)))
            .FirstOrDefault(x => x.Settlement.Status is VisitJourneyDiagnosticPaymentStatuses.Paid
                or VisitJourneyDiagnosticPaymentStatuses.Waived);

        if (settledCharge.Charge is not null)
        {
            return new ExaminationFeeSettlement(
                true,
                true,
                amount,
                0m,
                settledCharge.Charge.Id,
                settledCharge.Settlement.Status);
        }

        var pendingOrUnpaid = activeExamCharges
            .Select(c => (Charge: c, Settlement: VisitBillingReadModel.Resolve(
                c,
                effectiveAllocations,
                activeCharges,
                visitPayments,
                nowLocal)))
            .ToList();
        var hasPending = pendingOrUnpaid.Any(x =>
            x.Settlement.Status == VisitJourneyDiagnosticPaymentStatuses.PaymentPending);
        var amountDue = pendingOrUnpaid
            .Where(x => x.Settlement.Status is VisitJourneyDiagnosticPaymentStatuses.Unpaid
                or VisitJourneyDiagnosticPaymentStatuses.PaymentPending)
            .Sum(x => x.Charge.UnitPrice ?? 0m);

        return new ExaminationFeeSettlement(
            true,
            false,
            amount,
            amountDue,
            pendingOrUnpaid.FirstOrDefault().Charge?.Id,
            hasPending ? StatusPaymentPending : StatusUnpaid);
    }
}
