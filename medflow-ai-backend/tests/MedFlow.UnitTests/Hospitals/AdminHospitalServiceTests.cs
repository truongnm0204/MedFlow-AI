using MedFlow.Application.DTOs.Hospitals;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Services.Hospitals;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Enums;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;

namespace MedFlow.UnitTests.Hospitals;

public sealed class AdminHospitalServiceTests : IDisposable
{
    private sealed class HospitalTestDbContext : DbContext, IApplicationDbContext
    {
        public HospitalTestDbContext(DbContextOptions<HospitalTestDbContext> options)
            : base(options)
        {
        }

        private static NotSupportedException NotUsed() => new("Not needed for AdminHospitalService unit tests.");

        public DbSet<User> Users => Set<User>();
        public DbSet<Role> Roles => Set<Role>();
        public DbSet<Permission> Permissions => Set<Permission>();
        public DbSet<UserRole> UserRoles => Set<UserRole>();
        public DbSet<RolePermission> RolePermissions => Set<RolePermission>();
        public DbSet<Patient> Patients => throw NotUsed();
        public DbSet<Staff> Staff => Set<Staff>();
        public DbSet<Doctor> Doctors => throw NotUsed();
        public DbSet<DoctorServiceAuthorization> DoctorServiceAuthorizations => throw NotUsed();
        public DbSet<ExaminationSlot> ExaminationSlots => throw NotUsed();
        public DbSet<AuthSession> AuthSessions => throw NotUsed();
        public DbSet<AuthVerificationChallenge> AuthVerificationChallenges => throw NotUsed();
        public DbSet<AuditLog> AuditLogs => Set<AuditLog>();
        public DbSet<Hospital> Hospitals => Set<Hospital>();
        public DbSet<Department> Departments => Set<Department>();
        public DbSet<HospitalRoom> HospitalRooms => Set<HospitalRoom>();
        public DbSet<Specialty> Specialties => throw NotUsed();
        public DbSet<Service> Services => Set<Service>();
        public DbSet<ServicePrice> ServicePrices => throw NotUsed();
        public DbSet<HospitalPolicy> HospitalPolicies => throw NotUsed();
        public DbSet<Appointment> Appointments => throw NotUsed();
        public DbSet<PatientFamilyLink> PatientFamilyLinks => throw NotUsed();
        public DbSet<Visit> Visits => throw NotUsed();
        public DbSet<QueueEntry> QueueEntries => throw NotUsed();
        public DbSet<Payment> Payments => throw NotUsed();

        public Task<IDbContextTransaction> BeginTransactionAsync(CancellationToken ct = default)
            => Database.BeginTransactionAsync(ct);

        protected override void OnModelCreating(ModelBuilder modelBuilder)
        {
            modelBuilder.Ignore<Patient>();
            modelBuilder.Ignore<Doctor>();
            modelBuilder.Ignore<DoctorServiceAuthorization>();
            modelBuilder.Ignore<ExaminationSlot>();
            modelBuilder.Ignore<AuthSession>();
            modelBuilder.Ignore<AuthVerificationChallenge>();
            modelBuilder.Ignore<Specialty>();
            modelBuilder.Ignore<ServicePrice>();
            modelBuilder.Ignore<HospitalPolicy>();
            modelBuilder.Ignore<Appointment>();
            modelBuilder.Ignore<PatientFamilyLink>();
            modelBuilder.Ignore<Visit>();
            modelBuilder.Ignore<QueueEntry>();
            modelBuilder.Ignore<Payment>();

            modelBuilder.Entity<User>().HasKey(u => u.Id);
            modelBuilder.Entity<Role>().HasKey(r => r.Id);
            modelBuilder.Entity<Permission>().HasKey(p => p.Id);
            modelBuilder.Entity<UserRole>().HasKey(ur => new { ur.UserId, ur.RoleId });
            modelBuilder.Entity<RolePermission>().HasKey(rp => new { rp.RoleId, rp.PermissionId });
            modelBuilder.Entity<Hospital>().HasKey(h => h.Id);
            modelBuilder.Entity<Department>().HasKey(d => d.Id);
            modelBuilder.Entity<HospitalRoom>().HasKey(r => r.Id);
            modelBuilder.Entity<Staff>().HasKey(s => s.Id);
            modelBuilder.Entity<Service>().HasKey(s => s.Id);
            modelBuilder.Entity<AuditLog>().HasKey(a => a.Id);
            modelBuilder.Entity<AuditLog>().Ignore(a => a.IpAddress);
        }
    }

