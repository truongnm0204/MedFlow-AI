using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using MedFlow.Application.DTOs.Payments;
using MedFlow.Application.DTOs.Reception;
using MedFlow.Application.DTOs.Services;
using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Domain.Entities;
using MedFlow.IntegrationTests.Auth;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace MedFlow.IntegrationTests.Services;

/// <summary>
/// B3 / #98 — real PostgreSQL (<c>medflow_test_price</c>) integration coverage for the
/// examination price frame, doctor prices, admin authorization and booking snapshots.
/// Rows are uniquely generated and removed in <c>finally</c>.
/// </summary>
public sealed class ExaminationPricingEndpointTests : AuthTestBase
{
    private const long AdminUserId = 11;
    private const string AdminEmail = "hospital_admin01@medflow.test";
    private const long HospitalId = 1;
    private const long DepartmentId = 2;
    private const long SpecialtyId = 1;

    public ExaminationPricingEndpointTests(TestWebAppFactory factory)
        : base(factory.UseBusinessClock(new FixedBusinessClock(FixedBusinessClock.TodayAt(9, 0))))
    {
    }

    private string AdminToken()
    {
        using var scope = Factory.Services.CreateScope();
        var jwt = scope.ServiceProvider.GetRequiredService<IJwtTokenService>();
        return jwt.GenerateAccessToken(new User { Id = AdminUserId, Email = AdminEmail }, ["HOSPITAL_ADMIN"]).AccessToken;
    }

    private string Token(long userId, string email, params string[] roles)
    {
        using var scope = Factory.Services.CreateScope();
        var jwt = scope.ServiceProvider.GetRequiredService<IJwtTokenService>();
        return jwt.GenerateAccessToken(new User { Id = userId, Email = email }, roles).AccessToken;
    }

    private async Task<HttpResponseMessage> SendAdminAsync(HttpMethod method, string url, object? body = null)
    {
        using var request = new HttpRequestMessage(method, url);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", AdminToken());
        if (body is not null)
        {
            request.Content = JsonContent.Create(body);
        }

        return await Client.SendAsync(request);
    }

