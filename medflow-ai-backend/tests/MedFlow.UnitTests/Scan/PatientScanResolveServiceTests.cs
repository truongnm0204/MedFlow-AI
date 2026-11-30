using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Services.Scan;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Enums;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;

namespace MedFlow.UnitTests.Scan;

/// <summary>
/// PR-5 ownership + state cho endpoint bệnh nhân. Dùng InMemory để kiểm đúng tập hồ sơ được phép
/// (chủ hồ sơ, người thân VERIFIED STAFF/OTP) và các trường hợp bị từ chối trả cùng 404.
/// </summary>
public sealed class PatientScanResolveServiceTests : IDisposable
{
    private static readonly DateTime FixedNowLocal = new(2026, 12, 1, 9, 0, 0, DateTimeKind.Unspecified);

    private sealed class FixedTimeProvider(DateTime hospitalLocal) : TimeProvider
    {
        private readonly DateTimeOffset _utcNow = new(
            MedFlow.Application.Common.Time.HospitalClock.ConvertHospitalLocalToUtc(hospitalLocal),
            TimeSpan.Zero);

        public override DateTimeOffset GetUtcNow() => _utcNow;
    }

    private sealed class ScanTestDbContext : DbContext, IApplicationDbContext
    {
        public ScanTestDbContext(DbContextOptions<ScanTestDbContext> options)
            : base(options)
        {
        }

        public DbSet<User> Users => Set<User>();
        public DbSet<Patient> Patients => Set<Patient>();
        public DbSet<PatientFamilyLink> PatientFamilyLinks => Set<PatientFamilyLink>();
        public DbSet<ScanCode> ScanCodes => Set<ScanCode>();
        public DbSet<VisitReturnSchedule> VisitReturnSchedules => Set<VisitReturnSchedule>();
        public DbSet<Visit> Visits => Set<Visit>();
        public DbSet<Appointment> Appointments => Set<Appointment>();
        public DbSet<AuditLog> AuditLogs => Set<AuditLog>();
        public DbSet<Hospital> Hospitals => Set<Hospital>();
        public DbSet<Department> Departments => Set<Department>();
        public DbSet<HospitalRoom> HospitalRooms => Set<HospitalRoom>();
        public DbSet<Staff> Staff => Set<Staff>();
        public DbSet<Doctor> Doctors => Set<Doctor>();
        public DbSet<Service> Services => Set<Service>();
        public DbSet<ExaminationSlot> ExaminationSlots => Set<ExaminationSlot>();
        public DbSet<QueueEntry> QueueEntries => Set<QueueEntry>();

        public DbSet<Role> Roles => throw NotUsed();
        public DbSet<Permission> Permissions => throw NotUsed();
        public DbSet<UserRole> UserRoles => throw NotUsed();
        public DbSet<RolePermission> RolePermissions => throw NotUsed();
        public DbSet<DoctorServiceAuthorization> DoctorServiceAuthorizations => throw NotUsed();
        public DbSet<AuthSession> AuthSessions => throw NotUsed();
        public DbSet<AuthVerificationChallenge> AuthVerificationChallenges => throw NotUsed();
        public DbSet<Specialty> Specialties => throw NotUsed();
        public DbSet<ServicePrice> ServicePrices => throw NotUsed();
        public DbSet<HospitalPolicy> HospitalPolicies => throw NotUsed();
        public DbSet<Payment> Payments => throw NotUsed();

        public Task<IDbContextTransaction> BeginTransactionAsync(CancellationToken ct = default)
            => throw NotUsed();

