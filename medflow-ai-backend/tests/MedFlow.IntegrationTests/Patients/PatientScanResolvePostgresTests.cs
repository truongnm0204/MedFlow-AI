using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using MedFlow.Application.DTOs.Scan;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Scan;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Enums;
using MedFlow.Domain.Exceptions;
using MedFlow.Infrastructure.Persistence;
using MedFlow.IntegrationTests.Auth;
using MedFlow.IntegrationTests.Visits;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace MedFlow.IntegrationTests.Patients;

/// <summary>
/// PR-5: endpoint bệnh nhân tự quét phiếu. Real PostgreSQL (fresh DB, migrations 002..046) cho ownership
/// (chủ hồ sơ / người thân VERIFIED STAFF-OTP / từ chối 404), state mapping và audit;
/// HTTP-level cho 401/403/400/404/429 và contract JSON trên cùng DB.
/// </summary>
public sealed class PatientScanResolvePostgresTests : IClassFixture<ScanCodesFreshDatabaseFixture>, IDisposable
{
    private static readonly DateTime BaseLocalTime = new(2026, 12, 1, 9, 0, 0, DateTimeKind.Unspecified);
    private const string RoutePrefix = "/api/v1/patient/scan/";

    private readonly ScanCodesFreshDatabaseFixture _fixture;
    private readonly TestWebAppFactory _baseFactory;
    private readonly WebApplicationFactory<Program> _app;

    public PatientScanResolvePostgresTests(ScanCodesFreshDatabaseFixture fixture)
    {
        _fixture = fixture;
        _baseFactory = new TestWebAppFactory();
        _app = _baseFactory.WithWebHostBuilder(builder =>
        {
            // ConfigureAppConfiguration không đổi được DbContext đã đăng ký trong Program;
            // thay options của MedFlowDbContext để app test dùng đúng DB fresh của fixture.
            builder.ConfigureTestServices(services =>
            {
                services.RemoveAll<IDbContextOptionsConfiguration<MedFlowDbContext>>();
                services.RemoveAll<DbContextOptions<MedFlowDbContext>>();
                services.AddDbContext<MedFlowDbContext>(options => options.UseNpgsql(fixture.ConnectionString));
            });
        });
    }

    public void Dispose()
    {
        _app.Dispose();
        _baseFactory.Dispose();
    }

    // =========================================================================
    // Ownership — chủ hồ sơ / người thân VERIFIED
    // =========================================================================

    [Fact]
    public async Task SelfOwnedAllSlipTypes_ResolveWithPatientTargetAndViewOnly()
    {
        await using var db = CreateDbContext();
        var seed = await SeedAsync(db);
        var service = new PatientScanResolveService(db, new FixedTimeProvider(BaseLocalTime));

        var rs = await service.ResolveAsync(seed.SelfUserId, seed.SelfRsCode);
        Assert.Equal(ScanCodeTargetTypes.ReturnSchedule, rs.Type);
        Assert.Equal(ScanResolveStates.Active, rs.State);
        Assert.Equal(new[] { ScanResolveActions.View }, rs.AllowedActions);
        Assert.DoesNotContain(ScanResolveActions.Arrive, rs.AllowedActions);
        Assert.NotNull(rs.Target);
        Assert.Equal(seed.SelfPatientCode, rs.Target!.PatientCode);
        Assert.Equal(seed.SelfPatientName, rs.Target.PatientName);
        Assert.StartsWith("RTS-SELF-", rs.Target.ScheduleCode, StringComparison.Ordinal);
        Assert.Equal(seed.SelfVisitCode, rs.Target.VisitCode);
        Assert.Equal(seed.HospitalName, rs.Target.HospitalName);
        Assert.Equal(VisitReturnScheduleStatuses.Scheduled, rs.Target.Status);
        Assert.Equal("Đã lập phiếu hẹn", rs.Target.StatusLabel);

        var ap = await service.ResolveAsync(seed.SelfUserId, seed.SelfApCode);
        Assert.Equal(ScanCodeTargetTypes.Appointment, ap.Type);
        Assert.Equal(ScanResolveStates.Active, ap.State);
        Assert.Equal(new[] { ScanResolveActions.View }, ap.AllowedActions);
        Assert.NotNull(ap.Target);
        Assert.Equal(seed.SelfAppointmentCode, ap.Target!.AppointmentCode);
        Assert.Equal(seed.ServiceName, ap.Target.ServiceName);
        Assert.Equal(seed.RoomName, ap.Target.RoomName);
        Assert.Equal(seed.DepartmentName, ap.Target.DepartmentName);
        Assert.Equal(seed.HospitalName, ap.Target.HospitalName);
        Assert.Contains("BS.CKI", ap.Target.DoctorName, StringComparison.Ordinal);
        Assert.NotNull(ap.Target.ScheduledAt);
        Assert.NotNull(ap.Target.ScheduledTimeRange);
        Assert.Equal("BOOKED", ap.Target.Status);

        var vs = await service.ResolveAsync(seed.SelfUserId, seed.SelfVsCode);
        Assert.Equal(ScanCodeTargetTypes.Visit, vs.Type);
        Assert.Equal(ScanResolveStates.Active, vs.State);
        Assert.Equal(new[] { ScanResolveActions.View }, vs.AllowedActions);
        Assert.NotNull(vs.Target);
        Assert.Equal(seed.SelfVisitCode, vs.Target!.VisitCode);
        Assert.Equal(seed.RoomName, vs.Target.RoomName);
        Assert.Equal(seed.DepartmentName, vs.Target.DepartmentName);
        Assert.Equal(seed.HospitalName, vs.Target.HospitalName);
        Assert.Equal(VisitPresenceStates.Present, vs.Target.PresenceState);

        var doSlip = await service.ResolveAsync(seed.SelfUserId, seed.SelfDoCode);
        Assert.Equal(ScanCodeTargetTypes.DiagnosticOrder, doSlip.Type);
        Assert.Equal(ScanResolveStates.Active, doSlip.State);
        Assert.Equal(new[] { ScanResolveActions.View }, doSlip.AllowedActions);
        Assert.NotNull(doSlip.Target);
        Assert.Equal("CLS-SELF", doSlip.Target!.OrderCode);
        Assert.Equal(seed.DiagnosticServiceName, doSlip.Target.ServiceName);
        Assert.Equal(seed.ServicePointName, doSlip.Target.ServicePointName);
        Assert.Equal(seed.RoomName, doSlip.Target.RoomName);
        Assert.Equal(seed.DepartmentName, doSlip.Target.DepartmentName);
        Assert.Equal("C042", doSlip.Target.QueueTicketNo);

        // Không trả dữ liệu lâm sàng: shape chỉ có metadata phiếu.
        Assert.Null(rs.Target.OrderCode);
        Assert.Null(ap.Target.OrderCode);
        Assert.Null(vs.Target.OrderCode);
    }