    [Fact]
    public async Task PriceRangeAndDoctorPrice_RespectFrameAndAdminRoles()
    {
        var suffix = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var serviceCode = $"EX-B3-{suffix}";
        var doctorCode = $"DOC-B3-{suffix}";

        long? serviceId = null;
        long? doctorId = null;
        long? staffId = null;

        try
        {
            (serviceId, staffId, doctorId) = await CreateServiceAndDoctorAsync(serviceCode, doctorCode, initialServicePrice: 300_000m);

            // Unauthenticated / non-admin are rejected.
            var unauth = await Client.GetAsync($"/api/v1/admin/examination-services/{serviceCode}/price-range");
            Assert.Equal(HttpStatusCode.Unauthorized, unauth.StatusCode);

            using (var patientReq = new HttpRequestMessage(
                       HttpMethod.Get,
                       $"/api/v1/admin/examination-services/{serviceCode}/price-range"))
            {
                patientReq.Headers.Authorization = new AuthenticationHeaderValue(
                    "Bearer",
                    Token(1, "patient01@medflow.test", "PATIENT"));
                var res = await Client.SendAsync(patientReq);
                Assert.Equal(HttpStatusCode.Forbidden, res.StatusCode);
            }

            // Frame first.
            var setRange = await SendAdminAsync(
                HttpMethod.Put,
                $"/api/v1/admin/examination-services/{serviceCode}/price-range",
                new SetExaminationPriceRangeRequest(
                    MinPrice: 200_000m,
                    MaxPrice: 600_000m));
            Assert.Equal(HttpStatusCode.OK, setRange.StatusCode);
            var range = await setRange.Content.ReadFromJsonAsync<ExaminationPriceRangeDto>();
            Assert.NotNull(range);
            Assert.True(range!.HasActiveRange);
            Assert.Equal(serviceId, range.ServiceId);
            Assert.Equal(200_000m, range.MinPrice);

            // In-frame doctor price succeeds.
            var inFrame = await SendAdminAsync(
                HttpMethod.Put,
                $"/api/v1/admin/examination-services/{serviceCode}/doctor-prices/{doctorCode}",
                new SetDoctorServicePriceRequest(PriceAmount: 300_000m, Reason: "Giá khám theo học hàm Thạc sĩ"));
            Assert.Equal(HttpStatusCode.OK, inFrame.StatusCode);
            var doctorPrice = await inFrame.Content.ReadFromJsonAsync<DoctorServicePriceItemDto>();
            Assert.NotNull(doctorPrice);
            Assert.Equal(300_000m, doctorPrice!.CurrentPriceAmount);

            // Out-of-frame doctor price -> 400.
            var outOfFrame = await SendAdminAsync(
                HttpMethod.Put,
                $"/api/v1/admin/examination-services/{serviceCode}/doctor-prices/{doctorCode}",
                new SetDoctorServicePriceRequest(PriceAmount: 900_000m, Reason: "Vượt khung"));
            Assert.Equal(HttpStatusCode.BadRequest, outOfFrame.StatusCode);

            // Service default outside frame -> 400.
            var badServicePrice = await SendAdminAsync(
                HttpMethod.Put,
                $"/api/v1/admin/examination-services/{serviceCode}/prices",
                new UpdateServicePriceAdminRequest(PriceAmount: 900_000m, Note: "Vượt khung"));
            Assert.Equal(HttpStatusCode.BadRequest, badServicePrice.StatusCode);

            // Keep the service default inside the proposed frame so the doctor-price guard is the
            // failing rule under test.
            var raisedDefault = await SendAdminAsync(
                HttpMethod.Put,
                $"/api/v1/admin/examination-services/{serviceCode}/prices",
                new UpdateServicePriceAdminRequest(PriceAmount: 380_000m, Note: "Giá mặc định trong khung đề xuất"));
            Assert.Equal(HttpStatusCode.OK, raisedDefault.StatusCode);

            // Raising the frame floor above existing prices is blocked and lists the affected doctor.
            var blockedRange = await SendAdminAsync(
                HttpMethod.Put,
                $"/api/v1/admin/examination-services/{serviceCode}/price-range",
                new SetExaminationPriceRangeRequest(
                    MinPrice: 350_000m,
                    MaxPrice: 600_000m,
                    Reason: "Thu hẹp khung"));
            Assert.Equal(HttpStatusCode.BadRequest, blockedRange.StatusCode);
            var problem = await blockedRange.Content.ReadAsStringAsync();
            Assert.Contains(doctorCode, problem, StringComparison.OrdinalIgnoreCase);

            // FE B3 contract: doctor-scoped list + set by serviceId, no reason required.
            var byDoctor = await SendAdminAsync(
                HttpMethod.Get,
                $"/api/v1/admin/doctors/{doctorCode}/service-prices");
            Assert.Equal(HttpStatusCode.OK, byDoctor.StatusCode);
            var byDoctorDto = await byDoctor.Content.ReadFromJsonAsync<DoctorServicePriceByDoctorDto>();
            Assert.NotNull(byDoctorDto);
            var doctorServiceEntry = Assert.Single(byDoctorDto!.Services.Where(s => s.ServiceId == serviceId!.Value));
            Assert.Equal(300_000m, doctorServiceEntry.PriceAmount);
            Assert.Equal(MedFlow.Domain.Constants.ExaminationPriceSources.DoctorService, doctorServiceEntry.PriceSource);
            Assert.Equal(200_000m, doctorServiceEntry.MinPrice);
            Assert.Equal(600_000m, doctorServiceEntry.MaxPrice);

            var setByDoctor = await SendAdminAsync(
                HttpMethod.Put,
                $"/api/v1/admin/doctors/{doctorCode}/service-prices",
                new SetDoctorServicePriceByDoctorRequest(
                    ServiceId: serviceId!.Value.ToString(),
                    PriceAmount: 320_000m));
            Assert.Equal(HttpStatusCode.OK, setByDoctor.StatusCode);
            var setByDoctorDto = await setByDoctor.Content.ReadFromJsonAsync<DoctorServicePriceEntryDto>();
            Assert.NotNull(setByDoctorDto);
            Assert.Equal(serviceId, setByDoctorDto!.ServiceId);
            Assert.Equal(320_000m, setByDoctorDto.PriceAmount);
            Assert.Equal(MedFlow.Domain.Constants.ExaminationPriceSources.DoctorService, setByDoctorDto.PriceSource);

            // Doctor price list reports current price.
            var list = await SendAdminAsync(
                HttpMethod.Get,
                $"/api/v1/admin/examination-services/{serviceCode}/doctor-prices");
            Assert.Equal(HttpStatusCode.OK, list.StatusCode);
            var listDto = await list.Content.ReadFromJsonAsync<DoctorServicePriceListDto>();
            Assert.NotNull(listDto);
            Assert.Contains(listDto!.Doctors, d => d.DoctorCode == doctorCode && d.CurrentPriceAmount == 320_000m);

            Assert.True(await Db.AuditLogs.AsNoTracking().AnyAsync(a =>
                a.Action == MedFlow.Application.Services.Services.ExaminationPricingAdminService.RangeUpdatedAction &&
                a.EntityId == serviceId!.Value.ToString()));
            Assert.True(await Db.AuditLogs.AsNoTracking().AnyAsync(a =>
                a.Action == MedFlow.Application.Services.Services.ExaminationPricingAdminService.DoctorPriceUpdatedAction &&
                a.EntityId == doctorId!.Value.ToString()));
        }
        finally
        {
            await CleanupPricingCatalogAsync(serviceId, doctorId, staffId);
        }
    }

