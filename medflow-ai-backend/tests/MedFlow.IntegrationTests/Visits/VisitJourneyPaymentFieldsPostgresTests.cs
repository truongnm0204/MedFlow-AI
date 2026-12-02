using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using MedFlow.Application.DTOs.Payments;
using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Payments;
using MedFlow.Application.Services.Visits.Journey;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.IntegrationTests.Auth;
using MedFlow.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace MedFlow.IntegrationTests.Visits;

/// <summary>
/// Journey payment block trên PostgreSQL thật: stage EXAM/CLS/MEDICINE, outstanding thật từ
/// visit_charges/payments/payment_allocations, QR endpoint có sẵn (không thêm endpoint).
/// QR gộp + SePay webhook chứng minh journey giảm outstanding và C auto-enroll sau settle.
/// </summary>
[Collection("PatientVisitJourneySerial")]
public sealed class VisitJourneyPaymentFieldsPostgresTests : AuthTestBase
{
    private const string WebhookUrl = "/api/v1/payments/sepay/webhook";
    private const string WebhookApiKey = "IntegrationTest_SePay_Key";
    private const long PatientUserId = 1;
    private static long _webhookSeq = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

    public VisitJourneyPaymentFieldsPostgresTests(TestWebAppFactory factory)
        : base(factory)
    {
    }

    [Fact]
    public async Task Journey_Payment_MovesExamToCls_ThenNullWhenSettled()
    {
        var suffix = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var visit = await SeedVisitAsync(suffix, "CHECKED_IN");
        var orderIds = new List<long>();
        try
        {
            var nowLocal = HospitalNow();
            var examCharge = VisitCharge.CreateExamination(visit.Id, 1, 150_000m, nowLocal);
            Db.VisitCharges.Add(examCharge);
            await Db.SaveChangesAsync();

            var examJourney = await CreateJourneyService().GetJourneyAsync(visit);
            var examPayment = Assert.IsType<VisitJourneyPaymentDto>(examJourney!.Payment);
            Assert.Equal(VisitJourneyPaymentStages.Examination, examPayment.Stage);
            var examLine = Assert.Single(examPayment.Charges);
            Assert.Equal(VisitChargeTypes.Examination, examLine.ChargeType);
            Assert.Equal(150_000m, examLine.OutstandingAmount);
            Assert.True(examLine.CanPayByQr);
            Assert.True(examPayment.QrAvailable);
            Assert.Equal($"/api/v1/visits/{visit.VisitCode}/payments/qr", examPayment.QrEndpoint);

            await AddPaidAllocationAsync(visit.Id, examCharge.Id, 150_000m);

            var orderA = await AddDiagnosticOrderAsync(visit.Id, "ORDERED");
            var orderB = await AddDiagnosticOrderAsync(visit.Id, "ORDERED");
            orderIds.AddRange([orderA.Id, orderB.Id]);
            var chargeA = AddDiagnosticCharge(visit.Id, orderA.Id, 120_000m);
            var chargeB = AddDiagnosticCharge(visit.Id, orderB.Id, 80_000m);
            await Db.SaveChangesAsync();

            await AddPaidAllocationAsync(visit.Id, chargeA.Id, 120_000m);
            Db.ChangeTracker.Clear();

            var clsJourney = await CreateJourneyService().GetJourneyAsync(visit);
            var clsPayment = Assert.IsType<VisitJourneyPaymentDto>(clsJourney!.Payment);
            Assert.Equal(VisitJourneyPaymentStages.Diagnostic, clsPayment.Stage);
            var remaining = Assert.Single(clsPayment.Charges);
            Assert.Equal(chargeB.Id, remaining.ChargeId);
            Assert.Equal(VisitChargeTypes.Diagnostic, remaining.ChargeType);
            Assert.Equal(80_000m, remaining.OutstandingAmount);
            Assert.Equal(80_000m, clsPayment.OutstandingAmount);
            Assert.True(remaining.CanPayByQr);
            Assert.True(clsPayment.QrAvailable);

            await AddPaidAllocationAsync(visit.Id, chargeB.Id, 80_000m);
            Db.ChangeTracker.Clear();

            var settledJourney = await CreateJourneyService().GetJourneyAsync(visit);
            Assert.Null(settledJourney!.Payment);
        }
        finally
        {
            await CleanupAsync(visit.Id, orderIds);
        }
    }

