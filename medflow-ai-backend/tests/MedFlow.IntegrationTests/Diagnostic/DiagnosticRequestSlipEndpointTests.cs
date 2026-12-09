using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Diagnostic;
using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Payments;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Enums;
using MedFlow.IntegrationTests.Auth;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace MedFlow.IntegrationTests.Diagnostic;

[CollectionDefinition("DiagnosticRequestSlipSerial", DisableParallelization = true)]
public sealed class DiagnosticRequestSlipSerialCollection
{
}

/// <summary>
/// Phiếu chỉ định CLS cho bác sĩ in: dữ liệu dịch vụ/phòng/số tiền, trạng thái thanh toán,
/// QR đang chờ, và ma trận phân quyền (bác sĩ phụ trách / lễ tân / QLBV cùng cơ sở).
/// </summary>
[Collection("DiagnosticRequestSlipSerial")]
public sealed class DiagnosticRequestSlipEndpointTests : AuthTestBase
{
    private readonly TestWebAppFactory _factory;

    public DiagnosticRequestSlipEndpointTests(TestWebAppFactory factory)
        : base(factory)
    {
        _factory = factory;
    }

    [Fact]
    public async Task GetSlip_DoctorOfVisit_WithPendingVietQr_ReturnsServicesPaymentAndQr()
    {
        var seed = await SeedSlipVisitAsync(withPendingQr: true);
        try
        {
            var tokens = await LoginAsync("doctor01@medflow.test", "Demo@12345");

            var response = await GetAsync($"/api/v1/visits/{seed.VisitCode}/diagnostic-request-slip", tokens.AccessToken);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var slip = await response.Content.ReadFromJsonAsync<DiagnosticRequestSlipDto>();
            Assert.NotNull(slip);

            Assert.Equal(seed.VisitCode, slip.VisitCode);
            Assert.Equal("Bệnh nhân JNY", slip.PatientName);
            Assert.Contains("BS", slip.AssignedDoctorDisplay);

            var item = Assert.Single(slip.Orders);
            Assert.Equal("Công thức máu", item.ServiceName);
            Assert.Equal("RM-005", item.RoomCode);
            Assert.Equal("Phòng Cận lâm sàng 205", item.RoomName);
            Assert.Equal("Tầng 2, Khu Demo", item.RoomLocation);
            Assert.Equal(180_000m, item.Amount);
            Assert.Equal(VisitJourneyDiagnosticPaymentStatuses.PaymentPending, item.PaymentStatus);
            Assert.True(item.HasQr);
            Assert.Equal(seed.PaymentCode, item.PaymentCode);

            Assert.Equal(180_000m, slip.Payment.TotalAmount);
            Assert.Equal(0m, slip.Payment.PaidAmount);
            Assert.Equal(180_000m, slip.Payment.AmountDue);
            Assert.Equal(VisitJourneyDiagnosticPaymentStatuses.PaymentPending, slip.Payment.Status);
            Assert.Equal(seed.PaymentCode, slip.Payment.PaymentCode);
            Assert.Equal(seed.PaymentCode, slip.Payment.TransferContent);
            Assert.StartsWith("000201", slip.Payment.QrPayload);
            Assert.Equal("970422", slip.Payment.BankBin);
            Assert.Equal("0123456789", slip.Payment.AccountNumber);
        }
        finally
        {
            await CleanupAsync(seed);
        }
    }

    [Fact]
    public async Task GetSlip_NoPendingQr_ReturnsUnpaidWithoutBrokenQr()
    {
        var seed = await SeedSlipVisitAsync(withPendingQr: false);
        try
        {
            var tokens = await LoginAsync("doctor01@medflow.test", "Demo@12345");
            var response = await GetAsync($"/api/v1/visits/{seed.VisitId}/diagnostic-request-slip", tokens.AccessToken);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var slip = await response.Content.ReadFromJsonAsync<DiagnosticRequestSlipDto>();
            Assert.NotNull(slip);

            Assert.Equal(VisitJourneyDiagnosticPaymentStatuses.Unpaid, slip!.Payment.Status);
            Assert.Null(slip.Payment.QrPayload);
            Assert.Null(slip.Payment.PaymentCode);
            Assert.False(slip.Orders[0].HasQr);
        }
        finally
        {
            await CleanupAsync(seed);
        }
    }