    [Fact]
    public async Task WalkInSnapshotsDoctorPrice_AndLaterPriceChangesDoNotAlterConfirmedVisit()
    {
        var suffix = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var serviceCode = $"EX-WI-{suffix}";
        var doctorCode = $"DOC-WI-{suffix}";
        var patientCode = $"BN-B3WI{suffix}";
        var serviceOnlyPatientCode = $"BN-B3WS{suffix}";

        long? serviceId = null;
        long? doctorId = null;
        long? staffId = null;
        long? cheaperDoctorId = null;
        long? cheaperStaffId = null;
        long? expensiveDoctorId = null;
        long? expensiveStaffId = null;
        long? patientId = null;
        long? serviceOnlyPatientId = null;
        long? visitId = null;
        long? serviceOnlyVisitId = null;

        try
        {
            (serviceId, staffId, doctorId) = await CreateServiceAndDoctorAsync(serviceCode, doctorCode, initialServicePrice: 250_000m);

            var rangeRes = await SendAdminAsync(
                HttpMethod.Put,
                $"/api/v1/admin/examination-services/{serviceCode}/price-range",
                new SetExaminationPriceRangeRequest(
                    MinPrice: 200_000m,
                    MaxPrice: 600_000m,
                    Reason: "Khung giá walk-in B3"));
            Assert.Equal(HttpStatusCode.OK, rangeRes.StatusCode);

            var doctorPriceRes = await SendAdminAsync(
                HttpMethod.Put,
                $"/api/v1/admin/examination-services/{serviceCode}/doctor-prices/{doctorCode}",
                new SetDoctorServicePriceRequest(PriceAmount: 300_000m, Reason: "Giá bác sĩ walk-in B3"));
            Assert.Equal(HttpStatusCode.OK, doctorPriceRes.StatusCode);

            (cheaperDoctorId, cheaperStaffId) = await CreateDoctorAsync(
                serviceId.Value,
                $"DOC-WI-CHEAP-{suffix}",
                250_000m);
            (expensiveDoctorId, expensiveStaffId) = await CreateDoctorAsync(
                serviceId.Value,
                $"DOC-WI-EXP-{suffix}",
                550_000m);

            (patientId, visitId) = await CreateWalkInAsync(
                patientCode,
                serviceCode,
                doctorCode,
                paymentMethod: "VIETQR");

            (serviceOnlyPatientId, serviceOnlyVisitId) = await CreateWalkInAsync(
                serviceOnlyPatientCode,
                serviceCode,
                doctorCode: null,
                paymentMethod: "CASHIER");

            var doctorVisit = await Db.Visits.AsNoTracking().FirstAsync(v => v.Id == visitId!.Value);
            Assert.Equal(300_000m, doctorVisit.ConfirmedPriceAmount);
            Assert.Equal(MedFlow.Domain.Constants.ExaminationPriceSources.DoctorService, doctorVisit.ConfirmedPriceSource);
            Assert.StartsWith("DOC:", doctorVisit.ConfirmedPriceVersion);
            Assert.Equal(doctorId, doctorVisit.ConfirmedPriceDoctorId);

            var serviceVisit = await Db.Visits.AsNoTracking().FirstAsync(v => v.Id == serviceOnlyVisitId!.Value);
            Assert.Equal(250_000m, serviceVisit.ConfirmedPriceAmount);
            Assert.Equal(MedFlow.Domain.Constants.ExaminationPriceSources.ServiceDefault, serviceVisit.ConfirmedPriceSource);
            Assert.StartsWith("SVC:", serviceVisit.ConfirmedPriceVersion);
            Assert.Null(serviceVisit.ConfirmedPriceDoctorId);

            // Change both price lists after booking/walk-in creation.
            var newDoctorPrice = await SendAdminAsync(
                HttpMethod.Put,
                $"/api/v1/admin/examination-services/{serviceCode}/doctor-prices/{doctorCode}",
                new SetDoctorServicePriceRequest(PriceAmount: 500_000m, Reason: "Điều chỉnh giá bác sĩ sau khi tạo lượt"));
            Assert.Equal(HttpStatusCode.OK, newDoctorPrice.StatusCode);

            var newServicePrice = await SendAdminAsync(
                HttpMethod.Put,
                $"/api/v1/admin/examination-services/{serviceCode}/prices",
                new UpdateServicePriceAdminRequest(PriceAmount: 550_000m, Note: "Điều chỉnh giá dịch vụ sau khi tạo lượt"));
            Assert.Equal(HttpStatusCode.OK, newServicePrice.StatusCode);

            var unchangedVisit = await Db.Visits.AsNoTracking().FirstAsync(v => v.Id == visitId!.Value);
            Assert.Equal(300_000m, unchangedVisit.ConfirmedPriceAmount);

            var charge = await Db.VisitCharges.AsNoTracking()
                .SingleAsync(c => c.VisitId == visitId!.Value && c.ChargeType == "EXAMINATION");
            Assert.Equal(300_000m, charge.UnitPrice);
            Assert.Equal(MedFlow.Domain.Constants.ExaminationPriceSources.DoctorService, charge.PriceSource);
            Assert.StartsWith("DOC:", charge.PriceVersion);

            var payment = await Db.Payments.AsNoTracking()
                .FirstAsync(p => p.VisitId == visitId!.Value && p.Status == "PENDING");
            Assert.Equal(300_000m, payment.Amount);

            // Charges API (post-booking) reads the snapshot, not the new price list.
            using var chargesReq = new HttpRequestMessage(
                HttpMethod.Get,
                $"/api/v1/reception/visits/{visitId!.Value}/charges");
            chargesReq.Headers.Authorization = new AuthenticationHeaderValue(
                "Bearer",
                Token(5, "reception01@medflow.test", "RECEPTION"));
            var chargesRes = await Client.SendAsync(chargesReq);
            Assert.Equal(HttpStatusCode.OK, chargesRes.StatusCode);
            var charges = await chargesRes.Content.ReadFromJsonAsync<VisitChargesResponseDto>();
            Assert.NotNull(charges);
            var examLine = Assert.Single(charges!.Charges.Where(l => l.ChargeType == "EXAMINATION"));
            Assert.Equal(300_000m, examLine.UnitPrice);

            // HOSPITAL reassignment to a cheaper doctor reduces the unpaid charge.
            var cheaper = await AssignDoctorAsync(visitId!.Value, cheaperDoctorId!.Value, "HOSPITAL");
            Assert.Equal(HttpStatusCode.OK, cheaper.StatusCode);
            Assert.Equal(250_000m, (await Db.Visits.AsNoTracking().FirstAsync(v => v.Id == visitId!.Value)).ConfirmedPriceAmount);
            Assert.Equal(250_000m, (await Db.VisitCharges.AsNoTracking()
                .SingleAsync(c => c.VisitId == visitId!.Value && c.ChargeType == "EXAMINATION")).UnitPrice);

            // HOSPITAL reassignment to a more expensive doctor never charges more.
            var expensiveHospital = await AssignDoctorAsync(visitId!.Value, expensiveDoctorId!.Value, "HOSPITAL");
            Assert.Equal(HttpStatusCode.OK, expensiveHospital.StatusCode);
            Assert.Equal(250_000m, (await Db.Visits.AsNoTracking().FirstAsync(v => v.Id == visitId!.Value)).ConfirmedPriceAmount);

            // HOSPITAL move back to the original doctor (300k) must also keep the reduced 250k.
            var originalHospital = await AssignDoctorAsync(visitId!.Value, doctorId!.Value, "HOSPITAL");
            Assert.Equal(HttpStatusCode.OK, originalHospital.StatusCode);
            Assert.Equal(250_000m, (await Db.Visits.AsNoTracking().FirstAsync(v => v.Id == visitId!.Value)).ConfirmedPriceAmount);

            // PATIENT explicitly requests the expensive doctor: new price confirmed (unpaid).
            var expensivePatient = await AssignDoctorAsync(visitId!.Value, expensiveDoctorId!.Value, "PATIENT");
            Assert.Equal(HttpStatusCode.OK, expensivePatient.StatusCode);
            var expensivePatientDto = await expensivePatient.Content.ReadFromJsonAsync<AssignDoctorToVisitResponseDto>();
            Assert.NotNull(expensivePatientDto);
            Assert.Equal(550_000m, expensivePatientDto!.ConfirmedPriceAmount);
            Assert.Equal(MedFlow.Domain.Constants.ExaminationPriceSources.DoctorService, expensivePatientDto.PriceSource);
            Assert.Equal(550_000m, (await Db.Visits.AsNoTracking().FirstAsync(v => v.Id == visitId!.Value)).ConfirmedPriceAmount);
            Assert.False(await Db.Payments.AsNoTracking()
                .AnyAsync(p => p.VisitId == visitId!.Value && p.Status == "PENDING"));
            Assert.True(await Db.Payments.AsNoTracking()
                .AnyAsync(p => p.VisitId == visitId!.Value && p.Status == "CANCELLED"));

            // Once paid, a cheaper reassignment would require a refund -> clearly blocked.
            await MarkVisitPaidAsync(visitId!.Value, 550_000m);
            var refundBlocked = await AssignDoctorAsync(visitId!.Value, cheaperDoctorId!.Value, "PATIENT");
            Assert.Equal(HttpStatusCode.Conflict, refundBlocked.StatusCode);
            var refundProblem = await refundBlocked.Content.ReadFromJsonAsync<Microsoft.AspNetCore.Mvc.ProblemDetails>();
            Assert.NotNull(refundProblem);
            Assert.Contains("hoàn tiền", refundProblem!.Detail ?? string.Empty, StringComparison.OrdinalIgnoreCase);
        }
        finally
        {
            await CleanupVisitAsync(visitId);
            await CleanupVisitAsync(serviceOnlyVisitId);
            await CleanupPatientAsync(patientId);
            await CleanupPatientAsync(serviceOnlyPatientId);
            await CleanupPricingCatalogAsync(null, cheaperDoctorId, cheaperStaffId);
            await CleanupPricingCatalogAsync(null, expensiveDoctorId, expensiveStaffId);
            await CleanupPricingCatalogAsync(serviceId, doctorId, staffId);
        }
    }

