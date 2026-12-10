using System.Text.Json;
using MedFlow.Application.DTOs.Patients;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Options;
using MedFlow.Application.Services.Auth;
using MedFlow.Application.Services.IdentityClaims;
using MedFlow.Application.Services.Patients;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Enums;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.EntityFrameworkCore.Storage;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;

namespace MedFlow.UnitTests.Patients;

public sealed class PatientIdentityClaimFamilyLinkServiceTests : IDisposable
{
    private sealed class IdentityClaimTestDbContext : DbContext, IApplicationDbContext
    {
        public IdentityClaimTestDbContext(DbContextOptions<IdentityClaimTestDbContext> options)
            : base(options)
        {
        }

        public DbSet<User> Users => Set<User>();
        public DbSet<Role> Roles => Set<Role>();
        public DbSet<Permission> Permissions => Set<Permission>();
        public DbSet<UserRole> UserRoles => Set<UserRole>();
        public DbSet<RolePermission> RolePermissions => Set<RolePermission>();
        public DbSet<Patient> Patients => Set<Patient>();
        public DbSet<Staff> Staff => Set<Staff>();
        public DbSet<Doctor> Doctors => Set<Doctor>();
        public DbSet<AuditLog> AuditLogs => Set<AuditLog>();
        public DbSet<Hospital> Hospitals => Set<Hospital>();
        public DbSet<HospitalRoom> HospitalRooms => Set<HospitalRoom>();
        public DbSet<Service> Services => Set<Service>();
        public DbSet<ExaminationSlot> ExaminationSlots => Set<ExaminationSlot>();
        public DbSet<Appointment> Appointments => Set<Appointment>();
        public DbSet<PatientFamilyLink> PatientFamilyLinks => Set<PatientFamilyLink>();
        public DbSet<Visit> Visits => Set<Visit>();
        public DbSet<QueueEntry> QueueEntries => Set<QueueEntry>();

        public DbSet<DoctorServiceAuthorization> DoctorServiceAuthorizations => throw NotUsed();
        public DbSet<AuthSession> AuthSessions => throw NotUsed();
        public DbSet<AuthVerificationChallenge> AuthVerificationChallenges => throw NotUsed();
        public DbSet<Department> Departments => throw NotUsed();
        public DbSet<Specialty> Specialties => throw NotUsed();
        public DbSet<ServicePrice> ServicePrices => throw NotUsed();
        public DbSet<HospitalPolicy> HospitalPolicies => throw NotUsed();
        public DbSet<Payment> Payments => throw NotUsed();

        public Task<IDbContextTransaction> BeginTransactionAsync(CancellationToken ct = default)
            => Database.BeginTransactionAsync(ct);

