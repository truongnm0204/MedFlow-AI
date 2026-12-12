using System.Text.Json;
using MedFlow.Application.DTOs.Patients;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Services.IdentityClaims;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Enums;
using MedFlow.Domain.Exceptions;
using MedFlow.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;

namespace MedFlow.UnitTests.Patients;

public sealed class PatientIdentityClaimServiceTests : IDisposable
{
    private sealed class StubClaimStore : IPatientIdentityClaimStore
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

    private sealed class FixedClock : TimeProvider
    {
        private readonly DateTimeOffset _utcNow;
        public FixedClock(DateTimeOffset utcNow) => _utcNow = utcNow;
        public override DateTimeOffset GetUtcNow() => _utcNow;
    }

    private readonly MedFlowDbContext _db;
    private readonly PatientIdentityClaimService _sut;

    public PatientIdentityClaimServiceTests()
    {
        var clock = new FixedClock(new DateTimeOffset(2026, 12, 10, 2, 0, 0, TimeSpan.Zero));
        _db = new MedFlowDbContext(
            new DbContextOptionsBuilder<MedFlowDbContext>()
                .UseInMemoryDatabase($"IdentityClaimServiceTests_{Guid.NewGuid():N}")
                .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
                .Options,
            clock);
        _sut = new PatientIdentityClaimService(
            _db,
            new StubClaimStore(),
            null!,
            clock);
    }

    public void Dispose() => _db.Dispose();

    private async Task<(User StaffUser, Patient Owner, Patient Member)> SeedStaffAndPendingLinkAsync(
        long staffHospitalId = 1,
        long? affiliatedHospitalId = null)
    {
        _db.Hospitals.Add(new Hospital { Id = 1, HospitalCode = "H1", Name = "Bệnh viện 1", IsActive = true });
        if (staffHospitalId != 1 && !_db.Hospitals.Local.Any(h => h.Id == staffHospitalId))
        {
            _db.Hospitals.Add(new Hospital { Id = staffHospitalId, HospitalCode = $"H{staffHospitalId}", Name = $"Bệnh viện {staffHospitalId}", IsActive = true });
        }
        if (affiliatedHospitalId.HasValue && !_db.Hospitals.Local.Any(h => h.Id == affiliatedHospitalId.Value))
        {
            _db.Hospitals.Add(new Hospital { Id = affiliatedHospitalId.Value, HospitalCode = $"H{affiliatedHospitalId.Value}", Name = $"Bệnh viện {affiliatedHospitalId.Value}", IsActive = true });
        }

        var role = new Role { Id = 10, Code = RoleNames.Reception, Name = "Reception" };
        var perm = new Permission { Id = 10, Code = PermissionCodes.PatientIdentityVerify };
        var staffUser = new User { Id = 100, Email = "rec@test.com", AccountStatus = AccountStatus.ACTIVE };
        var staff = new Staff { Id = 100, UserId = 100, HospitalId = staffHospitalId, StaffCode = "STF-100", FullName = "Lễ tân", Status = "ACTIVE" };
        _db.Roles.Add(role);
        _db.Permissions.Add(perm);
        _db.RolePermissions.Add(new RolePermission { RoleId = role.Id, PermissionId = perm.Id });
        _db.Users.Add(staffUser);
        _db.UserRoles.Add(new UserRole { UserId = staffUser.Id, RoleId = role.Id });
        _db.Staff.Add(staff);

        var owner = new Patient
        {
            Id = 200,
            PatientCode = "PAT-OWNER",
            FullName = "Nguyễn Văn Chủ",
            Status = "ACTIVE",
        };
        var member = new Patient
        {
            Id = 201,
            PatientCode = "PAT-MEM",
            FullName = "Bé Thân",
            DateOfBirth = new DateOnly(2019, 8, 15),
            Gender = "FEMALE",
            IdentificationHashHmac = "secret-hmac-should-not-leak",
            IdentificationHash = "secret-sha-should-not-leak",
            Status = "ACTIVE",
        };
        _db.Patients.AddRange(owner, member);
        _db.PatientFamilyLinks.Add(new PatientFamilyLink
        {
            OwnerPatientId = owner.Id,
            MemberPatientId = member.Id,
            Relationship = "CHILD",
            VerificationStatus = "PENDING",
            MemberCreatedByOwner = true,
        });
        _db.AuditLogs.Add(new AuditLog
        {
            ActorUserId = 1,
            Action = "FAMILY_LINK_PENDING_REVIEW",
            EntityType = "PATIENT_FAMILY_LINK",
            EntityId = "200:201",
            ChangeData = JsonSerializer.Serialize(new
            {
                existingPatientMatched = true,
                fullNameMatched = true,
                birthDateMatched = false,
                demographicsMatched = false,
                requestedFullName = "Bé Thân",
            }),
            OccurredAt = new DateTime(2026, 12, 10, 1, 30, 0, DateTimeKind.Utc),
        });

        if (affiliatedHospitalId.HasValue)
        {
            var dept = new Department { Id = 300, HospitalId = affiliatedHospitalId.Value, DepartmentCode = "D300", Name = "Khoa", IsActive = true };
            var room = new HospitalRoom { Id = 300, HospitalId = affiliatedHospitalId.Value, DepartmentId = 300, RoomCode = "RM-300", Name = "P300", RoomType = "EXAMINATION", Status = "ACTIVE" };
            var svc = new Service { Id = 300, HospitalId = affiliatedHospitalId.Value, DepartmentId = 300, ServiceCode = "SV-300", Name = "Kham", ServiceType = "EXAMINATION", IsActive = true };
            var slot = new ExaminationSlot { Id = 300, ServiceId = 300, RoomId = 300, StartsAt = new DateTime(2026, 12, 10, 9, 0, 0), EndsAt = new DateTime(2026, 12, 10, 9, 30, 0), Status = "OPEN" };
            var appt = new Appointment { Id = 300, PatientId = owner.Id, SlotId = 300, Status = "BOOKED" };
            _db.Departments.Add(dept);
            _db.HospitalRooms.Add(room);
            _db.Services.Add(svc);
            _db.ExaminationSlots.Add(slot);
            _db.Appointments.Add(appt);
        }

        await _db.SaveChangesAsync();
        return (staffUser, owner, member);
    }

