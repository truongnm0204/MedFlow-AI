using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using MedFlow.Application.DTOs.Pharmacy;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Payments;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Infrastructure.Persistence;
using MedFlow.IntegrationTests.Auth;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace MedFlow.IntegrationTests.Pharmacy;

[CollectionDefinition("PharmacyDispenseQueueSerial", DisableParallelization = true)]
public sealed class PharmacyDispenseQueueSerialCollection
{
}

/// <summary>
/// #175 pharmacy UX BE: DB-paginated queue, 4-step context, paid-first prepare, scan-only dispense,
/// per-prescription medicine settlement, and search scope. Real PostgreSQL (medflow_test_ph via env).
/// Serial; every row carries a unique suffix and is removed in <c>finally</c>.
/// </summary>
[Collection("PharmacyDispenseQueueSerial")]
public sealed class PharmacyDispenseQueuePostgresTests : IClassFixture<TestWebAppFactory>, IDisposable
{
    private const long PharmacyUserId = 9;
    private const string PharmacyEmail = "pharmacy_staff01@medflow.test";

    private static readonly JsonSerializerOptions WebJson = new(JsonSerializerDefaults.Web);

    private readonly TestWebAppFactory _factory;
    private readonly HttpClient _client;
    private readonly IServiceScope _scope;
    private readonly DateTime _nowLocal;

    public PharmacyDispenseQueuePostgresTests(TestWebAppFactory factory)
    {
        _factory = factory;
        _client = factory.CreateClient();
        _scope = factory.Services.CreateScope();
        _nowLocal = DateTime.SpecifyKind(DateTime.UtcNow.AddHours(7), DateTimeKind.Unspecified);
    }

    private MedFlowDbContext Db => _scope.ServiceProvider.GetRequiredService<MedFlowDbContext>();

    public void Dispose()
    {
        _client.Dispose();
        _scope.Dispose();
    }

    [Fact]
    public async Task Queue_DbPagination_TabsCounts_PaymentAndTicketNull()
    {
        var scenarios = new List<Scenario>();
        try
        {
            var token = await CreatePharmacyTokenAsync();
            var keyword = $"Q{UniqueSuffix()}";

            scenarios.Add(await CreateScenarioAsync(keyword + "A", "ISSUED", paidPortion: null, withQueueEntry: true, queueNumber: 777));
            scenarios.Add(await CreateScenarioAsync(keyword + "B", "ISSUED", paidPortion: 100_000m));
            var ready = await CreateScenarioAsync(keyword + "C", "READY", paidPortion: 100_000m, prepared: true);
            scenarios.Add(ready);
            scenarios.Add(await CreateScenarioAsync(keyword + "D", "DISPENSED", paidPortion: 100_000m, dispensed: true));
            scenarios.Add(await CreateScenarioAsync(keyword + "E", "ISSUED", chargeMode: "NONE"));

            Db.ChangeTracker.Clear();
            var seeded = await Db.Prescriptions.AsNoTracking()
                .Where(p => p.PrescriptionCode != null && p.PrescriptionCode.Contains(keyword))
                .Select(p => new { p.PrescriptionCode, p.Status })
                .ToListAsync();
            Assert.Equal(5, seeded.Count);

            var page = await GetQueueAsync(token, $"tab=ALL&page=1&pageSize=2&keyword={keyword}");
            Assert.Equal(2, page.Items.Count);
            Assert.True(
                page.TotalCount == 5,
                $"seeded=[{string.Join(";", seeded.Select(s => $"{s.PrescriptionCode}:{s.Status}"))}] countsAll={page.Counts.All} total={page.TotalCount} byStatus=[{string.Join(",", page.Counts.ByTab.Select(kv => $"{kv.Key}:{kv.Value}"))}] byPayment=[{string.Join(",", page.Counts.ByPayment.Select(kv => $"{kv.Key}:{kv.Value}"))}] items=[{string.Join(";", page.Items.Select(i => $"{i.PrescriptionCode}:{i.Status}:{i.Payment.Status}"))}]");
            Assert.Equal(5, page.Counts.All);
            Assert.Equal(2, page.Counts.ByTab["CHO_THANH_TOAN"]);
            Assert.Equal(1, page.Counts.ByTab["CHO_SOAN"]);
            Assert.Equal(0, page.Counts.ByTab["DANG_SOAN"]);
            Assert.Equal(1, page.Counts.ByTab["SAN_SANG_PHAT"]);
            Assert.Equal(1, page.Counts.ByTab["DA_PHAT"]);
            Assert.Equal(1, page.Counts.ByPayment["UNPAID"]);
            Assert.Equal(0, page.Counts.ByPayment["PARTIAL"]);
            Assert.Equal(3, page.Counts.ByPayment["PAID"]);
            Assert.Equal(1, page.Counts.ByPayment["UNPRICED"]);

            var paidPage = await GetQueueAsync(token, $"tab=ALL&page=1&pageSize=20&keyword={keyword}&paymentStatus=PAID");
            Assert.Equal(3, paidPage.TotalCount);

            var toPay = await GetQueueAsync(token, $"tab=CHO_THANH_TOAN&page=1&pageSize=20&keyword={keyword}");
            Assert.Equal(2, toPay.TotalCount);
            Assert.All(toPay.Items, item => Assert.False(item.CanCollectPayment && item.Payment.Status == "UNPRICED"));

            var unpaidItem = Assert.Single(toPay.Items, i => i.Payment.Status == "UNPAID");
            Assert.True(unpaidItem.CanCollectPayment);
            Assert.Equal(777, unpaidItem.QueueNumber);
            Assert.Equal("P777", unpaidItem.TicketNo);
            Assert.Equal("PAYMENT_REQUIRED", unpaidItem.BlockedReasonCode);
            Assert.Equal(4, unpaidItem.Steps.Count);
            Assert.Equal("review-payment", unpaidItem.Steps[0].Code);
            Assert.False(unpaidItem.Steps[0].CanProceed);

            var unpriced = Assert.Single(toPay.Items, i => i.Payment.Status == "UNPRICED");
            Assert.False(unpriced.CanCollectPayment);
            Assert.Equal("UNPRICED_MEDICINE", unpriced.BlockedReasonCode);

            var paidItemWithoutQueue = Assert.Single(paidPage.Items, i => i.Payment.Status == "PAID" && i.Status == "PENDING");
            Assert.Null(paidItemWithoutQueue.QueueEntryId);
            Assert.Null(paidItemWithoutQueue.TicketNo);
            Assert.True(paidItemWithoutQueue.CanPrepare);

            var readyItem = Assert.Single(paidPage.Items, i => i.Status == "READY");
            Assert.True(readyItem.CanDispense);
            Assert.True(readyItem.Steps.Single(s => s.Code == "confirm-dispense").CanProceed);
            Assert.Equal("PAID", readyItem.Payment.Status);
            Assert.Equal(100_000m, readyItem.Payment.Total);
            Assert.Equal(100_000m, readyItem.Payment.Paid);
        }
        finally
        {
            await CleanupAsync(scenarios);
        }
    }