    private const long SystemAdminUserId = 1;
    private const long HospitalAdminUserId = 2;

    private readonly HospitalTestDbContext _db;
    private readonly AdminHospitalService _sut;

    public AdminHospitalServiceTests()
    {
        var options = new DbContextOptionsBuilder<HospitalTestDbContext>()
            .UseInMemoryDatabase($"AdminHospitalTests_{Guid.NewGuid()}")
            .Options;

        _db = new HospitalTestDbContext(options);
        _db.Database.EnsureCreated();
        SeedData();

        _sut = new AdminHospitalService(_db);
    }

    public void Dispose()
    {
        _db.Database.EnsureDeleted();
        _db.Dispose();
    }

    private void SeedData()
    {
        _db.Roles.AddRange(
            new Role { Id = 1, Code = RoleNames.SystemAdmin, Name = "System Admin" },
            new Role { Id = 2, Code = RoleNames.HospitalAdmin, Name = "Hospital Admin" });

        _db.Users.AddRange(
            new User
            {
                Id = SystemAdminUserId,
                Email = "sysadmin@medflow.test",
                PasswordHash = "hash",
                AccountStatus = AccountStatus.ACTIVE,
            },
            new User
            {
                Id = HospitalAdminUserId,
                Email = "hospadmin@medflow.test",
                PasswordHash = "hash",
                AccountStatus = AccountStatus.ACTIVE,
            });

        _db.UserRoles.AddRange(
            new UserRole { UserId = SystemAdminUserId, RoleId = 1 },
            new UserRole { UserId = HospitalAdminUserId, RoleId = 2 });

        _db.Hospitals.AddRange(
            new Hospital
            {
                Id = 1,
                HospitalCode = "MF-HN-01",
                Name = "MedFlow Cơ sở 1 - Hà Nội",
                Address = "123 Cầu Giấy, Hà Nội",
                IsActive = true,
            },
            new Hospital
            {
                Id = 2,
                HospitalCode = "MF-HCM-01",
                Name = "MedFlow Cơ sở 2 - TP.HCM",
                Address = "456 Nguyễn Thị Minh Khai, TP.HCM",
                IsActive = true,
            },
            new Hospital
            {
                Id = 3,
                HospitalCode = "MF-DN-01",
                Name = "MedFlow Cơ sở Đà Nẵng",
                Address = "78 Bạch Đằng, Đà Nẵng",
                IsActive = false,
            });

        _db.Departments.Add(new Department
        {
            Id = 10,
            HospitalId = 1,
            DepartmentCode = "GI",
            Name = "Khoa Tiêu hóa",
            IsActive = true,
        });

        _db.SaveChanges();
    }

    [Fact]
    public async Task GetHospitalsAsync_NonSystemAdmin_ThrowsForbiddenException()
    {
        await Assert.ThrowsAsync<ForbiddenException>(() =>
            _sut.GetHospitalsAsync(HospitalAdminUserId, new GetAdminHospitalsRequest()));
    }

    [Fact]
    public async Task GetHospitalsAsync_ReturnsFilteredListAndMetrics()
    {
        var allResult = await _sut.GetHospitalsAsync(SystemAdminUserId, new GetAdminHospitalsRequest());

        Assert.Equal(3, allResult.Total);
        Assert.Equal(3, allResult.Metrics.TotalHospitals);
        Assert.Equal(2, allResult.Metrics.ActiveHospitals);
        Assert.Equal(1, allResult.Metrics.InactiveHospitals);
        Assert.Equal(1, allResult.Metrics.TotalDepartments);

        var activeOnly = await _sut.GetHospitalsAsync(
            SystemAdminUserId,
            new GetAdminHospitalsRequest { Status = "ACTIVE", Keyword = "Hà Nội" });

        Assert.Single(activeOnly.Data);
        Assert.Equal("MF-HN-01", activeOnly.Data[0].HospitalCode);
        Assert.Equal(1, activeOnly.Data[0].ActiveDepartmentsCount);
    }