    private async Task<(long ServiceId, long StaffId, long DoctorId)> CreateServiceAndDoctorAsync(
        string serviceCode,
        string doctorCode,
        decimal initialServicePrice)
    {
        using var scope = Factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<IApplicationDbContext>();

        var service = new Service
        {
            HospitalId = HospitalId,
            DepartmentId = DepartmentId,
            SpecialtyId = SpecialtyId,
            ServiceCode = serviceCode,
            Name = $"Khám kiểm thử B3 {serviceCode}",
            ServiceType = "EXAMINATION",
            AllowsOnlineBooking = false,
            IsActive = true,
        };
        db.Services.Add(service);
        await db.SaveChangesAsync();

        db.ServicePrices.Add(new ServicePrice
        {
            ServiceId = service.Id,
            PriceAmount = initialServicePrice,
            EffectiveFrom = DateTime.SpecifyKind(new DateTime(2026, 1, 1), DateTimeKind.Unspecified),
            EffectiveTo = null,
        });
        await db.SaveChangesAsync();

        var staff = new Staff
        {
            HospitalId = HospitalId,
            DepartmentId = DepartmentId,
            StaffCode = $"STF-{Guid.NewGuid():N}"[..20].ToUpperInvariant(),
            FullName = $"Bác sĩ kiểm thử {doctorCode}",
            Status = "ACTIVE",
        };
        db.Staff.Add(staff);
        await db.SaveChangesAsync();

        var doctor = new Doctor
        {
            StaffId = staff.Id,
            HospitalId = HospitalId,
            DoctorCode = doctorCode,
            SpecialtyId = SpecialtyId,
            ProfessionalTitle = "ThS.BS",
            IsActive = true,
        };
        db.Doctors.Add(doctor);
        await db.SaveChangesAsync();

        db.DoctorServiceAuthorizations.Add(new DoctorServiceAuthorization
        {
            DoctorId = doctor.Id,
            ServiceId = service.Id,
            IsActive = true,
        });
        await db.SaveChangesAsync();

        return (service.Id, staff.Id, doctor.Id);
    }