    [Theory]
    [InlineData("STAFF")]
    [InlineData("OTP")]
    public async Task VerifiedFamilyLink_ResolvesRelativeSlip(string method)
    {
        await using var db = CreateDbContext();
        var seed = await SeedAsync(db);
        var service = new PatientScanResolveService(db, new FixedTimeProvider(BaseLocalTime));

        var response = await service.ResolveAsync(
            seed.SelfUserId,
            method == "STAFF" ? seed.RelativeStaffCode : seed.RelativeOtpCode);

        Assert.Equal(ScanResolveStates.Active, response.State);
        Assert.NotNull(response.Target);
        Assert.Equal(
            method == "STAFF" ? seed.RelativeStaffPatientCode : seed.RelativeOtpPatientCode,
            response.Target!.PatientCode);
        Assert.Equal(new[] { ScanResolveActions.View }, response.AllowedActions);
    }

    [Fact]
    public async Task UnverifiedOrRevokedOrExpiredLinks_AreNotFoundWithOwnershipAudit()
    {
        await using var db = CreateDbContext();
        var seed = await SeedAsync(db);
        var service = new PatientScanResolveService(db, new FixedTimeProvider(BaseLocalTime));

        foreach (var code in new[]
                 {
                     seed.PendingLinkCode,
                     seed.RevokedLinkCode,
                     seed.ExpiredLinkCode,
                     seed.LegacyLinkCode,
                 })
        {
            var exception = await Assert.ThrowsAsync<NotFoundException>(
                () => service.ResolveAsync(seed.SelfUserId, code));
            Assert.Equal(PatientScanResolveService.NotFoundMessage, exception.Message);
        }

        var audits = await db.AuditLogs.AsNoTracking()
            .Where(a => a.Action == ScanResolveService.ResolvedAction && a.ActorUserId == seed.SelfUserId)
            .ToListAsync();
        var denied = audits
            .Where(a => a.ChangeData!.Contains(PatientScanResolveService.OutcomeOwnershipDenied))
            .ToList();
        Assert.Equal(4, denied.Count);
        Assert.All(denied, audit =>
        {
            Assert.Null(audit.EntityId);
            Assert.Matches(@"RS-\*{6}[A-Z0-9]{4}", audit.ChangeData!);
        });
    }

    [Fact]
    public async Task UnrelatedPatientCode_IsNotFoundSameAsMissing_AndAuditDoesNotLeakTarget()
    {
        await using var db = CreateDbContext();
        var seed = await SeedAsync(db);
        var service = new PatientScanResolveService(db, new FixedTimeProvider(BaseLocalTime));
        var auditsBefore = await CountAuditsAsync(db, seed.SelfUserId);

        var unrelated = await Assert.ThrowsAsync<NotFoundException>(
            () => service.ResolveAsync(seed.SelfUserId, seed.UnrelatedCode));
        var missing = await Assert.ThrowsAsync<NotFoundException>(
            () => service.ResolveAsync(seed.SelfUserId, "RS-ZZZZZZZZZZ"));

        Assert.Equal(PatientScanResolveService.NotFoundMessage, unrelated.Message);
        Assert.Equal(unrelated.Message, missing.Message);

        var audits = await db.AuditLogs.AsNoTracking()
            .Where(a => a.Action == ScanResolveService.ResolvedAction && a.ActorUserId == seed.SelfUserId)
            .OrderBy(a => a.Id)
            .ToListAsync();
        Assert.Equal(auditsBefore + 2, audits.Count);
        Assert.Contains(
            audits,
            a => a.ChangeData!.Contains(PatientScanResolveService.OutcomeOwnershipDenied));
        Assert.Contains(
            audits,
            a => a.ChangeData!.Contains(PatientScanResolveService.OutcomeNotFound));
        var deniedAudit = audits.Single(a => a.ChangeData!.Contains(PatientScanResolveService.OutcomeOwnershipDenied));
        var missingAudit = audits.Single(a => a.ChangeData!.Contains(PatientScanResolveService.OutcomeNotFound));
        Assert.Equal(seed.HospitalId, deniedAudit.HospitalId);
        Assert.Null(missingAudit.HospitalId);
        Assert.All(audits, a =>
        {
            Assert.DoesNotContain(seed.UnrelatedCode, a.ChangeData);
            Assert.Null(a.EntityId);
        });
    }