        protected override void OnModelCreating(ModelBuilder modelBuilder)
        {
            modelBuilder.Ignore<DoctorServiceAuthorization>();
            modelBuilder.Ignore<AuthSession>();
            modelBuilder.Ignore<AuthVerificationChallenge>();
            modelBuilder.Ignore<Department>();
            modelBuilder.Ignore<Specialty>();
            modelBuilder.Ignore<ServicePrice>();
            modelBuilder.Ignore<HospitalPolicy>();
            modelBuilder.Ignore<Payment>();

            modelBuilder.Entity<User>().HasKey(u => u.Id);
            modelBuilder.Entity<Role>().HasKey(r => r.Id);
            modelBuilder.Entity<Permission>().HasKey(p => p.Id);
            modelBuilder.Entity<Hospital>().HasKey(h => h.Id);
            modelBuilder.Entity<AuditLog>().HasKey(a => a.Id);

            modelBuilder.Entity<UserRole>(b =>
            {
                b.HasKey(ur => new { ur.UserId, ur.RoleId });
                b.HasOne(ur => ur.User).WithMany(u => u.UserRoles).HasForeignKey(ur => ur.UserId);
                b.HasOne(ur => ur.Role).WithMany(r => r.UserRoles).HasForeignKey(ur => ur.RoleId);
            });

            modelBuilder.Entity<RolePermission>(b =>
            {
                b.HasKey(rp => new { rp.RoleId, rp.PermissionId });
                b.HasOne(rp => rp.Role).WithMany(r => r.RolePermissions).HasForeignKey(rp => rp.RoleId);
                b.HasOne(rp => rp.Permission).WithMany(p => p.RolePermissions).HasForeignKey(rp => rp.PermissionId);
            });

            modelBuilder.Entity<Staff>(b =>
            {
                b.HasKey(s => s.Id);
                b.HasOne(s => s.User).WithOne(u => u.Staff).HasForeignKey<Staff>(s => s.UserId);
            });

            modelBuilder.Entity<Doctor>(b =>
            {
                b.HasKey(d => d.Id);
                b.Ignore(d => d.Specialty);
                b.Ignore(d => d.ServiceAuthorizations);
                b.Ignore(d => d.ExaminationSlots);
                b.HasOne(d => d.Staff).WithOne(s => s.Doctor).HasForeignKey<Doctor>(d => d.StaffId);
            });

            modelBuilder.Entity<Patient>(b =>
            {
                b.HasKey(p => p.Id);
                b.HasOne(p => p.User).WithOne(u => u.Patient).HasForeignKey<Patient>(p => p.UserId);
            });

            modelBuilder.Entity<PatientFamilyLink>(b =>
            {
                b.HasKey(l => new { l.OwnerPatientId, l.MemberPatientId });
                b.HasOne(l => l.OwnerPatient).WithMany().HasForeignKey(l => l.OwnerPatientId);
                b.HasOne(l => l.MemberPatient).WithMany().HasForeignKey(l => l.MemberPatientId);
            });

            modelBuilder.Entity<Service>(b =>
            {
                b.HasKey(s => s.Id);
                b.Ignore(s => s.Department);
                b.Ignore(s => s.Specialty);
                b.Ignore(s => s.ServicePrices);
            });

            modelBuilder.Entity<HospitalRoom>(b =>
            {
                b.HasKey(r => r.Id);
                b.Ignore(r => r.Department);
            });

            modelBuilder.Entity<ExaminationSlot>(b =>
            {
                b.HasKey(s => s.Id);
                b.Ignore(s => s.Appointments);
                b.HasOne(s => s.Service).WithMany().HasForeignKey(s => s.ServiceId);
                b.HasOne(s => s.Room).WithMany().HasForeignKey(s => s.RoomId);
                b.HasOne(s => s.Doctor).WithMany().HasForeignKey(s => s.DoctorId);
            });

            modelBuilder.Entity<Appointment>(b =>
            {
                b.HasKey(a => a.Id);
                b.HasOne(a => a.Slot).WithMany().HasForeignKey(a => a.SlotId);
                b.HasOne(a => a.Patient).WithMany().HasForeignKey(a => a.PatientId);
            });

            modelBuilder.Entity<Visit>().HasKey(v => v.Id);
            modelBuilder.Entity<QueueEntry>().HasKey(q => q.Id);
        }

        private static NotSupportedException NotUsed()
            => new("DbSet này không được dùng trong PatientIdentityClaimFamilyLinkServiceTests.");
    }

    private sealed class NoopClaimStore : IPatientIdentityClaimStore
    {
        public void Add(PatientIdentityClaim claim) { }
        public Task<PatientIdentityClaim?> GetAsync(long claimId, CancellationToken ct) => Task.FromResult<PatientIdentityClaim?>(null);
        public Task<List<PatientIdentityClaim>> ListByRequesterAsync(long userId, CancellationToken ct) => Task.FromResult(new List<PatientIdentityClaim>());
        public Task<List<PatientIdentityClaim>> ListForReviewAsync(long hospitalId, IReadOnlyList<string> statuses, CancellationToken ct) => Task.FromResult(new List<PatientIdentityClaim>());
        public Task<List<PatientIdentityClaim>> ListByStatusesAsync(IReadOnlyList<string> statuses, CancellationToken ct) => Task.FromResult(new List<PatientIdentityClaim>());
        public Task<bool> HasOpenForUserAsync(long userId, CancellationToken ct) => Task.FromResult(false);
        public Task<int> TryDetachPatientUserAsync(long patientId, long userId, CancellationToken ct) => Task.FromResult(0);
        public Task<int> TryLinkPatientUserAsync(long patientId, long userId, CancellationToken ct) => Task.FromResult(0);
        public Task<int> ArchivePatientAsync(long patientId, CancellationToken ct) => Task.FromResult(0);
        public Task<int> RejectOtherOpenClaimsAsync(long targetPatientId, long exceptClaimId, string note, DateTime decidedAtUtc, CancellationToken ct) => Task.FromResult(0);
        public Task<int> ExpirePendingAsync(DateTime nowUtc, CancellationToken ct) => Task.FromResult(0);
    }

