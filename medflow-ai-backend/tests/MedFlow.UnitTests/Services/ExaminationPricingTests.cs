using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Services;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Services.Pricing;
using MedFlow.Application.Services.Services;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Enums;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;

namespace MedFlow.UnitTests.Services;

public sealed class ExaminationPricingTests : IDisposable
{
    private static readonly DateTime NowLocal = new(2026, 12, 2, 10, 0, 0, DateTimeKind.Unspecified);

    private sealed class FixedTimeProvider : TimeProvider
    {
        public override DateTimeOffset GetUtcNow()
            => new(2026, 12, 2, 3, 0, 0, TimeSpan.Zero);

        public override TimeZoneInfo LocalTimeZone => TimeZoneInfo.Utc;
    }

    private sealed class PricingTestDbContext(DbContextOptions<PricingTestDbContext> options)
        : DbContext(options), IApplicationDbContext
    {
        public DbSet<User> Users => Set<User>();
        public DbSet<Role> Roles => Set<Role>();
        public DbSet<Permission> Permissions => Set<Permission>();
        public DbSet<UserRole> UserRoles => Set<UserRole>();
        public DbSet<RolePermission> RolePermissions => Set<RolePermission>();
        public DbSet<Staff> Staff => Set<Staff>();
        public DbSet<Hospital> Hospitals => Set<Hospital>();
        public DbSet<Service> Services => Set<Service>();
        public DbSet<ServicePrice> ServicePrices => Set<ServicePrice>();
        public DbSet<ExaminationPriceRange> ExaminationPriceRanges => Set<ExaminationPriceRange>();
        public DbSet<DoctorServicePrice> DoctorServicePrices => Set<DoctorServicePrice>();
        public DbSet<Doctor> Doctors => Set<Doctor>();
        public DbSet<DoctorServiceAuthorization> DoctorServiceAuthorizations => Set<DoctorServiceAuthorization>();
        public DbSet<AuditLog> AuditLogs => Set<AuditLog>();
        public DbSet<Visit> Visits => Set<Visit>();
        public DbSet<Appointment> Appointments => Set<Appointment>();
        DbSet<Patient> IApplicationDbContext.Patients => throw NotUsed();
        DbSet<ExaminationSlot> IApplicationDbContext.ExaminationSlots => throw NotUsed();
        DbSet<AuthSession> IApplicationDbContext.AuthSessions => throw NotUsed();
        DbSet<AuthVerificationChallenge> IApplicationDbContext.AuthVerificationChallenges => throw NotUsed();
        DbSet<Department> IApplicationDbContext.Departments => throw NotUsed();
        DbSet<HospitalRoom> IApplicationDbContext.HospitalRooms => throw NotUsed();
        DbSet<Specialty> IApplicationDbContext.Specialties => throw NotUsed();
        DbSet<HospitalPolicy> IApplicationDbContext.HospitalPolicies => throw NotUsed();
        DbSet<PatientFamilyLink> IApplicationDbContext.PatientFamilyLinks => throw NotUsed();
        DbSet<QueueEntry> IApplicationDbContext.QueueEntries => throw NotUsed();
        DbSet<Payment> IApplicationDbContext.Payments => throw NotUsed();

        public Task<Microsoft.EntityFrameworkCore.Storage.IDbContextTransaction> BeginTransactionAsync(CancellationToken ct = default)
            => Database.BeginTransactionAsync(ct);

        private static NotSupportedException NotUsed()
            => new("DbSet not used by ExaminationPricingTests.");

        protected override void OnModelCreating(ModelBuilder modelBuilder)
        {
            modelBuilder.Ignore<Patient>();
            modelBuilder.Ignore<PatientFamilyLink>();
            modelBuilder.Ignore<ExaminationSlot>();
            modelBuilder.Ignore<AuthSession>();
            modelBuilder.Ignore<AuthVerificationChallenge>();
            modelBuilder.Ignore<HospitalRoom>();
            modelBuilder.Ignore<HospitalPolicy>();
            modelBuilder.Ignore<QueueEntry>();
            modelBuilder.Ignore<Payment>();
            modelBuilder.Entity<Department>().HasKey(d => d.Id);
            modelBuilder.Entity<Specialty>().HasKey(s => s.Id);
            modelBuilder.Entity<Hospital>().HasKey(h => h.Id);
            modelBuilder.Entity<User>().HasKey(u => u.Id);
            modelBuilder.Entity<Role>().HasKey(r => r.Id);
            modelBuilder.Entity<Permission>().HasKey(p => p.Id);
            modelBuilder.Entity<UserRole>().HasKey(ur => new { ur.UserId, ur.RoleId });
            modelBuilder.Entity<RolePermission>().HasKey(rp => new { rp.RoleId, rp.PermissionId });
            modelBuilder.Entity<Staff>().HasKey(s => s.Id);
            modelBuilder.Entity<Doctor>(d =>
            {
                d.HasKey(x => x.Id);
                d.HasMany(x => x.ServicePrices).WithOne(p => p.Doctor).HasForeignKey(p => p.DoctorId);
                d.HasMany(x => x.ServiceAuthorizations).WithOne(a => a.Doctor).HasForeignKey(a => a.DoctorId);
            });
            modelBuilder.Entity<DoctorServiceAuthorization>().HasKey(a => new { a.DoctorId, a.ServiceId });
            modelBuilder.Entity<Service>(s =>
            {
                s.HasKey(x => x.Id);
                s.HasOne(x => x.Department).WithMany().HasForeignKey(x => x.DepartmentId);
                s.HasOne(x => x.Specialty).WithMany().HasForeignKey(x => x.SpecialtyId);
                s.HasMany(x => x.ServicePrices).WithOne(p => p.Service).HasForeignKey(p => p.ServiceId);
                s.HasMany(x => x.PriceRanges).WithOne(r => r.Service).HasForeignKey(r => r.ServiceId);
                s.HasMany(x => x.DoctorServicePrices).WithOne(p => p.Service).HasForeignKey(p => p.ServiceId);
            });
            modelBuilder.Entity<ServicePrice>().HasKey(p => p.Id);
            modelBuilder.Entity<ExaminationPriceRange>().HasKey(r => r.Id);
            modelBuilder.Entity<DoctorServicePrice>().HasKey(p => p.Id);
            modelBuilder.Entity<AuditLog>().HasKey(a => a.Id);
            modelBuilder.Entity<Visit>().HasKey(v => v.Id);
            modelBuilder.Entity<Appointment>().HasKey(a => a.Id);
        }
    }

