using MedFlow.Application.DTOs.Pharmacy;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Services.Pharmacy;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Enums;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;

namespace MedFlow.UnitTests.Pharmacy;

public sealed class PharmacyInventoryServiceTests : IDisposable
{
    private sealed class FixedTimeProvider(DateTimeOffset nowUtc) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => nowUtc;
        public override TimeZoneInfo LocalTimeZone => TimeZoneInfo.Utc;
    }

    private sealed class InventoryTestDbContext : DbContext, IApplicationDbContext
    {
        public InventoryTestDbContext(DbContextOptions<InventoryTestDbContext> options)
            : base(options)
        {
        }

        private static NotSupportedException NotUsed() =>
            new("Not needed for PharmacyInventoryService unit tests.");

        public DbSet<User> Users => Set<User>();
        public DbSet<Role> Roles => Set<Role>();
        public DbSet<Permission> Permissions => Set<Permission>();
        public DbSet<UserRole> UserRoles => Set<UserRole>();
        public DbSet<RolePermission> RolePermissions => Set<RolePermission>();
        public DbSet<Patient> Patients => Set<Patient>();
        public DbSet<Staff> Staff => Set<Staff>();
        public DbSet<Doctor> Doctors => throw NotUsed();
        public DbSet<DoctorServiceAuthorization> DoctorServiceAuthorizations => throw NotUsed();
        public DbSet<ExaminationSlot> ExaminationSlots => throw NotUsed();
        public DbSet<AuthSession> AuthSessions => throw NotUsed();
        public DbSet<AuthVerificationChallenge> AuthVerificationChallenges => throw NotUsed();
        public DbSet<AuditLog> AuditLogs => throw NotUsed();
        public DbSet<Hospital> Hospitals => Set<Hospital>();
        public DbSet<Department> Departments => throw NotUsed();
        public DbSet<HospitalRoom> HospitalRooms => throw NotUsed();
        public DbSet<Specialty> Specialties => throw NotUsed();
        public DbSet<Service> Services => throw NotUsed();
        public DbSet<ServicePrice> ServicePrices => throw NotUsed();
        public DbSet<HospitalPolicy> HospitalPolicies => throw NotUsed();
        public DbSet<Appointment> Appointments => throw NotUsed();
        public DbSet<PatientFamilyLink> PatientFamilyLinks => throw NotUsed();
        public DbSet<Visit> Visits => Set<Visit>();
        public DbSet<QueueEntry> QueueEntries => throw NotUsed();
        public DbSet<Payment> Payments => throw NotUsed();
        public DbSet<Medicine> Medicines => Set<Medicine>();
        public DbSet<MedicineBatch> MedicineBatches => Set<MedicineBatch>();
        public DbSet<MedicineStockReservation> MedicineStockReservations => Set<MedicineStockReservation>();
        public DbSet<Prescription> Prescriptions => Set<Prescription>();
        public DbSet<PrescriptionItem> PrescriptionItems => Set<PrescriptionItem>();
        public DbSet<MedicationDispense> MedicationDispenses => throw NotUsed();
        public DbSet<DispenseItem> DispenseItems => throw NotUsed();
        public DbSet<StockTransaction> StockTransactions => throw NotUsed();
        public DbSet<VisitCharge> VisitCharges => throw NotUsed();
        public DbSet<PaymentAllocation> PaymentAllocations => throw NotUsed();

        public Task<IDbContextTransaction> BeginTransactionAsync(CancellationToken ct = default)
            => Database.BeginTransactionAsync(ct);

        protected override void OnModelCreating(ModelBuilder modelBuilder)
        {
            modelBuilder.Ignore<Doctor>();
            modelBuilder.Ignore<DoctorServiceAuthorization>();
            modelBuilder.Ignore<ExaminationSlot>();
            modelBuilder.Ignore<AuthSession>();
            modelBuilder.Ignore<AuthVerificationChallenge>();
            modelBuilder.Ignore<AuditLog>();
            modelBuilder.Ignore<Department>();
            modelBuilder.Ignore<HospitalRoom>();
            modelBuilder.Ignore<Specialty>();
            modelBuilder.Ignore<Service>();
            modelBuilder.Ignore<ServicePrice>();
            modelBuilder.Ignore<HospitalPolicy>();
            modelBuilder.Ignore<Appointment>();
            modelBuilder.Ignore<PatientFamilyLink>();
            modelBuilder.Ignore<QueueEntry>();
            modelBuilder.Ignore<Payment>();
            modelBuilder.Ignore<MedicationDispense>();
            modelBuilder.Ignore<DispenseItem>();
            modelBuilder.Ignore<StockTransaction>();
            modelBuilder.Ignore<VisitCharge>();
            modelBuilder.Ignore<PaymentAllocation>();

            modelBuilder.Entity<User>().HasKey(u => u.Id);
            modelBuilder.Entity<Role>().HasKey(r => r.Id);
            modelBuilder.Entity<Permission>().HasKey(p => p.Id);
            modelBuilder.Entity<UserRole>().HasKey(ur => new { ur.UserId, ur.RoleId });
            modelBuilder.Entity<RolePermission>().HasKey(rp => new { rp.RoleId, rp.PermissionId });
            modelBuilder.Entity<Patient>().HasKey(pt => pt.Id);
            modelBuilder.Entity<Staff>().HasKey(s => s.Id);
            modelBuilder.Entity<Hospital>().HasKey(h => h.Id);
            modelBuilder.Entity<Visit>().HasKey(v => v.Id);
            modelBuilder.Entity<Medicine>().HasKey(m => m.Id);
            modelBuilder.Entity<MedicineBatch>().HasKey(mb => mb.Id);
            modelBuilder.Entity<MedicineStockReservation>().HasKey(r => r.Id);
            modelBuilder.Entity<Prescription>().HasKey(pr => pr.Id);
            modelBuilder.Entity<PrescriptionItem>().HasKey(pi => pi.Id);
        }
    }

    // Hospital-local "today" = 2026-12-22 (fixed UTC 2026-12-22 02:00 = 09:00 in Asia/Ho_Chi_Minh).
    private static readonly DateTimeOffset FixedNowUtc = new(2026, 12, 22, 2, 0, 0, TimeSpan.Zero);
    private static readonly DateOnly Today = new(2026, 12, 22);

    private const long PharmacistUserId = 10;
    private const long OtherHospitalPharmacistUserId = 11;
    private const long DoctorUserId = 12;

    private readonly InventoryTestDbContext _db;
    private readonly PharmacyInventoryService _service;

    public PharmacyInventoryServiceTests()
    {
        var options = new DbContextOptionsBuilder<InventoryTestDbContext>()
            .UseInMemoryDatabase($"PharmacyInventoryTests_{Guid.NewGuid():N}")
            .Options;

        _db = new InventoryTestDbContext(options);
        _service = new PharmacyInventoryService(_db, new FixedTimeProvider(FixedNowUtc));

        SeedTestData();
    }

    public void Dispose()
    {
        _db.Database.EnsureDeleted();
        _db.Dispose();
    }

    private void SeedTestData()
    {
        _db.Hospitals.AddRange(
            new Hospital { Id = 1, HospitalCode = "HOSP01", Name = "Bệnh viện MedFlow", IsActive = true },
            new Hospital { Id = 2, HospitalCode = "HOSP02", Name = "Bệnh viện Cơ sở 2", IsActive = true });

        _db.Users.AddRange(
            new User { Id = PharmacistUserId, Email = "pharmacist01@medflow.test", AccountStatus = AccountStatus.ACTIVE },
            new User { Id = OtherHospitalPharmacistUserId, Email = "pharmacist02@medflow.test", AccountStatus = AccountStatus.ACTIVE },
            new User { Id = DoctorUserId, Email = "doctor01@medflow.test", AccountStatus = AccountStatus.ACTIVE });

        _db.Roles.AddRange(
            new Role { Id = 1, Code = "PHARMACY_STAFF", Name = "Dược sĩ" },
            new Role { Id = 2, Code = "DOCTOR", Name = "Bác sĩ" });

        _db.UserRoles.AddRange(
            new UserRole { UserId = PharmacistUserId, RoleId = 1 },
            new UserRole { UserId = OtherHospitalPharmacistUserId, RoleId = 1 },
            new UserRole { UserId = DoctorUserId, RoleId = 2 });

        _db.Permissions.Add(new Permission { Id = 1, Code = "MEDICINE_DISPENSE" });
        _db.RolePermissions.Add(new RolePermission { RoleId = 1, PermissionId = 1 });

        _db.Staff.AddRange(
            new Staff { Id = 20, UserId = PharmacistUserId, HospitalId = 1, StaffCode = "STF-PHA-01", FullName = "Dược sĩ Hòa", Status = "ACTIVE" },
            new Staff { Id = 21, UserId = OtherHospitalPharmacistUserId, HospitalId = 2, StaffCode = "STF-PHA-02", FullName = "Dược sĩ Khác", Status = "ACTIVE" });

        _db.Patients.Add(new Patient
        {
            Id = 50,
            PatientCode = "PAT-2026-0087",
            FullName = "Nguyễn Văn An",
            Status = "ACTIVE",
        });

        _db.Visits.Add(new Visit
        {
            Id = 60,
            VisitCode = "VIS-2026-1221-0087",
            PatientId = 50,
            Status = "IN_PROGRESS",
        });

        _db.Medicines.AddRange(
            new Medicine
            {
                Id = 100,
                HospitalId = 1,
                MedicineCode = "MED-AMX500",
                Name = "Amoxicillin 500mg",
                ActiveIngredient = "Amoxicillin",
                Strength = "500mg",
                DosageForm = "Viên nang",
                DispensingUnit = "viên",
                IsActive = true,
            },
            new Medicine
            {
                Id = 101,
                HospitalId = 1,
                MedicineCode = "MED-PARA500",
                Name = "Paracetamol 500mg",
                ActiveIngredient = "Paracetamol",
                Strength = "500mg",
                DosageForm = "Viên nén",
                DispensingUnit = "viên",
                IsActive = true,
            },
            new Medicine
            {
                Id = 102,
                HospitalId = 2,
                MedicineCode = "MED-OTHER",
                Name = "Thuốc bệnh viện khác",
                DispensingUnit = "viên",
                IsActive = true,
            });

        // Batches: expiry sort is FEFO — earliest expiry first.
        _db.MedicineBatches.AddRange(
            new MedicineBatch
            {
                Id = 1000,
                MedicineId = 100,
                BatchNumber = "LOT-EXP-SOON",
                ExpiryDate = Today.AddDays(10),
                QuantityOnHand = 190m,
                IsBlocked = false,
            },
            new MedicineBatch
            {
                Id = 1001,
                MedicineId = 100,
                BatchNumber = "LOT-NORMAL",
                ExpiryDate = Today.AddDays(200),
                QuantityOnHand = 300m,
                IsBlocked = false,
            },
            new MedicineBatch
            {
                Id = 1002,
                MedicineId = 101,
                BatchNumber = "LOT-BLOCKED",
                ExpiryDate = Today.AddDays(100),
                QuantityOnHand = 50m,
                IsBlocked = true,
            },
            new MedicineBatch
            {
                Id = 1003,
                MedicineId = 101,
                BatchNumber = "LOT-EXPIRED",
                ExpiryDate = Today.AddDays(-5),
                QuantityOnHand = 20m,
                IsBlocked = false,
            },
            new MedicineBatch
            {
                Id = 1004,
                MedicineId = 102,
                BatchNumber = "LOT-OTHER-HOSPITAL",
                ExpiryDate = Today.AddDays(300),
                QuantityOnHand = 999m,
                IsBlocked = false,
            });

        _db.Prescriptions.Add(new Prescription
        {
            Id = 3121,
            PrescriptionCode = "RX-V2-3121",
            VisitId = 60,
            Status = "READY",
            FulfillmentChoice = "HOSPITAL",
        });

        _db.PrescriptionItems.Add(new PrescriptionItem
        {
            Id = 7701,
            PrescriptionId = 3121,
            MedicineId = 100,
            PrescribedQuantity = 10m,
        });

        var reservedAt = DateTime.SpecifyKind(FixedNowUtc.UtcDateTime.AddMinutes(-30), DateTimeKind.Unspecified);

        _db.MedicineStockReservations.AddRange(
            // Holds stock on batch 1000 (paid hold — always counts against availability).
            new MedicineStockReservation
            {
                Id = 501,
                HospitalId = 1,
                PrescriptionId = 3121,
                PrescriptionItemId = 7701,
                MedicineId = 100,
                MedicineBatchId = 1000,
                Quantity = 6m,
                ReservedAt = reservedAt,
                ExpiresAt = reservedAt.AddMinutes(60),
                Status = "ACTIVE",
                IsPaidHold = true,
            },
            // RELEASED reservation on batch 1001 — must NOT reduce availability nor appear in listing.
            new MedicineStockReservation
            {
                Id = 502,
                HospitalId = 1,
                PrescriptionId = 3121,
                PrescriptionItemId = 7701,
                MedicineId = 100,
                MedicineBatchId = 1001,
                Quantity = 9m,
                ReservedAt = reservedAt.AddHours(-3),
                ExpiresAt = reservedAt.AddHours(-2),
                Status = "RELEASED",
                IsPaidHold = false,
            },
            // ACTIVE reservation of the other hospital — invisible to hospital 1.
            new MedicineStockReservation
            {
                Id = 503,
                HospitalId = 2,
                PrescriptionId = 3121,
                PrescriptionItemId = 7701,
                MedicineId = 102,
                MedicineBatchId = 1004,
                Quantity = 5m,
                ReservedAt = reservedAt,
                ExpiresAt = reservedAt.AddMinutes(60),
                Status = "ACTIVE",
                IsPaidHold = false,
            });

        _db.SaveChanges();
    }

    private static GetPharmacyInventoryBatchesRequest BatchesRequest(
        int page = 1,
        int pageSize = 20,
        string? keyword = null,
        long? medicineId = null,
        bool? includeBlocked = null,
        bool? includeExpired = null,
        int? expiringWithinDays = null) =>
        new(page, pageSize, keyword, medicineId, includeBlocked, includeExpired, expiringWithinDays);

    [Fact]
    public async Task GetBatches_ExcludesBlockedAndExpiredByDefault_AndComputesAvailability()
    {
        var result = await _service.GetBatchesAsync(PharmacistUserId, BatchesRequest());

        Assert.Equal(2, result.TotalCount);
        Assert.Equal(2, result.Items.Count);

        // FEFO order: LOT-EXP-SOON (HSD +10d) before LOT-NORMAL (+200d).
        var first = result.Items[0];
        Assert.Equal(1000, first.BatchId);
        Assert.Equal("LOT-EXP-SOON", first.BatchNumber);
        Assert.Equal("Amoxicillin 500mg", first.MedicineName);
        Assert.Equal(190m, first.QuantityOnHand);
        Assert.Equal(6m, first.ReservedQuantity);
        Assert.Equal(184m, first.AvailableQuantity);
        Assert.False(first.IsBlocked);
        Assert.False(first.IsExpired);
        Assert.Equal(10, first.DaysUntilExpiry);

        var second = result.Items[1];
        Assert.Equal(1001, second.BatchId);
        // RELEASED reservation does not reduce availability.
        Assert.Equal(0m, second.ReservedQuantity);
        Assert.Equal(300m, second.AvailableQuantity);
    }

    [Fact]
    public async Task GetBatches_IncludeBlockedAndExpired_ReturnsThemWithFlags()
    {
        var result = await _service.GetBatchesAsync(
            PharmacistUserId,
            BatchesRequest(includeBlocked: true, includeExpired: true));

        Assert.Equal(4, result.TotalCount);

        var blocked = Assert.Single(result.Items, i => i.BatchId == 1002);
        Assert.True(blocked.IsBlocked);
        Assert.False(blocked.IsExpired);

        var expired = Assert.Single(result.Items, i => i.BatchId == 1003);
        Assert.True(expired.IsExpired);
        Assert.False(expired.IsBlocked);
        Assert.Equal(-5, expired.DaysUntilExpiry);
    }

    [Fact]
    public async Task GetBatches_NeverLeaksOtherHospitalBatches()
    {
        var result = await _service.GetBatchesAsync(
            PharmacistUserId,
            BatchesRequest(includeBlocked: true, includeExpired: true));

        Assert.DoesNotContain(result.Items, i => i.BatchId == 1004);
    }

    [Fact]
    public async Task GetBatches_KeywordMatchesMedicineNameAndBatchNumber()
    {
        var byMedicine = await _service.GetBatchesAsync(
            PharmacistUserId,
            BatchesRequest(keyword: "amoxicillin"));
        Assert.Equal(2, byMedicine.TotalCount);

        var byBatch = await _service.GetBatchesAsync(
            PharmacistUserId,
            BatchesRequest(keyword: "lot-normal"));
        Assert.Equal(1, byBatch.TotalCount);
        Assert.Equal(1001, byBatch.Items[0].BatchId);

        var noMatch = await _service.GetBatchesAsync(
            PharmacistUserId,
            BatchesRequest(keyword: "khong-ton-tai"));
        Assert.Equal(0, noMatch.TotalCount);
        Assert.Empty(noMatch.Items);
    }

    [Fact]
    public async Task GetBatches_MedicineIdAndExpiringWithinDaysFilter()
    {
        var byMedicine = await _service.GetBatchesAsync(
            PharmacistUserId,
            BatchesRequest(medicineId: 101, includeBlocked: true, includeExpired: true));
        Assert.Equal(2, byMedicine.TotalCount);
        Assert.All(byMedicine.Items, i => Assert.Equal(101, i.MedicineId));

        var expiring = await _service.GetBatchesAsync(
            PharmacistUserId,
            BatchesRequest(expiringWithinDays: 30));
        Assert.Equal(1, expiring.TotalCount);
        Assert.Equal(1000, expiring.Items[0].BatchId);
    }

    [Fact]
    public async Task GetBatches_Pagination_SlicesDeterministically()
    {
        var page1 = await _service.GetBatchesAsync(
            PharmacistUserId,
            BatchesRequest(page: 1, pageSize: 1, includeBlocked: true, includeExpired: true));
        var page2 = await _service.GetBatchesAsync(
            PharmacistUserId,
            BatchesRequest(page: 2, pageSize: 1, includeBlocked: true, includeExpired: true));

        Assert.Equal(4, page1.TotalCount);
        var first = Assert.Single(page1.Items);
        var second = Assert.Single(page2.Items);
        // FEFO ascending puts the oldest expiry first: the expired batch (HSD -5d), then +10d.
        Assert.Equal(1003, first.BatchId);
        Assert.Equal(1000, second.BatchId);
        Assert.Equal(1, page1.Page);
        Assert.Equal(2, page2.Page);

        // The remaining two pages complete the full ordered set without repetition.
        var page3 = await _service.GetBatchesAsync(
            PharmacistUserId,
            BatchesRequest(page: 3, pageSize: 1, includeBlocked: true, includeExpired: true));
        var page4 = await _service.GetBatchesAsync(
            PharmacistUserId,
            BatchesRequest(page: 4, pageSize: 1, includeBlocked: true, includeExpired: true));
        var orderedIds = new[]
        {
            first.BatchId,
            second.BatchId,
            Assert.Single(page3.Items).BatchId,
            Assert.Single(page4.Items).BatchId,
        };
        Assert.Equal([1003L, 1000L, 1002L, 1001L], orderedIds);
    }

    [Theory]
    [InlineData(0, 20)]
    [InlineData(-1, 20)]
    [InlineData(1, 0)]
    [InlineData(1, 101)]
    public async Task GetBatches_InvalidPaging_ThrowsValidation(int page, int pageSize)
    {
        await Assert.ThrowsAsync<ValidationException>(() =>
            _service.GetBatchesAsync(PharmacistUserId, BatchesRequest(page: page, pageSize: pageSize)));
    }

    [Fact]
    public async Task GetBatches_ExpiringWithinDaysOutOfRange_ThrowsValidation()
    {
        await Assert.ThrowsAsync<ValidationException>(() =>
            _service.GetBatchesAsync(PharmacistUserId, BatchesRequest(expiringWithinDays: 0)));
        await Assert.ThrowsAsync<ValidationException>(() =>
            _service.GetBatchesAsync(PharmacistUserId, BatchesRequest(expiringWithinDays: 3651)));
    }

    [Fact]
    public async Task GetBatches_NonPharmacyRole_ThrowsForbidden()
    {
        await Assert.ThrowsAsync<ForbiddenException>(() =>
            _service.GetBatchesAsync(DoctorUserId, BatchesRequest()));
    }

    [Fact]
    public async Task GetBatches_OtherHospitalPharmacist_SeesOwnHospitalOnly()
    {
        var result = await _service.GetBatchesAsync(
            OtherHospitalPharmacistUserId,
            BatchesRequest(includeBlocked: true, includeExpired: true));

        Assert.Equal(1, result.TotalCount);
        Assert.Equal(1004, result.Items[0].BatchId);
    }

    [Fact]
    public async Task GetReservations_ReturnsActiveJoinedRows_ForOwnHospitalOnly()
    {
        var result = await _service.GetReservationsAsync(
            PharmacistUserId,
            new GetPharmacyInventoryReservationsRequest());

        Assert.Equal(1, result.TotalCount);
        var item = Assert.Single(result.Items);

        Assert.Equal(501, item.ReservationId);
        Assert.Equal(3121, item.PrescriptionId);
        Assert.Equal("RX-V2-3121", item.PrescriptionCode);
        Assert.Equal(60, item.VisitId);
        Assert.Equal("VIS-2026-1221-0087", item.VisitCode);
        Assert.Equal(50, item.PatientId);
        Assert.Equal("PAT-2026-0087", item.PatientCode);
        Assert.Equal("Nguyễn Văn An", item.PatientName);
        Assert.Equal(7701, item.PrescriptionItemId);
        Assert.Equal(100, item.MedicineId);
        Assert.Equal("Amoxicillin 500mg", item.MedicineName);
        Assert.Equal(1000, item.BatchId);
        Assert.Equal("LOT-EXP-SOON", item.BatchNumber);
        Assert.Equal(Today.AddDays(10), item.BatchExpiryDate);
        Assert.Equal(6m, item.Quantity);
        Assert.Equal(item.ReservedAt.AddMinutes(60), item.ExpiresAt);
        Assert.True(item.IsPaidHold);
        // 30 minutes remain until expiry.
        Assert.False(item.IsExpired);
    }

    [Fact]
    public async Task GetReservations_KeywordFiltersByPatientAndPrescription()
    {
        var byPatient = await _service.GetReservationsAsync(
            PharmacistUserId,
            new GetPharmacyInventoryReservationsRequest(Keyword: "nguyễn văn an"));
        Assert.Equal(1, byPatient.TotalCount);

        var byPrescription = await _service.GetReservationsAsync(
            PharmacistUserId,
            new GetPharmacyInventoryReservationsRequest(Keyword: "rx-v2-3121"));
        Assert.Equal(1, byPrescription.TotalCount);

        var noMatch = await _service.GetReservationsAsync(
            PharmacistUserId,
            new GetPharmacyInventoryReservationsRequest(Keyword: "khong-co-gi"));
        Assert.Equal(0, noMatch.TotalCount);
    }

    [Fact]
    public async Task GetReservations_ExpiredUnpaidActive_IsFlaggedExpired()
    {
        var nowUnspecified = DateTime.SpecifyKind(FixedNowUtc.UtcDateTime, DateTimeKind.Unspecified);
        _db.MedicineStockReservations.Add(new MedicineStockReservation
        {
            Id = 504,
            HospitalId = 1,
            PrescriptionId = 3121,
            PrescriptionItemId = 7701,
            MedicineId = 100,
            MedicineBatchId = 1001,
            Quantity = 4m,
            ReservedAt = nowUnspecified.AddMinutes(-90),
            ExpiresAt = nowUnspecified.AddMinutes(-30),
            Status = "ACTIVE",
            IsPaidHold = false,
        });
        await _db.SaveChangesAsync();

        var result = await _service.GetReservationsAsync(
            PharmacistUserId,
            new GetPharmacyInventoryReservationsRequest());

        Assert.Equal(2, result.TotalCount);
        var expired = Assert.Single(result.Items, i => i.ReservationId == 504);
        Assert.True(expired.IsExpired);

        // An expired UNPAID reservation must not reduce batch availability (lazy-release rule),
        // while the paid-hold reservation on batch 1000 still does.
        var batches = await _service.GetBatchesAsync(PharmacistUserId, BatchesRequest());
        var batch1001 = Assert.Single(batches.Items, i => i.BatchId == 1001);
        Assert.Equal(0m, batch1001.ReservedQuantity);
        Assert.Equal(300m, batch1001.AvailableQuantity);
    }

    [Fact]
    public async Task GetReservations_NonPharmacyRole_ThrowsForbidden()
    {
        await Assert.ThrowsAsync<ForbiddenException>(() =>
            _service.GetReservationsAsync(DoctorUserId, new GetPharmacyInventoryReservationsRequest()));
    }

    [Theory]
    [InlineData(0, 20)]
    [InlineData(1, 0)]
    [InlineData(1, 101)]
    public async Task GetReservations_InvalidPaging_ThrowsValidation(int page, int pageSize)
    {
        await Assert.ThrowsAsync<ValidationException>(() =>
            _service.GetReservationsAsync(
                PharmacistUserId,
                new GetPharmacyInventoryReservationsRequest(Page: page, PageSize: pageSize)));
    }
}