    // =========================================================================
    // State mapping
    // =========================================================================

    [Fact]
    public async Task StateMapping_FromSourceRecords_ProcessedExpiredRevoked()
    {
        await using var db = CreateDbContext();
        var seed = await SeedAsync(db);
        var service = new PatientScanResolveService(db, new FixedTimeProvider(BaseLocalTime));

        var arrived = await service.ResolveAsync(seed.SelfUserId, seed.ArrivedRsCode);
        Assert.Equal(ScanResolveStates.Processed, arrived.State);
        Assert.Equal(ScanResolveService.ProcessedMessage, arrived.StateMessage);
        Assert.Equal(new[] { ScanResolveActions.View }, arrived.AllowedActions);

        var incomplete = await service.ResolveAsync(seed.SelfUserId, seed.IncompleteRsCode);
        Assert.Equal(ScanResolveStates.Expired, incomplete.State);
        Assert.Equal(ScanResolveService.ExpiredMessage, incomplete.StateMessage);

        var checkedInAp = await service.ResolveAsync(seed.SelfUserId, seed.CheckedInApCode);
        Assert.Equal(ScanResolveStates.Processed, checkedInAp.State);

        var completedVisit = await service.ResolveAsync(seed.SelfUserId, seed.CompletedVsCode);
        Assert.Equal(ScanResolveStates.Processed, completedVisit.State);

        var completedOrder = await service.ResolveAsync(seed.SelfUserId, seed.CompletedDoCode);
        Assert.Equal(ScanResolveStates.Processed, completedOrder.State);

        var revoked = await service.ResolveAsync(seed.SelfUserId, seed.RevokedRsCode);
        Assert.Equal(ScanResolveStates.Revoked, revoked.State);
        Assert.Null(revoked.Target);
        Assert.Empty(revoked.AllowedActions);
    }

    [Fact]
    public async Task RevokedCodeOfAnotherPatient_IsNotFoundNotRevoked()
    {
        await using var db = CreateDbContext();
        var seed = await SeedAsync(db);
        var service = new PatientScanResolveService(db, new FixedTimeProvider(BaseLocalTime));

        var exception = await Assert.ThrowsAsync<NotFoundException>(
            () => service.ResolveAsync(seed.SelfUserId, seed.UnrelatedRevokedCode));

        Assert.Equal(PatientScanResolveService.NotFoundMessage, exception.Message);
    }

    [Fact]
    public async Task InvalidFormat_IsValidationError_AndNotAudited()
    {
        await using var db = CreateDbContext();
        var seed = await SeedAsync(db);
        var service = new PatientScanResolveService(db, new FixedTimeProvider(BaseLocalTime));
        var auditsBefore = await CountAuditsAsync(db, seed.SelfUserId);

        await Assert.ThrowsAsync<ValidationException>(() => service.ResolveAsync(seed.SelfUserId, "RS-ABC"));
        await Assert.ThrowsAsync<ValidationException>(
            () => service.ResolveAsync(seed.SelfUserId, "https://medflow.test/s/RS-23456789BC"));

        Assert.Equal(auditsBefore, await CountAuditsAsync(db, seed.SelfUserId));
    }