    [Fact]
    public async Task Journey_Payment_UnpricedMedicine_ReturnsMedicineStageWithReasonAndNoQr()
    {
        var suffix = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var visit = await SeedVisitAsync(suffix, "COMPLETED");
        var prescriptionIds = new List<long>();
        var medicineIds = new List<long>();
        try
        {
            var nowLocal = HospitalNow();
            var prescription = new Prescription
            {
                VisitId = visit.Id,
                PrescriptionCode = $"RX-JPY-{suffix}",
                FulfillmentChoice = "HOSPITAL_PHARMACY",
                Status = "ISSUED",
                IssuedAt = nowLocal.AddMinutes(-10),
                CreatedAt = nowLocal.AddMinutes(-10),
            };
            Db.Prescriptions.Add(prescription);
            await Db.SaveChangesAsync();
            prescriptionIds.Add(prescription.Id);

            var medicine = new Medicine
            {
                HospitalId = 1,
                MedicineCode = $"MED-JPY-{suffix}",
                Name = $"Thuốc thiếu giá {suffix}",
                DispensingUnit = "viên",
                IsActive = true,
            };
            Db.Medicines.Add(medicine);
            await Db.SaveChangesAsync();
            medicineIds.Add(medicine.Id);

            Db.PrescriptionItems.Add(new PrescriptionItem
            {
                PrescriptionId = prescription.Id,
                MedicineId = medicine.Id,
                PrescribedQuantity = 2m,
            });
            await Db.SaveChangesAsync();
            Db.ChangeTracker.Clear();

            var journey = await CreateJourneyService().GetJourneyAsync(visit);
            var payment = Assert.IsType<VisitJourneyPaymentDto>(journey!.Payment);
            Assert.Equal(VisitJourneyPaymentStages.Medicine, payment.Stage);
            Assert.Empty(payment.Charges);
            Assert.Equal(0m, payment.OutstandingAmount);
            Assert.False(payment.QrAvailable);
            Assert.Contains("giá thuốc", payment.Reason, StringComparison.OrdinalIgnoreCase);
        }
        finally
        {
            await CleanupAsync(visit.Id, [], prescriptionIds, medicineIds);
        }
    }

    [Fact]
    public async Task Journey_Payment_GroupedQrSettledByWebhook_ReducesOutstandingAndAutoEnrollsPaidOrder()
    {
        var suffix = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var visit = await SeedVisitAsync(suffix, "CHECKED_IN");
        var orderIds = new List<long>();
        long? policyId = null;
        try
        {
            var nowLocal = HospitalNow();
            var examCharge = VisitCharge.CreateExamination(visit.Id, 1, 150_000m, nowLocal);
            Db.VisitCharges.Add(examCharge);
            await Db.SaveChangesAsync();
            await AddPaidAllocationAsync(visit.Id, examCharge.Id, 150_000m);

            var orderA = await AddDiagnosticOrderAsync(visit.Id, "ORDERED");
            var orderB = await AddDiagnosticOrderAsync(visit.Id, "ORDERED");
            orderIds.AddRange([orderA.Id, orderB.Id]);
            var chargeA = AddDiagnosticCharge(visit.Id, orderA.Id, 120_000m);
            var chargeB = AddDiagnosticCharge(visit.Id, orderB.Id, 80_000m);
            await Db.SaveChangesAsync();
            Db.ChangeTracker.Clear();

            policyId = await EnsureVietQrPolicyAsync();

            GenerateQrPaymentResponseDto qr;
            await using (var scope = Factory.Services.CreateAsyncScope())
            {
                var qrService = scope.ServiceProvider.GetRequiredService<IGenerateQrPaymentService>();
                qr = await qrService.CreateAsync(
                    PatientUserId,
                    visit.VisitCode,
                    "127.0.0.1",
                    new GenerateQrPaymentRequestDto(VisitChargeIds: [chargeA.Id, chargeB.Id]));
            }

            Assert.Equal(200_000m, qr.Amount);
            Assert.False(string.IsNullOrWhiteSpace(qr.PaymentCode));

            Db.ChangeTracker.Clear();
            var pendingJourney = await CreateJourneyService().GetJourneyAsync(visit);
            var pendingPayment = Assert.IsType<VisitJourneyPaymentDto>(pendingJourney!.Payment);
            Assert.Equal(VisitJourneyPaymentStages.Diagnostic, pendingPayment.Stage);
            Assert.Equal(2, pendingPayment.Charges.Count);
            Assert.Equal(200_000m, pendingPayment.OutstandingAmount);
            Assert.All(
                pendingPayment.Charges,
                line => Assert.Equal(VisitJourneyPaymentStatuses.PaymentPending, line.Status));
            Assert.True(pendingPayment.QrAvailable);

            var webhookResponse = await PostWebhookAsync(NextWebhookId(), qr.Amount, qr.PaymentCode!);
            Assert.Equal(HttpStatusCode.OK, webhookResponse.StatusCode);

            Db.ChangeTracker.Clear();
            var settledStatus = await Db.Payments.AsNoTracking()
                .Where(p => p.PaymentCode == qr.PaymentCode)
                .Select(p => p.Status)
                .SingleAsync();
            Assert.True(
                string.Equals(settledStatus, PaymentStatuses.Paid, StringComparison.OrdinalIgnoreCase),
                $"webhook did not settle payment {qr.PaymentCode}: status={settledStatus}");

            var settledJourney = await CreateJourneyService().GetJourneyAsync(visit);
            Assert.Null(settledJourney!.Payment);

            var enrolled = await Db.QueueEntries.AsNoTracking()
                .Where(q =>
                    q.VisitId == visit.Id &&
                    q.DiagnosticOrderId != null &&
                    orderIds.Contains(q.DiagnosticOrderId.Value))
                .ToListAsync();
            Assert.NotEmpty(enrolled);
        }
        finally
        {
            await CleanupAsync(visit.Id, orderIds, policyId: policyId);
        }
    }

