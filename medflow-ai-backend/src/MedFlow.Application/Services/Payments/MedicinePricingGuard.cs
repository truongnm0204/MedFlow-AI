using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Payments;

/// <summary>
/// Line-level MEDICINE pricing completeness (BUG-BPH-03). A prescription is priced only when
/// every prescription line has an ACTIVE MEDICINE charge with both the line amount
/// (<see cref="VisitCharge.UnitPrice"/>) and the unit-price snapshot
/// (<see cref="VisitCharge.MedicineUnitPrice"/>) present. Count-only checks (items == charges)
/// are insufficient: two charges may cover the same line and leave another line free.
/// </summary>
internal static class MedicinePricingGuard
{
    public const string UnpricedPrefix = "[MEDICINE_UNPRICED]";

    /// <summary>Prescription lines without a priced MEDICINE charge (id match, legacy medicine-id fallback).</summary>
    public static IReadOnlyList<PrescriptionItem> FindUnpricedItems(
        IReadOnlyList<PrescriptionItem> items,
        IReadOnlyList<VisitCharge> activeMedicineCharges)
    {
        if (items.Count == 0)
            return [];

        var chargesByItemId = activeMedicineCharges
            .Where(c => c.PrescriptionItemId.HasValue)
            .GroupBy(c => c.PrescriptionItemId!.Value)
            .ToDictionary(g => g.Key, g => g.ToList());

        // Legacy rows (pre-#866) may lack prescription_item_id; match those by medicine_id only.
        var legacyChargesByMedicineId = activeMedicineCharges
            .Where(c => !c.PrescriptionItemId.HasValue && c.MedicineId.HasValue)
            .GroupBy(c => c.MedicineId!.Value)
            .ToDictionary(g => g.Key, g => g.ToList());

        var unpriced = new List<PrescriptionItem>();
        foreach (var item in items)
        {
            if (chargesByItemId.TryGetValue(item.Id, out var lineCharges))
            {
                if (!lineCharges.All(HasCompletePrice))
                    unpriced.Add(item);
                continue;
            }

            if (item.MedicineId.HasValue &&
                legacyChargesByMedicineId.TryGetValue(item.MedicineId.Value, out var legacyCharges) &&
                legacyCharges.All(HasCompletePrice))
            {
                continue;
            }

            unpriced.Add(item);
        }

        return unpriced;
    }

    /// <summary>Any active MEDICINE charge lacking <c>UnitPrice</c> or <c>MedicineUnitPrice</c> is unpriced.</summary>
    public static bool HasUnpricedCharge(IReadOnlyList<VisitCharge> activeMedicineCharges) =>
        activeMedicineCharges.Any(c => !HasCompletePrice(c));

    /// <summary>
    /// Human-readable medicine names for the missing/unpriced lines. Falls back to the medicine id
    /// when the catalogue row is unavailable, and never returns empty for a blocked order.
    /// </summary>
    public static async Task<IReadOnlyList<string>> DescribeUnpricedAsync(
        IApplicationDbContext db,
        IReadOnlyList<PrescriptionItem> items,
        IReadOnlyList<VisitCharge> activeMedicineCharges,
        CancellationToken ct)
    {
        var unpricedItems = FindUnpricedItems(items, activeMedicineCharges);
        var medicineIds = unpricedItems
            .Where(i => i.MedicineId.HasValue)
            .Select(i => i.MedicineId!.Value)
            .Concat(activeMedicineCharges
                .Where(c => !HasCompletePrice(c) && c.MedicineId.HasValue)
                .Select(c => c.MedicineId!.Value))
            .Distinct()
            .ToList();

        var names = new List<string>();
        if (medicineIds.Count > 0)
        {
            try
            {
                var catalogue = await db.Medicines.AsNoTracking()
                    .Where(m => medicineIds.Contains(m.Id))
                    .ToDictionaryAsync(m => m.Id, m => m.Name, ct);

                names.AddRange(medicineIds.Select(id =>
                    catalogue.TryGetValue(id, out var name) && !string.IsNullOrWhiteSpace(name)
                        ? name!.Trim()
                        : $"Thuốc #{id}"));
            }
            catch (NotSupportedException)
            {
                names.AddRange(medicineIds.Select(id => $"Thuốc #{id}"));
            }
        }

        names.AddRange(unpricedItems
            .Where(i => !i.MedicineId.HasValue)
            .Select(i => $"Dòng thuốc #{i.Id}"));

        var distinct = names.Distinct(StringComparer.OrdinalIgnoreCase).ToList();
        return distinct.Count > 0 ? distinct : ["thuốc chưa xác định giá"];
    }

    /// <summary>
    /// Blocks cash/QR collection when any selected MEDICINE charge belongs to a prescription that
    /// still has unpriced lines. Never inferred as free or 0đ (BUG-BPH-03).
    /// </summary>
    public static async Task EnsureSelectedMedicinePrescriptionsPricedAsync(
        IApplicationDbContext db,
        IReadOnlyList<VisitCharge> selectedCharges,
        CancellationToken ct)
    {
        var prescriptionIds = selectedCharges
            .Where(c => VisitPaymentAccess.IsMedicineCharge(c) && c.PrescriptionId is > 0)
            .Select(c => c.PrescriptionId!.Value)
            .Distinct()
            .ToList();

        if (prescriptionIds.Count == 0)
            return;

        var items = await db.PrescriptionItems.AsNoTracking()
            .Where(i => i.PrescriptionId.HasValue && prescriptionIds.Contains(i.PrescriptionId.Value))
            .OrderBy(i => i.Id)
            .ToListAsync(ct);

        var charges = await db.VisitCharges.AsNoTracking()
            .Where(c => c.PrescriptionId.HasValue && prescriptionIds.Contains(c.PrescriptionId.Value))
            .Where(c => c.ChargeType != null && c.ChargeType.ToUpper() == "MEDICINE")
            .Where(c => c.Status == null || c.Status.ToUpper() == "ACTIVE")
            .OrderBy(c => c.Id)
            .ToListAsync(ct);

        if (!HasUnpricedCharge(charges) && FindUnpricedItems(items, charges).Count == 0)
            return;

        var names = await DescribeUnpricedAsync(db, items, charges, ct);
        throw new ConflictException(
            $"{UnpricedPrefix} Đơn thuốc chưa có đủ giá thuốc cho: {string.Join(", ", names)}. " +
            "Không thể thu tiền hoặc phát thuốc — vui lòng bổ sung giá thuốc.");
    }

    private static bool HasCompletePrice(VisitCharge charge) =>
        charge.UnitPrice is not null && charge.MedicineUnitPrice is not null;
}