    [Fact]
    public async Task EveryScan_WritesExactlyOneAudit_WithPatientActorAndNoResultPayload()
    {
        await using var db = CreateDbContext();
        var seed = await SeedAsync(db);
        var service = new PatientScanResolveService(db, new FixedTimeProvider(BaseLocalTime));
        var before = await db.AuditLogs.AsNoTracking()
            .CountAsync(a => a.Action == ScanResolveService.ResolvedAction && a.ActorUserId == seed.SelfUserId);

        await service.ResolveAsync(seed.SelfUserId, seed.SelfRsCode, "127.0.0.1");
        await Assert.ThrowsAsync<NotFoundException>(
            () => service.ResolveAsync(seed.SelfUserId, seed.UnrelatedCode, "127.0.0.1"));

        var audits = await db.AuditLogs.AsNoTracking()
            .Where(a => a.Action == ScanResolveService.ResolvedAction && a.ActorUserId == seed.SelfUserId)
            .OrderBy(a => a.Id)
            .ToListAsync();
        Assert.Equal(before + 2, audits.Count);
        var okAudit = audits[^2];
        Assert.Equal(seed.HospitalId, okAudit.HospitalId);
        Assert.NotNull(okAudit.EntityId);
        Assert.Contains("\"outcome\": \"OK\"", okAudit.ChangeData);
        Assert.DoesNotContain("RESULT", okAudit.ChangeData, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("DIAGNOSIS", okAudit.ChangeData, StringComparison.OrdinalIgnoreCase);
    }

    // =========================================================================
    // HTTP contract
    // =========================================================================

    [Fact]
    public async Task Http_NoToken_Returns401()
    {
        using var client = _app.CreateClient();

        var response = await client.GetAsync($"{RoutePrefix}RS-23456789BC");

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Theory]
    [InlineData(RoleNames.Reception)]
    [InlineData(RoleNames.Doctor)]
    [InlineData(RoleNames.DiagnosticStaff)]
    [InlineData(RoleNames.HospitalAdmin)]
    [InlineData(RoleNames.PharmacyStaff)]
    public async Task Http_NonPatientRole_Returns403(string role)
    {
        using var client = _app.CreateClient();
        var token = MintToken(70_001, role);

        var response = await client.SendAsync(AuthedGet($"{RoutePrefix}RS-23456789BC", token));

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Theory]
    [InlineData("RS-ABC")]
    [InlineData("ZZ-23456789BC")]
    public async Task Http_MalformedCode_Returns400(string code)
    {
        using var client = _app.CreateClient();
        var token = MintToken(70_002, RoleNames.Patient);

        var response = await client.SendAsync(AuthedGet($"{RoutePrefix}{code}", token));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        var problem = await response.Content.ReadFromJsonAsync<ProblemDetails>();
        Assert.NotNull(problem);
        Assert.Equal(400, problem.Status);
    }

    [Fact]
    public async Task Http_PatientWithoutProfile_Returns404()
    {
        using var client = _app.CreateClient();
        var token = MintToken(70_003, RoleNames.Patient);

        var response = await client.SendAsync(AuthedGet($"{RoutePrefix}RS-23456789BC", token));

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }

    [Fact]
    public async Task Http_PatientOwner_Returns200Contract_AndOtherSlipReturns404()
    {
        await using var db = CreateDbContext();
        var seed = await SeedAsync(db);
        using var client = _app.CreateClient();
        var token = MintToken(seed.SelfUserId, RoleNames.Patient);

        var ownerResponse = await client.SendAsync(AuthedGet($"{RoutePrefix}{seed.SelfRsCode}", token));
        var ownerBody = await ownerResponse.Content.ReadAsStringAsync();
        Assert.True(ownerResponse.StatusCode == HttpStatusCode.OK, ownerBody);
        var body = await ownerResponse.Content.ReadFromJsonAsync<PatientScanResolveResponseDto>();
        Assert.NotNull(body);
        Assert.Equal(ScanCodeTargetTypes.ReturnSchedule, body.Type);
        Assert.Equal(seed.SelfRsCode, body.Code);
        Assert.Equal(ScanResolveStates.Active, body.State);
        Assert.Equal(new[] { ScanResolveActions.View }, body.AllowedActions);
        Assert.NotNull(body.Target);
        Assert.Equal(seed.SelfPatientCode, body.Target!.PatientCode);
        Assert.StartsWith("RTS-SELF-", body.Target.ScheduleCode, StringComparison.Ordinal);
        Assert.Equal(seed.HospitalName, body.Target.HospitalName);

        var otherResponse = await client.SendAsync(AuthedGet($"{RoutePrefix}{seed.UnrelatedCode}", token));
        Assert.Equal(HttpStatusCode.NotFound, otherResponse.StatusCode);
        var problem = await otherResponse.Content.ReadFromJsonAsync<ProblemDetails>();
        Assert.NotNull(problem);
        Assert.Equal(404, problem.Status);
        Assert.Equal(PatientScanResolveService.NotFoundMessage, problem.Detail);
    }

    [Fact]
    public async Task Http_RateLimit_Exceeded_Returns429()
    {
        using var factory = _baseFactory.WithWebHostBuilder(builder =>
        {
            builder.ConfigureTestServices(services =>
            {
                services.RemoveAll<IDbContextOptionsConfiguration<MedFlowDbContext>>();
                services.RemoveAll<DbContextOptions<MedFlowDbContext>>();
                services.AddDbContext<MedFlowDbContext>(options => options.UseNpgsql(_fixture.ConnectionString));
            });
            builder.ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(
                new Dictionary<string, string?>
                {
                    ["RateLimiting:EnabledInTest"] = "true",
                    ["RateLimiting:WindowSeconds"] = "60",
                    ["RateLimiting:ScanResolvePermitLimit"] = "2",
                }));
        });
        using var client = factory.CreateClient();
        var token = MintToken(70_004, RoleNames.Patient);

        using (var first = AuthedGet($"{RoutePrefix}RS-ABC", token))
        {
            Assert.Equal(HttpStatusCode.BadRequest, (await client.SendAsync(first)).StatusCode);
        }

        using (var second = AuthedGet($"{RoutePrefix}RS-ABC", token))
        {
            Assert.Equal(HttpStatusCode.BadRequest, (await client.SendAsync(second)).StatusCode);
        }

        using var third = AuthedGet($"{RoutePrefix}RS-ABC", token);
        var throttled = await client.SendAsync(third);
        Assert.Equal(HttpStatusCode.TooManyRequests, throttled.StatusCode);
        Assert.True(throttled.Headers.RetryAfter?.Delta > TimeSpan.Zero);
    }