    [Fact]
    public async Task Context_StepsCanProceed_ForUnpaidPaidAndUnpricedOrders()
    {
        var scenarios = new List<Scenario>();
        try
        {
            var token = await CreatePharmacyTokenAsync();
            var suffix = UniqueSuffix();

            var unpaid = await CreateScenarioAsync($"C{suffix}U", "ISSUED", paidPortion: null);
            var paidPrepared = await CreateScenarioAsync($"C{suffix}P", "READY", paidPortion: 100_000m, prepared: true);
            var unpriced = await CreateScenarioAsync($"C{suffix}X", "ISSUED", chargeMode: "NONE");
            scenarios.AddRange([unpaid, paidPrepared, unpriced]);

            var unpaidContext = await GetContextAsync(token, unpaid.PrescriptionCode);
            Assert.Equal("UNPAID", unpaidContext.Payment.Status);
            var review = Assert.Single(unpaidContext.Steps, s => s.Code == "review-payment");
            Assert.False(review.CanProceed);
            Assert.Equal("PAYMENT_REQUIRED", review.DisabledReasonCode);
            Assert.False(unpaidContext.Flags.CanPrepare);
            Assert.False(unpaidContext.Flags.CanDispense);

            var paidContext = await GetContextAsync(token, paidPrepared.PrescriptionCode);
            Assert.Equal("PAID", paidContext.Payment.Status);
            Assert.True(paidContext.Reservation.Active);
            Assert.True(paidContext.Stock.Sufficient);
            Assert.NotEmpty(paidContext.Items[0].SuggestedAllocations);
            Assert.All(paidContext.Steps, step => Assert.True(step.CanProceed, $"{step.Code}: {step.DisabledReason}"));
            Assert.True(paidContext.Flags.CanDispense);

            var unpricedContext = await GetContextAsync(token, unpriced.PrescriptionCode);
            Assert.Equal("UNPRICED", unpricedContext.Payment.Status);
            var unpricedReview = Assert.Single(unpricedContext.Steps, s => s.Code == "review-payment");
            Assert.False(unpricedReview.CanProceed);
            Assert.Equal("UNPRICED_MEDICINE", unpricedReview.DisabledReasonCode);
            Assert.False(unpricedContext.Flags.CanCollectPayment);
            Assert.False(unpricedContext.Flags.CanPrepare);
        }
        finally
        {
            await CleanupAsync(scenarios);
        }
    }

    [Fact]
    public async Task Prepare_BlockedUnpaidPartialAndUnpriced_AllowsPaidAutoFefo()
    {
        var scenarios = new List<Scenario>();
        try
        {
            var token = await CreatePharmacyTokenAsync();
            var suffix = UniqueSuffix();

            var unpaid = await CreateScenarioAsync($"P{suffix}U", "ISSUED", paidPortion: null);
            var partial = await CreateScenarioAsync($"P{suffix}R", "ISSUED", paidPortion: 50_000m);
            var unpriced = await CreateScenarioAsync($"P{suffix}X", "ISSUED", chargeMode: "NONE");
            var paid = await CreateScenarioAsync($"P{suffix}A", "ISSUED", paidPortion: 100_000m, splitBatches: true);
            scenarios.AddRange([unpaid, partial, unpriced, paid]);

            var unpaidResponse = await PostPrepareAsync(token, unpaid);
            Assert.Equal(HttpStatusCode.Conflict, unpaidResponse.StatusCode);
            Assert.Contains("MEDICINE_PAYMENT_REQUIRED", await unpaidResponse.Content.ReadAsStringAsync());

            var partialResponse = await PostPrepareAsync(token, partial);
            Assert.Equal(HttpStatusCode.Conflict, partialResponse.StatusCode);

            var unpricedResponse = await PostPrepareAsync(token, unpriced);
            Assert.Equal(HttpStatusCode.Conflict, unpricedResponse.StatusCode);
            Assert.Contains("MEDICINE_UNPRICED", await unpricedResponse.Content.ReadAsStringAsync());

            var okResponse = await PostPrepareAsync(token, paid);
            Assert.Equal(HttpStatusCode.OK, okResponse.StatusCode);
            var prepared = await okResponse.Content.ReadFromJsonAsync<PreparePrescriptionResponseDto>(WebJson);
            Assert.NotNull(prepared);
            Assert.Equal("READY", prepared!.Status);
            Assert.NotNull(prepared.Allocations);
            Assert.Equal(2, prepared.Allocations!.Count);
            Assert.Equal(4m, prepared.Allocations[0].PickedQuantity);
            Assert.Equal(6m, prepared.Allocations[1].PickedQuantity);
            Assert.Equal("PAID", prepared.Payment!.Status);
            Assert.NotNull(prepared.ReservationExpiresAt);
            Assert.True(prepared.ReservationExpiresAt > DateTime.UtcNow.AddMinutes(50));

            Db.ChangeTracker.Clear();
            var reservations = await Db.MedicineStockReservations.AsNoTracking()
                .Where(r => r.PrescriptionId == paid.PrescriptionId && r.Status == StockReservationStatuses.Active)
                .ToListAsync();
            Assert.Equal(2, reservations.Count);
            Assert.All(reservations, r => Assert.True(r.IsPaidHold));
        }
        finally
        {
            await CleanupAsync(scenarios);
        }
    }

