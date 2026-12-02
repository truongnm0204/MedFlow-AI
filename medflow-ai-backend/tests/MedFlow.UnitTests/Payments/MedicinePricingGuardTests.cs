using MedFlow.Application.Services.Payments;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Constants;

namespace MedFlow.UnitTests.Payments;

public sealed class MedicinePricingGuardTests
{
    [Fact]
    public void FindUnpricedItems_TwoChargesBothOnFirstLine_FlagsSecondLine()
    {
        var items = new List<PrescriptionItem>
        {
            new() { Id = 1, MedicineId = 101 },
            new() { Id = 2, MedicineId = 102 },
        };
        var charges = new List<VisitCharge>
        {
            PricedCharge(11, itemId: 1, medicineId: 101),
            PricedCharge(12, itemId: 1, medicineId: 101),
        };

        var unpriced = MedicinePricingGuard.FindUnpricedItems(items, charges);

        var missing = Assert.Single(unpriced);
        Assert.Equal(2, missing.Id);
    }

    [Fact]
    public void FindUnpricedItems_ChargeWithoutUnitPriceSnapshot_FlagsMatchedLine()
    {
        var items = new List<PrescriptionItem> { new() { Id = 1, MedicineId = 101 } };
        var charges = new List<VisitCharge> { PricedCharge(11, itemId: 1, medicineId: 101, medicineUnitPrice: null) };

        var unpriced = MedicinePricingGuard.FindUnpricedItems(items, charges);

        Assert.Single(unpriced);
    }

    [Fact]
    public void FindUnpricedItems_LegacyChargeWithoutItemId_MatchesByMedicine()
    {
        var items = new List<PrescriptionItem> { new() { Id = 1, MedicineId = 101 } };
        var charges = new List<VisitCharge> { PricedCharge(11, itemId: null, medicineId: 101) };

        Assert.Empty(MedicinePricingGuard.FindUnpricedItems(items, charges));
    }

    private static VisitCharge PricedCharge(
        long id,
        long? itemId,
        long? medicineId,
        decimal? medicineUnitPrice = 10_000m) => new()
        {
            Id = id,
            PrescriptionId = 1,
            PrescriptionItemId = itemId,
            MedicineId = medicineId,
            ChargeType = VisitChargeTypes.Medicine,
            Status = VisitChargeStatuses.Active,
            Quantity = 1m,
            MedicineUnitPrice = medicineUnitPrice,
            UnitPrice = medicineUnitPrice is null ? null : 10_000m,
        };
}