    // =========================================================================
    // Seed + helpers
    // =========================================================================

    private MedFlowDbContext CreateDbContext()
    {
        var options = new DbContextOptionsBuilder<MedFlowDbContext>()
            .UseNpgsql(_fixture.ConnectionString)
            .Options;
        return new MedFlowDbContext(options);
    }

    private static Task<int> CountAuditsAsync(MedFlowDbContext db, long userId)
        => db.AuditLogs.AsNoTracking()
            .CountAsync(a => a.Action == ScanResolveService.ResolvedAction && a.ActorUserId == userId);

    private string MintToken(long userId, string role)
    {
        using var scope = _app.Services.CreateScope();
        var jwt = scope.ServiceProvider.GetRequiredService<IJwtTokenService>();
        return jwt.GenerateAccessToken(
            new User { Id = userId, Email = $"patient-scan-{role.ToLowerInvariant()}{userId}@medflow.test" },
            [role]).AccessToken;
    }

    private static HttpRequestMessage AuthedGet(string url, string token)
    {
        var request = new HttpRequestMessage(HttpMethod.Get, url);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return request;
    }

    private async Task<ScanSeed> SeedAsync(MedFlowDbContext db)
    {
        var suffix = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();

        var hospital = new Hospital
        {
            HospitalCode = $"PSH{suffix}",
            Name = $"Bệnh viện Quét {suffix}",
            Address = "1 Đường Quét, Hà Nội",
            IsActive = true,
        };
        var department = new Department
        {
            HospitalId = hospital.Id,
            DepartmentCode = $"PSD{suffix}",
            Name = $"Khoa Nội {suffix}",
            IsActive = true,
        };
        db.Hospitals.Add(hospital);
        await db.SaveChangesAsync();
        department.HospitalId = hospital.Id;
        db.Departments.Add(department);
        await db.SaveChangesAsync();

        var room = new HospitalRoom
        {
            HospitalId = hospital.Id,
            DepartmentId = department.Id,
            RoomCode = $"PSR{suffix}",
            Name = $"Phòng khám {suffix}",
            RoomType = "EXAMINATION",
            Status = "ACTIVE",
        };
        var service = new Service
        {
            HospitalId = hospital.Id,
            DepartmentId = department.Id,
            ServiceCode = $"PSS{suffix}",
            Name = $"Khám nội {suffix}",
            ServiceType = "EXAMINATION",
            IsActive = true,
        };
        var diagnosticService = new Service
        {
            HospitalId = hospital.Id,
            DepartmentId = department.Id,
            ServiceCode = $"PSX{suffix}",
            Name = $"Xét nghiệm máu {suffix}",
            ServiceType = "DIAGNOSTIC",
            IsActive = true,
        };
        db.HospitalRooms.Add(room);
        db.Services.AddRange(service, diagnosticService);
        await db.SaveChangesAsync();

        var point = new QueueServicePoint
        {
            HospitalId = hospital.Id,
            RoomId = room.Id,
            ServiceId = diagnosticService.Id,
            PointType = "DIAGNOSTIC",
            Name = $"Quầy xét nghiệm {suffix}",
            IsActive = true,
        };
        db.QueueServicePoints.Add(point);
        await db.SaveChangesAsync();

        var doctorStaff = new Staff
        {
            HospitalId = hospital.Id,
            DepartmentId = department.Id,
            StaffCode = $"PSS{suffix}",
            FullName = $"Bác sĩ Quét {suffix}",
            Status = "ACTIVE",
        };
        db.Staff.Add(doctorStaff);
        await db.SaveChangesAsync();
        var doctor = new Doctor
        {
            StaffId = doctorStaff.Id,
            HospitalId = hospital.Id,
            DoctorCode = $"PSB{suffix}",
            ProfessionalTitle = "BS.CKI",
            IsActive = true,
        };
        db.Doctors.Add(doctor);
        await db.SaveChangesAsync();

        var selfUser = new User
        {
            Email = $"scan-self-{suffix}@medflow.test",
            PasswordHash = "test-only",
            AccountStatus = AccountStatus.ACTIVE,
        };
        db.Users.Add(selfUser);
        await db.SaveChangesAsync();

        var self = new Patient
        {
            UserId = selfUser.Id,
            PatientCode = $"PSP{suffix}",
            FullName = $"Bệnh nhân Tự {suffix}",
            Status = "ACTIVE",
        };
        var relativeStaff = new Patient
        {
            PatientCode = $"PSF{suffix}",
            FullName = $"Thân nhân STAFF {suffix}",
            Status = "ACTIVE",
        };
        var relativeOtp = new Patient
        {
            PatientCode = $"PSO{suffix}",
            FullName = $"Thân nhân OTP {suffix}",
            Status = "ACTIVE",
        };
        var pending = new Patient
        {
            PatientCode = $"PSN{suffix}",
            FullName = $"Hồ sơ chờ {suffix}",
            Status = "ACTIVE",
        };
        var revokedLink = new Patient
        {
            PatientCode = $"PSK{suffix}",
            FullName = $"Hồ sơ thu hồi {suffix}",
            Status = "ACTIVE",
        };
        var expiredLink = new Patient
        {
            PatientCode = $"PSE{suffix}",
            FullName = $"Hồ sơ hết hạn {suffix}",
            Status = "ACTIVE",
        };
        var legacy = new Patient
        {
            PatientCode = $"PSL{suffix}",
            FullName = $"Hồ sơ legacy {suffix}",
            Status = "ACTIVE",
        };
        var unrelated = new Patient
        {
            PatientCode = $"PSU{suffix}",
            FullName = $"Người không liên quan {suffix}",
            Status = "ACTIVE",
        };
        db.Patients.AddRange(self, relativeStaff, relativeOtp, pending, revokedLink, expiredLink, legacy, unrelated);
        await db.SaveChangesAsync();

        // Phải neo theo cùng mốc thời gian với FixedTimeProvider của service; dùng đồng hồ hệ thống
        // khiến link "hết hạn" trở thành còn hạn sau 2026-12-02 09:00 +07 (bug time-bomb của test).
        var nowLocal = BaseLocalTime;
        db.PatientFamilyLinks.AddRange(
            new PatientFamilyLink
            {
                OwnerPatientId = self.Id,
                MemberPatientId = relativeStaff.Id,
                VerificationStatus = "VERIFIED",
                VerificationMethod = "STAFF",
            },
            new PatientFamilyLink
            {
                OwnerPatientId = self.Id,
                MemberPatientId = relativeOtp.Id,
                VerificationStatus = "VERIFIED",
                VerificationMethod = "OTP",
                ValidUntil = nowLocal.AddDays(30),
            },
            new PatientFamilyLink
            {
                OwnerPatientId = self.Id,
                MemberPatientId = pending.Id,
                VerificationStatus = "PENDING",
                VerificationMethod = "STAFF",
            },
            new PatientFamilyLink
            {
                OwnerPatientId = self.Id,
                MemberPatientId = revokedLink.Id,
                VerificationStatus = "VERIFIED",
                VerificationMethod = "STAFF",
                RevokedAt = nowLocal.AddDays(-1),
            },
            new PatientFamilyLink
            {
                OwnerPatientId = self.Id,
                MemberPatientId = expiredLink.Id,
                VerificationStatus = "VERIFIED",
                VerificationMethod = "STAFF",
                ValidUntil = nowLocal.AddDays(-1),
            },
            new PatientFamilyLink
            {
                OwnerPatientId = self.Id,
                MemberPatientId = legacy.Id,
                VerificationStatus = "VERIFIED",
                VerificationMethod = "LEGACY",
                LegacyAccessUntil = nowLocal.AddDays(30),
            });
        await db.SaveChangesAsync();

        var selfVisit = await AddVisitAsync(db, self.Id, "AWAITING_RESULTS");
        selfVisit.ExaminationRoomId = room.Id;
        selfVisit.AssignedDoctorId = doctor.Id;
        await db.SaveChangesAsync();
        var selfSchedule = await AddScheduleAsync(db, hospital.Id, selfVisit.Id, $"RTS-SELF-{suffix}");
        var relativeStaffVisit = await AddVisitAsync(db, relativeStaff.Id, "AWAITING_RESULTS");
        var relativeStaffSchedule = await AddScheduleAsync(db, hospital.Id, relativeStaffVisit.Id, $"RTS-FAMILY-STAFF-{suffix}");
        var relativeOtpVisit = await AddVisitAsync(db, relativeOtp.Id, "AWAITING_RESULTS");
        var relativeOtpSchedule = await AddScheduleAsync(db, hospital.Id, relativeOtpVisit.Id, $"RTS-FAMILY-OTP-{suffix}");
        var pendingVisit = await AddVisitAsync(db, pending.Id, "AWAITING_RESULTS");
        var pendingSchedule = await AddScheduleAsync(db, hospital.Id, pendingVisit.Id, $"RTS-PENDING-{suffix}");
        var revokedVisit = await AddVisitAsync(db, revokedLink.Id, "AWAITING_RESULTS");
        var revokedSchedule = await AddScheduleAsync(db, hospital.Id, revokedVisit.Id, $"RTS-REVOKED-LINK-{suffix}");
        var expiredVisit = await AddVisitAsync(db, expiredLink.Id, "AWAITING_RESULTS");
        var expiredSchedule = await AddScheduleAsync(db, hospital.Id, expiredVisit.Id, $"RTS-EXPIRED-LINK-{suffix}");
        var legacyVisit = await AddVisitAsync(db, legacy.Id, "AWAITING_RESULTS");
        var legacySchedule = await AddScheduleAsync(db, hospital.Id, legacyVisit.Id, $"RTS-LEGACY-{suffix}");
        var unrelatedVisit = await AddVisitAsync(db, unrelated.Id, "AWAITING_RESULTS");
        var unrelatedSchedule = await AddScheduleAsync(db, hospital.Id, unrelatedVisit.Id, $"RTS-UNRELATED-{suffix}");
        var arrivedVisit = await AddVisitAsync(db, self.Id, "AWAITING_RESULTS");
        var incompleteVisit = await AddVisitAsync(db, self.Id, "AWAITING_RESULTS");
        var revokedOwnVisit = await AddVisitAsync(db, self.Id, "AWAITING_RESULTS");
        var arrivedSchedule = await AddScheduleAsync(
            db, hospital.Id, arrivedVisit.Id, $"RTS-ARRIVED-{suffix}", VisitReturnScheduleStatuses.Arrived);
        var incompleteSchedule = await AddScheduleAsync(
            db, hospital.Id, incompleteVisit.Id, $"RTS-INCOMPLETE-{suffix}", VisitReturnScheduleStatuses.Incomplete);
        var revokedOwnSchedule = await AddScheduleAsync(db, hospital.Id, revokedOwnVisit.Id, $"RTS-REVOKED-{suffix}");

        var slot = new ExaminationSlot
        {
            ServiceId = service.Id,
            RoomId = room.Id,
            DoctorId = doctor.Id,
            StartsAt = BaseLocalTime.AddDays(1),
            EndsAt = BaseLocalTime.AddDays(1).AddMinutes(30),
            Capacity = 10,
            Status = "OPEN",
        };
        db.ExaminationSlots.Add(slot);
        await db.SaveChangesAsync();

        var appointment = new Appointment
        {
            AppointmentCode = $"APT-{suffix}",
            PatientId = self.Id,
            SlotId = slot.Id,
            Status = "BOOKED",
            BookedAt = BaseLocalTime,
        };
        var checkedInAppointment = new Appointment
        {
            AppointmentCode = $"APT-CK-{suffix}",
            PatientId = self.Id,
            SlotId = slot.Id,
            Status = "CHECKED_IN",
            BookedAt = BaseLocalTime,
        };
        db.Appointments.AddRange(appointment, checkedInAppointment);
        await db.SaveChangesAsync();
        await AddVisitAsync(db, self.Id, "CHECKED_IN", appointmentId: checkedInAppointment.Id);
        var completedVisit = await AddVisitAsync(db, self.Id, "COMPLETED");

        var order = await AddOrderAsync(db, selfVisit.Id, "ORDERED", "CLS-SELF", diagnosticService.Id, point.Id);
        var completedOrder = await AddOrderAsync(
            db, selfVisit.Id, "COMPLETED", "CLS-DONE", diagnosticService.Id, point.Id);

        var queue = new QueueEntry
        {
            VisitId = selfVisit.Id,
            QueueDate = DateOnly.FromDateTime(BaseLocalTime),
            QueueType = "DIAGNOSTIC",
            QueueNumber = 42,
            Status = "WAITING",
        };
        db.QueueEntries.Add(queue);
        await db.SaveChangesAsync();
        order.QueueEntryId = queue.Id;
        await db.SaveChangesAsync();

        var codes = new ScanSeed(
            HospitalId: hospital.Id,
            HospitalName: hospital.Name,
            SelfUserId: selfUser.Id,
            SelfPatientCode: self.PatientCode,
            SelfPatientName: self.FullName,
            SelfVisitCode: selfVisit.VisitCode!,
            SelfRsCode: AddCode(db, ScanCodeTargetTypes.ReturnSchedule, selfSchedule.Id, hospital.Id, "RS"),
            SelfApCode: AddCode(db, ScanCodeTargetTypes.Appointment, appointment.Id, hospital.Id, "AP"),
            SelfVsCode: AddCode(db, ScanCodeTargetTypes.Visit, selfVisit.Id, hospital.Id, "VS"),
            SelfDoCode: AddCode(db, ScanCodeTargetTypes.DiagnosticOrder, order.Id, hospital.Id, "DO"),
            SelfAppointmentCode: appointment.AppointmentCode!,
            RelativeStaffCode: AddCode(db, ScanCodeTargetTypes.ReturnSchedule, relativeStaffSchedule.Id, hospital.Id, "RS"),
            RelativeStaffPatientCode: relativeStaff.PatientCode,
            RelativeOtpCode: AddCode(db, ScanCodeTargetTypes.ReturnSchedule, relativeOtpSchedule.Id, hospital.Id, "RS"),
            RelativeOtpPatientCode: relativeOtp.PatientCode,
            PendingLinkCode: AddCode(db, ScanCodeTargetTypes.ReturnSchedule, pendingSchedule.Id, hospital.Id, "RS"),
            RevokedLinkCode: AddCode(db, ScanCodeTargetTypes.ReturnSchedule, revokedSchedule.Id, hospital.Id, "RS"),
            ExpiredLinkCode: AddCode(db, ScanCodeTargetTypes.ReturnSchedule, expiredSchedule.Id, hospital.Id, "RS"),
            LegacyLinkCode: AddCode(db, ScanCodeTargetTypes.ReturnSchedule, legacySchedule.Id, hospital.Id, "RS"),
            UnrelatedCode: AddCode(db, ScanCodeTargetTypes.ReturnSchedule, unrelatedSchedule.Id, hospital.Id, "RS"),
            ArrivedRsCode: AddCode(db, ScanCodeTargetTypes.ReturnSchedule, arrivedSchedule.Id, hospital.Id, "RS"),
            IncompleteRsCode: AddCode(db, ScanCodeTargetTypes.ReturnSchedule, incompleteSchedule.Id, hospital.Id, "RS"),
            RevokedRsCode: AddCode(
                db, ScanCodeTargetTypes.ReturnSchedule, revokedOwnSchedule.Id, hospital.Id, "RS", revokedAt: BaseLocalTime),
            UnrelatedRevokedCode: AddCode(
                db, ScanCodeTargetTypes.ReturnSchedule, unrelatedSchedule.Id, hospital.Id, "RS", revokedAt: BaseLocalTime),
            CheckedInApCode: AddCode(db, ScanCodeTargetTypes.Appointment, checkedInAppointment.Id, hospital.Id, "AP"),
            CompletedVsCode: AddCode(db, ScanCodeTargetTypes.Visit, completedVisit.Id, hospital.Id, "VS"),
            CompletedDoCode: AddCode(
                db, ScanCodeTargetTypes.DiagnosticOrder, completedOrder.Id, hospital.Id, "DO"),
            ServiceName: service.Name,
            DiagnosticServiceName: diagnosticService.Name,
            ServicePointName: point.Name,
            RoomName: room.Name,
            DepartmentName: department.Name);
        await db.SaveChangesAsync();
        return codes;
    }

