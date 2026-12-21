using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using MedFlow.Application.DTOs.Pharmacy;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Infrastructure.Persistence;
using MedFlow.IntegrationTests.Auth;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace MedFlow.IntegrationTests.Pharmacy;

/// <summary>
/// Read-only pharmacy inventory endpoints (Kho thuốc): paginated batch list with reserved/available
/// quantities + ACTIVE reservation list. Real PostgreSQL (medflow_test). Every fixture row carries a
/// unique suffix and is removed in <c>finally</c>; production seed data is never touched.
/// </summary>
public sealed class PharmacyInventoryEndpointTests : IClassFixture<TestWebAppFactory>, IDisposable
{
    private const long PharmacyUserId = 9;
    private const string PharmacyEmail = "pharmacy_staff01@medflow.test";

    private static readonly JsonSerializerOptions WebJson = new(JsonSerializerDefaults.Web);

    private readonly TestWebAppFactory _factory;
    private readonly HttpClient _client;
    private readonly IServiceScope _scope;
    private readonly DateTime _nowUtc;

    public PharmacyInventoryEndpointTests(TestWebAppFactory factory)
    {
        _factory = factory;
        _client = factory.CreateClient();
        _scope = factory.Services.CreateScope();
        _nowUtc = DateTime.UtcNow;
    }

    private MedFlowDbContext Db => _scope.ServiceProvider.GetRequiredService<MedFlowDbContext>();

    public void Dispose()
    {
        _client.Dispose();
        _scope.Dispose();
    }