    [Fact]
    public async Task GetSlip_ReceptionAndHospitalAdminSameHospital_Allowed_OtherRolesForbidden()
    {
        var seed = await SeedSlipVisitAsync(withPendingQr: false);
        try
        {
            var reception = await LoginAsync("reception01@medflow.test", "Demo@12345");
            var admin = await LoginAsync("hospital_admin01@medflow.test", "Demo@12345");
            var unassignedDoctor = await LoginAsync("doctor02@medflow.test", "Demo@12345");
            var patient = await LoginAsync("patient01@medflow.test", "Demo@12345");
            var diagnosticStaff = await LoginAsync("diagnostic_staff01@medflow.test", "Demo@12345");

            var url = $"/api/v1/visits/{seed.VisitCode}/diagnostic-request-slip";
            Assert.Equal(HttpStatusCode.OK, (await GetAsync(url, reception.AccessToken)).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await GetAsync(url, admin.AccessToken)).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await GetAsync(url, unassignedDoctor.AccessToken)).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await GetAsync(url, patient.AccessToken)).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await GetAsync(url, diagnosticStaff.AccessToken)).StatusCode);
        }
        finally
        {
            await CleanupAsync(seed);
        }
    }

    [Fact]
    public async Task GetSlip_HospitalAdminFromOtherHospital_Forbidden()
    {
        // Cô lập hoàn toàn: tự tạo 2 bệnh viện + doctor/service/room/service-point riêng theo suffix,
        // không phụ thuộc seed chung (DB medflow_test không có sẵn hospital id 2, và dữ liệu seed
        // cùng bệnh viện hay bị test khác ghi đè khi chạy full suite).
        var seed = await SeedCrossHospitalSlipFixtureAsync();
        try
        {
            var token = GenerateToken(seed.OtherAdminUserId, seed.OtherAdminEmail, RoleNames.HospitalAdmin);
            var response = await GetAsync(
                $"/api/v1/visits/{seed.VisitCode}/diagnostic-request-slip",
                token);
            Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
        }
        finally
        {
            await CleanupCrossHospitalSlipFixtureAsync(seed);
        }
    }

    private async Task<CrossHospitalSlipFixture> SeedCrossHospitalSlipFixtureAsync()
    {
        var suffix = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var nowLocal = HospitalClock.GetNow(TimeProvider.System);

        var hospitalA = new Hospital
        {
            HospitalCode = $"XHA{suffix}",
            Name = $"Bệnh viện slip A {suffix}",
            IsActive = true,
        };
        var hospitalB = new Hospital
        {
            HospitalCode = $"XHB{suffix}",
            Name = $"Bệnh viện slip B {suffix}",
            IsActive = true,
        };
        Db.Hospitals.AddRange(hospitalA, hospitalB);
        await Db.SaveChangesAsync();

        var department = new Department
        {
            HospitalId = hospitalA.Id,
            DepartmentCode = $"XD{suffix}",
            Name = $"Khoa CLS slip {suffix}",
            IsActive = true,
        };
        Db.Departments.Add(department);
        await Db.SaveChangesAsync();

        var service = new Service
        {
            HospitalId = hospitalA.Id,
            DepartmentId = department.Id,
            ServiceCode = $"XS{suffix}",
            Name = $"Xét nghiệm slip {suffix}",
            ServiceType = "DIAGNOSTIC",
            IsActive = true,
        };
        Db.Services.Add(service);
        await Db.SaveChangesAsync();

        var room = new HospitalRoom
        {
            HospitalId = hospitalA.Id,
            DepartmentId = department.Id,
            RoomCode = $"XR{suffix}",
            Name = $"Phòng CLS slip {suffix}",
            RoomType = "DIAGNOSTIC",
            Capacity = 2,
            Status = "ACTIVE",
        };
        Db.HospitalRooms.Add(room);
        await Db.SaveChangesAsync();

        var point = new QueueServicePoint
        {
            HospitalId = hospitalA.Id,
            RoomId = room.Id,
            ServiceId = service.Id,
            PointType = "DIAGNOSTIC",
            Name = $"Điểm CLS slip {suffix}",
            IsActive = true,
        };
        Db.QueueServicePoints.Add(point);
        await Db.SaveChangesAsync();

        var doctorUser = new User
        {
            Email = $"xslip-doc-{suffix}@medflow.test",
            AccountStatus = AccountStatus.ACTIVE,
        };
        Db.Users.Add(doctorUser);
        await Db.SaveChangesAsync();

        var doctorStaff = new Staff
        {
            UserId = doctorUser.Id,
            HospitalId = hospitalA.Id,
            DepartmentId = department.Id,
            StaffCode = $"XDS{suffix}",
            FullName = $"BS slip {suffix}",
            Status = "ACTIVE",
        };
        Db.Staff.Add(doctorStaff);
        await Db.SaveChangesAsync();

        var doctor = new Doctor
        {
            StaffId = doctorStaff.Id,
            HospitalId = hospitalA.Id,
            DoctorCode = $"XDR{suffix}",
            IsActive = true,
        };
        Db.Doctors.Add(doctor);
        await Db.SaveChangesAsync();

        var patient = new Patient
        {
            PatientCode = $"XPS{suffix}",
            FullName = $"Bệnh nhân slip {suffix}",
            DateOfBirth = new DateOnly(1988, 7, 9),
            Gender = "MALE",
            Status = "ACTIVE",
        };
        Db.Patients.Add(patient);
        await Db.SaveChangesAsync();

        var visit = new Visit
        {
            VisitCode = $"VIS-XSLIP-{suffix}",
            PatientId = patient.Id,
            AssignedDoctorId = doctor.Id,
            ExaminationRoomId = room.Id,
            Status = "AWAITING_DIAGNOSTIC",
            CheckedInAt = nowLocal.AddHours(-2),
            AdministrativeStatus = "PENDING",
        };
        Db.Visits.Add(visit);
        await Db.SaveChangesAsync();

        var order = new DiagnosticOrder
        {
            VisitId = visit.Id,
            ServiceId = service.Id,
            OrderCode = $"XDO-{suffix}",
            OrderingDoctorId = doctor.Id,
            Status = "ORDERED",
            SelectionStatus = DiagnosticSelectionStatuses.Accepted,
            RequiredForConclusion = true,
            OrderedAt = nowLocal.AddHours(-1),
            AssignedServicePointId = point.Id,
            SequenceNo = 1,
        };
        Db.DiagnosticOrders.Add(order);
        await Db.SaveChangesAsync();

        var charge = new VisitCharge
        {
            VisitId = visit.Id,
            ServiceId = service.Id,
            DiagnosticOrderId = order.Id,
            ChargeType = VisitChargeTypes.Diagnostic,
            UnitPrice = 180_000m,
            PaymentRequirement = "REQUIRED",
            Status = VisitChargeStatuses.Active,
            CreatedAt = nowLocal.AddHours(-1),
        };
        Db.VisitCharges.Add(charge);
        await Db.SaveChangesAsync();

        var otherAdminUser = new User
        {
            Email = $"xslip-adm-{suffix}@medflow.test",
            AccountStatus = AccountStatus.ACTIVE,
        };
        Db.Users.Add(otherAdminUser);
        await Db.SaveChangesAsync();

        var otherAdminStaff = new Staff
        {
            UserId = otherAdminUser.Id,
            HospitalId = hospitalB.Id,
            StaffCode = $"XOA{suffix}",
            FullName = $"QLBV cơ sở khác {suffix}",
            Status = "ACTIVE",
        };
        Db.Staff.Add(otherAdminStaff);
        await Db.SaveChangesAsync();

        var hospitalAdminRoleId = await Db.Roles.AsNoTracking()
            .Where(r => r.Code == RoleNames.HospitalAdmin)
            .Select(r => r.Id)
            .FirstAsync();
        Db.UserRoles.Add(new UserRole { UserId = otherAdminUser.Id, RoleId = hospitalAdminRoleId });
        await Db.SaveChangesAsync();

        return new CrossHospitalSlipFixture(
            HospitalAId: hospitalA.Id,
            HospitalBId: hospitalB.Id,
            DepartmentId: department.Id,
            ServiceId: service.Id,
            RoomId: room.Id,
            ServicePointId: point.Id,
            DoctorUserId: doctorUser.Id,
            DoctorStaffId: doctorStaff.Id,
            DoctorId: doctor.Id,
            PatientId: patient.Id,
            VisitId: visit.Id,
            VisitCode: visit.VisitCode!,
            OrderId: order.Id,
            ChargeId: charge.Id,
            OtherAdminUserId: otherAdminUser.Id,
            OtherAdminStaffId: otherAdminStaff.Id,
            OtherAdminEmail: otherAdminUser.Email,
            HospitalAdminRoleId: hospitalAdminRoleId);
    }

    private async Task CleanupCrossHospitalSlipFixtureAsync(CrossHospitalSlipFixture seed)
    {
        Db.ChangeTracker.Clear();
        await Db.VisitCharges.Where(c => c.Id == seed.ChargeId).ExecuteDeleteAsync();
        await Db.DiagnosticOrders.Where(o => o.Id == seed.OrderId).ExecuteDeleteAsync();
        await Db.Visits.Where(v => v.Id == seed.VisitId).ExecuteDeleteAsync();
        await Db.UserRoles.Where(r => r.UserId == seed.OtherAdminUserId && r.RoleId == seed.HospitalAdminRoleId).ExecuteDeleteAsync();
        await Db.Doctors.Where(d => d.Id == seed.DoctorId).ExecuteDeleteAsync();
        await Db.Staff.Where(s => s.Id == seed.OtherAdminStaffId || s.Id == seed.DoctorStaffId).ExecuteDeleteAsync();
        await Db.Users.Where(u => u.Id == seed.OtherAdminUserId || u.Id == seed.DoctorUserId).ExecuteDeleteAsync();
        await Db.Patients.Where(p => p.Id == seed.PatientId).ExecuteDeleteAsync();
        await Db.QueueServicePoints.Where(p => p.Id == seed.ServicePointId).ExecuteDeleteAsync();
        await Db.HospitalRooms.Where(r => r.Id == seed.RoomId).ExecuteDeleteAsync();
        await Db.Services.Where(s => s.Id == seed.ServiceId).ExecuteDeleteAsync();
        await Db.Departments.Where(d => d.Id == seed.DepartmentId).ExecuteDeleteAsync();
        await Db.Hospitals.Where(h => h.Id == seed.HospitalAId || h.Id == seed.HospitalBId).ExecuteDeleteAsync();
    }

    private sealed record CrossHospitalSlipFixture(
        long HospitalAId,
        long HospitalBId,
        long DepartmentId,
        long ServiceId,
        long RoomId,
        long ServicePointId,
        long DoctorUserId,
        long DoctorStaffId,
        long DoctorId,
        long PatientId,
        long VisitId,
        string VisitCode,
        long OrderId,
        long ChargeId,
        long OtherAdminUserId,
        long OtherAdminStaffId,
        string OtherAdminEmail,
        long HospitalAdminRoleId);

    private async Task<SeededSlipVisit> SeedSlipVisitAsync(bool withPendingQr)
    {
        var suffix = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var nowLocal = DateTime.SpecifyKind(DateTime.UtcNow.AddHours(7), DateTimeKind.Unspecified);

        var patient = new Patient
        {
            PatientCode = $"JNYP-{suffix}",
            FullName = "Bệnh nhân JNY",
            DateOfBirth = new DateOnly(1988, 7, 9),
            Gender = "MALE",
            Status = "ACTIVE",
        };
        Db.Patients.Add(patient);
        await Db.SaveChangesAsync();

        var doctor = await Db.Doctors.AsNoTracking()
            .FirstAsync(d => d.Staff!.UserId == 3);
        var service = await Db.Services.AsNoTracking().FirstAsync(s => s.ServiceCode == "DIA-CBC");
        var room005 = await Db.HospitalRooms.AsNoTracking().FirstAsync(r => r.RoomCode == "RM-005");
        var point = await Db.QueueServicePoints.AsNoTracking()
            .FirstAsync(p => p.RoomId == room005.Id);

        var visit = new Visit
        {
            VisitCode = $"VIS-JNY-SLIP-{suffix}",
            PatientId = patient.Id,
            AssignedDoctorId = doctor.Id,
            ExaminationRoomId = 1,
            Status = "AWAITING_DIAGNOSTIC",
            CheckedInAt = nowLocal.AddHours(-2),
            AdministrativeStatus = "PENDING",
        };
        Db.Visits.Add(visit);
        await Db.SaveChangesAsync();

        var order = new DiagnosticOrder
        {
            VisitId = visit.Id,
            ServiceId = service.Id,
            OrderCode = $"DO-JNY-{suffix}",
            OrderingDoctorId = doctor.Id,
            Status = "ORDERED",
            SelectionStatus = DiagnosticSelectionStatuses.Accepted,
            RequiredForConclusion = true,
            OrderedAt = nowLocal.AddHours(-1),
            AssignedServicePointId = point.Id,
            SequenceNo = 1,
        };
        Db.DiagnosticOrders.Add(order);
        await Db.SaveChangesAsync();

        var charge = new VisitCharge
        {
            VisitId = visit.Id,
            ServiceId = service.Id,
            DiagnosticOrderId = order.Id,
            ChargeType = VisitChargeTypes.Diagnostic,
            UnitPrice = 180_000m,
            PaymentRequirement = "REQUIRED",
            Status = VisitChargeStatuses.Active,
            CreatedAt = nowLocal.AddHours(-1),
        };
        Db.VisitCharges.Add(charge);
        await Db.SaveChangesAsync();

        long? paymentId = null;
        string? paymentCode = null;
        long? policyId = null;
        if (withPendingQr)
        {
            var policy = new HospitalPolicy
            {
                HospitalId = 1,
                PolicyType = "PAYMENT",
                PolicyKey = "vietqr_account",
                PolicyValue = """{"bin":"970422","accountNumber":"0123456789","accountName":"BENH VIEN DEMO"}""",
                PolicyVersion = 1,
            };
            Db.HospitalPolicies.Add(policy);
            await Db.SaveChangesAsync();
            policyId = policy.Id;

            paymentCode = $"MFT{suffix}";
            var payment = new Payment
            {
                PaymentCode = paymentCode,
                VisitId = visit.Id,
                VisitChargeId = charge.Id,
                PaymentScope = PaymentScopes.Charge,
                Amount = 180_000m,
                Status = PaymentStatuses.Pending,
                PaymentMethod = PaymentMethods.VietQr,
                CreatedAt = nowLocal.AddMinutes(-2),
            };
            Db.Payments.Add(payment);
            await Db.SaveChangesAsync();
            Db.PaymentAllocations.Add(PaymentAllocation.Create(
                payment.Id,
                charge.Id,
                visit.Id,
                180_000m,
                PaymentAllocationStatuses.Pending,
                nowLocal.AddMinutes(-2)));
            await Db.SaveChangesAsync();
            paymentId = payment.Id;
        }

        return new SeededSlipVisit(
            VisitId: visit.Id,
            VisitCode: visit.VisitCode!,
            PatientId: patient.Id,
            OrderId: order.Id,
            ChargeId: charge.Id,
            PaymentId: paymentId,
            PaymentCode: paymentCode,
            PolicyId: policyId);
    }

    private async Task<HttpResponseMessage> GetAsync(string url, string token)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, url);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return await Client.SendAsync(request);
    }

    private string GenerateToken(long userId, string email, params string[] roles)
    {
        using var scope = _factory.Services.CreateScope();
        var jwtService = scope.ServiceProvider.GetRequiredService<IJwtTokenService>();
        var user = new User { Id = userId, Email = email };
        return jwtService.GenerateAccessToken(user, roles).AccessToken;
    }

    private async Task CleanupAsync(SeededSlipVisit seed)
    {
        Db.ChangeTracker.Clear();
        await Db.PaymentAllocations.Where(a => a.VisitId == seed.VisitId).ExecuteDeleteAsync();
        await Db.Payments.Where(p => p.VisitId == seed.VisitId).ExecuteDeleteAsync();
        await Db.VisitCharges.Where(c => c.VisitId == seed.VisitId).ExecuteDeleteAsync();
        await Db.QueueEntries.Where(q => q.VisitId == seed.VisitId).ExecuteDeleteAsync();
        await Db.DiagnosticOrders.Where(o => o.VisitId == seed.VisitId).ExecuteDeleteAsync();
        await Db.Visits.Where(v => v.Id == seed.VisitId).ExecuteDeleteAsync();
        if (seed.PolicyId is long policyId)
            await Db.HospitalPolicies.Where(p => p.Id == policyId).ExecuteDeleteAsync();
        await Db.Patients.Where(p => p.Id == seed.PatientId).ExecuteDeleteAsync();
    }

    private sealed record SeededSlipVisit(
        long VisitId,
        string VisitCode,
        long PatientId,
        long OrderId,
        long ChargeId,
        long? PaymentId,
        string? PaymentCode,
        long? PolicyId);

}
