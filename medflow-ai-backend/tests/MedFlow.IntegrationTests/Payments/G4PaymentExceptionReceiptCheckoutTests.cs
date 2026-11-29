using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using MedFlow.Application.DTOs.Consultation;
using MedFlow.Application.DTOs.Payments;
using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Payments;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.IntegrationTests.Auth;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace MedFlow.IntegrationTests.Payments;

/// <summary>
/// G4 #872 (payment exceptions), #875 (receipts) and #876 (administrative check-out) against the
/// real PostgreSQL test database. Seeds isolated patients/visits; server IDs 1..13 are the seed data.
/// </summary>
public sealed class G4PaymentExceptionReceiptCheckoutTests : AuthTestBase
{
    private const long HospitalId = 1;
    private const long SeedDoctorId = 1;
    private const long SeedDoctorUserId = 3;
    private const long SeedReceptionUserId = 5;
    private const long SeedHospitalAdminUserId = 11;

    private readonly TestWebAppFactory _factory;

    public G4PaymentExceptionReceiptCheckoutTests(TestWebAppFactory factory)
        : base(factory)
    {
        _factory = factory;
    }

    [Fact]
    public async Task GatewayLateDuplicateTransfer_OpensOpenException_AndKeepsOriginalPaymentIntact()
    {
        var seeded = await SeedVisitAsync(price: 250_000m, paid: true, clinicallyCompleted: true);
        try
        {
            var uniqueId = long.Parse(DateTime.UtcNow.ToString("yyMMddHHmmssfff"));
            using var request = new HttpRequestMessage(HttpMethod.Post, "/api/v1/payments/sepay/webhook");
            request.Headers.Authorization = new AuthenticationHeaderValue("Apikey", "IntegrationTest_SePay_Key");
            request.Content = JsonContent.Create(new
            {
                id = uniqueId,
                gateway = "SEPAY",
                transactionDate = DateTime.UtcNow.AddHours(7).ToString("yyyy-MM-dd HH:mm:ss"),
                code = seeded.PaymentCode,
                transferType = "in",
                transferAmount = 250_000m,
                referenceCode = $"REF-G4-{uniqueId}",
            });

            var response = await Client.SendAsync(request);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);

            Db.ChangeTracker.Clear();
            var gatewayEvent = await Db.PaymentGatewayEvents.AsNoTracking()
                .FirstAsync(e => e.ExternalId == uniqueId.ToString());
            Assert.Equal("DUPLICATE_RECONCILE", gatewayEvent.Outcome);

            var exception = await Db.PaymentExceptions.AsNoTracking()
                .FirstOrDefaultAsync(e => e.PaymentGatewayEventId == gatewayEvent.Id);
            Assert.NotNull(exception);
            Assert.Equal(PaymentExceptionStatuses.Open, exception!.Status);
            Assert.Equal(PaymentExceptionCategories.GatewayLateDuplicate, exception.Category);
            Assert.Equal(250_000m, exception.Amount);
            Assert.Equal(seeded.PaymentId, exception.PaymentId);

            var payment = await Db.Payments.AsNoTracking().FirstAsync(p => p.Id == seeded.PaymentId);
            Assert.Equal(PaymentStatuses.Paid, payment.Status);
            Assert.Equal(250_000m, payment.Amount);
        }
        finally
        {
            await CleanupAsync(seeded);
        }
    }

    [Fact]
    public async Task ExceptionLifecycle_OpensFromUnpaidCharge_ThenResolvesWithFullRefundEvidence()
    {
        var seeded = await SeedVisitAsync(price: 150_000m, paid: false, clinicallyCompleted: true);
        try
        {
            var adminToken = GenerateToken(SeedHospitalAdminUserId, "hospital_admin01@medflow.test", RoleNames.HospitalAdmin);

            var create = await PostJsonAsync(
                "/api/v1/admin/payment-exceptions",
                adminToken,
                new { visitIdOrCode = seeded.VisitCode, visitChargeId = seeded.ChargeId, reason = "Bệnh nhân khiếu nại khoản phí khám; chuyển ngoại lệ tài chính." });

            Assert.Equal(HttpStatusCode.Created, create.StatusCode);
            var opened = Deserialize<PaymentExceptionDto>(await create.Content.ReadAsStringAsync());
            Assert.NotNull(opened);
            Assert.Equal(PaymentExceptionStatuses.Open, opened!.Status);
            Assert.Equal(PaymentExceptionCategories.ManualDebtTransfer, opened.Category);
            Assert.Equal(150_000m, opened.Amount);
            Assert.Equal(seeded.VisitCode, opened.VisitCode);
            Assert.Null(opened.RefundReceiptCode);

            var detail = await GetAsync($"/api/v1/admin/payment-exceptions/{opened.ExceptionCode}", adminToken);
            Assert.Equal(HttpStatusCode.OK, detail.StatusCode);

            var resolve = await PostJsonAsync(
                $"/api/v1/admin/payment-exceptions/{opened.ExceptionCode}/resolve",
                adminToken,
                new
                {
                    method = "REFUND_TRANSFER",
                    refundAmount = 150_000m,
                    receiptCode = "CT-HOANTIEN-2026-0001",
                    note = "Hoàn tiền qua chuyển khoản theo biên bản xử lý ngoại lệ.",
                });

            Assert.Equal(HttpStatusCode.OK, resolve.StatusCode);
            var resolved = Deserialize<PaymentExceptionDto>(await resolve.Content.ReadAsStringAsync());
            Assert.NotNull(resolved);
            Assert.Equal(PaymentExceptionStatuses.Resolved, resolved!.Status);
            Assert.Equal("REFUND_TRANSFER", resolved.ResolutionMethod);
            Assert.Equal(150_000m, resolved.RefundAmount);
            Assert.Equal("CT-HOANTIEN-2026-0001", resolved.RefundReceiptCode);
            Assert.NotNull(resolved.ResolvedAt);
            Assert.NotNull(resolved.RefundedAt);
            Assert.Equal("Hoàn tiền qua chuyển khoản theo biên bản xử lý ngoại lệ.", resolved.ResolutionNote);

            Db.ChangeTracker.Clear();
            var stored = await Db.PaymentExceptions.AsNoTracking().FirstAsync(e => e.Id == opened.Id);
            Assert.Equal(PaymentExceptionStatuses.Resolved, stored.Status);
            Assert.Equal("CT-HOANTIEN-2026-0001", stored.RefundReceiptCode);
            Assert.Equal(SeedHospitalAdminUserId, stored.ResolvedByUserId);

            var audit = await Db.AuditLogs.AsNoTracking()
                .Where(a => a.EntityId == opened.ExceptionCode)
                .Select(a => a.Action)
                .ToListAsync();
            Assert.Contains("PAYMENT_EXCEPTION_OPENED", audit);
            Assert.Contains("PAYMENT_EXCEPTION_RESOLVED", audit);

            var secondResolve = await PostJsonAsync(
                $"/api/v1/admin/payment-exceptions/{opened.ExceptionCode}/resolve",
                adminToken,
                new { method = "REFUND_CASH", refundAmount = 1m, receiptCode = "X", note = "lần hai" });
            Assert.Equal(HttpStatusCode.Conflict, secondResolve.StatusCode);
        }
        finally
        {
            await CleanupAsync(seeded);
        }
    }

    [Fact]
    public async Task Refund_DoesNotDeleteOrMutateOriginalPaymentAndAllocation()
    {
        var seeded = await SeedVisitAsync(price: 200_000m, paid: true, clinicallyCompleted: true);
        try
        {
            var adminToken = GenerateToken(SeedHospitalAdminUserId, "hospital_admin01@medflow.test", RoleNames.HospitalAdmin);

            Db.PaymentExceptions.Add(PaymentException.CreateForCancelledPaidCharge(
                HospitalId,
                seeded.VisitId,
                seeded.ChargeId,
                seeded.PaymentId,
                PaymentExceptionCategories.CancelledPaidCharge,
                200_000m,
                "Huỷ dịch vụ đã thanh toán (test).",
                DateTime.SpecifyKind(DateTime.UtcNow.AddHours(7), DateTimeKind.Unspecified)));
            await Db.SaveChangesAsync();

            var exceptionId = await Db.PaymentExceptions.AsNoTracking()
                .Where(e => e.VisitId == seeded.VisitId && e.Status == PaymentExceptionStatuses.Open)
                .Select(e => e.Id)
                .FirstAsync();

            var resolve = await PostJsonAsync(
                $"/api/v1/admin/payment-exceptions/{exceptionId}/resolve",
                adminToken,
                new { method = "REFUND_CASH", refundAmount = 200_000m, receiptCode = "PT-CASH-0001", note = "Hoàn tiền mặt tại quầy." });
            Assert.Equal(HttpStatusCode.OK, resolve.StatusCode);

            Db.ChangeTracker.Clear();
            var payment = await Db.Payments.AsNoTracking().FirstAsync(p => p.Id == seeded.PaymentId);
            Assert.Equal(PaymentStatuses.Paid, payment.Status);
            Assert.Equal(200_000m, payment.Amount);
            Assert.Equal(seeded.PaymentCode, payment.PaymentCode);

            var allocation = await Db.PaymentAllocations.AsNoTracking().FirstAsync(a => a.PaymentId == seeded.PaymentId);
            Assert.Equal(PaymentAllocationStatuses.Paid, allocation.Status);
            Assert.Equal(200_000m, allocation.AllocatedAmount);
        }
        finally
        {
            await CleanupAsync(seeded);
        }
    }

    [Fact]
    public async Task Receipt_IsGeneratedFromPaidPaymentAllocations_AndAuditsViewAndPrint()
    {
        var seeded = await SeedVisitAsync(price: 320_000m, paid: true, clinicallyCompleted: true);
        try
        {
            var receptionToken = GenerateToken(SeedReceptionUserId, "reception01@medflow.test", RoleNames.Reception);
            var url = $"/api/v1/reception/visits/{seeded.VisitCode}/payments/{seeded.PaymentId}/receipt";

            var view = await GetAsync(url, receptionToken);
            Assert.Equal(HttpStatusCode.OK, view.StatusCode);
            var receipt = Deserialize<PaymentReceiptDto>(await view.Content.ReadAsStringAsync());
            Assert.NotNull(receipt);
            Assert.Equal(seeded.PaymentCode, receipt!.ReceiptNumber);
            Assert.Equal(320_000m, receipt.TotalAmount);
            Assert.Equal("CASH", receipt.PaymentMethod);
            Assert.Equal("Tiền mặt", receipt.PaymentMethodLabel);
            Assert.Equal(seeded.PatientName, receipt.PatientName);
            Assert.Equal(seeded.VisitCode, receipt.VisitCode);
            Assert.Single(receipt.Lines);
            Assert.Equal(320_000m, receipt.Lines[0].Amount);
            Assert.Equal("Lễ tân Lê Lan", receipt.CollectedByStaffName);

            var print = await PostJsonAsync(
                $"/api/v1/reception/visits/{seeded.VisitCode}/payments/{seeded.PaymentCode}/receipt/print",
                receptionToken,
                null);
            Assert.Equal(HttpStatusCode.OK, print.StatusCode);

            var receiptByCode = Deserialize<PaymentReceiptDto>(await print.Content.ReadAsStringAsync());
            Assert.Equal(seeded.PaymentCode, receiptByCode!.ReceiptNumber);

            var actions = await Db.AuditLogs.AsNoTracking()
                .Where(a => a.EntityType == "PAYMENT" && a.EntityId == seeded.PaymentId.ToString())
                .Select(a => a.Action)
                .ToListAsync();
            Assert.Contains("PAYMENT_RECEIPT_VIEWED", actions);
            Assert.Contains("PAYMENT_RECEIPT_PRINTED", actions);
        }
        finally
        {
            await CleanupAsync(seeded);
        }
    }

    [Fact]
    public async Task Reception_CanCreateExceptionForCheckout_ButCannotListViewOrResolve()
    {
        var seeded = await SeedVisitAsync(price: 120_000m, paid: false, clinicallyCompleted: true);
        try
        {
            var receptionToken = GenerateToken(SeedReceptionUserId, "reception01@medflow.test", RoleNames.Reception);
            var adminToken = GenerateToken(SeedHospitalAdminUserId, "hospital_admin01@medflow.test", RoleNames.HospitalAdmin);

            var create = await PostJsonAsync(
                "/api/v1/admin/payment-exceptions",
                receptionToken,
                new { visitIdOrCode = seeded.VisitCode, visitChargeId = seeded.ChargeId, reason = "Lễ tân chuyển nợ sang ngoại lệ khi check-out." });

            Assert.Equal(HttpStatusCode.Created, create.StatusCode);
            var opened = Deserialize<PaymentExceptionDto>(await create.Content.ReadAsStringAsync());
            Assert.NotNull(opened);
            Assert.Equal(PaymentExceptionStatuses.Open, opened!.Status);
            Assert.Equal(PaymentExceptionCategories.ManualDebtTransfer, opened.Category);
            Assert.Equal(120_000m, opened.Amount);

            // RECEPTION has VISIT_ADMIN_CHECKOUT but NOT PAYMENT_EXCEPTION_RESOLVE: list/view/resolve stay admin-only.
            var list = await GetAsync("/api/v1/admin/payment-exceptions", receptionToken);
            Assert.Equal(HttpStatusCode.Forbidden, list.StatusCode);

            var detail = await GetAsync($"/api/v1/admin/payment-exceptions/{opened.ExceptionCode}", receptionToken);
            Assert.Equal(HttpStatusCode.Forbidden, detail.StatusCode);

            var receptionResolve = await PostJsonAsync(
                $"/api/v1/admin/payment-exceptions/{opened.ExceptionCode}/resolve",
                receptionToken,
                new { method = "REFUND_CASH", refundAmount = 120_000m, receiptCode = "PT-REC-0001", note = "Lễ tân thử xử lý." });
            Assert.Equal(HttpStatusCode.Forbidden, receptionResolve.StatusCode);

            Db.ChangeTracker.Clear();
            var stillOpen = await Db.PaymentExceptions.AsNoTracking().FirstAsync(e => e.Id == opened.Id);
            Assert.Equal(PaymentExceptionStatuses.Open, stillOpen.Status);
            Assert.Null(stillOpen.ResolvedAt);

            var adminResolve = await PostJsonAsync(
                $"/api/v1/admin/payment-exceptions/{opened.ExceptionCode}/resolve",
                adminToken,
                new { method = "REFUND_CASH", refundAmount = 120_000m, receiptCode = "PT-ADM-0001", note = "Quản trị bệnh viện hoàn tiền mặt." });
            Assert.Equal(HttpStatusCode.OK, adminResolve.StatusCode);
            var resolved = Deserialize<PaymentExceptionDto>(await adminResolve.Content.ReadAsStringAsync());
            Assert.NotNull(resolved);
            Assert.Equal(PaymentExceptionStatuses.Resolved, resolved!.Status);
            Assert.Equal(SeedHospitalAdminUserId, resolved.ResolvedByUserId);
        }
        finally
        {
            await CleanupAsync(seeded);
        }
    }

    [Fact]
    public async Task Checkout_BlockedByDebt_AllowedAfterDebtMovedToOpenException()
    {
        var seeded = await SeedVisitAsync(price: 180_000m, paid: false, clinicallyCompleted: true);
        try
        {
            var receptionToken = GenerateToken(SeedReceptionUserId, "reception01@medflow.test", RoleNames.Reception);
            var checkoutUrl = $"/api/v1/reception/visits/{seeded.VisitCode}/check-out";

            var statusBefore = await GetAsync(checkoutUrl, receptionToken);
            Assert.Equal(HttpStatusCode.OK, statusBefore.StatusCode);
            var statusDto = Deserialize<AdministrativeCheckoutStatusDto>(await statusBefore.Content.ReadAsStringAsync());
            Assert.NotNull(statusDto);
            Assert.True(statusDto!.ClinicalCompleted);
            Assert.False(statusDto.CanCheckOut);
            Assert.Equal(180_000m, statusDto.NetOutstandingDebt);
            Assert.Equal(180_000m, statusDto.TotalUnpaidChargeAmount);

            var blocked = await PostJsonAsync(checkoutUrl, receptionToken, new { note = "Thử check-out khi còn nợ." });
            Assert.Equal(HttpStatusCode.Conflict, blocked.StatusCode);
            var blockedBody = await blocked.Content.ReadAsStringAsync();
            Assert.Contains("180.000", blockedBody);

            Db.ChangeTracker.Clear();
            var stillPending = await Db.Visits.AsNoTracking().FirstAsync(v => v.Id == seeded.VisitId);
            Assert.Equal(VisitAdministrativeStatuses.Pending, stillPending.AdministrativeStatus);

            // Owner #876: RECEPTION itself moves the debt into the exception process at the counter.
            var createException = await PostJsonAsync(
                "/api/v1/admin/payment-exceptions",
                receptionToken,
                new { visitIdOrCode = seeded.VisitCode, visitChargeId = seeded.ChargeId, reason = "Chuyển khoản nợ sang quy trình ngoại lệ theo yêu cầu." });
            Assert.Equal(HttpStatusCode.Created, createException.StatusCode);
            var opened = Deserialize<PaymentExceptionDto>(await createException.Content.ReadAsStringAsync());
            Assert.NotNull(opened);

            var statusAfter = await GetAsync(checkoutUrl, receptionToken);
            var afterDto = Deserialize<AdministrativeCheckoutStatusDto>(await statusAfter.Content.ReadAsStringAsync());
            Assert.NotNull(afterDto);
            Assert.True(afterDto!.CanCheckOut);
            Assert.Equal(0m, afterDto.NetOutstandingDebt);
            Assert.Equal(180_000m, afterDto.ExceptionCoveredAmount);
            Assert.Contains(opened!.Id, afterDto.OpenExceptionIds);

            var checkout = await PostJsonAsync(checkoutUrl, receptionToken, new { note = "Đã chuyển nợ sang ngoại lệ." });
            Assert.Equal(HttpStatusCode.OK, checkout.StatusCode);
            var checkedOut = Deserialize<AdministrativeCheckoutStatusDto>(await checkout.Content.ReadAsStringAsync());
            Assert.NotNull(checkedOut);
            Assert.Equal(VisitAdministrativeStatuses.CheckedOut, checkedOut!.AdministrativeStatus);
            Assert.NotNull(checkedOut.CheckedOutAt);

            Db.ChangeTracker.Clear();
            var stored = await Db.Visits.AsNoTracking().FirstAsync(v => v.Id == seeded.VisitId);
            Assert.Equal(VisitAdministrativeStatuses.CheckedOut, stored.AdministrativeStatus);
            Assert.Equal(SeedReceptionUserId, stored.AdministrativeCheckedOutByUserId);
            Assert.Equal("Đã chuyển nợ sang ngoại lệ.", stored.AdministrativeNote);

            var audit = await Db.AuditLogs.AsNoTracking()
                .Where(a => a.Action == "VISIT_ADMINISTRATIVELY_CHECKED_OUT" && a.EntityId == seeded.VisitCode)
                .CountAsync();
            Assert.Equal(1, audit);

            // Idempotent repeated check-out.
            var again = await PostJsonAsync(checkoutUrl, receptionToken, null);
            Assert.Equal(HttpStatusCode.OK, again.StatusCode);
        }
        finally
        {
            await CleanupAsync(seeded);
        }
    }

    [Fact]
    public async Task ClinicalCompletion_IsNotBlockedByOutstandingDebt()
    {
        var seeded = await SeedCompletableVisitAsync(price: 210_000m);
        try
        {
            using var scope = _factory.Services.CreateScope();
            var consultSvc = scope.ServiceProvider.GetRequiredService<IConsultationWorkspaceService>();

            var completed = await consultSvc.CompleteVisitAsync(
                SeedDoctorUserId,
                seeded.VisitCode,
                new CompleteVisitRequest(
                    ClinicalConclusion: "Viêm dạ dày mạn tính ổn định, công nợ còn lại do quầy thu xử lý.",
                    ConfirmNoPrescription: true));

            Assert.Equal("COMPLETED", completed.Visit.Status);

            Db.ChangeTracker.Clear();
            var stored = await Db.Visits.AsNoTracking().FirstAsync(v => v.Id == seeded.VisitId);
            Assert.Equal("COMPLETED", stored.Status);
            Assert.Equal(VisitAdministrativeStatuses.Pending, stored.AdministrativeStatus);

            var charge = await Db.VisitCharges.AsNoTracking().FirstAsync(c => c.Id == seeded.ChargeId);
            Assert.Equal(VisitChargeStatuses.Active, charge.Status);
        }
        finally
        {
            await CleanupAsync(seeded);
        }
    }

    // ---------------------------------------------------------------------
    // Seeding / helpers
    // ---------------------------------------------------------------------

    private sealed record SeededVisit(
        long VisitId,
        string VisitCode,
        long ChargeId,
        long PatientId,
        string PatientName,
        long? PaymentId,
        string? PaymentCode);

    private async Task<SeededVisit> SeedVisitAsync(decimal price, bool paid, bool clinicallyCompleted)
    {
        var suffix = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var nowLocal = DateTime.SpecifyKind(DateTime.UtcNow.AddHours(7), DateTimeKind.Unspecified);

        var patient = new Patient
        {
            PatientCode = $"G4P-{suffix}",
            FullName = $"Bệnh nhân G4 {suffix}",
            Status = "ACTIVE",
        };
        var visit = new Visit
        {
            VisitCode = $"VIS-G4-{suffix}",
            PatientId = 0,
            AssignedDoctorId = SeedDoctorId,
            CheckedInAt = nowLocal.AddHours(-2),
            Status = clinicallyCompleted ? "COMPLETED" : "IN_PROGRESS",
            CompletedAt = clinicallyCompleted ? nowLocal.AddHours(-1) : null,
            CompletedByDoctorId = clinicallyCompleted ? SeedDoctorId : null,
        };
        Db.Patients.Add(patient);
        await Db.SaveChangesAsync();
        visit.PatientId = patient.Id;
        Db.Visits.Add(visit);
        await Db.SaveChangesAsync();

        var charge = new VisitCharge
        {
            VisitId = visit.Id,
            ServiceId = null,
            DiagnosticOrderId = null,
            ChargeType = VisitChargeTypes.Examination,
            UnitPrice = price,
            PaymentRequirement = "REQUIRED",
            Status = VisitChargeStatuses.Active,
            CreatedAt = nowLocal.AddHours(-2),
        };
        Db.VisitCharges.Add(charge);
        await Db.SaveChangesAsync();

        long? paymentId = null;
        string? paymentCode = null;
        if (paid)
        {
            var payment = new Payment
            {
                PaymentCode = null,
                VisitId = visit.Id,
                VisitChargeId = null,
                PaymentScope = PaymentScopes.Allocated,
                Amount = price,
                Status = PaymentStatuses.Paid,
                PaymentMethod = PaymentMethods.Cash,
                CollectedByStaffId = 3,
                IdempotencyKey = $"g4-{suffix}",
                PaidAt = nowLocal.AddMinutes(-30),
                CreatedAt = nowLocal.AddMinutes(-30),
            };
            Db.Payments.Add(payment);
            await Db.SaveChangesAsync();

            // Same "MF{paymentId}" shape the SePay code parser accepts, so the gateway duplicate test can replay it.
            payment.PaymentCode = $"MF{payment.Id}";
            paymentCode = payment.PaymentCode;
            await Db.SaveChangesAsync();
            paymentId = payment.Id;

            Db.PaymentAllocations.Add(PaymentAllocation.Create(
                payment.Id,
                charge.Id,
                visit.Id,
                price,
                PaymentAllocationStatuses.Paid,
                nowLocal.AddMinutes(-30)));
            await Db.SaveChangesAsync();
        }

        return new SeededVisit(visit.Id, visit.VisitCode!, charge.Id, patient.Id, patient.FullName, paymentId, paymentCode);
    }

    private async Task<SeededVisit> SeedCompletableVisitAsync(decimal price)
    {
        var seeded = await SeedVisitAsync(price, paid: false, clinicallyCompleted: false);
        var nowLocal = DateTime.SpecifyKind(DateTime.UtcNow.AddHours(7), DateTimeKind.Unspecified);

        Db.QueueEntries.Add(new QueueEntry
        {
            VisitId = seeded.VisitId,
            QueueDate = DateOnly.FromDateTime(nowLocal),
            QueueNumber = 1,
            QueueType = "EXAMINATION",
            Status = "IN_PROGRESS",
            PresenceStatus = "PRESENT",
            ArrivalClass = "ON_TIME",
            ManualPriority = "NORMAL",
            StateVersion = 1,
            StartedAt = nowLocal.AddMinutes(-20),
        });
        await Db.SaveChangesAsync();

        var record = new MedicalRecord
        {
            VisitId = seeded.VisitId,
            CreatedByDoctorId = SeedDoctorId,
            Status = "ACTIVE",
        };
        Db.MedicalRecords.Add(record);
        await Db.SaveChangesAsync();

        Db.MedicalRecordRevisions.Add(new MedicalRecordRevision
        {
            MedicalRecordId = record.Id,
            RevisionNo = 1,
            PresentingComplaint = "Đau thượng vị",
            ClinicalConclusion = "Viêm dạ dày mạn tính",
            EditedByDoctorId = SeedDoctorId,
            RecordedAt = nowLocal.AddMinutes(-15),
            IsConfirmed = false,
        });

        Db.VisitDiagnoses.Add(new VisitDiagnosis
        {
            VisitId = seeded.VisitId,
            Icd10CodeId = 1,
            IsPrimary = true,
            CodeSnapshot = "K29.5",
            NameSnapshot = "Viêm dạ dày mạn tính",
            CatalogVersion = "DEMO-ICD10",
            ClinicalDiagnosis = "Viêm dạ dày mạn tính",
            Status = "CONFIRMED",
            RecordedByDoctorId = SeedDoctorId,
            RecordedAt = nowLocal.AddMinutes(-15),
            ConfirmedAt = nowLocal.AddMinutes(-15),
        });
        await Db.SaveChangesAsync();

        return seeded;
    }

    private async Task CleanupAsync(SeededVisit seeded)
    {
        Db.ChangeTracker.Clear();
        await Db.PaymentExceptions.Where(e => e.VisitId == seeded.VisitId).ExecuteDeleteAsync();
        if (seeded.PaymentId is long paymentId)
        {
            await Db.PaymentGatewayEvents.Where(e => e.PaymentId == paymentId).ExecuteDeleteAsync();
        }

        await Db.PaymentAllocations.Where(a => a.VisitId == seeded.VisitId).ExecuteDeleteAsync();
        await Db.Payments.Where(p => p.VisitId == seeded.VisitId).ExecuteDeleteAsync();
        await Db.VisitCharges.Where(c => c.VisitId == seeded.VisitId).ExecuteDeleteAsync();
        await Db.QueueEntries.Where(q => q.VisitId == seeded.VisitId).ExecuteDeleteAsync();

        var recordIds = await Db.MedicalRecords.AsNoTracking()
            .Where(r => r.VisitId == seeded.VisitId)
            .Select(r => r.Id)
            .ToListAsync();
        if (recordIds.Count > 0)
        {
            await Db.MedicalRecordRevisions.Where(r => r.MedicalRecordId.HasValue && recordIds.Contains(r.MedicalRecordId.Value))
                .ExecuteDeleteAsync();
        }

        await Db.MedicalRecords.Where(r => r.VisitId == seeded.VisitId).ExecuteDeleteAsync();
        await Db.VisitDiagnoses.Where(d => d.VisitId == seeded.VisitId).ExecuteDeleteAsync();
        await Db.Visits.Where(v => v.Id == seeded.VisitId).ExecuteDeleteAsync();
        await Db.Patients.Where(p => p.Id == seeded.PatientId).ExecuteDeleteAsync();
    }

    private string GenerateToken(long userId, string email, params string[] roles)
    {
        using var scope = _factory.Services.CreateScope();
        var jwtService = scope.ServiceProvider.GetRequiredService<IJwtTokenService>();
        var user = new User { Id = userId, Email = email };
        return jwtService.GenerateAccessToken(user, roles).AccessToken;
    }

    private async Task<HttpResponseMessage> GetAsync(string url, string token)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, url);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return await Client.SendAsync(request);
    }

    private async Task<HttpResponseMessage> PostJsonAsync(string url, string token, object? body)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, url);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        if (body is not null)
            request.Content = JsonContent.Create(body);
        return await Client.SendAsync(request);
    }

    private static T? Deserialize<T>(string json)
        => JsonSerializer.Deserialize<T>(json, new JsonSerializerOptions(JsonSerializerDefaults.Web));
}