    private VisitJourneyService CreateJourneyService()
        => new(Db, Factory.Services.GetRequiredService<TimeProvider>());

    private async Task<Visit> SeedVisitAsync(string suffix, string status)
    {
        var nowLocal = HospitalNow();
        var visit = new Visit
        {
            VisitCode = $"VIS-JPY-{suffix}",
            PatientId = 1,
            AssignedDoctorId = 1,
            ExaminationRoomId = 1,
            Status = status,
            CheckedInAt = nowLocal.AddMinutes(-5),
            LastPresentDate = DateOnly.FromDateTime(nowLocal),
            PresenceState = "PRESENT",
            PresenceSessionNo = 1,
            ReasonForVisit = "Journey payment integration",
            AdministrativeStatus = "PENDING",
        };
        Db.Visits.Add(visit);
        await Db.SaveChangesAsync();
        return visit;
    }

    private async Task<DiagnosticOrder> AddDiagnosticOrderAsync(long visitId, string status)
    {
        var suffix = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var order = new DiagnosticOrder
        {
            OrderCode = $"DIA-JPY-{suffix}",
            VisitId = visitId,
            OrderingDoctorId = 1,
            ServiceId = 5,
            Status = status,
            RequiredForConclusion = true,
            SelectionStatus = DiagnosticSelectionStatuses.Accepted,
            OrderedAt = HospitalNow(),
        };
        Db.DiagnosticOrders.Add(order);
        await Db.SaveChangesAsync();
        return order;
    }

    private VisitCharge AddDiagnosticCharge(long visitId, long orderId, decimal amount)
    {
        var charge = VisitCharge.CreateDiagnostic(visitId, orderId, 5, amount, HospitalNow());
        Db.VisitCharges.Add(charge);
        return charge;
    }

    private async Task AddPaidAllocationAsync(long visitId, long chargeId, decimal amount)
    {
        var nowLocal = HospitalNow();
        var payment = new Payment
        {
            VisitId = visitId,
            VisitChargeId = chargeId,
            PaymentScope = PaymentScopes.Charge,
            PaymentCode = $"JPAY{Guid.NewGuid():N}"[..18],
            PaymentMethod = PaymentMethods.VietQr,
            Amount = amount,
            Status = PaymentStatuses.Paid,
            CreatedAt = nowLocal,
            PaidAt = nowLocal,
        };
        Db.Payments.Add(payment);
        await Db.SaveChangesAsync();
        Db.PaymentAllocations.Add(PaymentAllocation.Create(
            payment.Id,
            chargeId,
            visitId,
            amount,
            PaymentAllocationStatuses.Paid,
            nowLocal));
        await Db.SaveChangesAsync();
    }

