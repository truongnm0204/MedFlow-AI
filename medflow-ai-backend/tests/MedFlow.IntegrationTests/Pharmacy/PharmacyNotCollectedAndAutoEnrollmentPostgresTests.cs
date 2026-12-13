using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using MedFlow.Application.DTOs.Payments;
using MedFlow.Application.DTOs.Pharmacy;
using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Payments;
using MedFlow.Application.Services.Pharmacy;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Infrastructure.Persistence;
using MedFlow.IntegrationTests.Auth;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace MedFlow.IntegrationTests.Pharmacy;

[CollectionDefinition("PharmacyNotCollectedSerial", DisableParallelization = true)]
public sealed class PharmacyNotCollectedSerialCollection
{
}

/// <summary>
/// Post-payment PHARMACY ticket auto-enrollment and the "Không lấy thuốc tại viện" contract.
/// Real PostgreSQL; every row carries a unique suffix and is removed in <c>finally</c>.
/// </summary>
[Collection("PharmacyNotCollectedSerial")]
public sealed class PharmacyNotCollectedAndAutoEnrollmentPostgresTests
    : IClassFixture<TestWebAppFactory>, IDisposable
{
    private const long PharmacyUserId = 9;
    private const long PatientUserId = 1;
    private const long PatientId = 1;
    private const long OtherPatientUserId = 2;
    private const long OtherPatientId = 2;
    private const long ReceptionUserId = 5;

    private static readonly JsonSerializerOptions WebJson = new(JsonSerializerDefaults.Web);

    private readonly TestWebAppFactory _factory;
    private readonly HttpClient _client;
    private readonly IServiceScope _scope;
    private readonly DateTime _nowLocal;

    public PharmacyNotCollectedAndAutoEnrollmentPostgresTests(TestWebAppFactory factory)
    {
        _factory = factory;
        _client = factory.CreateClient();
        _scope = factory.Services.CreateScope();
        _nowLocal = DateTime.SpecifyKind(DateTime.UtcNow.AddHours(7), DateTimeKind.Unspecified);
    }

    private MedFlowDbContext Db => _scope.ServiceProvider.GetRequiredService<MedFlowDbContext>();

    private DateOnly TodayLocal => DateOnly.FromDateTime(_nowLocal);

    public void Dispose()
    {
        _client.Dispose();
        _scope.Dispose();
    }

    [Fact]
    public async Task FullMedicineCashPayment_CreatesPharmacyTicketAndJourneyShowsIt_ReplayDoesNotDuplicate()
    {
        Scenario? scenario = null;
        try
        {
            scenario = await CreateScenarioAsync($"A{UniqueSuffix()}", "ISSUED");
            var token = await CreateTokenAsync(PharmacyUserId, "pharmacy_staff01@medflow.test", RoleNames.PharmacyStaff);
            // ADR 0072: auto-enrollment resolves the first/lowest-id operational PHARMACY point of the
            // hospital — never a per-test dedicated point. Assert against that resolved point, not the
            // scenario's own counter, so the expectation matches documented production behavior.
            var expectedPointId = await ResolveOperationalPharmacyPointIdAsync();
            var maxBefore = await Db.QueueEntries.AsNoTracking()
                .Where(q => q.ServicePointId == expectedPointId && q.QueueDate == TodayLocal)
                .MaxAsync(q => (int?)q.QueueNumber) ?? 0;

            using var request = AuthedRequest(HttpMethod.Post,
                $"/api/v1/pharmacy/visits/{scenario.VisitCode}/payments/cash", token);
            request.Content = JsonContent.Create(new CollectCashPaymentRequestDto(
                VisitChargeIds: [scenario.ChargeId],
                IdempotencyKey: $"ncash-{scenario.Tag}"),
                options: WebJson);
            var response = await _client.SendAsync(request);
            var responseBody = await response.Content.ReadAsStringAsync();
            Assert.True(
                response.StatusCode is HttpStatusCode.Created or HttpStatusCode.OK,
                $"cash failed {(int)response.StatusCode}: {responseBody}");

            Db.ChangeTracker.Clear();
            var entry = await Db.QueueEntries.AsNoTracking()
                .SingleAsync(q => q.VisitId == scenario.VisitId && q.QueueType == "PHARMACY");
            Assert.Equal(scenario.PrescriptionId, entry.PrescriptionId);
            Assert.Equal(expectedPointId, entry.ServicePointId);
            Assert.Equal(TodayLocal, entry.QueueDate);
            Assert.Equal(maxBefore + 1, entry.QueueNumber);
            Assert.Equal("WAITING", entry.Status);
            Assert.Equal($"auto-pharmacy:{scenario.PrescriptionId}:{TodayLocal:yyyy-MM-dd}", entry.IdempotencyKey);

            var paid = await Db.Payments.AsNoTracking()
                .SingleAsync(p => p.VisitId == scenario.VisitId && p.PaymentMethod == PaymentMethods.Cash);
            // Scope by the queue entry this run created: audit rows accumulate across runs/tests and are
            // not removed by CleanupAsync, and payload substring matching on ids is ambiguous ("12" ⊂ "112").
            var enqueuedAuditPayloads = await Db.AuditLogs.AsNoTracking()
                .Where(a =>
                    a.Action == PharmacyAutoEnrollmentService.AutoEnqueuedAuditAction &&
                    a.EntityType == "QUEUE_ENTRY" &&
                    a.EntityId == entry.Id.ToString(CultureInfo.InvariantCulture))
                .Select(a => a.ChangeData)
                .ToListAsync();
            var enqueuePayload = Assert.Single(enqueuedAuditPayloads);
            using var enqueueAudit = JsonDocument.Parse(enqueuePayload!);
            Assert.Equal(paid.Id, enqueueAudit.RootElement.GetProperty("paymentId").GetInt64());

            var visit = await Db.Visits.AsNoTracking().SingleAsync(v => v.Id == scenario.VisitId);
            var journeyService = _scope.ServiceProvider.GetRequiredService<IVisitJourneyService>();
            var journey = await journeyService.GetJourneyAsync(visit);
            Assert.NotNull(journey);
            Assert.Equal($"P{entry.QueueNumber:D3}", journey!.Pharmacy!.TicketNo);
            Assert.Equal(VisitJourneyPharmacyStates.Preparing, journey.Pharmacy.State);

            var autoService = _scope.ServiceProvider.GetRequiredService<IPharmacyAutoEnrollmentService>();
            var replay = await autoService.ProcessPostPaymentAsync(paid.Id);
            Assert.NotNull(replay);
            Assert.False(replay!.Enqueued);
            Assert.Equal(PharmacyAutoEnrollmentService.OutcomeAlreadyEnqueued, replay.OutcomeCode);
            Db.ChangeTracker.Clear();
            Assert.Equal(
                1,
                await Db.QueueEntries.AsNoTracking()
                    .CountAsync(q => q.VisitId == scenario.VisitId && q.QueueType == "PHARMACY"));
        }
        finally
        {
            if (scenario is not null)
            {
                await CleanupAsync(scenario);
            }
        }
    }

    [Fact]
    public async Task PartialAndUnpricedPayments_DoNotCreatePharmacyTicket()
    {
        Scenario? partial = null;
        Scenario? unpriced = null;
        try
        {
            partial = await CreateScenarioAsync($"P{UniqueSuffix()}", "ISSUED", paidPortion: 50_000m);
            unpriced = await CreateScenarioAsync($"U{UniqueSuffix()}", "ISSUED", paidPortion: 100_000m, secondUnpricedItem: true);
            var autoService = _scope.ServiceProvider.GetRequiredService<IPharmacyAutoEnrollmentService>();

            var partialPaymentId = await Db.Payments.AsNoTracking()
                .Where(p => p.VisitId == partial.VisitId)
                .Select(p => p.Id)
                .SingleAsync();
            var partialResult = await autoService.ProcessPostPaymentAsync(partialPaymentId);
            Assert.NotNull(partialResult);
            Assert.False(partialResult!.Enqueued);
            Assert.Equal(PharmacyAutoEnrollmentService.OutcomeSkippedPrescriptionNotPaid, partialResult.OutcomeCode);

            var unpricedPaymentId = await Db.Payments.AsNoTracking()
                .Where(p => p.VisitId == unpriced.VisitId)
                .Select(p => p.Id)
                .SingleAsync();
            var unpricedResult = await autoService.ProcessPostPaymentAsync(unpricedPaymentId);
            Assert.NotNull(unpricedResult);
            Assert.False(unpricedResult!.Enqueued);
            Assert.Equal(PharmacyAutoEnrollmentService.OutcomeSkippedPrescriptionNotPaid, unpricedResult.OutcomeCode);

            Db.ChangeTracker.Clear();
            Assert.False(await Db.QueueEntries.AsNoTracking().AnyAsync(q => q.VisitId == partial.VisitId));
            Assert.False(await Db.QueueEntries.AsNoTracking().AnyAsync(q => q.VisitId == unpriced.VisitId));
            var skippedAudits = await Db.AuditLogs.AsNoTracking()
                .Where(a => a.Action == PharmacyAutoEnrollmentService.AutoSkippedAuditAction)
                .Select(a => a.ChangeData)
                .ToListAsync();
            Assert.Equal(
                2,
                skippedAudits.Count(payload =>
                    payload is not null &&
                    (payload.Contains(partial.PrescriptionId.ToString()) ||
                     payload.Contains(unpriced.PrescriptionId.ToString())) &&
                    payload.Contains(PharmacyAutoEnrollmentService.OutcomeSkippedPrescriptionNotPaid)));
        }
        finally
        {
            if (partial is not null)
            {
                await CleanupAsync(partial);
            }

            if (unpriced is not null)
            {
                await CleanupAsync(unpriced);
            }
        }
    }

    [Fact]
    public async Task PharmacyNotCollected_SkipsQueueClosesVisit_AndIsIdempotent()
    {
        Scenario? scenario = null;
        try
        {
            scenario = await CreateScenarioAsync($"N{UniqueSuffix()}", "ISSUED", addWaitingQueue: true);
            var token = await CreateTokenAsync(PharmacyUserId, "pharmacy_staff01@medflow.test", RoleNames.PharmacyStaff);
            var payload = new MarkPrescriptionNotCollectedRequest(
                "Bệnh nhân từ chối nhận thuốc tại viện",
                "Đã tư vấn lại");

            using var request = AuthedRequest(HttpMethod.Post,
                $"/api/v1/pharmacy/prescriptions/{scenario.PrescriptionCode}/not-collected", token);
            request.Content = JsonContent.Create(payload, options: WebJson);
            var response = await _client.SendAsync(request);
            var body = await response.Content.ReadAsStringAsync();
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);

            var result = JsonSerializer.Deserialize<PrescriptionNotCollectedResponseDto>(body, WebJson);
            Assert.NotNull(result);
            Assert.Equal(scenario.PrescriptionId, result!.PrescriptionId);
            Assert.Equal("NOT_COLLECTED", result.Status);
            Assert.Equal("SKIPPED", result.QueueEntryStatus);
            Assert.Equal("COMPLETED", result.VisitStatus);
            Assert.NotNull(result.ClosedAt);

            Db.ChangeTracker.Clear();
            var prescription = await Db.Prescriptions.AsNoTracking().SingleAsync(p => p.Id == scenario.PrescriptionId);
            Assert.Equal("NOT_COLLECTED", prescription.Status);
            var queueEntry = await Db.QueueEntries.AsNoTracking().SingleAsync(q => q.VisitId == scenario.VisitId);
            Assert.Equal("SKIPPED", queueEntry.Status);
            Assert.Contains("Bệnh nhân từ chối nhận thuốc tại viện", queueEntry.BlockedReason);
            Assert.NotNull(queueEntry.CompletedAt);
            var visit = await Db.Visits.AsNoTracking().SingleAsync(v => v.Id == scenario.VisitId);
            Assert.Equal("COMPLETED", visit.Status);
            Assert.NotNull(visit.CompletedAt);

            Assert.Equal(
                1,
                await Db.AuditLogs.AsNoTracking().CountAsync(a =>
                    a.Action == PrescriptionNotCollectedService.AuditAction &&
                    a.EntityId == scenario.PrescriptionId.ToString()));

            using var replay = AuthedRequest(HttpMethod.Post,
                $"/api/v1/pharmacy/prescriptions/{scenario.PrescriptionCode}/not-collected", token);
            replay.Content = JsonContent.Create(payload, options: WebJson);
            var replayResponse = await _client.SendAsync(replay);
            Assert.Equal(HttpStatusCode.OK, replayResponse.StatusCode);

            Db.ChangeTracker.Clear();
            Assert.Equal(
                1,
                await Db.AuditLogs.AsNoTracking().CountAsync(a =>
                    a.Action == PrescriptionNotCollectedService.AuditAction &&
                    a.EntityId == scenario.PrescriptionId.ToString()));
        }
        finally
        {
            if (scenario is not null)
            {
                await CleanupAsync(scenario);
            }
        }
    }

    [Fact]
    public async Task PatientNotCollected_OwnPrescriptionSucceeds_OtherPatientGets404()
    {
        Scenario? own = null;
        Scenario? other = null;
        try
        {
            own = await CreateScenarioAsync($"Q{UniqueSuffix()}", "ISSUED", addWaitingQueue: true, patientId: PatientId);
            other = await CreateScenarioAsync($"O{UniqueSuffix()}", "ISSUED", patientId: OtherPatientId);
            var patientToken = await CreateTokenAsync(PatientUserId, "patient1@medflow.test", RoleNames.Patient);

            using var request = AuthedRequest(HttpMethod.Post,
                $"/api/v1/patients/me/prescriptions/{own.PrescriptionCode}/not-collected", patientToken);
            request.Content = JsonContent.Create(
                new MarkPrescriptionNotCollectedRequest("Bệnh nhân mua thuốc ngoài theo yêu cầu", null),
                options: WebJson);
            var response = await _client.SendAsync(request);
            var body = await response.Content.ReadAsStringAsync();
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            Assert.Contains("NOT_COLLECTED", body);

            using var foreign = AuthedRequest(HttpMethod.Post,
                $"/api/v1/patients/me/prescriptions/{other.PrescriptionCode}/not-collected", patientToken);
            foreign.Content = JsonContent.Create(
                new MarkPrescriptionNotCollectedRequest("Bệnh nhân mua thuốc ngoài theo yêu cầu", null),
                options: WebJson);
            var foreignResponse = await _client.SendAsync(foreign);
            Assert.Equal(HttpStatusCode.NotFound, foreignResponse.StatusCode);

            Db.ChangeTracker.Clear();
            Assert.Equal(
                "ISSUED",
                (await Db.Prescriptions.AsNoTracking().SingleAsync(p => p.Id == other.PrescriptionId)).Status);
        }
        finally
        {
            if (own is not null)
            {
                await CleanupAsync(own);
            }

            if (other is not null)
            {
                await CleanupAsync(other);
            }
        }
    }

    [Fact]
    public async Task NotCollected_RejectsShortReasonDispensedPrescriptionAndWrongRole()
    {
        Scenario? shortReason = null;
        Scenario? dispensed = null;
        try
        {
            shortReason = await CreateScenarioAsync($"V{UniqueSuffix()}", "ISSUED");
            dispensed = await CreateScenarioAsync($"D{UniqueSuffix()}", "DISPENSED", dispensed: true);
            var pharmacyToken = await CreateTokenAsync(PharmacyUserId, "pharmacy_staff01@medflow.test", RoleNames.PharmacyStaff);
            var receptionToken = await CreateTokenAsync(ReceptionUserId, "reception01@medflow.test", RoleNames.Reception);

            using var shortRequest = AuthedRequest(HttpMethod.Post,
                $"/api/v1/pharmacy/prescriptions/{shortReason.PrescriptionCode}/not-collected", pharmacyToken);
            shortRequest.Content = JsonContent.Create(
                new MarkPrescriptionNotCollectedRequest("abc", null), options: WebJson);
            var shortResponse = await _client.SendAsync(shortRequest);
            Assert.Equal(HttpStatusCode.BadRequest, shortResponse.StatusCode);
            Assert.Equal("REASON_REQUIRED", await ReadErrorCodeAsync(shortResponse));

            using var dispensedRequest = AuthedRequest(HttpMethod.Post,
                $"/api/v1/pharmacy/prescriptions/{dispensed.PrescriptionCode}/not-collected", pharmacyToken);
            dispensedRequest.Content = JsonContent.Create(
                new MarkPrescriptionNotCollectedRequest("Bệnh nhân không nhận thuốc", null), options: WebJson);
            var dispensedResponse = await _client.SendAsync(dispensedRequest);
            Assert.Equal(HttpStatusCode.Conflict, dispensedResponse.StatusCode);
            Assert.Equal("PRESCRIPTION_NOT_COLLECTABLE", await ReadErrorCodeAsync(dispensedResponse));

            using var wrongRole = AuthedRequest(HttpMethod.Post,
                $"/api/v1/pharmacy/prescriptions/{shortReason.PrescriptionCode}/not-collected", receptionToken);
            wrongRole.Content = JsonContent.Create(
                new MarkPrescriptionNotCollectedRequest("Bệnh nhân không nhận thuốc", null), options: WebJson);
            var wrongRoleResponse = await _client.SendAsync(wrongRole);
            Assert.Equal(HttpStatusCode.Forbidden, wrongRoleResponse.StatusCode);

            Db.ChangeTracker.Clear();
            Assert.Equal(
                "ISSUED",
                (await Db.Prescriptions.AsNoTracking().SingleAsync(p => p.Id == shortReason.PrescriptionId)).Status);
            Assert.Equal(
                "DISPENSED",
                (await Db.Prescriptions.AsNoTracking().SingleAsync(p => p.Id == dispensed.PrescriptionId)).Status);
        }
        finally
        {
            if (shortReason is not null)
            {
                await CleanupAsync(shortReason);
            }

            if (dispensed is not null)
            {
                await CleanupAsync(dispensed);
            }
        }
    }

    [Fact]
    public async Task NoPharmacyPoint_PaymentStaysPaid_NoQueueEntry_AndSkipAudit()
    {
        Scenario? scenario = null;
        // The no-pharmacy-point premise must be real: schema seed migration 027 always creates an active
        // PHARMACY point (id 11) for hospital 1, so "createPharmacyPoint: false" alone never yields a
        // point-less hospital. Deactivate every active PHARMACY point of hospital 1 for the duration of
        // this test and restore them in finally. This class is the only suite creating pharmacy points and
        // runs serially within its own collection, so no in-suite test needs a point concurrently.
        var deactivatedPointIds = await DeactivateAllPharmacyPointsAsync();
        try
        {
            scenario = await CreateScenarioAsync(
                $"X{UniqueSuffix()}",
                "ISSUED",
                createPharmacyPoint: false);
            var token = await CreateTokenAsync(PharmacyUserId, "pharmacy_staff01@medflow.test", RoleNames.PharmacyStaff);
            using var request = AuthedRequest(HttpMethod.Post,
                $"/api/v1/pharmacy/visits/{scenario.VisitCode}/payments/cash", token);
            request.Content = JsonContent.Create(new CollectCashPaymentRequestDto(
                VisitChargeIds: [scenario.ChargeId],
                IdempotencyKey: $"nnopoint-{scenario.Tag}"),
                options: WebJson);
            var response = await _client.SendAsync(request);
            var responseBody = await response.Content.ReadAsStringAsync();
            Assert.True(
                response.StatusCode is HttpStatusCode.Created or HttpStatusCode.OK,
                $"cash failed {(int)response.StatusCode}: {responseBody}");

            Db.ChangeTracker.Clear();
            Assert.False(await Db.QueueEntries.AsNoTracking().AnyAsync(q => q.VisitId == scenario.VisitId));
            var paid = await Db.Payments.AsNoTracking()
                .SingleAsync(p => p.VisitId == scenario.VisitId && p.PaymentMethod == PaymentMethods.Cash);
            Assert.Equal(PaymentStatuses.Paid, paid.Status);

            var skippedAudits = await Db.AuditLogs.AsNoTracking()
                .Where(a => a.Action == PharmacyAutoEnrollmentService.AutoSkippedAuditAction)
                .Select(a => a.ChangeData)
                .ToListAsync();
            Assert.Contains(skippedAudits, payload =>
                payload is not null &&
                payload.Contains(PharmacyAutoEnrollmentService.OutcomeSkippedNoPharmacyPoint) &&
                payload.Contains(paid.Id.ToString()));
        }
        finally
        {
            if (scenario is not null)
            {
                await CleanupAsync(scenario);
            }

            await ReactivatePharmacyPointsAsync(deactivatedPointIds);
        }
    }

    private async Task<Scenario> CreateScenarioAsync(
        string tag,
        string prescriptionStatus,
        decimal? paidPortion = null,
        bool addWaitingQueue = false,
        bool dispensed = false,
        bool secondUnpricedItem = false,
        long patientId = PatientId,
        bool createPharmacyPoint = true)
    {
        var medicine = new Medicine
        {
            HospitalId = 1,
            MedicineCode = $"MEDNC{tag}",
            Name = $"Thuốc test {tag}",
            DispensingUnit = "viên",
            IsActive = true,
        };
        Db.Medicines.Add(medicine);
        await Db.SaveChangesAsync();

        var visit = new Visit
        {
            VisitCode = $"NVIS{tag}",
            PatientId = patientId,
            Status = "CHECKED_IN",
            ExaminationRoomId = 1,
            CheckedInAt = _nowLocal,
        };
        Db.Visits.Add(visit);
        await Db.SaveChangesAsync();

        var prescription = new Prescription
        {
            PrescriptionCode = $"NRX{tag}",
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
            PrescribedQuantity = 10m,
            SingleDoseQuantity = 1m,
            SingleDoseUnit = "viên",
            Instructions = "Uống theo chỉ dẫn",
        };
        Db.PrescriptionItems.Add(item);
        await Db.SaveChangesAsync();

        VisitCharge? charge = null;
        if (prescriptionStatus != "DISPENSED" || paidPortion.HasValue)
        {
            charge = new VisitCharge
            {
                VisitId = visit.Id,
                PrescriptionId = prescription.Id,
                PrescriptionItemId = item.Id,
                MedicineId = medicine.Id,
                ChargeType = VisitChargeTypes.Medicine,
                Quantity = 10m,
                MedicineUnitPrice = 10_000m,
                UnitPrice = 100_000m,
                PaymentRequirement = "REQUIRED",
                Status = VisitChargeStatuses.Active,
                CreatedAt = _nowLocal,
            };
            Db.VisitCharges.Add(charge);
            await Db.SaveChangesAsync();
        }

        if (secondUnpricedItem)
        {
            var secondMedicine = new Medicine
            {
                HospitalId = 1,
                MedicineCode = $"MEDNX{tag}",
                Name = $"Thuốc chưa giá {tag}",
                DispensingUnit = "viên",
                IsActive = true,
            };
            Db.Medicines.Add(secondMedicine);
            await Db.SaveChangesAsync();
            Db.PrescriptionItems.Add(new PrescriptionItem
            {
                PrescriptionId = prescription.Id,
                MedicineId = secondMedicine.Id,
                PrescribedQuantity = 5m,
                SingleDoseQuantity = 1m,
                SingleDoseUnit = "viên",
                Instructions = "Uống theo chỉ dẫn",
            });
            await Db.SaveChangesAsync();
        }

        if (charge is not null && paidPortion is decimal paidAmount)
        {
            var payment = new Payment
            {
                PaymentCode = $"NPAY{tag}",
                VisitId = visit.Id,
                VisitChargeId = charge.Id,
                Amount = paidAmount,
                Status = PaymentStatuses.Paid,
                PaymentScope = PaymentScopes.Allocated,
                PaymentMethod = PaymentMethods.VietQr,
                IdempotencyKey = $"npay-{tag}",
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

        if (dispensed)
        {
            Db.MedicationDispenses.Add(new MedicationDispense
            {
                PrescriptionId = prescription.Id,
                Status = "DISPENSED",
                DispensedAt = _nowLocal,
            });
            await Db.SaveChangesAsync();
        }

        var (pharmacyPointId, temporaryRoomId) = createPharmacyPoint
            ? await EnsurePharmacyPointAsync(tag)
            : (0L, 0L);

        if (addWaitingQueue)
        {
            if (pharmacyPointId <= 0)
            {
                throw new InvalidOperationException("A waiting queue needs a pharmacy service point.");
            }

            var maxQueue = await Db.QueueEntries.AsNoTracking()
                .Where(q => q.ServicePointId == pharmacyPointId && q.QueueDate == TodayLocal)
                .MaxAsync(q => (int?)q.QueueNumber) ?? 0;
            Db.QueueEntries.Add(new QueueEntry
            {
                VisitId = visit.Id,
                PrescriptionId = prescription.Id,
                QueueType = "PHARMACY",
                QueueDate = TodayLocal,
                QueueNumber = maxQueue + 1,
                Status = "WAITING",
                PresenceStatus = "PRESENT",
                ServicePointId = pharmacyPointId,
                CurrentServicePointId = pharmacyPointId,
                StateVersion = 1,
            });
            await Db.SaveChangesAsync();
        }

        return new Scenario(
            tag,
            visit.Id,
            visit.VisitCode!,
            prescription.Id,
            prescription.PrescriptionCode!,
            charge?.Id ?? 0,
            medicine.Id,
            pharmacyPointId,
            temporaryRoomId);
    }

    private async Task CleanupAsync(Scenario scenario)
    {
        Db.ChangeTracker.Clear();
        // AuditLogs are never touched by the app's own cleanup paths, so without this every rerun against
        // the same DB accumulates auto-enqueue/skip rows for this scenario's visit.
        var queueEntryIds = (await Db.QueueEntries.AsNoTracking()
                .Where(q => q.VisitId == scenario.VisitId)
                .Select(q => q.Id)
                .ToListAsync())
            .Select(id => id.ToString(CultureInfo.InvariantCulture))
            .ToList();
        if (queueEntryIds.Count > 0)
        {
            await Db.AuditLogs
                .Where(a => a.EntityType == "QUEUE_ENTRY" && a.EntityId != null && queueEntryIds.Contains(a.EntityId))
                .ExecuteDeleteAsync();
        }

        await Db.AuditLogs
            .Where(a =>
                a.EntityType == "PRESCRIPTION" &&
                a.EntityId == scenario.PrescriptionId.ToString(CultureInfo.InvariantCulture))
            .ExecuteDeleteAsync();
        await Db.QueueEntries.Where(q => q.VisitId == scenario.VisitId).ExecuteDeleteAsync();
        await Db.MedicationDispenses.Where(md => md.PrescriptionId == scenario.PrescriptionId).ExecuteDeleteAsync();
        await Db.PaymentAllocations.Where(a => a.VisitId == scenario.VisitId).ExecuteDeleteAsync();
        await Db.Payments.Where(p => p.VisitId == scenario.VisitId).ExecuteDeleteAsync();
        await Db.VisitCharges.Where(c => c.VisitId == scenario.VisitId).ExecuteDeleteAsync();
        await Db.PrescriptionItems.Where(i => i.PrescriptionId == scenario.PrescriptionId).ExecuteDeleteAsync();
        await Db.Prescriptions.Where(p => p.Id == scenario.PrescriptionId).ExecuteDeleteAsync();
        await Db.Medicines
            .Where(m => m.MedicineCode != null && m.MedicineCode.EndsWith(scenario.Tag))
            .ExecuteDeleteAsync();
        await Db.Visits.Where(v => v.Id == scenario.VisitId).ExecuteDeleteAsync();
        if (scenario.PointId > 0)
        {
            await Db.QueueServicePoints.Where(sp => sp.Id == scenario.PointId).ExecuteDeleteAsync();
        }

        if (scenario.RoomId > 0)
        {
            await Db.HospitalRooms.Where(r => r.Id == scenario.RoomId).ExecuteDeleteAsync();
        }
    }

    private async Task<(long PointId, long RoomId)> EnsurePharmacyPointAsync(string tag)
    {
        var room = new HospitalRoom
        {
            HospitalId = 1,
            DepartmentId = 5,
            RoomCode = $"PHR{tag}",
            Name = $"Quầy thuốc test {tag}",
            RoomType = "PHARMACY",
            Location = "Tầng 1, Khu Dược",
            Status = "ACTIVE",
        };
        Db.HospitalRooms.Add(room);
        await Db.SaveChangesAsync();

        var point = new QueueServicePoint
        {
            HospitalId = 1,
            RoomId = room.Id,
            PointType = "PHARMACY",
            Name = $"Quầy thuốc test {tag}",
            IsActive = true,
        };
        Db.QueueServicePoints.Add(point);
        await Db.SaveChangesAsync();
        return (point.Id, room.Id);
    }

    /// <summary>
    /// Mirrors <c>VisitQueueEnrollmentService.ResolveOperationalPharmacyServicePoint</c> with no
    /// requested/preferred point: the lowest-id active PHARMACY service point of hospital 1 whose room is an
    /// ACTIVE PHARMACY room in an active department. This is the counter auto-enrollment always picks.
    /// </summary>
    private async Task<long> ResolveOperationalPharmacyPointIdAsync()
    {
        var points = await Db.QueueServicePoints.AsNoTracking()
            .Where(sp => sp.HospitalId == 1 && sp.IsActive == true && sp.PointType != null && sp.PointType.ToUpper() == "PHARMACY")
            .OrderBy(sp => sp.Id)
            .ToListAsync();
        foreach (var sp in points)
        {
            if (sp.RoomId is not long roomId)
            {
                continue;
            }

            var room = await Db.HospitalRooms.AsNoTracking().FirstOrDefaultAsync(r => r.Id == roomId);
            if (room is null ||
                room.HospitalId != 1 ||
                !string.Equals(room.RoomType?.Trim(), "PHARMACY", StringComparison.OrdinalIgnoreCase) ||
                !string.Equals(room.Status?.Trim(), "ACTIVE", StringComparison.OrdinalIgnoreCase) ||
                room.DepartmentId is not long deptId)
            {
                continue;
            }

            var deptActive = await Db.Departments.AsNoTracking()
                .Where(d => d.Id == deptId && d.HospitalId == 1)
                .Select(d => d.IsActive)
                .FirstOrDefaultAsync();
            if (deptActive == true)
            {
                return sp.Id;
            }
        }

        throw new InvalidOperationException("No operational pharmacy service point found in hospital 1.");
    }

    /// <summary>
    /// Deactivates every active PHARMACY service point of hospital 1 (including the seed point) so the
    /// no-pharmacy-point scenario is genuine. Returns the ids that were flipped from active to inactive;
    /// only those are restored by <see cref="ReactivatePharmacyPointsAsync"/>.
    /// </summary>
    private async Task<List<long>> DeactivateAllPharmacyPointsAsync()
    {
        var activePoints = await Db.QueueServicePoints
            .Where(sp =>
                sp.HospitalId == 1 &&
                sp.IsActive == true &&
                sp.PointType != null &&
                sp.PointType.ToUpper() == "PHARMACY")
            .ToListAsync();
        foreach (var sp in activePoints)
        {
            sp.IsActive = false;
        }

        if (activePoints.Count > 0)
        {
            await Db.SaveChangesAsync();
        }

        Db.ChangeTracker.Clear();
        return activePoints.Select(sp => sp.Id).ToList();
    }

    private async Task ReactivatePharmacyPointsAsync(IReadOnlyCollection<long> pointIds)
    {
        if (pointIds.Count == 0)
        {
            return;
        }

        Db.ChangeTracker.Clear();
        await Db.QueueServicePoints
            .Where(sp => pointIds.Contains(sp.Id))
            .ExecuteUpdateAsync(setters => setters.SetProperty(sp => sp.IsActive, true));
        Db.ChangeTracker.Clear();
    }

    private async Task<string> CreateTokenAsync(long userId, string email, string role)
    {
        await using var scope = _factory.Services.CreateAsyncScope();
        var jwt = scope.ServiceProvider.GetRequiredService<IJwtTokenService>();
        var user = new User { Id = userId, Email = email };
        return jwt.GenerateAccessToken(user, [role]).AccessToken;
    }

    private HttpRequestMessage AuthedRequest(HttpMethod method, string url, string token)
    {
        var request = new HttpRequestMessage(method, url);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return request;
    }

    private static async Task<string?> ReadErrorCodeAsync(HttpResponseMessage response)
    {
        var body = await response.Content.ReadAsStringAsync();
        var problem = JsonSerializer.Deserialize<ProblemDetails>(body, WebJson);
        return problem?.Extensions.TryGetValue("code", out var code) == true ? code?.ToString() : null;
    }

    private static string UniqueSuffix() => Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();

    private sealed record Scenario(
        string Tag,
        long VisitId,
        string VisitCode,
        long PrescriptionId,
        string PrescriptionCode,
        long ChargeId,
        long MedicineId,
        long PointId,
        long RoomId);
}