    [Fact]
    public async Task Batches_Unauthenticated_Returns401()
    {
        var response = await _client.GetAsync("/api/v1/pharmacy/inventory/batches");
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task Reservations_Unauthenticated_Returns401()
    {
        var response = await _client.GetAsync("/api/v1/pharmacy/inventory/reservations");
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Theory]
    [InlineData("PATIENT")]
    [InlineData("DOCTOR")]
    [InlineData("RECEPTION")]
    public async Task Batches_ForbiddenRoles_Returns403(string role)
    {
        var token = GenerateToken(9999, $"{role.ToLowerInvariant()}@medflow.test", role);
        using var request = AuthedRequest(HttpMethod.Get, "/api/v1/pharmacy/inventory/batches", token);

        var response = await _client.SendAsync(request);

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Theory]
    [InlineData("page=0")]
    [InlineData("pageSize=0")]
    [InlineData("pageSize=101")]
    [InlineData("expiringWithinDays=0")]
    public async Task Batches_InvalidParams_Returns400(string query)
    {
        var token = CreatePharmacyToken();
        using var request = AuthedRequest(HttpMethod.Get, $"/api/v1/pharmacy/inventory/batches?{query}", token);

        var response = await _client.SendAsync(request);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task Batches_PaginationFilterAndAvailability_OnRealPostgres()
    {
        var fx = await CreateFixtureAsync();
        try
        {
            var token = CreatePharmacyToken();

            // Default: blocked and expired batches hidden — only the two healthy batches remain.
            var page = await GetBatchesAsync(token, $"keyword={fx.Keyword}&page=1&pageSize=10");
            Assert.Equal(2, page.TotalCount);
            Assert.Equal(2, page.Items.Count);

            // FEFO order: earliest expiry first.
            var soon = page.Items[0];
            Assert.Equal(fx.BatchSoonId, soon.BatchId);
            Assert.Equal(fx.MedicineName, soon.MedicineName);
            Assert.Equal(190m, soon.QuantityOnHand);
            // Paid-hold ACTIVE reservation (6 units) reduces availability.
            Assert.Equal(6m, soon.ReservedQuantity);
            Assert.Equal(184m, soon.AvailableQuantity);
            Assert.False(soon.IsBlocked);
            Assert.False(soon.IsExpired);
            Assert.True(soon.DaysUntilExpiry is > 0 and <= 31);

            var later = page.Items[1];
            Assert.Equal(fx.BatchLaterId, later.BatchId);
            Assert.Equal(0m, later.ReservedQuantity);
            Assert.Equal(300m, later.AvailableQuantity);

            // includeBlocked/includeExpired surface the excluded rows with correct flags.
            var all = await GetBatchesAsync(token, $"keyword={fx.Keyword}&includeBlocked=true&includeExpired=true");
            Assert.Equal(4, all.TotalCount);
            Assert.Contains(all.Items, i => i.BatchId == fx.BatchBlockedId && i.IsBlocked && !i.IsExpired);
            Assert.Contains(all.Items, i => i.BatchId == fx.BatchExpiredId && i.IsExpired && !i.IsBlocked);

            // medicineId filter: the fixture's 4 batches all belong to this one medicine.
            var filtered = await GetBatchesAsync(token, $"keyword={fx.Keyword}&medicineId={fx.MedicineId}&includeBlocked=true&includeExpired=true");
            Assert.Equal(4, filtered.TotalCount);
            Assert.All(filtered.Items, i => Assert.Equal(fx.MedicineId, i.MedicineId));

            // A foreign medicine id yields nothing even though the keyword matches.
            var foreign = await GetBatchesAsync(token, $"keyword={fx.Keyword}&medicineId={fx.MedicineId + 999999}&includeBlocked=true&includeExpired=true");
            Assert.Equal(0, foreign.TotalCount);

            // expiringWithinDays keeps only unexpired batches with HSD <= today+30d
            // (the expired batch is still excluded because includeExpired was not passed).
            var expiring = await GetBatchesAsync(token, $"keyword={fx.Keyword}&expiringWithinDays=30");
            Assert.Equal(1, expiring.TotalCount);
            Assert.Equal(fx.BatchSoonId, expiring.Items[0].BatchId);

            var expiringWithExpired = await GetBatchesAsync(token, $"keyword={fx.Keyword}&expiringWithinDays=30&includeExpired=true");
            Assert.Equal(2, expiringWithExpired.TotalCount);

            // Pagination: page 2 of size 1 is a single distinct row.
            var page2 = await GetBatchesAsync(token, $"keyword={fx.Keyword}&page=2&pageSize=1");
            Assert.Equal(2, page2.TotalCount);
            var single = Assert.Single(page2.Items);
            Assert.Equal(fx.BatchLaterId, single.BatchId);
        }
        finally
        {
            await fx.CleanupAsync();
        }
    }

    [Fact]
    public async Task Reservations_ListActiveRowsWithJoins_OnRealPostgres()
    {
        var fx = await CreateFixtureAsync();
        try
        {
            var token = CreatePharmacyToken();

            var page = await GetReservationsAsync(token, $"keyword={fx.Keyword}&page=1&pageSize=10");
            Assert.Equal(1, page.TotalCount);

            var item = Assert.Single(page.Items);
            Assert.Equal(fx.ReservationId, item.ReservationId);
            Assert.Equal(fx.PrescriptionId, item.PrescriptionId);
            Assert.Equal(fx.PrescriptionCode, item.PrescriptionCode);
            Assert.Equal(fx.PatientId, item.PatientId);
            Assert.Equal(fx.PatientName, item.PatientName);
            Assert.Equal(fx.MedicineId, item.MedicineId);
            Assert.Equal(fx.MedicineName, item.MedicineName);
            Assert.Equal(fx.BatchSoonId, item.BatchId);
            Assert.Equal(6m, item.Quantity);
            Assert.True(item.IsPaidHold);
            Assert.False(item.IsExpired);
            Assert.True(item.ExpiresAt > item.ReservedAt);

            // Keyword that matches nothing empties the page but stays 200.
            var none = await GetReservationsAsync(token, $"keyword=ZZ{fx.Keyword}");
            Assert.Equal(0, none.TotalCount);
            Assert.Empty(none.Items);
        }
        finally
        {
            await fx.CleanupAsync();
        }
    }

    private async Task<PharmacyInventoryBatchesResponseDto> GetBatchesAsync(string token, string query)
    {
        using var request = AuthedRequest(HttpMethod.Get, $"/api/v1/pharmacy/inventory/batches?{query}", token);
        var response = await _client.SendAsync(request);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var payload = await response.Content.ReadFromJsonAsync<PharmacyInventoryBatchesResponseDto>(WebJson);
        Assert.NotNull(payload);
        return payload;
    }

    private async Task<PharmacyInventoryReservationsResponseDto> GetReservationsAsync(string token, string query)
    {
        using var request = AuthedRequest(HttpMethod.Get, $"/api/v1/pharmacy/inventory/reservations?{query}", token);
        var response = await _client.SendAsync(request);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var payload = await response.Content.ReadFromJsonAsync<PharmacyInventoryReservationsResponseDto>(WebJson);
        Assert.NotNull(payload);
        return payload;
    }

    private string CreatePharmacyToken() => GenerateToken(PharmacyUserId, PharmacyEmail, RoleNames.PharmacyStaff);

    private string GenerateToken(long userId, string email, params string[] roles)
    {
        using var scope = _factory.Services.CreateScope();
        var jwtService = scope.ServiceProvider.GetRequiredService<IJwtTokenService>();
        var user = new User { Id = userId, Email = email };
        return jwtService.GenerateAccessToken(user, roles).AccessToken;
    }

    private static HttpRequestMessage AuthedRequest(HttpMethod method, string url, string token)
    {
        var request = new HttpRequestMessage(method, url);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return request;
    }

    private async Task<InventoryFixture> CreateFixtureAsync()
    {
        var suffix = Guid.NewGuid().ToString("N")[..10].ToUpperInvariant();
        var keyword = $"KINV{suffix}";

        var hospitalId = await Db.Staff.AsNoTracking()
            .Where(s => s.UserId == PharmacyUserId)
            .Select(s => s.HospitalId)
            .FirstAsync() ?? 1;

        var medicine = new Medicine
        {
            HospitalId = hospitalId,
            MedicineCode = $"M{suffix}",
            Name = $"Thuốc kho {keyword}",
            DispensingUnit = "viên",
            IsActive = true,
        };
        Db.Medicines.Add(medicine);
        await Db.SaveChangesAsync();

        // Every batch number carries the keyword so `keyword=` filtering selects the whole fixture,
        // no matter which medicine a batch belongs to.
        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        var batchSoon = new MedicineBatch
        {
            MedicineId = medicine.Id,
            BatchNumber = $"LOT-S-{keyword}",
            ExpiryDate = today.AddDays(20),
            QuantityOnHand = 190m,
            IsBlocked = false,
        };
        var batchLater = new MedicineBatch
        {
            MedicineId = medicine.Id,
            BatchNumber = $"LOT-L-{keyword}",
            ExpiryDate = today.AddDays(200),
            QuantityOnHand = 300m,
            IsBlocked = false,
        };
        var batchBlocked = new MedicineBatch
        {
            MedicineId = medicine.Id,
            BatchNumber = $"LOT-B-{keyword}",
            ExpiryDate = today.AddDays(100),
            QuantityOnHand = 50m,
            IsBlocked = true,
        };
        var batchExpired = new MedicineBatch
        {
            MedicineId = medicine.Id,
            BatchNumber = $"LOT-E-{keyword}",
            ExpiryDate = today.AddDays(-5),
            QuantityOnHand = 20m,
            IsBlocked = false,
        };
        Db.MedicineBatches.AddRange(batchSoon, batchLater, batchBlocked, batchExpired);

        var patient = new Patient
        {
            PatientCode = $"PAT{suffix}",
            FullName = $"Bệnh nhân kho {keyword}",
            Status = "ACTIVE",
        };
        Db.Patients.Add(patient);
        await Db.SaveChangesAsync();

        var visit = new Visit
        {
            VisitCode = $"V{suffix}",
            PatientId = patient.Id,
            Status = "CHECKED_IN",
            CheckedInAt = DateTime.SpecifyKind(_nowUtc, DateTimeKind.Unspecified),
        };
        Db.Visits.Add(visit);
        await Db.SaveChangesAsync();

        var prescription = new Prescription
        {
            PrescriptionCode = $"RX{suffix}",
            VisitId = visit.Id,
            FulfillmentChoice = "HOSPITAL",
            Status = "READY",
            IssuedAt = DateTime.SpecifyKind(_nowUtc, DateTimeKind.Unspecified),
            CreatedAt = DateTime.SpecifyKind(_nowUtc, DateTimeKind.Unspecified),
        };
        Db.Prescriptions.Add(prescription);
        await Db.SaveChangesAsync();

        var item = new PrescriptionItem
        {
            PrescriptionId = prescription.Id,
            MedicineId = medicine.Id,
            PrescribedQuantity = 10m,
        };
        Db.PrescriptionItems.Add(item);
        await Db.SaveChangesAsync();

        var reservedAt = DateTime.SpecifyKind(_nowUtc.AddMinutes(-10), DateTimeKind.Unspecified);
        var reservation = new MedicineStockReservation
        {
            HospitalId = hospitalId,
            PrescriptionId = prescription.Id,
            PrescriptionItemId = item.Id,
            MedicineId = medicine.Id,
            MedicineBatchId = batchSoon.Id,
            Quantity = 6m,
            ReservedAt = reservedAt,
            ExpiresAt = reservedAt.AddMinutes(StockReservationPolicy.HoldMinutes),
            Status = StockReservationStatuses.Active,
            IsPaidHold = true,
            CreatedAt = reservedAt,
        };
        Db.MedicineStockReservations.Add(reservation);
        await Db.SaveChangesAsync();

        return new InventoryFixture(
            Db,
            keyword,
            medicine.Id,
            medicine.Name!,
            batchSoon.Id,
            batchLater.Id,
            batchBlocked.Id,
            batchExpired.Id,
            patient.Id,
            patient.FullName,
            visit.Id,
            prescription.Id,
            prescription.PrescriptionCode!,
            item.Id,
            reservation.Id);
    }

    private sealed record InventoryFixture(
        MedFlowDbContext Db,
        string Keyword,
        long MedicineId,
        string MedicineName,
        long BatchSoonId,
        long BatchLaterId,
        long BatchBlockedId,
        long BatchExpiredId,
        long PatientId,
        string PatientName,
        long VisitId,
        long PrescriptionId,
        string PrescriptionCode,
        long PrescriptionItemId,
        long ReservationId)
    {
        public async Task CleanupAsync()
        {
            // Delete children before parents; rows are unique to this fixture (own IDs), never seed data.
            await Db.MedicineStockReservations.Where(r => r.Id == ReservationId).ExecuteDeleteAsync();
            await Db.PrescriptionItems.Where(i => i.Id == PrescriptionItemId).ExecuteDeleteAsync();
            await Db.Prescriptions.Where(p => p.Id == PrescriptionId).ExecuteDeleteAsync();
            await Db.Visits.Where(v => v.Id == VisitId).ExecuteDeleteAsync();
            await Db.Patients.Where(p => p.Id == PatientId).ExecuteDeleteAsync();
            await Db.MedicineBatches.Where(b =>
                b.Id == BatchSoonId || b.Id == BatchLaterId || b.Id == BatchBlockedId || b.Id == BatchExpiredId)
                .ExecuteDeleteAsync();
            await Db.Medicines.Where(m => m.Id == MedicineId).ExecuteDeleteAsync();
        }
    }
}