        protected override void OnModelCreating(ModelBuilder modelBuilder)
        {
            modelBuilder.Ignore<Role>();
            modelBuilder.Ignore<Permission>();
            modelBuilder.Ignore<UserRole>();
            modelBuilder.Ignore<RolePermission>();
            modelBuilder.Ignore<DoctorServiceAuthorization>();
            modelBuilder.Ignore<AuthSession>();
            modelBuilder.Ignore<AuthVerificationChallenge>();
            modelBuilder.Ignore<Specialty>();
            modelBuilder.Ignore<ServicePrice>();
            modelBuilder.Ignore<HospitalPolicy>();
            modelBuilder.Ignore<Payment>();

            modelBuilder.Entity<User>(b =>
            {
                b.HasKey(u => u.Id);
                b.Ignore(u => u.UserRoles);
                b.Ignore(u => u.AuthSessions);
            });
            modelBuilder.Entity<Patient>(b =>
            {
                b.HasKey(p => p.Id);
                b.HasOne(p => p.User)
                    .WithOne(u => u.Patient)
                    .HasForeignKey<Patient>(p => p.UserId);
            });
            modelBuilder.Entity<PatientFamilyLink>(b =>
            {
                b.HasKey(l => new { l.OwnerPatientId, l.MemberPatientId });
                b.HasOne(l => l.OwnerPatient)
                    .WithMany()
                    .HasForeignKey(l => l.OwnerPatientId);
                b.HasOne(l => l.MemberPatient)
                    .WithMany()
                    .HasForeignKey(l => l.MemberPatientId);
            });
            modelBuilder.Entity<ScanCode>().HasKey(s => s.Id);
            modelBuilder.Entity<VisitReturnSchedule>().HasKey(s => s.Id);
            modelBuilder.Entity<Visit>().HasKey(v => v.Id);
            modelBuilder.Entity<Appointment>().HasKey(a => a.Id);
            modelBuilder.Entity<AuditLog>().HasKey(a => a.Id);
            modelBuilder.Entity<Hospital>().HasKey(h => h.Id);
            modelBuilder.Entity<Department>().HasKey(d => d.Id);
            modelBuilder.Entity<HospitalRoom>().HasKey(r => r.Id);
            modelBuilder.Entity<Staff>().HasKey(s => s.Id);
            modelBuilder.Entity<Doctor>(b =>
            {
                b.HasKey(d => d.Id);
                b.HasOne(d => d.Staff)
                    .WithOne(s => s.Doctor)
                    .HasForeignKey<Doctor>(d => d.StaffId);
            });
            modelBuilder.Entity<Service>().HasKey(s => s.Id);
            modelBuilder.Entity<ExaminationSlot>().HasKey(s => s.Id);
            modelBuilder.Entity<QueueEntry>().HasKey(q => q.Id);
        }

        private static NotSupportedException NotUsed()
            => new("DbSet này không được dùng trong PatientScanResolveServiceTests.");
    }

    private readonly ScanTestDbContext _db;
    private readonly PatientScanResolveService _sut;

    public PatientScanResolveServiceTests()
    {
        var options = new DbContextOptionsBuilder<ScanTestDbContext>()
            .UseInMemoryDatabase($"patient-scan-{Guid.NewGuid():N}")
            .Options;
        _db = new ScanTestDbContext(options);
        _sut = new PatientScanResolveService(_db, new FixedTimeProvider(FixedNowLocal));
    }

    public void Dispose() => _db.Dispose();

    // =========================================================================
    // Ownership — happy paths
    // =========================================================================