    [Fact]
    public async Task Dispense_RequiresChecksReadyPrepared_AndAcceptsScanOnlyWithoutCccd()
    {
        var scenarios = new List<Scenario>();
        try
        {
            var token = await CreatePharmacyTokenAsync();
            var suffix = UniqueSuffix();

            var notPrepared = await CreateScenarioAsync($"D{suffix}N", "ISSUED", paidPortion: 100_000m);
            var prepared = await CreateScenarioAsync($"D{suffix}R", "READY", paidPortion: 100_000m, prepared: true);
            scenarios.AddRange([notPrepared, prepared]);

            var noChecks = await PostDispenseAsync(token, prepared, checksConfirmed: false, scannedCode: prepared.PrescriptionCode);
            Assert.Equal(HttpStatusCode.BadRequest, noChecks.StatusCode);

            var missingScan = await PostDispenseAsync(token, prepared, checksConfirmed: true, scannedCode: "   ");
            Assert.Equal(HttpStatusCode.Conflict, missingScan.StatusCode);
            Assert.Contains("SCAN_CODE_REQUIRED", await missingScan.Content.ReadAsStringAsync());

            var mismatch = await PostDispenseAsync(token, prepared, checksConfirmed: true, scannedCode: "RX-SOMETHING-ELSE");
            Assert.Equal(HttpStatusCode.Conflict, mismatch.StatusCode);
            Assert.Contains("SCAN_CODE_MISMATCH", await mismatch.Content.ReadAsStringAsync());

            var notPreparedResponse = await PostDispenseAsync(token, notPrepared, checksConfirmed: true, scannedCode: notPrepared.PrescriptionCode);
            Assert.Equal(HttpStatusCode.Conflict, notPreparedResponse.StatusCode);
            Assert.Contains("PRESCRIPTION_NOT_PREPARED", await notPreparedResponse.Content.ReadAsStringAsync());

            var ok = await PostDispenseAsync(
                token,
                prepared,
                checksConfirmed: true,
                scannedCode: prepared.PrescriptionCode,
                idempotencyKey: $"disp-{suffix}-1");
            Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
            var result = await ok.Content.ReadFromJsonAsync<DispensingResultDetailDto>(WebJson);
            Assert.NotNull(result);
            Assert.Equal(prepared.PrescriptionCode, result!.RxCode);
            Assert.Equal("Đã cấp phát", result.StatusLabel);

            Db.ChangeTracker.Clear();
            var stored = await Db.Prescriptions.AsNoTracking().SingleAsync(p => p.Id == prepared.PrescriptionId);
            Assert.Equal("DISPENSED", stored.Status);
            var dispense = await Db.MedicationDispenses.AsNoTracking()
                .SingleAsync(md => md.PrescriptionId == prepared.PrescriptionId);
            Assert.Equal("DISPENSED", dispense.Status);

            var replay = await PostDispenseAsync(
                token,
                prepared,
                checksConfirmed: true,
                scannedCode: prepared.PrescriptionCode,
                idempotencyKey: $"disp-{suffix}-1");
            Assert.Equal(HttpStatusCode.OK, replay.StatusCode);
        }
        finally
        {
            await CleanupAsync(scenarios);
        }
    }

    [Fact]
    public async Task UnpricedSecondMedicineLine_FlagsQueueAndContext_AndBlocksPrepareDispense()
    {
        var scenarios = new List<Scenario>();
        try
        {
            var token = await CreatePharmacyTokenAsync();
            var suffix = UniqueSuffix();

            var issued = await CreateScenarioAsync(
                $"U{suffix}I", "ISSUED", paidPortion: 100_000m, secondUnpricedItem: true);
            var ready = await CreateScenarioAsync(
                $"U{suffix}R", "READY", paidPortion: 100_000m, prepared: true, secondUnpricedItem: true);
            scenarios.AddRange([issued, ready]);

            var unpricedName = $"Thuốc chưa giá U{suffix}I";
            var page = await GetQueueAsync(token, $"tab=ALL&page=1&pageSize=20&keyword=U{suffix}");
            var issuedRow = Assert.Single(page.Items, i => i.PrescriptionId == issued.PrescriptionId);
            Assert.Equal("UNPRICED", issuedRow.Payment.Status);
            Assert.False(issuedRow.CanCollectPayment);
            Assert.False(issuedRow.CanPrepare);
            Assert.False(issuedRow.CanDispense);
            Assert.Equal("UNPRICED_MEDICINE", issuedRow.BlockedReasonCode);

            var context = await GetContextAsync(token, issued.PrescriptionCode);
            Assert.Equal("UNPRICED", context.Payment.Status);
            var review = Assert.Single(context.Steps, s => s.Code == "review-payment");
            Assert.False(review.CanProceed);
            Assert.Equal("UNPRICED_MEDICINE", review.DisabledReasonCode);
            Assert.Contains(unpricedName, review.DisabledReason);
            Assert.False(context.Flags.CanPrepare);
            Assert.False(context.Flags.CanDispense);

            var prepareResponse = await PostPrepareAsync(token, issued);
            Assert.Equal(HttpStatusCode.Conflict, prepareResponse.StatusCode);
            var prepareBody = await prepareResponse.Content.ReadAsStringAsync();
            Assert.Contains("MEDICINE_UNPRICED", prepareBody);
            var prepareProblem = JsonSerializer.Deserialize<ProblemDetails>(prepareBody, WebJson);
            Assert.Contains(unpricedName, prepareProblem!.Detail);

            var dispenseResponse = await PostDispenseAsync(
                token, ready, checksConfirmed: true, scannedCode: ready.PrescriptionCode);
            Assert.Equal(HttpStatusCode.Conflict, dispenseResponse.StatusCode);
            var dispenseBody = await dispenseResponse.Content.ReadAsStringAsync();
            Assert.Contains("MEDICINE_UNPRICED", dispenseBody);
            var dispenseProblem = JsonSerializer.Deserialize<ProblemDetails>(dispenseBody, WebJson);
            Assert.Contains($"Thuốc chưa giá U{suffix}R", dispenseProblem!.Detail);
        }
        finally
        {
            await CleanupAsync(scenarios);
        }
    }