    private async Task<(long PatientId, long VisitId)> CreateWalkInAsync(
        string patientCode,
        string serviceCode,
        string? doctorCode,
        string paymentMethod)
    {
        using var scope = Factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<IApplicationDbContext>();

        var patient = new Patient
        {
            PatientCode = patientCode,
            FullName = $"Bệnh nhân B3 {patientCode}",
            DateOfBirth = new DateOnly(1980, 1, 1),
            Gender = "MALE",
            Phone = "0938" + Random.Shared.Next(100000, 999999),
            Status = "ACTIVE",
        };
        db.Patients.Add(patient);
        await db.SaveChangesAsync();

        var payload = new CreateWalkInVisitRequest(
            PatientCode: patientCode,
            DepartmentId: DepartmentId.ToString(),
            ServiceCode: serviceCode,
            DoctorCode: doctorCode,
            ReasonForVisit: "Đau thượng vị sau ăn kiểm thử B3.",
            PaymentMethod: paymentMethod,
            IsIdentityVerified: true);

        using var request = new HttpRequestMessage(HttpMethod.Post, "/api/v1/reception/visits/walk-in");
        request.Headers.Authorization = new AuthenticationHeaderValue(
            "Bearer",
            Token(5, "reception01@medflow.test", "RECEPTION"));
        request.Content = JsonContent.Create(payload);

        var response = await Client.SendAsync(request);
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var created = await response.Content.ReadFromJsonAsync<CreateWalkInVisitResponseDto>();
        Assert.NotNull(created);
        return (patient.Id, created!.VisitId);
    }