    [Fact]
    public async Task SelfOwnedReturnSchedule_ReturnsActiveTargetWithIdentityAndViewOnly()
    {
        var seed = await SeedAsync();

        var response = await _sut.ResolveAsync(seed.UserId, "RS-23456789BC", "127.0.0.1");

        Assert.Equal(ScanCodeTargetTypes.ReturnSchedule, response.Type);
        Assert.Equal("RS-23456789BC", response.Code);
        Assert.Equal(ScanResolveStates.Active, response.State);
        Assert.Null(response.StateMessage);
        Assert.Equal(new[] { ScanResolveActions.View }, response.AllowedActions);
        Assert.DoesNotContain(ScanResolveActions.Arrive, response.AllowedActions);
        Assert.NotNull(response.Target);
        Assert.Equal(seed.SelfPatientCode, response.Target!.PatientCode);
        Assert.Equal(seed.SelfPatientName, response.Target.PatientName);
        Assert.Equal(seed.SelfScheduleCode, response.Target.ScheduleCode);
        Assert.Equal(seed.SelfVisitCode, response.Target.VisitCode);
        Assert.Equal("Đã lập phiếu hẹn", response.Target.StatusLabel);
        Assert.Equal(seed.HospitalName, response.Target.HospitalName);
        Assert.Equal(FixedNowLocal.AddDays(1), response.Target.ScheduledReturnAt);
        Assert.Null(response.Target.ServiceName);
        Assert.Null(response.Target.OrderCode);

        var audit = await _db.AuditLogs.SingleAsync();
        Assert.Equal(seed.UserId, audit.ActorUserId);
        Assert.Equal(seed.HospitalId, audit.HospitalId);
        Assert.Equal(ScanResolveService.ResolvedAction, audit.Action);
        Assert.Contains("\"outcome\":\"OK\"", audit.ChangeData);
    }

    [Theory]
    [InlineData("STAFF")]
    [InlineData("OTP")]
    public async Task VerifiedFamilyLink_CanResolveRelativeReturnSchedule(string method)
    {
        var seed = await SeedAsync(relativeMethod: method);

        var response = await _sut.ResolveAsync(seed.UserId, "RS-3456789BCF");

        Assert.Equal(ScanResolveStates.Active, response.State);
        Assert.Equal(seed.RelativePatientCode, response.Target!.PatientCode);
        Assert.Equal(seed.RelativePatientName, response.Target.PatientName);
        Assert.Equal(new[] { ScanResolveActions.View }, response.AllowedActions);
    }

    // =========================================================================
    // Ownership — denied
    // =========================================================================

    [Fact]
    public async Task PendingRevokedExpiredOrLegacyFamilyLink_IsNotFoundWithSameMessageAndMaskedAudit()
    {
        var seed = await SeedAsync();

        foreach (var code in new[]
                 {
                     seed.PendingCode,
                     seed.RevokedLinkCode,
                     seed.ExpiredLinkCode,
                     seed.LegacyLinkCode,
                 })
        {
            var exception = await Assert.ThrowsAsync<NotFoundException>(
                () => _sut.ResolveAsync(seed.UserId, code));
            Assert.Equal(PatientScanResolveService.NotFoundMessage, exception.Message);
        }

        var denied = await _db.AuditLogs
            .Where(a => a.ChangeData != null && a.ChangeData.Contains(PatientScanResolveService.OutcomeOwnershipDenied))
            .ToListAsync();
        Assert.Equal(4, denied.Count);
        Assert.All(denied, audit =>
        {
            Assert.Equal(ScanResolveService.ResolvedAction, audit.Action);
            Assert.DoesNotContain("RS-3456789BCF", audit.ChangeData!);
            Assert.Matches(@"RS-\*{6}[A-Z0-9]{4}", audit.ChangeData!);
        });
    }

    [Fact]
    public async Task UnrelatedPatientsCode_IsNotFound_DoesNotLeakTargetAndMasksCode()
    {
        var seed = await SeedAsync();

        var exception = await Assert.ThrowsAsync<NotFoundException>(
            () => _sut.ResolveAsync(seed.UserId, seed.UnrelatedCode));

        Assert.Equal(PatientScanResolveService.NotFoundMessage, exception.Message);
        var audit = await _db.AuditLogs.SingleAsync();
        Assert.Contains("\"outcome\":\"OWNERSHIP_DENIED\"", audit.ChangeData!);
        Assert.DoesNotContain(seed.UnrelatedCode, audit.ChangeData!);
        Assert.Matches(@"RS-\*{6}[A-Z0-9]{4}", audit.ChangeData!);
    }

