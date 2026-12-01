using MedFlow.Application.Services.Pharmacy;
using MedFlow.IntegrationTests.Auth;
using MedFlow.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace MedFlow.IntegrationTests.Pharmacy;

/// <summary>
/// Migration 047 seeds effective prices for the 10 demo medicines so the dispense flow can bill
/// immediately (previously DEMO-06 inserted a 15.000đ price itself).
/// </summary>
public sealed class MedicinePriceSeedPostgresTests : IClassFixture<TestWebAppFactory>
{
    private static readonly string[] SampleMedicineCodes =
    [
        "MED-001", "MED-002", "MED-003", "MED-004", "MED-005",
        "MED-006", "MED-007", "MED-008", "MED-009", "MED-010",
    ];

    private readonly TestWebAppFactory _factory;

    public MedicinePriceSeedPostgresTests(TestWebAppFactory factory)
    {
        _factory = factory;
    }

    [Fact]
    public async Task SeededSampleMedicines_ResolveEffectivePriceOf15000()
    {
        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<MedFlowDbContext>();
        if (!await db.Database.CanConnectAsync())
        {
            return;
        }

        var medicines = await db.Medicines
            .AsNoTracking()
            .Where(m => m.HospitalId != null &&
                        m.MedicineCode != null &&
                        SampleMedicineCodes.Contains(m.MedicineCode))
            .Select(m => new { m.Id, HospitalId = m.HospitalId!.Value, m.MedicineCode })
            .ToListAsync();

        Assert.Equal(SampleMedicineCodes.Length, medicines.Count);

        var resolver = new MedicinePriceResolver(
            db,
            new FixedBusinessClock(new DateTime(2026, 12, 1, 9, 0, 0)));

        foreach (var medicine in medicines)
        {
            var quote = await resolver.TryGetEffectivePriceAsync(medicine.HospitalId, medicine.Id);

            Assert.NotNull(quote);
            Assert.Equal(medicine.HospitalId, quote!.HospitalId);
            Assert.Equal(medicine.Id, quote.MedicineId);
            Assert.Equal(15000m, quote.PriceAmount);
            Assert.Null(quote.EffectiveTo);
        }
    }
}