    private async Task<(long DoctorId, long StaffId)> CreateDoctorAsync(
        long serviceId,
        string doctorCode,
        decimal price)
    {
        using var scope = Factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<IApplicationDbContext>();

        var staff = new Staff
        {
            HospitalId = HospitalId,
            DepartmentId = DepartmentId,
            StaffCode = $"STF-{Guid.NewGuid():N}"[..20].ToUpperInvariant(),
            FullName = $"Bác sĩ kiểm thử {doctorCode}",
            Status = "ACTIVE",
        };
        db.Staff.Add(staff);
        await db.SaveChangesAsync();

        var doctor = new Doctor
        {
            StaffId = staff.Id,
            HospitalId = HospitalId,
            DoctorCode = doctorCode,
            SpecialtyId = SpecialtyId,
            ProfessionalTitle = "BS.CKI",
            IsActive = true,
        };
        db.Doctors.Add(doctor);
        await db.SaveChangesAsync();

        db.DoctorServiceAuthorizations.Add(new DoctorServiceAuthorization
        {
            DoctorId = doctor.Id,
            ServiceId = serviceId,
            IsActive = true,
        });
        db.DoctorServicePrices.Add(new DoctorServicePrice
        {
            DoctorId = doctor.Id,
            ServiceId = serviceId,
            PriceAmount = price,
            EffectiveFrom = DateTime.SpecifyKind(new DateTime(2026, 1, 1), DateTimeKind.Unspecified),
            EffectiveTo = null,
            Reason = "Giá bác sĩ kiểm thử đổi bác sĩ B3",
            CreatedAt = DateTime.SpecifyKind(new DateTime(2026, 1, 1), DateTimeKind.Unspecified),
        });
        await db.SaveChangesAsync();

        return (doctor.Id, staff.Id);
    }