    [Fact]
    public async Task Queue_Sort_DefaultsToTicketAscending_AndSupportsPrescribedDescending()
    {
        var scenarios = new List<Scenario>();
        try
        {
            var token = await CreatePharmacyTokenAsync();
            var keyword = $"Z{UniqueSuffix()}";
            const int baseNumber = 900_000;

            var a = await CreateScenarioAsync(
                keyword + "A", "ISSUED", paidPortion: 100_000m, withQueueEntry: true, queueNumber: baseNumber + 30);
            var b = await CreateScenarioAsync(
                keyword + "B", "ISSUED", paidPortion: 100_000m, withQueueEntry: true, queueNumber: baseNumber + 10);
            var c = await CreateScenarioAsync(
                keyword + "C", "ISSUED", paidPortion: 100_000m, withQueueEntry: true, queueNumber: baseNumber + 20);
            scenarios.AddRange([a, b, c]);

            var now = DateTime.SpecifyKind(DateTime.UtcNow, DateTimeKind.Unspecified);
            await Db.Prescriptions.Where(p => p.Id == a.PrescriptionId)
                .ExecuteUpdateAsync(s => s.SetProperty(p => p.IssuedAt, now.AddMinutes(-30)));
            await Db.Prescriptions.Where(p => p.Id == b.PrescriptionId)
                .ExecuteUpdateAsync(s => s.SetProperty(p => p.IssuedAt, now.AddMinutes(-20)));
            await Db.Prescriptions.Where(p => p.Id == c.PrescriptionId)
                .ExecuteUpdateAsync(s => s.SetProperty(p => p.IssuedAt, now.AddMinutes(-10)));

            var defaultPage = await GetQueueAsync(token, $"tab=ALL&page=1&pageSize=20&keyword={keyword}");
            Assert.Equal(
                [b.PrescriptionCode, c.PrescriptionCode, a.PrescriptionCode],
                defaultPage.Items.Select(i => i.PrescriptionCode).ToArray());

            var ticketPage = await GetQueueAsync(token, $"tab=ALL&page=1&pageSize=20&keyword={keyword}&sort=ticket");
            Assert.Equal(
                [b.PrescriptionCode, c.PrescriptionCode, a.PrescriptionCode],
                ticketPage.Items.Select(i => i.PrescriptionCode).ToArray());

            var prescribedPage = await GetQueueAsync(token, $"tab=ALL&page=1&pageSize=20&keyword={keyword}&sort=prescribed");
            Assert.Equal(
                [c.PrescriptionCode, b.PrescriptionCode, a.PrescriptionCode],
                prescribedPage.Items.Select(i => i.PrescriptionCode).ToArray());

            using var invalidRequest = AuthedRequest(
                HttpMethod.Get,
                $"/api/v1/pharmacy/dispense-queue?tab=ALL&keyword={keyword}&sort=unknown",
                token);
            var invalidResponse = await _client.SendAsync(invalidRequest);
            Assert.Equal(HttpStatusCode.BadRequest, invalidResponse.StatusCode);
        }
        finally
        {
            await CleanupAsync(scenarios);
        }
    }