    private sealed class NoopEmailSender : IEmailSender
    {
        public Task SendAsync(string toEmail, string subject, string htmlBody, CancellationToken ct = default)
            => Task.CompletedTask;
    }

    private sealed class NoopAuditLogger : IAuditLogger
    {
        public void Add(long? actorUserId, string action, string entityType, string? entityId, object? changeData, string? ipAddress) { }
    }

    private sealed class RecordingRealtimeAccessRevoker : IRealtimeAccessRevoker
    {
        public List<(long OwnerUserId, long MemberPatientId)> RevokedFamilyMembers { get; } = [];

        public Task RevokeFamilyMemberAccessAsync(long ownerUserId, long memberPatientId, CancellationToken ct = default)
        {
            RevokedFamilyMembers.Add((ownerUserId, memberPatientId));
            return Task.CompletedTask;
        }

        public Task RevokeAppointmentTrackingAsync(long appointmentId, CancellationToken ct = default) => Task.CompletedTask;
        public Task MigrateAppointmentBucketAsync(long appointmentId, long? newServicePointId, long? newRoomId, CancellationToken ct = default) => Task.CompletedTask;
        public Task RevokeUserConnectionsAsync(long userId, string reasonCode = "ACCOUNT_REVOKED", CancellationToken ct = default) => Task.CompletedTask;
    }

    private sealed class FixedTimeProvider(DateTimeOffset now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => now;
    }

    private readonly IdentityClaimTestDbContext _db;
    private readonly RecordingRealtimeAccessRevoker _revoker = new();
    private readonly PatientIdentityClaimService _sut;