    private async Task<long?> EnsureVietQrPolicyAsync()
    {
        var existing = await Db.HospitalPolicies.AsNoTracking()
            .FirstOrDefaultAsync(p =>
                p.HospitalId == 1 &&
                p.PolicyType == "PAYMENT" &&
                p.PolicyKey == "vietqr_account" &&
                p.QueueServicePointId == null);
        if (existing is not null)
            return null;

        var policy = new HospitalPolicy
        {
            HospitalId = 1,
            PolicyType = "PAYMENT",
            PolicyKey = "vietqr_account",
            PolicyValue = """{"bin":"970422","accountNumber":"0123456789","accountName":"BENH VIEN TEST"}""",
            PolicyVersion = 1,
            EffectiveFrom = new DateTime(2020, 1, 1, 0, 0, 0, DateTimeKind.Utc),
        };
        Db.HospitalPolicies.Add(policy);
        await Db.SaveChangesAsync();
        return policy.Id;
    }

    private async Task<HttpResponseMessage> PostWebhookAsync(long id, decimal amount, string content)
    {
        var request = new HttpRequestMessage(HttpMethod.Post, WebhookUrl)
        {
            Content = JsonContent.Create(new
            {
                id,
                gateway = "Vietcombank",
                transactionDate = "2026-12-03 10:30:00",
                accountNumber = "0123456789",
                code = (string?)null,
                content,
                transferType = "in",
                transferAmount = amount,
                accumulated = amount,
                subAccount = (string?)null,
                referenceCode = $"FT-JPY-{id}",
            }),
        };
        request.Headers.Authorization = new AuthenticationHeaderValue("Apikey", WebhookApiKey);
        return await Client.SendAsync(request);
    }

    private static long NextWebhookId() => Interlocked.Increment(ref _webhookSeq);

    private static DateTime HospitalNow()
        => DateTime.SpecifyKind(DateTime.UtcNow.AddHours(7), DateTimeKind.Unspecified);

    private async Task CleanupAsync(
        long visitId,
        IReadOnlyCollection<long> orderIds,
        IReadOnlyCollection<long>? prescriptionIds = null,
        IReadOnlyCollection<long>? medicineIds = null,
        long? policyId = null)
    {
        Db.ChangeTracker.Clear();

        await Db.PaymentEnrollmentIntents.Where(i => i.VisitId == visitId).ExecuteDeleteAsync();
        if (orderIds.Count > 0)
        {
            // diagnostic_orders.queue_entry_id references the queue entry created by auto-enrollment.
            await Db.DiagnosticOrders
                .Where(o => orderIds.Contains(o.Id))
                .ExecuteUpdateAsync(setters => setters.SetProperty(o => o.QueueEntryId, (long?)null));
        }

        await Db.QueueEntries.Where(q => q.VisitId == visitId).ExecuteDeleteAsync();
        await Db.PaymentAllocations.Where(a => a.VisitId == visitId).ExecuteDeleteAsync();

        var paymentIds = await Db.Payments.AsNoTracking()
            .Where(p => p.VisitId == visitId)
            .Select(p => p.Id)
            .ToListAsync();
        if (paymentIds.Count > 0)
        {
            await Db.PaymentGatewayEvents
                .Where(e => e.PaymentId != null && paymentIds.Contains(e.PaymentId.Value))
                .ExecuteDeleteAsync();
        }

        await Db.Payments.Where(p => p.VisitId == visitId).ExecuteDeleteAsync();
        await Db.VisitCharges.Where(c => c.VisitId == visitId).ExecuteDeleteAsync();

        if (orderIds.Count > 0)
        {
            await Db.DiagnosticOrders
                .Where(o => orderIds.Contains(o.Id))
                .ExecuteDeleteAsync();
        }

        if (prescriptionIds is { Count: > 0 })
        {
            await Db.MedicationDispenses
                .Where(d => d.PrescriptionId != null && prescriptionIds.Contains(d.PrescriptionId.Value))
                .ExecuteDeleteAsync();
            await Db.PrescriptionItems
                .Where(i => i.PrescriptionId != null && prescriptionIds.Contains(i.PrescriptionId.Value))
                .ExecuteDeleteAsync();
        }

        await Db.Prescriptions.Where(p => p.VisitId == visitId).ExecuteDeleteAsync();

        if (medicineIds is { Count: > 0 })
        {
            await Db.Medicines.Where(m => medicineIds.Contains(m.Id)).ExecuteDeleteAsync();
        }

        if (policyId.HasValue)
        {
            await Db.HospitalPolicies.Where(p => p.Id == policyId.Value).ExecuteDeleteAsync();
        }

        await Db.Visits.Where(v => v.Id == visitId).ExecuteDeleteAsync();
    }
}