    private readonly PricingTestDbContext _db;
    private readonly FixedTimeProvider _time = new();

    public ExaminationPricingTests()
    {
        var options = new DbContextOptionsBuilder<PricingTestDbContext>()
            .UseInMemoryDatabase($"examination-pricing-{Guid.NewGuid():N}")
            .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
            .Options;

        _db = new PricingTestDbContext(options);
        Seed();
    }

    private void Seed()
    {
        _db.Hospitals.Add(new Hospital { Id = 1, HospitalCode = "HOS-01", Name = "Bệnh viện kiểm thử", IsActive = true });
        _db.Permissions.Add(new Permission { Id = 1, Code = Domain.Constants.PermissionCodes.HospitalConfig });
        _db.Roles.Add(new Role { Id = 1, Code = Domain.Constants.RoleNames.HospitalAdmin, Name = "Quản trị bệnh viện" });
        _db.Roles.Add(new Role { Id = 2, Code = Domain.Constants.RoleNames.Doctor, Name = "Bác sĩ" });
        _db.RolePermissions.Add(new RolePermission { RoleId = 1, PermissionId = 1 });

        _db.Users.Add(new User
        {
            Id = 10,
            Email = "admin-pricing@medflow.test",
            AccountStatus = AccountStatus.ACTIVE,
        });
        _db.Users.Add(new User
        {
            Id = 11,
            Email = "doctor-pricing@medflow.test",
            AccountStatus = AccountStatus.ACTIVE,
        });
        _db.UserRoles.Add(new UserRole { UserId = 10, RoleId = 1 });
        _db.UserRoles.Add(new UserRole { UserId = 11, RoleId = 2 });

        _db.Staff.Add(new Staff
        {
            Id = 10,
            UserId = 10,
            HospitalId = 1,
            FullName = "Quản trị giá",
            Status = "ACTIVE",
        });
        _db.Staff.Add(new Staff
        {
            Id = 20,
            UserId = 11,
            HospitalId = 1,
            FullName = "Bác sĩ giá",
            Status = "ACTIVE",
        });

        _db.Services.Add(new Service
        {
            Id = 100,
            HospitalId = 1,
            ServiceCode = "EX-PRICE-TEST",
            Name = "Khám kiểm thử giá",
            ServiceType = "EXAMINATION",
            IsActive = true,
        });
        _db.ServicePrices.Add(new ServicePrice
        {
            Id = 1,
            ServiceId = 100,
            PriceAmount = 200_000m,
            EffectiveFrom = new DateTime(2020, 1, 1, 0, 0, 0, DateTimeKind.Unspecified),
            EffectiveTo = null,
        });
        _db.ExaminationPriceRanges.Add(new ExaminationPriceRange
        {
            Id = 1,
            ServiceId = 100,
            MinPrice = 100_000m,
            MaxPrice = 300_000m,
            EffectiveFrom = new DateTime(2020, 1, 1, 0, 0, 0, DateTimeKind.Unspecified),
            EffectiveTo = null,
            Reason = "Khung giá kiểm thử",
            CreatedAt = NowLocal,
        });

        _db.Doctors.Add(new Doctor
        {
            Id = 200,
            HospitalId = 1,
            StaffId = 20,
            DoctorCode = "DOC-PRICE",
            ProfessionalTitle = "ThS.BS",
            IsActive = true,
        });
        _db.DoctorServiceAuthorizations.Add(new DoctorServiceAuthorization
        {
            DoctorId = 200,
            ServiceId = 100,
            IsActive = true,
        });
        _db.DoctorServicePrices.Add(new DoctorServicePrice
        {
            Id = 1,
            DoctorId = 200,
            ServiceId = 100,
            PriceAmount = 250_000m,
            EffectiveFrom = new DateTime(2020, 1, 1, 0, 0, 0, DateTimeKind.Unspecified),
            EffectiveTo = null,
            Reason = "Giá bác sĩ kiểm thử",
            CreatedAt = NowLocal,
        });

        _db.SaveChanges();
    }