    public PatientIdentityClaimFamilyLinkServiceTests()
    {
        var options = new DbContextOptionsBuilder<IdentityClaimTestDbContext>()
            .UseInMemoryDatabase($"identity-claim-family-links-{Guid.NewGuid():N}")
            .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
            .Options;

        _db = new IdentityClaimTestDbContext(options);

        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Auth:OtpHmacSecret"] = "unit-test-otp-secret-key-for-identity-claims",
            })
            .Build();

        var otpService = new AuthOtpService(
            _db,
            new NoopEmailSender(),
            config,
            NullLogger<AuthOtpService>.Instance,
            new NoopAuditLogger());

        _sut = new PatientIdentityClaimService(
            _db,
            new NoopClaimStore(),
            otpService,
            new FixedTimeProvider(new DateTimeOffset(2026, 12, 9, 14, 0, 0, TimeSpan.Zero)),
            Options.Create(new AuthSecurityOptions()),
            _revoker);
    }

    public void Dispose() => _db.Dispose();

    private async Task SeedStaffActorsAsync()
    {
        _db.Hospitals.AddRange(
            new Hospital { Id = 1, HospitalCode = "HOSP-01", Name = "Bệnh viện A", IsActive = true },
            new Hospital { Id = 2, HospitalCode = "HOSP-02", Name = "Bệnh viện B", IsActive = true });

        var verifyPerm = new Permission { Id = 1, Code = PermissionCodes.PatientIdentityVerify };
        var patientPerm = new Permission { Id = 2, Code = "PATIENT_SELF" };
        var receptionRole = new Role { Id = 1, Code = RoleNames.Reception, Name = "Lễ tân" };
        var adminRole = new Role { Id = 2, Code = RoleNames.SystemAdmin, Name = "System Admin" };
        var patientRole = new Role { Id = 3, Code = RoleNames.Patient, Name = "Bệnh nhân" };

        _db.Permissions.AddRange(verifyPerm, patientPerm);
        _db.Roles.AddRange(receptionRole, adminRole, patientRole);
        _db.RolePermissions.AddRange(
            new RolePermission { RoleId = receptionRole.Id, PermissionId = verifyPerm.Id },
            new RolePermission { RoleId = adminRole.Id, PermissionId = verifyPerm.Id },
            new RolePermission { RoleId = patientRole.Id, PermissionId = patientPerm.Id });

        _db.Users.AddRange(
            new User { Id = 101, Email = "rec1@medflow.test", AccountStatus = AccountStatus.ACTIVE },
            new User { Id = 102, Email = "rec2@medflow.test", AccountStatus = AccountStatus.ACTIVE },
            new User { Id = 103, Email = "sysadmin@medflow.test", AccountStatus = AccountStatus.ACTIVE },
            new User { Id = 104, Email = "patient@medflow.test", AccountStatus = AccountStatus.ACTIVE });

        _db.UserRoles.AddRange(
            new UserRole { UserId = 101, RoleId = receptionRole.Id },
            new UserRole { UserId = 102, RoleId = receptionRole.Id },
            new UserRole { UserId = 103, RoleId = adminRole.Id },
            new UserRole { UserId = 104, RoleId = patientRole.Id });

        _db.Staff.AddRange(
            new Staff { Id = 201, UserId = 101, HospitalId = 1, StaffCode = "STF-01", FullName = "Lễ tân A", Status = "ACTIVE" },
            new Staff { Id = 202, UserId = 102, HospitalId = 2, StaffCode = "STF-02", FullName = "Lễ tân B", Status = "ACTIVE" });

        await _db.SaveChangesAsync();
    }

    private async Task SeedSampleLinksAsync()
    {
        var ownerH1 = new Patient
        {
            Id = 1,
            UserId = 104,
            PatientCode = "PAT-0001",
            FullName = "Nguyễn Văn An",
            DateOfBirth = new DateOnly(1980, 2, 2),
            Gender = "MALE",
            IdentificationHash = "sensitive-hash-owner-1",
            IdentificationLast4 = "9999",
            Status = "ACTIVE",
        };
        var memberPendingH1 = new Patient
        {
            Id = 2,
            PatientCode = "PAT-0002",
            FullName = "Ngọc Đức",
            DateOfBirth = new DateOnly(2003, 10, 14),
            Gender = "MALE",
            IdentificationHash = "sensitive-hash-member-2",
            IdentificationLast4 = "1234",
            Status = "ACTIVE",
        };
        var memberPendingH2 = new Patient
        {
            Id = 3,
            PatientCode = "PAT-0003",
            FullName = "Trần Thị Bình",
            DateOfBirth = new DateOnly(1992, 5, 1),
            Gender = "FEMALE",
            Status = "ACTIVE",
        };
        var ownerH2 = new Patient
        {
            Id = 4,
            PatientCode = "PAT-0004",
            FullName = "Lê Hoàng Nam",
            DateOfBirth = new DateOnly(1975, 1, 1),
            Gender = "MALE",
            Status = "ACTIVE",
        };
        var memberVerified = new Patient
        {
            Id = 5,
            PatientCode = "PAT-0005",
            FullName = "Phạm Minh Châu",
            Status = "ACTIVE",
        };
        var memberRevoked = new Patient
        {
            Id = 6,
            PatientCode = "PAT-0006",
            FullName = "Đã Hủy",
            Status = "ACTIVE",
        };

        _db.Patients.AddRange(ownerH1, memberPendingH1, memberPendingH2, ownerH2, memberVerified, memberRevoked);

        // Hospital affiliation via Visit / HospitalRoom:
        // Patient 1 (ownerH1) & Patient 2 (memberPendingH1) -> Hospital 1
        // Patient 4 (ownerH2) & Patient 3 (memberPendingH2) -> Hospital 2
        _db.HospitalRooms.AddRange(
            new HospitalRoom { Id = 1, HospitalId = 1, RoomCode = "RM-1", Name = "Phòng 1" },
            new HospitalRoom { Id = 2, HospitalId = 2, RoomCode = "RM-2", Name = "Phòng 2" });
        _db.Visits.AddRange(
            new Visit { Id = 1, PatientId = 1, ExaminationRoomId = 1, Status = "COMPLETED" },
            new Visit { Id = 2, PatientId = 4, ExaminationRoomId = 2, Status = "COMPLETED" });

        _db.PatientFamilyLinks.AddRange(
            new PatientFamilyLink
            {
                OwnerPatientId = 1,
                MemberPatientId = 2,
                Relationship = "CHILD",
                VerificationStatus = "PENDING",
                MemberCreatedByOwner = false,
            },
            new PatientFamilyLink
            {
                OwnerPatientId = 4,
                MemberPatientId = 3,
                Relationship = "SPOUSE",
                VerificationStatus = "PENDING",
                MemberCreatedByOwner = true,
            },
            new PatientFamilyLink
            {
                OwnerPatientId = 1,
                MemberPatientId = 5,
                Relationship = "PARENT",
                VerificationStatus = "VERIFIED",
                VerificationMethod = "STAFF",
                MemberCreatedByOwner = false,
            },
            new PatientFamilyLink
            {
                OwnerPatientId = 1,
                MemberPatientId = 6,
                Relationship = "CHILD",
                VerificationStatus = "PENDING",
                RevokedAt = new DateTime(2026, 12, 1, 8, 0, 0),
            });

        _db.AuditLogs.Add(new AuditLog
        {
            ActorUserId = 104,
            Action = FamilyProfileService.PendingReviewAuditAction,
            EntityType = "PATIENT_FAMILY_LINK",
            EntityId = "1:2",
            ChangeData = """{"existingPatientMatched":true,"fullNameMatched":true,"birthDateMatched":false,"demographicsMatched":false,"requestedFullName":"NGOC DUC"}""",
            OccurredAt = new DateTime(2026, 12, 9, 10, 0, 0, DateTimeKind.Utc),
        });

        await _db.SaveChangesAsync();
    }

    [Fact]
    public async Task GetPendingFamilyLinks_ReceptionStaff_ReturnsHospitalScopedPendingLinksWithAuditMetadata()
    {
        await SeedStaffActorsAsync();
        await SeedSampleLinksAsync();

        var result = await _sut.GetPendingFamilyLinksAsync(101);

        var item = Assert.Single(result);
        Assert.Equal("1:2", item.LinkId);
        Assert.Equal(1, item.OwnerPatientId);
        Assert.Equal("PAT-0001", item.OwnerPatientCode);
        Assert.Equal("Nguyễn Văn An", item.OwnerFullName);
        Assert.Equal(2, item.MemberPatientId);
        Assert.Equal("PAT-0002", item.MemberPatientCode);
        Assert.Equal("Ngọc Đức", item.MemberFullName);
        Assert.Equal(new DateOnly(2003, 10, 14), item.MemberDateOfBirth);
        Assert.Equal("MALE", item.MemberGender);
        Assert.Equal("CHILD", item.Relationship);
        Assert.Equal("PENDING", item.VerificationStatus);
        Assert.False(item.MemberCreatedByOwner);
        Assert.True(item.ExistingPatientMatched);
        Assert.True(item.FullNameMatched);
        Assert.False(item.BirthDateMatched);
        Assert.False(item.DemographicsMatched);
        Assert.Equal("NGOC DUC", item.RequestedFullName);

        var dtoPropertyNames = typeof(StaffPendingFamilyLinkDto).GetProperties().Select(p => p.Name).ToArray();
        Assert.DoesNotContain(dtoPropertyNames, n => n.Contains("Identification", StringComparison.OrdinalIgnoreCase)
            || n.Contains("Cccd", StringComparison.OrdinalIgnoreCase)
            || n.Contains("Last4", StringComparison.OrdinalIgnoreCase));
    }

    [Fact]
    public async Task GetPendingFamilyLinks_SystemAdmin_ReturnsAllPendingLinksAcrossHospitals()
    {
        await SeedStaffActorsAsync();
        await SeedSampleLinksAsync();

        var result = await _sut.GetPendingFamilyLinksAsync(103);

        Assert.Equal(2, result.Count);
        Assert.Equal(new[] { "1:2", "4:3" }, result.Select(r => r.LinkId).ToArray());
    }

    [Fact]
    public async Task GetPendingFamilyLinks_NonStaffUser_ThrowsForbidden()
    {
        await SeedStaffActorsAsync();
        await SeedSampleLinksAsync();

        await Assert.ThrowsAsync<ForbiddenException>(() => _sut.GetPendingFamilyLinksAsync(104));
    }

    [Fact]
    public async Task RejectFamilyLink_ValidPendingLink_MarksRejectedSetsRevokedAtWritesAuditAndRevokesRealtime()
    {
        await SeedStaffActorsAsync();
        await SeedSampleLinksAsync();

        var response = await _sut.RejectFamilyLinkAsync(
            101,
            "1:2",
            new RejectFamilyLinkRequest("Thông tin giấy tờ không khớp hồ sơ"));

        Assert.Equal(1, response.OwnerPatientId);
        Assert.Equal(2, response.MemberPatientId);
        Assert.Equal("REJECTED", response.VerificationStatus);
        Assert.Equal(201, response.RejectedByStaffId);
        Assert.Equal("Thông tin giấy tờ không khớp hồ sơ", response.Reason);

        var link = await _db.PatientFamilyLinks.FirstAsync(l => l.OwnerPatientId == 1 && l.MemberPatientId == 2);
        Assert.Equal("REJECTED", link.VerificationStatus);
        Assert.NotNull(link.RevokedAt);

        var audit = await _db.AuditLogs.FirstOrDefaultAsync(a => a.Action == "PATIENT_FAMILY_LINK_REJECTED");
        Assert.NotNull(audit);
        Assert.Equal("PATIENT_FAMILY_LINK", audit!.EntityType);
        Assert.Equal("1:2", audit.EntityId);
        Assert.Equal(101, audit.ActorUserId);
        using var auditJson = JsonDocument.Parse(audit.ChangeData!);
        Assert.Equal("Thông tin giấy tờ không khớp hồ sơ", auditJson.RootElement.GetProperty("reason").GetString());

        Assert.Single(_revoker.RevokedFamilyMembers, (104L, 2L));

        var remaining = await _sut.GetPendingFamilyLinksAsync(101);
        Assert.Empty(remaining);
    }

    [Fact]
    public async Task RejectFamilyLink_ShortReason_ThrowsValidationException()
    {
        await SeedStaffActorsAsync();
        await SeedSampleLinksAsync();

        await Assert.ThrowsAsync<ValidationException>(() =>
            _sut.RejectFamilyLinkAsync(101, "1:2", new RejectFamilyLinkRequest("Sai")));
    }

    [Fact]
    public async Task RejectFamilyLink_DifferentHospitalReception_ThrowsForbidden()
    {
        await SeedStaffActorsAsync();
        await SeedSampleLinksAsync();

        await Assert.ThrowsAsync<ForbiddenException>(() =>
            _sut.RejectFamilyLinkAsync(102, "1:2", new RejectFamilyLinkRequest("Không thuộc bệnh viện")));
    }

    [Fact]
    public async Task RejectFamilyLink_AlreadyVerifiedLink_ThrowsConflict()
    {
        await SeedStaffActorsAsync();
        await SeedSampleLinksAsync();

        await Assert.ThrowsAsync<ConflictException>(() =>
            _sut.RejectFamilyLinkAsync(101, "1:5", new RejectFamilyLinkRequest("Liên kết đã xác minh rồi")));
    }

    [Fact]
    public async Task VerifyFamilyLink_ValidPendingLink_MarksVerifiedAndRemovesFromQueue()
    {
        await SeedStaffActorsAsync();
        await SeedSampleLinksAsync();

        var verifyRes = await _sut.VerifyFamilyLinkAsync(101, "1:2", new VerifyFamilyLinkRequest(1, 2));

        Assert.Equal(1, verifyRes.OwnerPatientId);
        Assert.Equal(2, verifyRes.MemberPatientId);
        Assert.Equal("VERIFIED", verifyRes.VerificationStatus);
        Assert.Equal("STAFF", verifyRes.VerificationMethod);
        Assert.Equal(201, verifyRes.VerifiedByStaffId);

        var remaining = await _sut.GetPendingFamilyLinksAsync(101);
        Assert.Empty(remaining);
    }
}