    [Fact]
    public async Task MissingCode_AndOwnershipDenied_ShareExactlyTheSameMessage()
    {
        var seed = await SeedAsync();

        var missing = await Assert.ThrowsAsync<NotFoundException>(
            () => _sut.ResolveAsync(seed.UserId, "RS-ZZZZZZZZZZ"));
        var denied = await Assert.ThrowsAsync<NotFoundException>(
            () => _sut.ResolveAsync(seed.UserId, seed.UnrelatedCode));

        Assert.Equal(missing.Message, denied.Message);
    }

    // =========================================================================
    // State mapping
    // =========================================================================

    [Fact]
    public async Task ScheduleState_DerivedFromSource_ProcessedAndExpired()
    {
        var seed = await SeedAsync();

        var arrived = await _sut.ResolveAsync(seed.UserId, seed.ArrivedCode);
        Assert.Equal(ScanResolveStates.Processed, arrived.State);
        Assert.Equal(ScanResolveService.ProcessedMessage, arrived.StateMessage);
        Assert.Equal(new[] { ScanResolveActions.View }, arrived.AllowedActions);
        Assert.NotNull(arrived.Target);

        var incomplete = await _sut.ResolveAsync(seed.UserId, seed.IncompleteCode);
        Assert.Equal(ScanResolveStates.Expired, incomplete.State);
        Assert.Equal(ScanResolveService.ExpiredMessage, incomplete.StateMessage);
        Assert.Equal(new[] { ScanResolveActions.View }, incomplete.AllowedActions);
    }

    [Fact]
    public async Task RevokedCode_OwnedByUser_ReturnsRevokedWithoutTargetOrActions()
    {
        var seed = await SeedAsync();

        var response = await _sut.ResolveAsync(seed.UserId, seed.RevokedCode);

        Assert.Equal(ScanResolveStates.Revoked, response.State);
        Assert.Equal(ScanResolveService.RevokedMessage, response.StateMessage);
        Assert.Null(response.Target);
        Assert.Empty(response.AllowedActions);
    }

    [Fact]
    public async Task RevokedCode_OwnedBySomeoneElse_IsNotFoundNotRevoked()
    {
        var seed = await SeedAsync();

        var exception = await Assert.ThrowsAsync<NotFoundException>(
            () => _sut.ResolveAsync(seed.UserId, seed.RevokedUnrelatedCode));

        Assert.Equal(PatientScanResolveService.NotFoundMessage, exception.Message);
    }