    [Fact]
    public async Task ResolveCurrent_PrefersActiveDoctorPrice_OverServiceDefault()
    {
        var quote = await ExaminationPriceResolver.TryResolveCurrentAsync(_db, 100, 200, NowLocal);

        Assert.NotNull(quote);
        Assert.Equal(250_000m, quote!.Amount);
        Assert.Equal(Domain.Constants.ExaminationPriceSources.DoctorService, quote.Source);
        Assert.Equal(200, quote.DoctorId);
        Assert.StartsWith("DOC:", quote.Version);
    }

    [Fact]
    public async Task ResolveCurrent_ExpiredDoctorPrice_FallsBackToServiceDefault()
    {
        var doctorPrice = await _db.DoctorServicePrices.SingleAsync();
        doctorPrice.EffectiveTo = NowLocal.AddDays(-1);
        await _db.SaveChangesAsync();

        var quote = await ExaminationPriceResolver.TryResolveCurrentAsync(_db, 100, 200, NowLocal);

        Assert.NotNull(quote);
        Assert.Equal(200_000m, quote!.Amount);
        Assert.Equal(Domain.Constants.ExaminationPriceSources.ServiceDefault, quote.Source);
        Assert.Null(quote.DoctorId);
        Assert.StartsWith("SVC:", quote.Version);
    }