    private async Task<Visit> AddVisitAsync(
        MedFlowDbContext db,
        long patientId,
        string status,
        long? appointmentId = null)
    {
        var visit = new Visit
        {
            VisitCode = $"PSV{Guid.NewGuid():N}"[..12].ToUpperInvariant(),
            PatientId = patientId,
            AppointmentId = appointmentId,
            CheckedInAt = BaseLocalTime.AddHours(-1),
            Status = status,
            PresenceState = VisitPresenceStates.Present,
            LastPresentDate = DateOnly.FromDateTime(BaseLocalTime),
            PresenceSessionNo = 1,
        };
        db.Visits.Add(visit);
        await db.SaveChangesAsync();
        return visit;
    }

    private async Task<VisitReturnSchedule> AddScheduleAsync(
        MedFlowDbContext db,
        long hospitalId,
        long visitId,
        string scheduleCode,
        string status = VisitReturnScheduleStatuses.Scheduled)
    {
        var schedule = new VisitReturnSchedule
        {
            HospitalId = hospitalId,
            VisitId = visitId,
            ScheduleCode = scheduleCode,
            ExpectedResultAt = BaseLocalTime.AddHours(-2),
            ScheduledReturnAt = BaseLocalTime.AddDays(1),
            Status = status,
            CreatedAt = BaseLocalTime,
            LastStatusChangedAt = BaseLocalTime,
            Version = 1,
        };
        db.VisitReturnSchedules.Add(schedule);
        await db.SaveChangesAsync();
        return schedule;
    }