    // =========================================================================
    // Validation
    // =========================================================================

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("RS-ABC")]
    [InlineData("ZZ-23456789BC")]
    [InlineData("https://medflow.test/s/RS-23456789BC")]
    public async Task MalformedCode_IsValidationError_AndNotAudited(string? code)
    {
        await SeedAsync();

        await Assert.ThrowsAsync<ValidationException>(() => _sut.ResolveAsync(10, code));
        Assert.Empty(await _db.AuditLogs.ToListAsync());
    }

    // =========================================================================
    // Seed
    // =========================================================================

    private async Task<SeedResult> SeedAsync(string relativeMethod = "STAFF")
    {
        const long userId = 10;
        const long hospitalId = 1;
        var hospital = new Hospital { Id = hospitalId, HospitalCode = "H1", Name = "Bệnh viện MedFlow", IsActive = true };
        _db.Hospitals.Add(hospital);

        var user = new User { Id = userId, Email = "self@medflow.test", AccountStatus = AccountStatus.ACTIVE };
        var self = new Patient
        {
            Id = 1,
            UserId = userId,
            PatientCode = "PAT-SELF",
            FullName = "Nguyễn Văn Tự",
            Status = "ACTIVE",
        };
        _db.Users.Add(user);
        _db.Patients.Add(self);

        var relative = AddPatient(2, "PAT-REL", "Trần Thị Thân");
        var pending = AddPatient(3, "PAT-PENDING", "Hồ Sơ Chờ");
        var revokedLink = AddPatient(4, "PAT-REVOKED", "Hồ Sơ Thu Hồi");
        var expiredLink = AddPatient(5, "PAT-EXPIRED", "Hồ Sơ Hết Hạn");
        var legacy = AddPatient(6, "PAT-LEGACY", "Hồ Sơ Legacy");
        var unrelated = AddPatient(9, "PAT-OTHER", "Người Không Liên Quan");
        await _db.SaveChangesAsync();

        _db.PatientFamilyLinks.AddRange(
            new PatientFamilyLink
            {
                OwnerPatientId = 1,
                MemberPatientId = relative.Id,
                VerificationStatus = "VERIFIED",
                VerificationMethod = relativeMethod,
            },
            new PatientFamilyLink
            {
                OwnerPatientId = 1,
                MemberPatientId = pending.Id,
                VerificationStatus = "PENDING",
                VerificationMethod = relativeMethod,
            },
            new PatientFamilyLink
            {
                OwnerPatientId = 1,
                MemberPatientId = revokedLink.Id,
                VerificationStatus = "VERIFIED",
                VerificationMethod = relativeMethod,
                RevokedAt = FixedNowLocal.AddDays(-1),
            },
            new PatientFamilyLink
            {
                OwnerPatientId = 1,
                MemberPatientId = expiredLink.Id,
                VerificationStatus = "VERIFIED",
                VerificationMethod = relativeMethod,
                ValidUntil = FixedNowLocal.AddDays(-1),
            },
            new PatientFamilyLink
            {
                OwnerPatientId = 1,
                MemberPatientId = legacy.Id,
                VerificationStatus = "VERIFIED",
                VerificationMethod = "LEGACY",
                LegacyAccessUntil = FixedNowLocal.AddDays(30),
            });
        await _db.SaveChangesAsync();

        var selfVisit = AddVisit(100, self.Id, "SCV-SELF");
        var relativeVisit = AddVisit(101, relative.Id, "SCV-REL");
        var pendingVisit = AddVisit(102, pending.Id, "SCV-PENDING");
        var revokedVisit = AddVisit(103, revokedLink.Id, "SCV-REVOKED");
        var expiredVisit = AddVisit(104, expiredLink.Id, "SCV-EXPIRED");
        var legacyVisit = AddVisit(105, legacy.Id, "SCV-LEGACY");
        var unrelatedVisit = AddVisit(109, unrelated.Id, "SCV-OTHER");
        await _db.SaveChangesAsync();

        var selfSchedule = AddSchedule(selfVisit.Id, "RTS-SELF", VisitReturnScheduleStatuses.Scheduled);
        var relativeSchedule = AddSchedule(relativeVisit.Id, "RTS-REL", VisitReturnScheduleStatuses.Scheduled);
        var pendingSchedule = AddSchedule(pendingVisit.Id, "RTS-PENDING", VisitReturnScheduleStatuses.Scheduled);
        var revokedVisitSchedule = AddSchedule(revokedVisit.Id, "RTS-REVOKED", VisitReturnScheduleStatuses.Scheduled);
        var expiredVisitSchedule = AddSchedule(expiredVisit.Id, "RTS-EXPIRED", VisitReturnScheduleStatuses.Scheduled);
        var legacySchedule = AddSchedule(legacyVisit.Id, "RTS-LEGACY", VisitReturnScheduleStatuses.Scheduled);
        var unrelatedSchedule = AddSchedule(unrelatedVisit.Id, "RTS-OTHER", VisitReturnScheduleStatuses.Scheduled);
        var arrivedSchedule = AddSchedule(selfVisit.Id, "RTS-ARRIVED", VisitReturnScheduleStatuses.Arrived);
        var incompleteSchedule = AddSchedule(selfVisit.Id, "RTS-INCOMPLETE", VisitReturnScheduleStatuses.Incomplete);
        await _db.SaveChangesAsync();

        AddScanCode("RS-23456789BC", selfSchedule.Id);
        AddScanCode("RS-3456789BCF", relativeSchedule.Id);
        AddScanCode("RS-456789BCFG", pendingSchedule.Id);
        AddScanCode("RS-56789BCFGH", revokedVisitSchedule.Id);
        AddScanCode("RS-6789BCFGHJ", expiredVisitSchedule.Id);
        AddScanCode("RS-789BCFGHJK", legacySchedule.Id);
        AddScanCode("RS-89BCFGHJKM", unrelatedSchedule.Id);
        AddScanCode("RS-9BCFGHJKMN", arrivedSchedule.Id);
        AddScanCode("RS-23456789CF", incompleteSchedule.Id);
        AddScanCode("RS-23456789CG", selfSchedule.Id, revokedAt: FixedNowLocal);
        AddScanCode("RS-23456789CH", unrelatedSchedule.Id, revokedAt: FixedNowLocal);
        await _db.SaveChangesAsync();

        return new SeedResult(
            UserId: userId,
            HospitalId: hospitalId,
            HospitalName: hospital.Name,
            SelfPatientCode: self.PatientCode,
            SelfPatientName: self.FullName,
            SelfScheduleCode: selfSchedule.ScheduleCode,
            SelfVisitCode: selfVisit.VisitCode!,
            RelativePatientCode: relative.PatientCode,
            RelativePatientName: relative.FullName,
            PendingCode: "RS-456789BCFG",
            RevokedLinkCode: "RS-56789BCFGH",
            ExpiredLinkCode: "RS-6789BCFGHJ",
            LegacyLinkCode: "RS-789BCFGHJK",
            UnrelatedCode: "RS-89BCFGHJKM",
            ArrivedCode: "RS-9BCFGHJKMN",
            IncompleteCode: "RS-23456789CF",
            RevokedCode: "RS-23456789CG",
            RevokedUnrelatedCode: "RS-23456789CH");
    }

    private Patient AddPatient(long id, string code, string name)
    {
        var patient = new Patient { Id = id, PatientCode = code, FullName = name, Status = "ACTIVE" };
        _db.Patients.Add(patient);
        return patient;
    }

    private Visit AddVisit(long id, long patientId, string visitCode)
    {
        var visit = new Visit
        {
            Id = id,
            VisitCode = visitCode,
            PatientId = patientId,
            Status = "AWAITING_RESULTS",
            PresenceState = VisitPresenceStates.Present,
        };
        _db.Visits.Add(visit);
        return visit;
    }

    private VisitReturnSchedule AddSchedule(long visitId, string scheduleCode, string status)
    {
        var schedule = new VisitReturnSchedule
        {
            HospitalId = 1,
            VisitId = visitId,
            ScheduleCode = scheduleCode,
            ExpectedResultAt = FixedNowLocal.AddHours(-2),
            ScheduledReturnAt = FixedNowLocal.AddDays(1),
            Status = status,
            CreatedAt = FixedNowLocal,
            Version = 1,
        };
        _db.VisitReturnSchedules.Add(schedule);
        return schedule;
    }

    private void AddScanCode(string code, long scheduleId, DateTime? revokedAt = null)
    {
        _db.ScanCodes.Add(new ScanCode
        {
            Code = code,
            TargetType = ScanCodeTargetTypes.ReturnSchedule,
            TargetId = scheduleId,
            HospitalId = 1,
            CreatedAt = FixedNowLocal,
            CreatedByUserId = null,
            RevokedAt = revokedAt,
            RevokedByUserId = revokedAt.HasValue ? 10 : null,
        });
    }

    private sealed record SeedResult(
        long UserId,
        long HospitalId,
        string HospitalName,
        string SelfPatientCode,
        string SelfPatientName,
        string SelfScheduleCode,
        string SelfVisitCode,
        string RelativePatientCode,
        string RelativePatientName,
        string PendingCode,
        string RevokedLinkCode,
        string ExpiredLinkCode,
        string LegacyLinkCode,
        string UnrelatedCode,
        string ArrivedCode,
        string IncompleteCode,
        string RevokedCode,
        string RevokedUnrelatedCode);
}
