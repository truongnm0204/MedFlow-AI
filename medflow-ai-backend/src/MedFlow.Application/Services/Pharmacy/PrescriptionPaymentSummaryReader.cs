using MedFlow.Application.DTOs.Pharmacy;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Services.Payments;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Pharmacy;

public interface IPrescriptionPaymentSummaryReader
{
    /// <summary>
    /// Loads the MEDICINE payment summary per prescription. Uses only
    /// <c>visit_charges(charge_type=MEDICINE)</c> + their allocations/payments; never infers settlement
    /// from unrelated visit payments. Missing charges for a medicine line are reported as UNPRICED.
    /// </summary>
    Task<IReadOnlyDictionary<long, PharmacyPaymentSummaryDto>> LoadAsync(
        IReadOnlyCollection<long> prescriptionIds,
        CancellationToken ct = default);
}

public sealed class PrescriptionPaymentSummaryReader : IPrescriptionPaymentSummaryReader
{
    public const string StatusUnpaid = "UNPAID";
    public const string StatusPartial = "PARTIAL";
    public const string StatusPaid = "PAID";
    public const string StatusUnpriced = "UNPRICED";
    public const string CurrencyVnd = "VND";

    private readonly IApplicationDbContext _db;

    public PrescriptionPaymentSummaryReader(IApplicationDbContext db)
    {
        _db = db;
    }

    public async Task<IReadOnlyDictionary<long, PharmacyPaymentSummaryDto>> LoadAsync(
        IReadOnlyCollection<long> prescriptionIds,
        CancellationToken ct = default)
    {
        var ids = prescriptionIds.Where(id => id > 0).Distinct().ToList();
        if (ids.Count == 0)
        {
            return new Dictionary<long, PharmacyPaymentSummaryDto>();
        }

        var prescriptionItems = await TryLoadItemsAsync(ids, ct);
        var charges = await TryLoadMedicineChargesAsync(ids, ct);
        var chargeIds = charges.Select(c => c.Id).ToList();

        var allocations = await TryLoadAllocationsAsync(chargeIds, ct);
        var paymentIds = allocations.Select(a => a.PaymentId).Distinct().ToList();
        var payments = await TryLoadPaymentsAsync(chargeIds, paymentIds, ct);
        var paymentsById = payments.ToDictionary(p => p.Id);

        var allocatedPaymentIds = allocations.Select(a => a.PaymentId).ToHashSet();
        var directPaidByCharge = payments
            .Where(p =>
                p.VisitChargeId.HasValue &&
                chargeIds.Contains(p.VisitChargeId.Value) &&
                !allocatedPaymentIds.Contains(p.Id) &&
                IsPaidStatus(p.Status))
            .GroupBy(p => p.VisitChargeId!.Value)
            .ToDictionary(g => g.Key, g => g.Sum(p => p.Amount ?? 0m));

        var chargesByPrescription = charges
            .Where(c => c.PrescriptionId.HasValue)
            .GroupBy(c => c.PrescriptionId!.Value)
            .ToDictionary(g => g.Key, g => g.ToList());

        var allocationsByCharge = allocations
            .GroupBy(a => a.VisitChargeId)
            .ToDictionary(g => g.Key, g => g.ToList());

        var result = new Dictionary<long, PharmacyPaymentSummaryDto>(ids.Count);
        foreach (var prescriptionId in ids)
        {
            chargesByPrescription.TryGetValue(prescriptionId, out var prescriptionCharges);
            prescriptionCharges ??= [];

            var activeCharges = prescriptionCharges
                .Where(c => IsActiveStatus(c.Status))
                .OrderBy(c => c.Id)
                .ToList();

            prescriptionItems.TryGetValue(prescriptionId, out var items);
            items ??= [];

            // BUG-BPH-03: unpriced is per LINE, not per count. A missing/differently-matched charge
            // leaves that medicine free even when the number of charges equals the number of items.
            var hasUnpriced = MedicinePricingGuard.HasUnpricedCharge(activeCharges) ||
                              MedicinePricingGuard.FindUnpricedItems(items, activeCharges).Count > 0;

            var total = activeCharges.Sum(c => c.UnitPrice ?? 0m);
            decimal paid = 0m;
            var paidChargeCount = 0;
            var activeChargeIds = activeCharges.Select(c => c.Id).ToHashSet();
            var prescriptionAllocatedPaymentIds = new HashSet<long>();

            foreach (var charge in activeCharges)
            {
                var chargePaid = directPaidByCharge.GetValueOrDefault(charge.Id);

                if (allocationsByCharge.TryGetValue(charge.Id, out var chargeAllocations))
                {
                    foreach (var allocation in chargeAllocations)
                    {
                        if (!IsPaidStatus(allocation.Status))
                        {
                            continue;
                        }

                        if (!paymentsById.TryGetValue(allocation.PaymentId, out var payment) ||
                            !IsPaidStatus(payment.Status))
                        {
                            continue;
                        }

                        prescriptionAllocatedPaymentIds.Add(allocation.PaymentId);
                        chargePaid += allocation.AllocatedAmount;
                    }
                }

                paid += chargePaid;

                var required = charge.UnitPrice ?? 0m;
                if (!hasUnpriced && (required == 0m || chargePaid >= required))
                {
                    paidChargeCount++;
                }
            }

            if (paid > total)
            {
                paid = total;
            }

            var latestPaidPayment = paid > 0m
                ? payments
                    .Where(p =>
                        IsPaidStatus(p.Status) &&
                        ((p.VisitChargeId.HasValue && activeChargeIds.Contains(p.VisitChargeId.Value)) ||
                         prescriptionAllocatedPaymentIds.Contains(p.Id)))
                    .OrderByDescending(p => p.PaidAt ?? p.CreatedAt)
                    .ThenByDescending(p => p.Id)
                    .FirstOrDefault()
                : null;

            var status = hasUnpriced
                ? StatusUnpriced
                : total == 0m || paid >= total
                    ? StatusPaid
                    : paid > 0m
                        ? StatusPartial
                        : StatusUnpaid;

            result[prescriptionId] = new PharmacyPaymentSummaryDto(
                Status: status,
                Total: total,
                Paid: paid,
                Unpaid: Math.Max(0m, total - paid),
                HasUnpricedCharges: hasUnpriced,
                Currency: CurrencyVnd,
                PaymentMethod: latestPaidPayment?.PaymentMethod,
                PaidAt: latestPaidPayment?.PaidAt,
                ChargeCount: activeCharges.Count,
                PaidChargeCount: paidChargeCount);
        }

        return result;
    }