    private async Task<DiagnosticOrder> AddOrderAsync(
        MedFlowDbContext db,
        long visitId,
        string status,
        string orderCode,
        long? serviceId = null,
        long? pointId = null)
    {
        var order = new DiagnosticOrder
        {
            OrderCode = orderCode,
            VisitId = visitId,
            ServiceId = serviceId,
            AssignedServicePointId = pointId,
            Status = status,
            OrderedAt = BaseLocalTime,
        };
        db.DiagnosticOrders.Add(order);
        await db.SaveChangesAsync();
        return order;
    }

    private static string AddCode(
        MedFlowDbContext db,
        string targetType,
        long targetId,
        long hospitalId,
        string prefix,
        DateTime? revokedAt = null)
    {
        var code = ScanCodeFormat.Generate(prefix);
        db.ScanCodes.Add(new ScanCode
        {
            Code = code,
            TargetType = targetType,
            TargetId = targetId,
            HospitalId = hospitalId,
            CreatedAt = BaseLocalTime,
            RevokedAt = revokedAt,
        });
        return code;
    }

    private sealed record ScanSeed(
        long HospitalId,
        string HospitalName,
        long SelfUserId,
        string SelfPatientCode,
        string SelfPatientName,
        string SelfVisitCode,
        string SelfRsCode,
        string SelfApCode,
        string SelfVsCode,
        string SelfDoCode,
        string SelfAppointmentCode,
        string RelativeStaffCode,
        string RelativeStaffPatientCode,
        string RelativeOtpCode,
        string RelativeOtpPatientCode,
        string PendingLinkCode,
        string RevokedLinkCode,
        string ExpiredLinkCode,
        string LegacyLinkCode,
        string UnrelatedCode,
        string ArrivedRsCode,
        string IncompleteRsCode,
        string RevokedRsCode,
        string UnrelatedRevokedCode,
        string CheckedInApCode,
        string CompletedVsCode,
        string CompletedDoCode,
        string ServiceName,
        string DiagnosticServiceName,
        string ServicePointName,
        string RoomName,
        string DepartmentName);

    private sealed class FixedTimeProvider(DateTime hospitalLocal) : TimeProvider
    {
        private readonly DateTimeOffset _utcNow = new(
            MedFlow.Application.Common.Time.HospitalClock.ConvertHospitalLocalToUtc(hospitalLocal),
            TimeSpan.Zero);

        public override DateTimeOffset GetUtcNow() => _utcNow;
    }
}