    [Fact]
    public async Task CreateHospitalAsync_NormalizesCodeCreatesAuditAndRejectsDuplicate()
    {
        var created = await _sut.CreateHospitalAsync(
            SystemAdminUserId,
            new CreateHospitalRequest(" mf-ct-01 ", " MedFlow Cần Thơ ", " 10 Hòa Bình, Cần Thơ ", true));

        Assert.Equal("MF-CT-01", created.HospitalCode);
        Assert.Equal("MedFlow Cần Thơ", created.Name);
        Assert.Equal("10 Hòa Bình, Cần Thơ", created.Address);
        Assert.True(created.IsActive);

        var audit = await _db.AuditLogs.FirstOrDefaultAsync(a => a.Action == "HOSPITAL_CREATED" && a.HospitalId == created.Id);
        Assert.NotNull(audit);

        await Assert.ThrowsAsync<ConflictException>(() =>
            _sut.CreateHospitalAsync(SystemAdminUserId, new CreateHospitalRequest("mf-ct-01", "Trùng mã", null)));
    }

    [Fact]
    public async Task UpdateHospitalAsync_UpdatesFieldsAndLogsAudit()
    {
        var updated = await _sut.UpdateHospitalAsync(
            SystemAdminUserId,
            2,
            new UpdateHospitalRequest("mf-hcm-02", "MedFlow Sài Gòn Mới", "99 Lê Lợi, Q1", true));

        Assert.Equal("MF-HCM-02", updated.HospitalCode);
        Assert.Equal("MedFlow Sài Gòn Mới", updated.Name);
        Assert.Equal("99 Lê Lợi, Q1", updated.Address);

        var audit = await _db.AuditLogs.FirstOrDefaultAsync(a => a.Action == "HOSPITAL_UPDATED" && a.HospitalId == 2);
        Assert.NotNull(audit);
    }

    [Fact]
    public async Task DeactivateHospitalAsync_BlocksWhenActiveDependenciesExistAndAllowsCleanDeactivation()
    {
        var blocked = await Assert.ThrowsAsync<ConflictException>(() =>
            _sut.DeactivateHospitalAsync(SystemAdminUserId, 1));
        Assert.Contains("1 khoa phòng", blocked.Message);

        var deactivated = await _sut.DeactivateHospitalAsync(SystemAdminUserId, 2);
        Assert.False(deactivated.IsActive);

        var reactivated = await _sut.ReactivateHospitalAsync(SystemAdminUserId, 2);
        Assert.True(reactivated.IsActive);
    }

    [Fact]
    public async Task GetScopedHospitalsAsync_ReturnsActiveForSystemAdmin_AndOnlyOwnForHospitalAdmin()
    {
        _db.Staff.Add(new Staff
        {
            Id = 500,
            UserId = HospitalAdminUserId,
            HospitalId = 2,
            StaffCode = "NV-ADM-2",
            FullName = "Admin BV 2",
            Status = "ACTIVE",
        });
        await _db.SaveChangesAsync();

        var sysHospitals = await _sut.GetScopedHospitalsAsync(SystemAdminUserId);
        Assert.Equal(2, sysHospitals.Count);
        Assert.DoesNotContain(sysHospitals, h => h.Id == 3);

        var hospAdminHospitals = await _sut.GetScopedHospitalsAsync(HospitalAdminUserId);
        var single = Assert.Single(hospAdminHospitals);
        Assert.Equal(2, single.Id);
        Assert.Equal("MF-HCM-01", single.HospitalCode);
    }
}