    [Fact]
    public async Task Search_IncludesNonCompletedVisit_AndReturnsMedicinePayment()
    {
        var scenarios = new List<Scenario>();
        try
        {
            var token = await CreatePharmacyTokenAsync();
            var scenario = await CreateScenarioAsync($"S{UniqueSuffix()}", "ISSUED", paidPortion: 100_000m);
            scenarios.Add(scenario);

            using var request = AuthedRequest(HttpMethod.Get,
                $"/api/v1/pharmacy/prescriptions?query={scenario.PrescriptionCode}&page=1&pageSize=20", token);
            var response = await _client.SendAsync(request);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);

            var page = await response.Content.ReadFromJsonAsync<PrescriptionSearchResponseDto>(WebJson);
            Assert.NotNull(page);
            var hit = Assert.Single(page!.Items, i => i.Id == scenario.PrescriptionId);
            Assert.Equal(scenario.VisitId, hit.VisitId);
            Assert.NotNull(hit.Payment);
            Assert.Equal("PAID", hit.Payment!.Status);
            Assert.Equal(100_000m, hit.Payment.Total);
        }
        finally
        {
            await CleanupAsync(scenarios);
        }
    }

    [Fact]
    public async Task Dashboard_PaymentFollowsMedicineCharges_NotUnrelatedVisitPayment()
    {
        var scenarios = new List<Scenario>();
        try
        {
            var token = await CreatePharmacyTokenAsync();
            var scenario = await CreateScenarioAsync(
                $"H{UniqueSuffix()}",
                "ISSUED",
                paidPortion: null,
                includeLegacyVisitPayment: true);
            scenarios.Add(scenario);

            using var request = AuthedRequest(HttpMethod.Get,
                $"/api/v1/pharmacy/dashboard/summary?keyword={scenario.PrescriptionCode}&queueLimit=50", token);
            var response = await _client.SendAsync(request);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);

            var dashboard = await response.Content.ReadFromJsonAsync<PharmacyDashboardResponseDto>(WebJson);
            Assert.NotNull(dashboard);
            var entry = Assert.Single(dashboard!.PrescriptionQueue, e => e.PrescriptionCode == scenario.PrescriptionCode);
            Assert.Equal("PENDING_PAYMENT", entry.PaymentStatus);
        }
        finally
        {
            await CleanupAsync(scenarios);
        }
    }

    [Fact]
    public async Task Queue_ExposesPriorityAndManualPriority_FromQueueEntry()
    {
        var scenarios = new List<Scenario>();
        try
        {
            var token = await CreatePharmacyTokenAsync();
            var suffix = UniqueSuffix();
            var withEntry = await CreateScenarioAsync(
                $"K{suffix}A",
                "ISSUED",
                paidPortion: 100_000m,
                withQueueEntry: true,
                queueNumber: 800_001,
                queueManualPriority: "ELDERLY");
            var withoutEntry = await CreateScenarioAsync($"K{suffix}B", "ISSUED", paidPortion: 100_000m);
            scenarios.AddRange([withEntry, withoutEntry]);

            var page = await GetQueueAsync(token, $"tab=ALL&page=1&pageSize=20&keyword=K{suffix}");
            var prioritized = Assert.Single(page.Items, i => i.PrescriptionId == withEntry.PrescriptionId);
            Assert.Equal("ELDERLY", prioritized.Priority);
            Assert.Equal("ELDERLY", prioritized.ManualPriority);

            var plain = Assert.Single(page.Items, i => i.PrescriptionId == withoutEntry.PrescriptionId);
            Assert.Null(plain.Priority);
            Assert.Null(plain.ManualPriority);
        }
        finally
        {
            await CleanupAsync(scenarios);
        }
    }

    [Fact]
    public async Task Context_UsageInstruction_PrefersInstructions_ThenScheduleFallbacks()
    {
        var scenarios = new List<Scenario>();
        try
        {
            var token = await CreatePharmacyTokenAsync();
            var suffix = UniqueSuffix();
            var fromInstructions = await CreateScenarioAsync(
                $"I{suffix}A",
                "ISSUED",
                paidPortion: 100_000m,
                instructions: "Uống sau ăn sáng");
            var fromDoseSchedule = await CreateScenarioAsync(
                $"I{suffix}B",
                "ISSUED",
                paidPortion: 100_000m,
                instructions: null,
                doseScheduleText: "Sáng 2 viên, chiều 1 viên");
            var fromFrequency = await CreateScenarioAsync(
                $"I{suffix}C",
                "ISSUED",
                paidPortion: 100_000m,
                instructions: "   ",
                doseScheduleText: null,
                frequency: "2 lần/ngày");
            scenarios.AddRange([fromInstructions, fromDoseSchedule, fromFrequency]);

            var instructionsContext = await GetContextAsync(token, fromInstructions.PrescriptionCode);
            Assert.Equal("Uống sau ăn sáng", instructionsContext.Items[0].UsageInstruction);

            var doseScheduleContext = await GetContextAsync(token, fromDoseSchedule.PrescriptionCode);
            Assert.Equal("Sáng 2 viên, chiều 1 viên", doseScheduleContext.Items[0].UsageInstruction);

            var frequencyContext = await GetContextAsync(token, fromFrequency.PrescriptionCode);
            Assert.Equal("2 lần/ngày", frequencyContext.Items[0].UsageInstruction);
        }
        finally
        {
            await CleanupAsync(scenarios);
        }
    }

    [Fact]
    public async Task Context_CanOverrideFefo_ReflectsOrderStateAndStock()
    {
        var scenarios = new List<Scenario>();
        try
        {
            var token = await CreatePharmacyTokenAsync();
            var suffix = UniqueSuffix();
            var ready = await CreateScenarioAsync(
                $"O{suffix}R", "READY", paidPortion: 100_000m, prepared: true);
            var dispensed = await CreateScenarioAsync(
                $"O{suffix}D", "DISPENSED", paidPortion: 100_000m, dispensed: true);
            var notCollected = await CreateScenarioAsync(
                $"O{suffix}N", "NOT_COLLECTED", paidPortion: 100_000m);
            var outOfStock = await CreateScenarioAsync(
                $"O{suffix}O", "ISSUED", paidPortion: 100_000m, batchQuantity: 0m);
            scenarios.AddRange([ready, dispensed, notCollected, outOfStock]);

            var readyContext = await GetContextAsync(token, ready.PrescriptionCode);
            Assert.True(readyContext.Stock.Sufficient);
            Assert.True(readyContext.CanOverrideFefo);

            var dispensedContext = await GetContextAsync(token, dispensed.PrescriptionCode);
            Assert.Equal("DISPENSED", dispensedContext.Status);
            Assert.False(dispensedContext.CanOverrideFefo);

            var notCollectedContext = await GetContextAsync(token, notCollected.PrescriptionCode);
            Assert.False(notCollectedContext.CanOverrideFefo);

            var outOfStockContext = await GetContextAsync(token, outOfStock.PrescriptionCode);
            Assert.False(outOfStockContext.Stock.Sufficient);
            Assert.False(outOfStockContext.CanOverrideFefo);
        }
        finally
        {
            await CleanupAsync(scenarios);
        }
    }

    [Fact]
    public async Task Prepare_AcceptsGppTicksAndAuditsThem_AndLegacyBodyWithoutFields()
    {
        var scenarios = new List<Scenario>();
        try
        {
            var token = await CreatePharmacyTokenAsync();
            var suffix = UniqueSuffix();

            var ticked = await CreateScenarioAsync($"G{suffix}T", "ISSUED", paidPortion: 100_000m);
            var legacy = await CreateScenarioAsync($"G{suffix}L", "ISSUED", paidPortion: 100_000m);
            scenarios.AddRange([ticked, legacy]);

            var tickedResponse = await PostPrepareAsync(
                token,
                ticked,
                checksConfirmed: true,
                gppChecks: ["gpp-1", "gpp-2"]);
            Assert.Equal(HttpStatusCode.OK, tickedResponse.StatusCode);

            Db.ChangeTracker.Clear();
            var tickedAudit = await Db.AuditLogs.AsNoTracking()
                .Where(a => a.Action == "PRESCRIPTION_PREPARED" &&
                            a.EntityId == ticked.PrescriptionId.ToString(CultureInfo.InvariantCulture))
                .OrderByDescending(a => a.Id)
                .FirstAsync();
            using (var changeData = JsonDocument.Parse(tickedAudit.ChangeData!))
            {
                Assert.True(changeData.RootElement.GetProperty("checksConfirmed").GetBoolean());
                Assert.Equal(
                    ["gpp-1", "gpp-2"],
                    changeData.RootElement.GetProperty("gppChecks")
                        .EnumerateArray()
                        .Select(x => x.GetString()!)
                        .ToArray());
            }

            // Old FE payload: only items, no checksConfirmed/gppChecks. Must still prepare.
            var legacyJson = string.Create(
                CultureInfo.InvariantCulture,
                $"{{\"items\":[{{\"prescriptionItemId\":{legacy.PrescriptionItemId},\"medicineBatchId\":null,\"batchCode\":null,\"pickedQuantity\":{legacy.Quantity}}}]}}");
            using var legacyRequest = AuthedRequest(
                HttpMethod.Post,
                $"/api/v1/pharmacy/prescriptions/{legacy.PrescriptionCode}/prepare",
                token);
            legacyRequest.Content = new StringContent(legacyJson, Encoding.UTF8, "application/json");
            var legacyResponse = await _client.SendAsync(legacyRequest);
            Assert.Equal(HttpStatusCode.OK, legacyResponse.StatusCode);

            Db.ChangeTracker.Clear();
            var legacyAudit = await Db.AuditLogs.AsNoTracking()
                .Where(a => a.Action == "PRESCRIPTION_PREPARED" &&
                            a.EntityId == legacy.PrescriptionId.ToString(CultureInfo.InvariantCulture))
                .OrderByDescending(a => a.Id)
                .FirstAsync();
            using var legacyChangeData = JsonDocument.Parse(legacyAudit.ChangeData!);
            Assert.Equal(JsonValueKind.Null, legacyChangeData.RootElement.GetProperty("checksConfirmed").ValueKind);
            Assert.Equal(JsonValueKind.Null, legacyChangeData.RootElement.GetProperty("gppChecks").ValueKind);
        }
        finally
        {
            await CleanupAsync(scenarios);
        }
    }

    private async Task<PharmacyQueueResponseDto> GetQueueAsync(string token, string query)
    {
        using var request = AuthedRequest(HttpMethod.Get, $"/api/v1/pharmacy/dispense-queue?{query}", token);
        var response = await _client.SendAsync(request);
        if (response.StatusCode != HttpStatusCode.OK)
        {
            var body = await response.Content.ReadAsStringAsync();
            Assert.Fail($"Queue request failed {(int)response.StatusCode}: {body}");
        }
        var dto = await response.Content.ReadFromJsonAsync<PharmacyQueueResponseDto>(WebJson);
        Assert.NotNull(dto);
        return dto!;
    }

    private async Task<PharmacyDispenseContextDto> GetContextAsync(string token, string code)
    {
        using var request = AuthedRequest(HttpMethod.Get, $"/api/v1/pharmacy/dispense-context/{code}", token);
        var response = await _client.SendAsync(request);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var dto = await response.Content.ReadFromJsonAsync<PharmacyDispenseContextDto>(WebJson);
        Assert.NotNull(dto);
        return dto!;
    }

    private async Task<HttpResponseMessage> PostPrepareAsync(
        string token,
        Scenario scenario,
        bool? checksConfirmed = null,
        IReadOnlyList<string>? gppChecks = null)
    {
        var payload = new PreparePrescriptionRequest(
            Items:
            [
                new PrepareMedicineItemRequest(
                    PrescriptionItemId: scenario.PrescriptionItemId,
                    MedicineBatchId: null,
                    BatchCode: null,
                    PickedQuantity: scenario.Quantity),
            ],
            Notes: null,
            ChecksConfirmed: checksConfirmed,
            GppChecks: gppChecks);

        using var request = AuthedRequest(
            HttpMethod.Post,
            $"/api/v1/pharmacy/prescriptions/{scenario.PrescriptionCode}/prepare",
            token);
        request.Content = JsonContent.Create(payload, options: WebJson);
        return await _client.SendAsync(request);
    }

    private async Task<HttpResponseMessage> PostDispenseAsync(
        string token,
        Scenario scenario,
        bool checksConfirmed,
        string scannedCode,
        string? idempotencyKey = null)
    {
        var payload = new ConfirmDispenseRequest(
            PrescriptionIdOrCode: null,
            ReceiverName: null,
            Relationship: null,
            ReceiverIdentityCard: null,
            ReceiverPhone: null,
            IsIdentityVerified: false,
            ChecksConfirmed: checksConfirmed,
            Items: null,
            IdempotencyKey: idempotencyKey,
            Notes: null,
            ScannedCode: scannedCode);

        using var request = AuthedRequest(
            HttpMethod.Post,
            $"/api/v1/pharmacy/prescriptions/{scenario.PrescriptionCode}/dispense",
            token);
        request.Content = JsonContent.Create(payload, options: WebJson);
        return await _client.SendAsync(request);
    }

    private async Task<string> CreatePharmacyTokenAsync()
    {
        await using var scope = _factory.Services.CreateAsyncScope();
        var jwt = scope.ServiceProvider.GetRequiredService<IJwtTokenService>();
        var user = new User { Id = PharmacyUserId, Email = PharmacyEmail };
        return jwt.GenerateAccessToken(user, [RoleNames.PharmacyStaff]).AccessToken;
    }

    private HttpRequestMessage AuthedRequest(HttpMethod method, string url, string token)
    {
        var request = new HttpRequestMessage(method, url);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return request;
    }

    private async Task<Scenario> CreateScenarioAsync(
        string codeSuffix,
        string prescriptionStatus,
        decimal? paidPortion = null,
        string chargeMode = "PRICED",
        bool withQueueEntry = false,
        int? queueNumber = null,
        bool prepared = false,
        bool dispensed = false,
        bool splitBatches = false,
        bool includeLegacyVisitPayment = false,
        bool secondUnpricedItem = false,
        string? queueManualPriority = null,
        decimal batchQuantity = 100m,
        string? instructions = "Uống theo chỉ dẫn",
        string? doseScheduleText = null,
        string? frequency = null)
    {
        const decimal quantity = 10m;
        const decimal unitPrice = 10_000m;
        var total = quantity * unitPrice;

        var patientId = await Db.Patients.AsNoTracking().Select(p => p.Id).FirstAsync();
        var hospitalId = await Db.Staff.AsNoTracking()
            .Where(s => s.UserId == PharmacyUserId)
            .Select(s => s.HospitalId)
            .FirstAsync() ?? 1;

        var room = new HospitalRoom
        {
            HospitalId = hospitalId,
            RoomCode = $"PH{codeSuffix}",
            Name = $"Phòng test 175 {codeSuffix}",
            RoomType = "EXAMINATION",
            Status = "ACTIVE",
        };
        Db.HospitalRooms.Add(room);
        await Db.SaveChangesAsync();

        var medicine = new Medicine
        {
            HospitalId = hospitalId,
            MedicineCode = $"MED{codeSuffix}",
            Name = $"Thuốc test {codeSuffix}",
            DispensingUnit = "viên",
            IsActive = true,
        };
        Db.Medicines.Add(medicine);
        await Db.SaveChangesAsync();

        Medicine? secondUnpricedMedicine = null;
        if (secondUnpricedItem)
        {
            secondUnpricedMedicine = new Medicine
            {
                HospitalId = hospitalId,
                MedicineCode = $"MEDU{codeSuffix}",
                Name = $"Thuốc chưa giá {codeSuffix}",
                DispensingUnit = "viên",
                IsActive = true,
            };
            Db.Medicines.Add(secondUnpricedMedicine);
            await Db.SaveChangesAsync();
        }

        if (chargeMode != "NONE")
        {
            Db.MedicinePrices.Add(new MedicinePrice
            {
                HospitalId = hospitalId,
                MedicineId = medicine.Id,
                PriceAmount = unitPrice,
                EffectiveFrom = new DateTime(2020, 1, 1),
                CreatedAt = _nowLocal,
            });
            await Db.SaveChangesAsync();
        }

        var visit = new Visit
        {
            VisitCode = $"V{codeSuffix}",
            PatientId = patientId,
            Status = "CHECKED_IN",
            ExaminationRoomId = room.Id,
            CheckedInAt = _nowLocal,
        };
        Db.Visits.Add(visit);
        await Db.SaveChangesAsync();

        var prescription = new Prescription
        {
            PrescriptionCode = $"RX{codeSuffix}",
            VisitId = visit.Id,
            FulfillmentChoice = "HOSPITAL",
            Status = prescriptionStatus,
            IssuedAt = _nowLocal,
            CreatedAt = _nowLocal,
        };
        Db.Prescriptions.Add(prescription);
        await Db.SaveChangesAsync();

        var item = new PrescriptionItem
        {
            PrescriptionId = prescription.Id,
            MedicineId = medicine.Id,
            PrescribedQuantity = quantity,
            SingleDoseQuantity = 1m,
            SingleDoseUnit = "viên",
            Instructions = instructions,
            DoseScheduleText = doseScheduleText,
            Frequency = frequency,
        };
        Db.PrescriptionItems.Add(item);
        await Db.SaveChangesAsync();

        if (secondUnpricedMedicine is not null)
        {
            Db.PrescriptionItems.Add(new PrescriptionItem
            {
                PrescriptionId = prescription.Id,
                MedicineId = secondUnpricedMedicine.Id,
                PrescribedQuantity = 5m,
                SingleDoseQuantity = 1m,
                SingleDoseUnit = "viên",
                Instructions = "Uống theo chỉ dẫn",
            });
            await Db.SaveChangesAsync();
        }

        long? chargeId = null;
        if (chargeMode != "NONE")
        {
            var charge = new VisitCharge
            {
                VisitId = visit.Id,
                PrescriptionId = prescription.Id,
                PrescriptionItemId = item.Id,
                MedicineId = medicine.Id,
                ChargeType = VisitChargeTypes.Medicine,
                Quantity = quantity,
                MedicineUnitPrice = unitPrice,
                UnitPrice = total,
                PaymentRequirement = "REQUIRED",
                Status = VisitChargeStatuses.Active,
                CreatedAt = _nowLocal,
            };
            Db.VisitCharges.Add(charge);
            await Db.SaveChangesAsync();
            chargeId = charge.Id;

            if (paidPortion is decimal paidAmount)
            {
                var payment = new Payment
                {
                    PaymentCode = $"PAY{codeSuffix}",
                    VisitId = visit.Id,
                    VisitChargeId = charge.Id,
                    Amount = paidAmount,
                    Status = PaymentStatuses.Paid,
                    PaymentScope = PaymentScopes.Allocated,
                    PaymentMethod = PaymentMethods.VietQr,
                    IdempotencyKey = $"pay-{codeSuffix}",
                    PaidAt = _nowLocal,
                    CreatedAt = _nowLocal,
                };
                Db.Payments.Add(payment);
                await Db.SaveChangesAsync();

                Db.PaymentAllocations.Add(new PaymentAllocation
                {
                    PaymentId = payment.Id,
                    VisitChargeId = charge.Id,
                    VisitId = visit.Id,
                    AllocatedAmount = paidAmount,
                    Status = PaymentAllocationStatuses.Paid,
                    CreatedAt = _nowLocal,
                });
                await Db.SaveChangesAsync();
            }
        }

        if (includeLegacyVisitPayment)
        {
            Db.Payments.Add(new Payment
            {
                PaymentCode = $"LEG{codeSuffix}",
                VisitId = visit.Id,
                VisitChargeId = null,
                Amount = 999_000m,
                Status = PaymentStatuses.Paid,
                PaymentScope = PaymentScopes.LegacyVisit,
                PaymentMethod = PaymentMethods.VietQr,
                PaidAt = _nowLocal,
                CreatedAt = _nowLocal,
            });
            await Db.SaveChangesAsync();
        }

        var batches = new List<MedicineBatch>();
        var firstBatchQuantity = splitBatches ? 4m : batchQuantity;
        batches.Add(new MedicineBatch
        {
            MedicineId = medicine.Id,
            BatchNumber = $"L{codeSuffix}A",
            ExpiryDate = DateOnly.FromDateTime(_nowLocal.AddDays(60)),
            QuantityOnHand = firstBatchQuantity,
            IsBlocked = false,
        });
        if (splitBatches)
        {
            batches.Add(new MedicineBatch
            {
                MedicineId = medicine.Id,
                BatchNumber = $"L{codeSuffix}B",
                ExpiryDate = DateOnly.FromDateTime(_nowLocal.AddDays(120)),
                QuantityOnHand = 100m,
                IsBlocked = false,
            });
        }
        Db.MedicineBatches.AddRange(batches);
        await Db.SaveChangesAsync();

        if (withQueueEntry)
        {
            Db.QueueEntries.Add(new QueueEntry
            {
                VisitId = visit.Id,
                PrescriptionId = prescription.Id,
                QueueType = "PHARMACY",
                QueueNumber = queueNumber,
                QueueDate = DateOnly.FromDateTime(_nowLocal),
                Status = "WAITING",
                PresenceStatus = "PRESENT",
                ManualPriority = queueManualPriority,
            });
            await Db.SaveChangesAsync();
        }

        if (prepared)
        {
            var firstBatch = batches[0];
            var secondBatch = batches.Count > 1 ? batches[1] : batches[0];
            var firstQty = splitBatches ? 4m : quantity;
            var secondQty = splitBatches ? 6m : 0m;

            var dispense = new MedicationDispense
            {
                PrescriptionId = prescription.Id,
                PreparedByStaffId = 7,
                Status = "READY",
                PreparedAt = _nowLocal,
            };
            Db.MedicationDispenses.Add(dispense);
            await Db.SaveChangesAsync();

            Db.DispenseItems.Add(new DispenseItem
            {
                DispenseId = dispense.Id,
                PrescriptionItemId = item.Id,
                MedicineBatchId = firstBatch.Id,
                PlannedQuantity = firstQty,
                DispensedQuantity = null,
            });
            if (secondQty > 0m)
            {
                Db.DispenseItems.Add(new DispenseItem
                {
                    DispenseId = dispense.Id,
                    PrescriptionItemId = item.Id,
                    MedicineBatchId = secondBatch.Id,
                    PlannedQuantity = secondQty,
                    DispensedQuantity = null,
                });
            }

            Db.MedicineStockReservations.Add(new MedicineStockReservation
            {
                HospitalId = hospitalId,
                PrescriptionId = prescription.Id,
                PrescriptionItemId = item.Id,
                MedicineId = medicine.Id,
                MedicineBatchId = firstBatch.Id,
                Quantity = firstQty,
                ReservedAt = _nowLocal,
                ExpiresAt = _nowLocal.AddMinutes(60),
                Status = StockReservationStatuses.Active,
                IsPaidHold = true,
                CreatedAt = _nowLocal,
            });
            await Db.SaveChangesAsync();
        }

        if (dispensed)
        {
            var batch = batches[0];
            var dispense = new MedicationDispense
            {
                PrescriptionId = prescription.Id,
                PreparedByStaffId = 7,
                DispensedByStaffId = 7,
                Status = "DISPENSED",
                PreparedAt = _nowLocal.AddMinutes(-30),
                DispensedAt = _nowLocal.AddMinutes(-5),
                IdempotencyKey = $"seed-{codeSuffix}",
            };
            Db.MedicationDispenses.Add(dispense);
            await Db.SaveChangesAsync();

            Db.DispenseItems.Add(new DispenseItem
            {
                DispenseId = dispense.Id,
                PrescriptionItemId = item.Id,
                MedicineBatchId = batch.Id,
                PlannedQuantity = quantity,
                DispensedQuantity = quantity,
            });
            await Db.SaveChangesAsync();
        }

        return new Scenario(
            codeSuffix,
            visit.Id,
            prescription.Id,
            prescription.PrescriptionCode!,
            item.Id,
            medicine.Id,
            room.Id,
            quantity,
            chargeId,
            batches.Select(b => b.Id).ToList(),
            secondUnpricedMedicine?.Id);
    }

    private async Task CleanupAsync(IReadOnlyCollection<Scenario> scenarios)
    {
        Db.ChangeTracker.Clear();
        foreach (var s in scenarios)
        {
            await Db.QueueEntries
                .Where(q => q.PrescriptionId == s.PrescriptionId || q.VisitId == s.VisitId)
                .ExecuteDeleteAsync();

            var dispenseIds = await Db.MedicationDispenses.AsNoTracking()
                .Where(md => md.PrescriptionId == s.PrescriptionId)
                .Select(md => md.Id)
                .ToListAsync();

            if (dispenseIds.Count > 0)
            {
                var dispenseItemIds = await Db.DispenseItems.AsNoTracking()
                    .Where(di => di.DispenseId.HasValue && dispenseIds.Contains(di.DispenseId.Value))
                    .Select(di => di.Id)
                    .ToListAsync();

                if (dispenseItemIds.Count > 0)
                {
                    await Db.StockTransactions
                        .Where(st => st.DispenseItemId.HasValue && dispenseItemIds.Contains(st.DispenseItemId.Value))
                        .ExecuteDeleteAsync();
                }

                await Db.DispenseItems.Where(di => di.DispenseId.HasValue && dispenseIds.Contains(di.DispenseId.Value))
                    .ExecuteDeleteAsync();
            }

            if (s.BatchIds.Count > 0)
            {
                await Db.StockTransactions
                    .Where(st => st.MedicineBatchId.HasValue && s.BatchIds.Contains(st.MedicineBatchId.Value))
                    .ExecuteDeleteAsync();
            }

            await Db.MedicationDispenses.Where(md => md.PrescriptionId == s.PrescriptionId).ExecuteDeleteAsync();
            await Db.MedicineStockReservations.Where(r => r.PrescriptionId == s.PrescriptionId).ExecuteDeleteAsync();
            await Db.PaymentAllocations.Where(a => a.VisitId == s.VisitId).ExecuteDeleteAsync();
            await Db.PaymentEnrollmentIntents.Where(i => i.VisitId == s.VisitId).ExecuteDeleteAsync();
            await Db.Payments.Where(p => p.VisitId == s.VisitId).ExecuteDeleteAsync();
            await Db.VisitCharges.Where(c => c.VisitId == s.VisitId).ExecuteDeleteAsync();
            await Db.PrescriptionItems.Where(i => i.PrescriptionId == s.PrescriptionId).ExecuteDeleteAsync();
            await Db.Prescriptions.Where(p => p.Id == s.PrescriptionId).ExecuteDeleteAsync();
            await Db.MedicinePrices.Where(p => p.MedicineId == s.MedicineId).ExecuteDeleteAsync();
            await Db.MedicineBatches.Where(b => b.MedicineId == s.MedicineId).ExecuteDeleteAsync();
            await Db.Medicines.Where(m => m.Id == s.MedicineId).ExecuteDeleteAsync();
            if (s.SecondMedicineId is long secondMedicineId)
            {
                await Db.MedicinePrices.Where(p => p.MedicineId == secondMedicineId).ExecuteDeleteAsync();
                await Db.MedicineBatches.Where(b => b.MedicineId == secondMedicineId).ExecuteDeleteAsync();
                await Db.Medicines.Where(m => m.Id == secondMedicineId).ExecuteDeleteAsync();
            }
            await Db.Visits.Where(v => v.Id == s.VisitId).ExecuteDeleteAsync();
            await Db.HospitalRooms.Where(r => r.Id == s.RoomId).ExecuteDeleteAsync();
        }
    }

    private static string UniqueSuffix() => Guid.NewGuid().ToString("N")[..10].ToUpperInvariant();

    private sealed record Scenario(
        string Suffix,
        long VisitId,
        long PrescriptionId,
        string PrescriptionCode,
        long PrescriptionItemId,
        long MedicineId,
        long RoomId,
        decimal Quantity,
        long? ChargeId,
        IReadOnlyList<long> BatchIds,
        long? SecondMedicineId = null);
}