    private async Task<HttpResponseMessage> AssignDoctorAsync(long visitId, long doctorId, string changeSource)
    {
        using var request = new HttpRequestMessage(
            HttpMethod.Put,
            $"/api/v1/reception/visits/{visitId}/doctor");
        request.Headers.Authorization = new AuthenticationHeaderValue(
            "Bearer",
            Token(5, "reception01@medflow.test", "RECEPTION"));
        request.Content = JsonContent.Create(new AssignDoctorToVisitRequest(
            DoctorId: doctorId,
            Reason: "Đổi bác sĩ kiểm thử B3",
            ChangeSource: changeSource));
        return await Client.SendAsync(request);
    }

    private async Task MarkVisitPaidAsync(long visitId, decimal amount)
    {
        using var scope = Factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<IApplicationDbContext>();

        var charge = await db.VisitCharges
            .Where(c => c.VisitId == visitId && c.ChargeType == "EXAMINATION" && c.Status == "ACTIVE")
            .OrderByDescending(c => c.Id)
            .FirstAsync();

        var paidAt = DateTime.SpecifyKind(new DateTime(2026, 12, 2, 9, 30, 0), DateTimeKind.Unspecified);
        var payment = Payment.CreateForCharge(visitId, charge.Id, amount, paidAt, "PAID");
        payment.PaidAt = paidAt;
        db.Payments.Add(payment);
        await db.SaveChangesAsync();

        db.PaymentAllocations.Add(PaymentAllocation.Create(
            payment.Id,
            charge.Id,
            visitId,
            amount,
            "PAID",
            paidAt));
        await db.SaveChangesAsync();
    }

    private async Task CleanupVisitAsync(long? visitId)
    {
        if (!visitId.HasValue)
        {
            return;
        }

        using var scope = Factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<IApplicationDbContext>();

        var allocations = await db.PaymentAllocations
            .Where(a => a.VisitId == visitId.Value)
            .ToListAsync();
        if (allocations.Count > 0)
        {
            db.PaymentAllocations.RemoveRange(allocations);
        }

        var payments = await db.Payments.Where(p => p.VisitId == visitId.Value).ToListAsync();
        if (payments.Count > 0)
        {
            db.Payments.RemoveRange(payments);
        }

        var charges = await db.VisitCharges.Where(c => c.VisitId == visitId.Value).ToListAsync();
        if (charges.Count > 0)
        {
            db.VisitCharges.RemoveRange(charges);
        }

        var queues = await db.QueueEntries.Where(q => q.VisitId == visitId.Value).ToListAsync();
        if (queues.Count > 0)
        {
            var queueIds = queues.Select(q => q.Id).ToList();
            await db.PaymentEnrollmentIntents
                .Where(i => i.QueueEntryId.HasValue && queueIds.Contains(i.QueueEntryId.Value))
                .ExecuteDeleteAsync();
            await db.ClinicalSessionRecoveryRequests
                .Where(r => queueIds.Contains(r.QueueEntryId))
                .ExecuteDeleteAsync();
            db.QueueEntries.RemoveRange(queues);
        }

        var visit = await db.Visits.FirstOrDefaultAsync(v => v.Id == visitId.Value);
        if (visit is not null)
        {
            db.Visits.Remove(visit);
        }

        var audits = await db.AuditLogs
            .Where(a => a.EntityId == visitId.Value.ToString())
            .ToListAsync();
        if (audits.Count > 0)
        {
            db.AuditLogs.RemoveRange(audits);
        }

        await db.SaveChangesAsync();
    }