    [Fact]
    public async Task GetPendingFamilyLinksAsync_ReturnsAuditMetadataWithoutLeakingHashesAndRespectsHospitalScope()
    {
        var (staffUser, _, _) = await SeedStaffAndPendingLinkAsync(staffHospitalId: 1, affiliatedHospitalId: 1);

        var items = await _sut.GetPendingFamilyLinksAsync(staffUser.Id);

        var item = Assert.Single(items);
        Assert.Equal("200:201", item.LinkId);
        Assert.Equal("PAT-OWNER", item.OwnerPatientCode);
        Assert.Equal("PAT-MEM", item.MemberPatientCode);
        Assert.True(item.HasVerifiedIdentity);
        Assert.True(item.ExistingPatientMatched);
        Assert.True(item.FullNameMatched);
        Assert.False(item.BirthDateMatched);
        Assert.Equal("Bé Thân", item.RequestedFullName);

        var serialized = JsonSerializer.Serialize(item);
        Assert.DoesNotContain("secret-hmac", serialized, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("secret-sha", serialized, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task GetPendingFamilyLinksAsync_ExcludesOtherHospitalLinksAndBlocksRequestedOtherHospital()
    {
        var (staffUser, _, _) = await SeedStaffAndPendingLinkAsync(staffHospitalId: 1, affiliatedHospitalId: 2);

        var items = await _sut.GetPendingFamilyLinksAsync(staffUser.Id);
        Assert.Empty(items);

        await Assert.ThrowsAsync<ForbiddenException>(() =>
            _sut.GetPendingFamilyLinksAsync(staffUser.Id, hospitalId: 2));
    }

    [Fact]
    public async Task RejectFamilyLinkAsync_PersistsReasonKeepsLinkVisibleLogsAuditAndRejectsShortReason()
    {
        var (staffUser, _, _) = await SeedStaffAndPendingLinkAsync(staffHospitalId: 1, affiliatedHospitalId: 1);

        await Assert.ThrowsAsync<ValidationException>(() =>
            _sut.RejectFamilyLinkAsync(staffUser.Id, "200:201", new RejectFamilyLinkRequest("ngắn")));

        var rejected = await _sut.RejectFamilyLinkAsync(
            staffUser.Id,
            "200:201",
            new RejectFamilyLinkRequest("Không khớp giấy khai sinh bản gốc"));

        Assert.Equal("REJECTED", rejected.VerificationStatus);
        var link = await _db.PatientFamilyLinks.FirstAsync(l => l.OwnerPatientId == 200 && l.MemberPatientId == 201);
        Assert.Equal("REJECTED", link.VerificationStatus);
        // REJECTED không revoke: chủ hồ sơ vẫn thấy trên trang gia đình kèm lý do từ chối.
        Assert.Null(link.RevokedAt);

        var audit = await _db.AuditLogs.FirstOrDefaultAsync(a =>
            a.Action == "PATIENT_FAMILY_LINK_REJECTED" && a.EntityId == "200:201");
        Assert.NotNull(audit);
    }

    [Fact]
    public async Task GetPendingFamilyLinksAsync_NoAffiliation_ReceptionSeesNothing()
    {
        // Bệnh nhân tự đăng ký online, chưa khám/đặt lịch ở bệnh viện nào → link PENDING
        // không xuất hiện trong hàng đợi của bất kỳ lễ tân nào (không còn lọt quyền liên cơ sở).
        var (staffUser, _, _) = await SeedStaffAndPendingLinkAsync(staffHospitalId: 1, affiliatedHospitalId: null);

        var items = await _sut.GetPendingFamilyLinksAsync(staffUser.Id);

        Assert.Empty(items);
    }

    [Fact]
    public async Task VerifyFamilyLinkAsync_NoAffiliation_ReceptionForbidden()
    {
        var (staffUser, _, _) = await SeedStaffAndPendingLinkAsync(staffHospitalId: 1, affiliatedHospitalId: null);

        await Assert.ThrowsAsync<ForbiddenException>(() =>
            _sut.VerifyFamilyLinkAsync(staffUser.Id, "200:201"));

        var link = await _db.PatientFamilyLinks.FirstAsync(l => l.OwnerPatientId == 200 && l.MemberPatientId == 201);
        Assert.Equal("PENDING", link.VerificationStatus);
    }

    [Fact]
    public async Task RejectFamilyLinkAsync_NoAffiliation_ReceptionForbidden()
    {
        var (staffUser, _, _) = await SeedStaffAndPendingLinkAsync(staffHospitalId: 1, affiliatedHospitalId: null);

        await Assert.ThrowsAsync<ForbiddenException>(() =>
            _sut.RejectFamilyLinkAsync(staffUser.Id, "200:201", new RejectFamilyLinkRequest("Không khớp giấy tờ gốc")));

        var link = await _db.PatientFamilyLinks.FirstAsync(l => l.OwnerPatientId == 200 && l.MemberPatientId == 201);
        Assert.Equal("PENDING", link.VerificationStatus);
    }

    [Fact]
    public async Task VerifyFamilyLinkAsync_OtherHospitalAffiliation_ReceptionForbidden()
    {
        // Bệnh nhân liên quan tới bệnh viện 2; lễ tân bệnh viện 1 không được xác minh.
        var (staffUser, _, _) = await SeedStaffAndPendingLinkAsync(staffHospitalId: 1, affiliatedHospitalId: 2);

        await Assert.ThrowsAsync<ForbiddenException>(() =>
            _sut.VerifyFamilyLinkAsync(staffUser.Id, "200:201"));
    }

    [Fact]
    public async Task VerifyFamilyLinkAsync_AffiliatedHospital_ReceptionCanVerify()
    {
        var (staffUser, _, _) = await SeedStaffAndPendingLinkAsync(staffHospitalId: 1, affiliatedHospitalId: 1);

        var verified = await _sut.VerifyFamilyLinkAsync(staffUser.Id, "200:201");

        Assert.Equal("VERIFIED", verified.VerificationStatus);
    }

    [Fact]
    public async Task RejectFamilyLinkAsync_PersistsReasonAndKeepsLinkVisibleForOwner()
    {
        var (staffUser, _, _) = await SeedStaffAndPendingLinkAsync(staffHospitalId: 1, affiliatedHospitalId: 1);

        var rejected = await _sut.RejectFamilyLinkAsync(
            staffUser.Id,
            "200:201",
            new RejectFamilyLinkRequest("Không khớp giấy khai sinh bản gốc"));

        Assert.Equal("REJECTED", rejected.VerificationStatus);
        var link = await _db.PatientFamilyLinks.FirstAsync(l => l.OwnerPatientId == 200 && l.MemberPatientId == 201);
        Assert.Equal("REJECTED", link.VerificationStatus);
        // Link bị từ chối KHÔNG bị revoke: chủ hồ sơ vẫn thấy trên trang gia đình kèm lý do.
        Assert.Null(link.RevokedAt);
        Assert.Equal("Không khớp giấy khai sinh bản gốc", link.RejectionReason);
    }

    [Fact]
    public async Task GetPendingFamilyLinksAsync_SystemAdminSeesAllEvenWithoutAffiliation()
    {
        var (staffUser, _, _) = await SeedStaffAndPendingLinkAsync(staffHospitalId: 1, affiliatedHospitalId: null);
        var sysRole = new Role { Id = 11, Code = RoleNames.SystemAdmin, Name = "SystemAdmin" };
        var sysUser = new User { Id = 101, Email = "sys@test.com", AccountStatus = AccountStatus.ACTIVE };
        _db.Roles.Add(sysRole);
        _db.Users.Add(sysUser);
        _db.UserRoles.Add(new UserRole { UserId = sysUser.Id, RoleId = sysRole.Id });
        // SYSTEM_ADMIN đủ quyền nhờ permission PatientIdentityVerify gán qua role SystemAdmin.
        _db.RolePermissions.Add(new RolePermission { RoleId = sysRole.Id, PermissionId = 10 });
        await _db.SaveChangesAsync();

        var items = await _sut.GetPendingFamilyLinksAsync(sysUser.Id);

        Assert.Single(items);
    }
}