    private async Task<Dictionary<long, List<PrescriptionItem>>> TryLoadItemsAsync(
        IReadOnlyCollection<long> prescriptionIds,
        CancellationToken ct)
    {
        try
        {
            var items = await _db.PrescriptionItems.AsNoTracking()
                .Where(i => i.PrescriptionId.HasValue && prescriptionIds.Contains(i.PrescriptionId.Value))
                .OrderBy(i => i.Id)
                .ToListAsync(ct);

            return items
                .Where(i => i.PrescriptionId.HasValue)
                .GroupBy(i => i.PrescriptionId!.Value)
                .ToDictionary(g => g.Key, g => g.ToList());
        }
        catch (NotSupportedException)
        {
            return new Dictionary<long, List<PrescriptionItem>>();
        }
    }

    private async Task<List<VisitCharge>> TryLoadMedicineChargesAsync(
        IReadOnlyCollection<long> prescriptionIds,
        CancellationToken ct)
    {
        try
        {
            return await _db.VisitCharges.AsNoTracking()
                .Where(c =>
                    c.PrescriptionId.HasValue &&
                    prescriptionIds.Contains(c.PrescriptionId.Value) &&
                    c.ChargeType != null &&
                    c.ChargeType.ToUpper() == VisitChargeTypes.Medicine)
                .OrderBy(c => c.Id)
                .ToListAsync(ct);
        }
        catch (NotSupportedException)
        {
            return [];
        }
    }

    private async Task<List<PaymentAllocation>> TryLoadAllocationsAsync(
        IReadOnlyCollection<long> chargeIds,
        CancellationToken ct)
    {
        if (chargeIds.Count == 0)
        {
            return [];
        }

        try
        {
            return await _db.PaymentAllocations.AsNoTracking()
                .Where(a => chargeIds.Contains(a.VisitChargeId))
                .OrderBy(a => a.Id)
                .ToListAsync(ct);
        }
        catch (NotSupportedException)
        {
            return [];
        }
    }

    private async Task<List<Payment>> TryLoadPaymentsAsync(
        IReadOnlyCollection<long> chargeIds,
        IReadOnlyCollection<long> paymentIds,
        CancellationToken ct)
    {
        if (chargeIds.Count == 0 && paymentIds.Count == 0)
        {
            return [];
        }

        try
        {
            return await _db.Payments.AsNoTracking()
                .Where(p =>
                    paymentIds.Contains(p.Id) ||
                    (p.VisitChargeId.HasValue && chargeIds.Contains(p.VisitChargeId.Value)))
                .OrderBy(p => p.Id)
                .ToListAsync(ct);
        }
        catch (NotSupportedException)
        {
            return [];
        }
    }

    private static bool IsPaidStatus(string? status) =>
        string.Equals(status?.Trim(), PaymentStatuses.Paid, StringComparison.OrdinalIgnoreCase) ||
        string.Equals(status?.Trim(), PaymentAllocationStatuses.Paid, StringComparison.OrdinalIgnoreCase);

    private static bool IsActiveStatus(string? status) =>
        string.IsNullOrWhiteSpace(status) ||
        string.Equals(status.Trim(), VisitChargeStatuses.Active, StringComparison.OrdinalIgnoreCase);
}