    private async Task CleanupPatientAsync(long? patientId)
    {
        if (!patientId.HasValue)
        {
            return;
        }

        using var scope = Factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<IApplicationDbContext>();
        var patient = await db.Patients.FirstOrDefaultAsync(p => p.Id == patientId.Value);
        if (patient is not null)
        {
            db.Patients.Remove(patient);
            await db.SaveChangesAsync();
        }
    }

    private async Task CleanupPricingCatalogAsync(long? serviceId, long? doctorId, long? staffId)
    {
        using var scope = Factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<IApplicationDbContext>();

        if (serviceId.HasValue)
        {
            var ranges = await db.ExaminationPriceRanges.Where(r => r.ServiceId == serviceId.Value).ToListAsync();
            if (ranges.Count > 0)
            {
                db.ExaminationPriceRanges.RemoveRange(ranges);
            }

            var doctorPrices = await db.DoctorServicePrices.Where(p => p.ServiceId == serviceId.Value).ToListAsync();
            if (doctorPrices.Count > 0)
            {
                db.DoctorServicePrices.RemoveRange(doctorPrices);
            }

            var servicePrices = await db.ServicePrices.Where(p => p.ServiceId == serviceId.Value).ToListAsync();
            if (servicePrices.Count > 0)
            {
                db.ServicePrices.RemoveRange(servicePrices);
            }
        }

        if (doctorId.HasValue)
        {
            var audits = await db.AuditLogs
                .Where(a => a.EntityId == doctorId.Value.ToString())
                .ToListAsync();
            if (audits.Count > 0)
            {
                db.AuditLogs.RemoveRange(audits);
            }

            var doctorPricesByDoctor = await db.DoctorServicePrices
                .Where(p => p.DoctorId == doctorId.Value)
                .ToListAsync();
            if (doctorPricesByDoctor.Count > 0)
            {
                db.DoctorServicePrices.RemoveRange(doctorPricesByDoctor);
            }

            var auths = await db.DoctorServiceAuthorizations
                .Where(a => a.DoctorId == doctorId.Value)
                .ToListAsync();
            if (auths.Count > 0)
            {
                db.DoctorServiceAuthorizations.RemoveRange(auths);
            }
        }

        if (serviceId.HasValue)
        {
            var audits = await db.AuditLogs
                .Where(a => a.EntityId == serviceId.Value.ToString())
                .ToListAsync();
            if (audits.Count > 0)
            {
                db.AuditLogs.RemoveRange(audits);
            }

            // Remove every remaining authorization for the disposable service.
            var serviceAuths = await db.DoctorServiceAuthorizations
                .Where(a => a.ServiceId == serviceId.Value)
                .ToListAsync();
            if (serviceAuths.Count > 0)
            {
                db.DoctorServiceAuthorizations.RemoveRange(serviceAuths);
            }
        }

        await db.SaveChangesAsync();

        if (doctorId.HasValue)
        {
            var doctor = await db.Doctors.FirstOrDefaultAsync(d => d.Id == doctorId.Value);
            if (doctor is not null)
            {
                db.Doctors.Remove(doctor);
                await db.SaveChangesAsync();
            }
        }

        if (staffId.HasValue)
        {
            var staff = await db.Staff.FirstOrDefaultAsync(s => s.Id == staffId.Value);
            if (staff is not null)
            {
                db.Staff.Remove(staff);
                await db.SaveChangesAsync();
            }
        }

        if (serviceId.HasValue)
        {
            var service = await db.Services.FirstOrDefaultAsync(s => s.Id == serviceId.Value);
            if (service is not null)
            {
                db.Services.Remove(service);
                await db.SaveChangesAsync();
            }
        }
    }
}