    [Fact]
    public async Task ResolveCurrent_DoctorPriceOutsideFrame_ThrowsValidation()
    {
        var doctorPrice = await _db.DoctorServicePrices.SingleAsync();
        doctorPrice.PriceAmount = 400_000m;
        await _db.SaveChangesAsync();

        var ex = await Assert.ThrowsAsync<ValidationException>(
            () => ExaminationPriceResolver.TryResolveCurrentAsync(_db, 100, 200, NowLocal));

        Assert.Contains("khung giá", ex.Message, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task ReadConfirmedVisitPrice_ReturnsSnapshot_NotCurrentSchedule()
    {
        var visit = new Visit
        {
            Id = 500,
            ConfirmedPriceAmount = 250_000m,
            ConfirmedPriceSource = Domain.Constants.ExaminationPriceSources.DoctorService,
            ConfirmedPriceAt = NowLocal,
        };
        var servicePrice = await _db.ServicePrices.SingleAsync();
        servicePrice.PriceAmount = 900_000m;
        await _db.SaveChangesAsync();

        var amount = await ExaminationPriceResolver.TryReadConfirmedVisitPriceAsync(_db, visit);

        Assert.Equal(250_000m, amount);
    }

    [Fact]
    public async Task SetDoctorPrice_OutsideFrame_IsRejected()
    {
        var sut = new ExaminationPricingAdminService(_db, _time);

        var ex = await Assert.ThrowsAsync<ValidationException>(() => sut.SetDoctorServicePriceAsync(
            10,
            "EX-PRICE-TEST",
            "DOC-PRICE",
            new SetDoctorServicePriceRequest(PriceAmount: 350_000m, Reason: "Điều chỉnh giá bác sĩ")));

        Assert.Contains("khung", ex.Message, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain(
            await _db.DoctorServicePrices.Where(p => p.PriceAmount == 350_000m).ToListAsync(),
            p => p.EffectiveTo is null);
    }

    [Fact]
    public async Task SetFrame_BlockedWhenDoctorPriceOutside_ListsAffectedDoctor()
    {
        var servicePrice = await _db.ServicePrices.SingleAsync();
        servicePrice.PriceAmount = 270_000m;
        await _db.SaveChangesAsync();

        var sut = new ExaminationPricingAdminService(_db, _time);
        var ex = await Assert.ThrowsAsync<ValidationException>(() => sut.SetServicePriceRangeAsync(
            10,
            "EX-PRICE-TEST",
            new SetExaminationPriceRangeRequest(
                MinPrice: 260_000m,
                MaxPrice: 400_000m,
                Reason: "Điều chỉnh khung giá dịch vụ")));

        Assert.Contains("DOC-PRICE", ex.Message);
        var activeRange = await _db.ExaminationPriceRanges.SingleAsync(r => r.EffectiveTo == null);
        Assert.Equal(100_000m, activeRange.MinPrice);
        Assert.Equal(300_000m, activeRange.MaxPrice);
    }

    [Fact]
    public async Task SetFrame_AllowsWhenDefaultAndDoctorPricesInside_AndAudits()
    {
        var sut = new ExaminationPricingAdminService(_db, _time);

        var result = await sut.SetServicePriceRangeAsync(
            10,
            "EX-PRICE-TEST",
            new SetExaminationPriceRangeRequest(
                MinPrice: 150_000m,
                MaxPrice: 260_000m,
                Reason: "Cập nhật khung giá quý 4"));

        Assert.True(result.HasActiveRange);
        Assert.Equal(150_000m, result.MinPrice);
        Assert.Equal(260_000m, result.MaxPrice);
        Assert.Contains(await _db.AuditLogs.ToListAsync(),
            a => a.Action == ExaminationPricingAdminService.RangeUpdatedAction);
    }

    [Fact]
    public async Task SetDoctorPrice_NonHospitalAdmin_IsForbidden()
    {
        var sut = new ExaminationPricingAdminService(_db, _time);

        await Assert.ThrowsAsync<ForbiddenException>(() => sut.SetDoctorServicePriceAsync(
            11,
            "EX-PRICE-TEST",
            "DOC-PRICE",
            new SetDoctorServicePriceRequest(PriceAmount: 220_000m, Reason: "Bác sĩ tự đề xuất")));
    }

    [Fact]
    public async Task ServiceDefaultPrice_OutsideFrame_IsRejected()
    {
        var sut = new ServicePriceAdminService(_db, _time);

        var ex = await Assert.ThrowsAsync<ValidationException>(() => sut.UpdateServicePriceAsync(
            10,
            "EX-PRICE-TEST",
            new UpdateServicePriceAdminRequest(PriceAmount: 500_000m, Note: "Vượt khung")));

        Assert.Contains("khung", ex.Message, StringComparison.OrdinalIgnoreCase);
    }

    public void Dispose()
    {
        _db.Database.EnsureDeleted();
        _db.Dispose();
    }
}
