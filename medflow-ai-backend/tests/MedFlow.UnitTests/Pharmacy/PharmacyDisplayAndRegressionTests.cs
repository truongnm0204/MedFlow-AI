using MedFlow.Application.DTOs.Pharmacy;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Services.Pharmacy;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Enums;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.EntityFrameworkCore.Storage;

namespace MedFlow.UnitTests.Pharmacy;

public sealed class PharmacyDisplayAndRegressionTests : IDisposable
{
    private sealed class FixedTimeProvider(DateTimeOffset nowUtc) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => nowUtc;
        public override TimeZoneInfo LocalTimeZone => TimeZoneInfo.Utc;
    }

    private sealed class TestDbContext(DbContextOptions<TestDbContext> options)
        : DbContext(options), IApplicationDbContext
    {
        private static NotSupportedException NotUsed() =>
            new("Not used in PharmacyDisplayAndRegressionTests.");

        public DbSet<User> Users => Set<User>();
        public DbSet<Role> Roles => Set<Role>();
        public DbSet<Permission> Permissions => Set<Permission>();
        public DbSet<UserRole> UserRoles => Set<UserRole>();
        public DbSet<RolePermission> RolePermissions => Set<RolePermission>();
        public DbSet<Patient> Patients => Set<Patient>();
        public DbSet<Staff> Staff => Set<Staff>();
        public DbSet<Doctor> Doctors => Set<Doctor>();
        public DbSet<DoctorServiceAuthorization> DoctorServiceAuthorizations => throw NotUsed();
        public DbSet<ExaminationSlot> ExaminationSlots => throw NotUsed();
        public DbSet<AuthSession> AuthSessions => throw NotUsed();
        public DbSet<AuthVerificationChallenge> AuthVerificationChallenges => throw NotUsed();
        public DbSet<AuditLog> AuditLogs => Set<AuditLog>();
        public DbSet<Hospital> Hospitals => Set<Hospital>();
        public DbSet<Department> Departments => Set<Department>();
        public DbSet<HospitalRoom> HospitalRooms => Set<HospitalRoom>();
        public DbSet<Specialty> Specialties => Set<Specialty>();
        public DbSet<Service> Services => throw NotUsed();
        public DbSet<ServicePrice> ServicePrices => throw NotUsed();
        public DbSet<HospitalPolicy> HospitalPolicies => throw NotUsed();
        public DbSet<Appointment> Appointments => throw NotUsed();
        public DbSet<PatientFamilyLink> PatientFamilyLinks => throw NotUsed();
        public DbSet<Visit> Visits => Set<Visit>();
        public DbSet<QueueEntry> QueueEntries => Set<QueueEntry>();
        public DbSet<Payment> Payments => Set<Payment>();
        public DbSet<VisitCharge> VisitCharges => Set<VisitCharge>();
        public DbSet<PaymentAllocation> PaymentAllocations => Set<PaymentAllocation>();
        public DbSet<Medicine> Medicines => Set<Medicine>();
        public DbSet<MedicineBatch> MedicineBatches => Set<MedicineBatch>();
        public DbSet<MedicineStockReservation> MedicineStockReservations => Set<MedicineStockReservation>();
        public DbSet<Prescription> Prescriptions => Set<Prescription>();
        public DbSet<PrescriptionItem> PrescriptionItems => Set<PrescriptionItem>();
        public DbSet<MedicationDispense> MedicationDispenses => Set<MedicationDispense>();
        public DbSet<DispenseItem> DispenseItems => Set<DispenseItem>();
        public DbSet<StockTransaction> StockTransactions => Set<StockTransaction>();

        public Task<IDbContextTransaction> BeginTransactionAsync(CancellationToken ct = default)
            => Database.BeginTransactionAsync(ct);

        protected override void OnModelCreating(ModelBuilder modelBuilder)
        {
            modelBuilder.Ignore<DoctorServiceAuthorization>();
            modelBuilder.Ignore<ExaminationSlot>();
            modelBuilder.Ignore<AuthSession>();
            modelBuilder.Ignore<AuthVerificationChallenge>();
            modelBuilder.Ignore<Service>();
            modelBuilder.Ignore<ServicePrice>();
            modelBuilder.Ignore<HospitalPolicy>();
            modelBuilder.Ignore<Appointment>();
            modelBuilder.Ignore<PatientFamilyLink>();
            modelBuilder.Ignore<QueueServicePoint>();
            modelBuilder.Ignore<QueueFairnessState>();

            modelBuilder.Entity<User>().HasKey(x => x.Id);
            modelBuilder.Entity<Role>().HasKey(x => x.Id);
            modelBuilder.Entity<Permission>().HasKey(x => x.Id);
            modelBuilder.Entity<UserRole>().HasKey(x => new { x.UserId, x.RoleId });
            modelBuilder.Entity<RolePermission>().HasKey(x => new { x.RoleId, x.PermissionId });
            modelBuilder.Entity<Patient>().HasKey(x => x.Id);
            modelBuilder.Entity<Staff>(b =>
            {
                b.HasKey(x => x.Id);
                b.Ignore(x => x.User);
            });
            modelBuilder.Entity<Doctor>(b =>
            {
                b.HasKey(x => x.Id);
                b.HasOne(x => x.Staff).WithOne(s => s.Doctor).HasForeignKey<Doctor>(x => x.StaffId);
            });
            modelBuilder.Entity<Hospital>().HasKey(x => x.Id);
            modelBuilder.Entity<Department>().HasKey(x => x.Id);
            modelBuilder.Entity<HospitalRoom>().HasKey(x => x.Id);
            modelBuilder.Entity<Specialty>().HasKey(x => x.Id);
            modelBuilder.Entity<Visit>().HasKey(x => x.Id);
            modelBuilder.Entity<QueueEntry>().HasKey(x => x.Id);
            modelBuilder.Entity<Payment>().HasKey(x => x.Id);
            modelBuilder.Entity<VisitCharge>().HasKey(x => x.Id);
            modelBuilder.Entity<PaymentAllocation>().HasKey(x => x.Id);
            modelBuilder.Entity<Medicine>(b =>
            {
                b.HasKey(x => x.Id);
                b.Ignore(x => x.MedicinePrices);
            });
            modelBuilder.Entity<MedicineBatch>().HasKey(x => x.Id);
            modelBuilder.Entity<MedicineStockReservation>().HasKey(x => x.Id);
            modelBuilder.Entity<Prescription>().HasKey(x => x.Id);
            modelBuilder.Entity<PrescriptionItem>().HasKey(x => x.Id);
            modelBuilder.Entity<MedicationDispense>().HasKey(x => x.Id);
            modelBuilder.Entity<DispenseItem>().HasKey(x => x.Id);
            modelBuilder.Entity<StockTransaction>().HasKey(x => x.Id);
            modelBuilder.Entity<AuditLog>(b =>
            {
                b.HasKey(x => x.Id);
                b.Ignore(x => x.IpAddress);
                b.Ignore(x => x.ActorUser);
            });
        }
    }

    private static readonly DateTime FixedNowUtc = new(2026, 12, 13, 9, 30, 0, DateTimeKind.Utc);
    private readonly TestDbContext _db;

    public PharmacyDisplayAndRegressionTests()
    {
        var options = new DbContextOptionsBuilder<TestDbContext>()
            .UseInMemoryDatabase($"PharmacyRegression_{Guid.NewGuid()}")
            .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
            .Options;

        _db = new TestDbContext(options);
        SeedBasePharmacyGraph();
    }

    public void Dispose()
    {
        _db.Database.EnsureDeleted();
        _db.Dispose();
    }

    private void SeedBasePharmacyGraph()
    {
        _db.Hospitals.Add(new Hospital
        {
            Id = 1,
            HospitalCode = "HN-01",
            Name = "Bệnh viện MedFlow Hà Nội",
            IsActive = true,
        });

        _db.Departments.AddRange(
            new Department
            {
                Id = 10,
                HospitalId = 1,
                Name = "Khoa Tiêu hóa",
                IsActive = true,
            },
            new Department
            {
                Id = 11,
                HospitalId = 1,
                Name = "Khoa Dược",
                IsActive = true,
            });

        _db.HospitalRooms.Add(new HospitalRoom
        {
            Id = 100,
            HospitalId = 1,
            DepartmentId = 10,
            RoomCode = "RM-001",
            Name = "Phòng Tiêu hóa 1",
            Status = "AVAILABLE",
        });

        _db.Users.Add(new User { Id = 9, Email = "duocsi@medflow.vn", AccountStatus = AccountStatus.ACTIVE });
        _db.Roles.Add(new Role { Id = 5, Code = "PHARMACY_STAFF", Name = "Dược sĩ" });
        _db.UserRoles.Add(new UserRole { UserId = 9, RoleId = 5 });
        _db.Permissions.Add(new Permission { Id = 1, Code = "MEDICINE_DISPENSE" });
        _db.RolePermissions.Add(new RolePermission { RoleId = 5, PermissionId = 1 });
        _db.Staff.Add(new Staff
        {
            Id = 9,
            UserId = 9,
            HospitalId = 1,
            DepartmentId = 11,
            FullName = "DS. Phan Thị Quỳnh",
            Status = "ACTIVE",
        });

        _db.Staff.Add(new Staff
        {
            Id = 20,
            HospitalId = 1,
            DepartmentId = 10,
            FullName = "BS.CKI Nguyễn Minh Đức",
            Status = "ACTIVE",
        });
        _db.Doctors.Add(new Doctor
        {
            Id = 1,
            HospitalId = 1,
            StaffId = 20,
            DoctorCode = "DOC-001",
            ProfessionalTitle = "BS.CKI",
        });

        _db.Patients.Add(new Patient
        {
            Id = 1,
            PatientCode = "PAT-0001",
            FullName = "Nguyễn Văn An",
            Status = "ACTIVE",
        });

        _db.Visits.Add(new Visit
        {
            Id = 1,
            VisitCode = "VIS-202612-0013",
            PatientId = 1,
            AssignedDoctorId = 1,
            ExaminationRoomId = 100,
            Status = "COMPLETED",
        });

        _db.Medicines.Add(new Medicine
        {
            Id = 1,
            HospitalId = 1,
            MedicineCode = "MED-001",
            Name = "Omeprazole 20mg",
            DispensingUnit = "Viên",
            DosageForm = "Viên nang",
            IsActive = true,
        });
        _db.MedicineBatches.Add(new MedicineBatch
        {
            Id = 1,
            MedicineId = 1,
            BatchNumber = "LOT-001",
            ExpiryDate = new DateOnly(2028, 12, 31),
            QuantityOnHand = 200m,
            IsBlocked = false,
        });

        _db.SaveChanges();
    }

    [Fact]
    public async Task PrescriptionPaymentSummaryReader_PaidAndUnpaidInSameBatch_DoesNotLeakPaidAtToUnpaidRx()
    {
        _db.Prescriptions.AddRange(
            new Prescription
            {
                Id = 1,
                PrescriptionCode = "RX-PAID",
                VisitId = 1,
                PrescribingDoctorId = 1,
                Status = "ISSUED",
                FulfillmentChoice = "HOSPITAL",
                IssuedAt = FixedNowUtc.AddHours(-2),
            },
            new Prescription
            {
                Id = 2,
                PrescriptionCode = "RX-UNPAID",
                VisitId = 1,
                PrescribingDoctorId = 1,
                Status = "ISSUED",
                FulfillmentChoice = "HOSPITAL",
                IssuedAt = FixedNowUtc.AddHours(-1),
            });

        _db.PrescriptionItems.AddRange(
            new PrescriptionItem { Id = 11, PrescriptionId = 1, MedicineId = 1, PrescribedQuantity = 10m },
            new PrescriptionItem { Id = 12, PrescriptionId = 2, MedicineId = 1, PrescribedQuantity = 10m });

        _db.VisitCharges.AddRange(
            new VisitCharge
            {
                Id = 501,
                VisitId = 1,
                PrescriptionId = 1,
                PrescriptionItemId = 11,
                MedicineId = 1,
                ChargeType = "MEDICINE",
                Quantity = 10m,
                MedicineUnitPrice = 2000m,
                UnitPrice = 20000m,
                Status = "ACTIVE",
            },
            new VisitCharge
            {
                Id = 502,
                VisitId = 1,
                PrescriptionId = 2,
                PrescriptionItemId = 12,
                MedicineId = 1,
                ChargeType = "MEDICINE",
                Quantity = 10m,
                MedicineUnitPrice = 2000m,
                UnitPrice = 20000m,
                Status = "ACTIVE",
            });

        _db.Payments.Add(new Payment
        {
            Id = 900,
            VisitId = 1,
            VisitChargeId = 501,
            Amount = 20000m,
            PaymentMethod = "CASH",
            Status = "PAID",
            PaidAt = FixedNowUtc.AddMinutes(-30),
        });

        await _db.SaveChangesAsync();

        var reader = new PrescriptionPaymentSummaryReader(_db);
        var summaries = await reader.LoadAsync([1, 2]);

        Assert.Equal(PrescriptionPaymentSummaryReader.StatusPaid, summaries[1].Status);
        Assert.Equal(FixedNowUtc.AddMinutes(-30), summaries[1].PaidAt);
        Assert.Equal("CASH", summaries[1].PaymentMethod);

        Assert.Equal(PrescriptionPaymentSummaryReader.StatusUnpaid, summaries[2].Status);
        Assert.Null(summaries[2].PaidAt);
        Assert.Null(summaries[2].PaymentMethod);
    }

    [Fact]
    public async Task PharmacyDispenseContextService_ResolvesRealDepartmentNameAndDeduplicatesDoctorTitle()
    {
        _db.Prescriptions.Add(new Prescription
        {
            Id = 1,
            PrescriptionCode = "RX-202612-0013",
            VisitId = 1,
            PrescribingDoctorId = 1,
            Status = "ISSUED",
            FulfillmentChoice = "HOSPITAL",
            IssuedAt = FixedNowUtc.AddMinutes(-20),
        });
        _db.PrescriptionItems.Add(new PrescriptionItem
        {
            Id = 11,
            PrescriptionId = 1,
            MedicineId = 1,
            PrescribedQuantity = 14m,
        });
        await _db.SaveChangesAsync();

        var service = new PharmacyDispenseContextService(_db, new FixedTimeProvider(FixedNowUtc));
        var ctx = await service.GetContextAsync(9, "RX-202612-0013");

        Assert.Equal("RM-001 • Khoa Tiêu hóa", ctx.DepartmentRoom);
        Assert.DoesNotContain("Khoa Dược", ctx.DepartmentRoom);
        Assert.Equal("BS.CKI Nguyễn Minh Đức", ctx.DoctorName);
    }

    [Fact]
    public async Task PharmacyDashboardService_DoesNotFallbackDispensedTodayFromPreviousDays_AndReportsCashPaymentMethod()
    {
        _db.Prescriptions.AddRange(
            new Prescription
            {
                Id = 1,
                PrescriptionCode = "RX-YESTERDAY",
                VisitId = 1,
                PrescribingDoctorId = 1,
                Status = "DISPENSED",
                FulfillmentChoice = "HOSPITAL",
                IssuedAt = FixedNowUtc.AddDays(-1),
                CreatedAt = FixedNowUtc.AddDays(-1),
            },
            new Prescription
            {
                Id = 2,
                PrescriptionCode = "RX-TODAY-CASH",
                VisitId = 1,
                PrescribingDoctorId = 1,
                Status = "ISSUED",
                FulfillmentChoice = "HOSPITAL",
                IssuedAt = FixedNowUtc.AddMinutes(-15),
                CreatedAt = FixedNowUtc.AddMinutes(-15),
            });

        _db.PrescriptionItems.AddRange(
            new PrescriptionItem { Id = 11, PrescriptionId = 1, MedicineId = 1, PrescribedQuantity = 10m },
            new PrescriptionItem { Id = 12, PrescriptionId = 2, MedicineId = 1, PrescribedQuantity = 10m });

        _db.MedicationDispenses.Add(new MedicationDispense
        {
            Id = 71,
            PrescriptionId = 1,
            Status = "DISPENSED",
            PreparedAt = FixedNowUtc.AddDays(-1),
            DispensedAt = FixedNowUtc.AddDays(-1),
        });

        _db.VisitCharges.AddRange(
            new VisitCharge
            {
                Id = 501,
                VisitId = 1,
                PrescriptionId = 1,
                PrescriptionItemId = 11,
                MedicineId = 1,
                ChargeType = "MEDICINE",
                Quantity = 10m,
                MedicineUnitPrice = 2000m,
                UnitPrice = 20000m,
                Status = "ACTIVE",
            },
            new VisitCharge
            {
                Id = 502,
                VisitId = 1,
                PrescriptionId = 2,
                PrescriptionItemId = 12,
                MedicineId = 1,
                ChargeType = "MEDICINE",
                Quantity = 10m,
                MedicineUnitPrice = 2000m,
                UnitPrice = 20000m,
                Status = "ACTIVE",
            });

        _db.Payments.Add(new Payment
        {
            Id = 900,
            VisitId = 1,
            VisitChargeId = 502,
            Amount = 20000m,
            PaymentMethod = "CASH",
            Status = "PAID",
            PaidAt = FixedNowUtc.AddMinutes(-10),
        });

        await _db.SaveChangesAsync();

        var dashboardService = new PharmacyDashboardService(_db, new FixedTimeProvider(FixedNowUtc));
        var result = await dashboardService.GetDashboardAsync(9, new GetPharmacyDashboardRequest());

        Assert.Equal(0, result.Stats.DispensedToday);
        var cashRx = Assert.Single(result.PrescriptionQueue, q => q.PrescriptionCode == "RX-TODAY-CASH");
        Assert.Equal("PAID_CASH", cashRx.PaymentStatus);
        Assert.Equal("BS.CKI Nguyễn Minh Đức", cashRx.PrescribingDoctor);
    }

    [Fact]
    public void PharmacyDisplayHelper_DeduplicatesDosageAndTitles()
    {
        var dosage = PharmacyDisplayHelper.FormatDosageInstruction(
            [
                "Uống sau ăn",
                "1 viên/lần • Ngày 3 lần",
                "Ngày 3 lần",
                "Đường uống",
            ],
            "Fallback");

        Assert.Equal("Uống sau ăn • 1 viên/lần • Ngày 3 lần • Đường uống", dosage);

        var pharmacist = PharmacyDisplayHelper.FormatPharmacistName(
            new Staff { FullName = "DS. Phan Thị Quỳnh" },
            includeCounterSuffix: true);
        Assert.Equal("DS. Phan Thị Quỳnh (Quầy Dược)", pharmacist);

        var bsPrefixedDoctor = PharmacyDisplayHelper.FormatDoctorName(
            new Doctor { ProfessionalTitle = "BS.CKI" },
            new Staff { FullName = "BS. Nguyễn Văn B" });
        Assert.Equal("BS.CKI Nguyễn Văn B", bsPrefixedDoctor);
    }

    [Fact]
    public async Task ConfirmMedicineDispensingService_WithVisitCharges_ResolvesItemAndTotalPrices_AndDeduplicatesPharmacistTitle()
    {
        _db.Prescriptions.Add(new Prescription
        {
            Id = 1,
            PrescriptionCode = "RX-PRICE-001",
            VisitId = 1,
            PrescribingDoctorId = 1,
            Status = "READY",
            FulfillmentChoice = "HOSPITAL",
            IssuedAt = FixedNowUtc.AddMinutes(-20),
        });
        _db.PrescriptionItems.Add(new PrescriptionItem
        {
            Id = 11,
            PrescriptionId = 1,
            MedicineId = 1,
            PrescribedQuantity = 14m,
            SingleDoseUnit = "Viên",
        });
        _db.MedicationDispenses.Add(new MedicationDispense
        {
            Id = 81,
            PrescriptionId = 1,
            PreparedByStaffId = 9,
            Status = "READY",
            PreparedAt = FixedNowUtc.AddMinutes(-10),
        });
        _db.DispenseItems.Add(new DispenseItem
        {
            Id = 810,
            DispenseId = 81,
            PrescriptionItemId = 11,
            MedicineBatchId = 1,
            PlannedQuantity = 14m,
        });
        _db.VisitCharges.Add(new VisitCharge
        {
            Id = 501,
            VisitId = 1,
            PrescriptionId = 1,
            PrescriptionItemId = 11,
            MedicineId = 1,
            ChargeType = "MEDICINE",
            Quantity = 14m,
            MedicineUnitPrice = 2000m,
            UnitPrice = 28000m,
            Status = "ACTIVE",
        });
        _db.Payments.Add(new Payment
        {
            Id = 901,
            PaymentCode = "HDDT-2026-0901",
            VisitId = 1,
            VisitChargeId = 501,
            PaymentScope = "CHARGE",
            Amount = 28000m,
            PaymentMethod = "CASH",
            Status = "PAID",
            PaidAt = FixedNowUtc.AddMinutes(-5),
        });
        await _db.SaveChangesAsync();

        var service = new ConfirmMedicineDispensingService(_db, new FixedTimeProvider(FixedNowUtc));
        var result = await service.ConfirmDispenseAsync(
            9,
            "RX-PRICE-001",
            new ConfirmDispenseRequest(
                ReceiverName: "Nguyễn Văn An",
                IsIdentityVerified: true,
                ChecksConfirmed: true,
                ScannedCode: "RX-PRICE-001"));

        Assert.Equal(28000m, result.TotalAmount);
        Assert.Equal("28.000 đ", result.TotalAmountFormatted);
        Assert.Equal("DS. Phan Thị Quỳnh (Quầy Dược)", result.DispensingPharmacist);
        Assert.Equal("BS.CKI Nguyễn Minh Đức", result.PrescribingDoctor);
        var line = Assert.Single(result.Items);
        Assert.Equal(2000m, line.UnitPrice);
        Assert.Equal(28000m, line.LineTotal);
        Assert.Equal("2.000 đ", line.UnitPriceFormatted);
        Assert.Equal("28.000 đ", line.LineTotalFormatted);
    }

    [Fact]
    public async Task PharmacyDispenseContextService_DispensedOrderWithoutCharges_DoesNotEmitUnpricedStepConflict()
    {
        _db.Prescriptions.Add(new Prescription
        {
            Id = 91,
            PrescriptionCode = "RX-202610-0001",
            VisitId = 1,
            PrescribingDoctorId = 1,
            Status = "DISPENSED",
            FulfillmentChoice = "HOSPITAL",
            IssuedAt = FixedNowUtc.AddDays(-1),
        });
        _db.PrescriptionItems.Add(new PrescriptionItem
        {
            Id = 911,
            PrescriptionId = 91,
            MedicineId = 1,
            PrescribedQuantity = 14m,
            SingleDoseUnit = "Viên",
        });
        _db.MedicationDispenses.Add(new MedicationDispense
        {
            Id = 91,
            PrescriptionId = 91,
            PreparedByStaffId = 9,
            DispensedByStaffId = 9,
            Status = "COMPLETED",
            PreparedAt = FixedNowUtc.AddDays(-1),
            DispensedAt = FixedNowUtc.AddDays(-1),
        });
        _db.DispenseItems.Add(new DispenseItem
        {
            Id = 910,
            DispenseId = 91,
            PrescriptionItemId = 911,
            MedicineBatchId = 1,
            PlannedQuantity = 14m,
            DispensedQuantity = 14m,
        });
        await _db.SaveChangesAsync();

        var contextService = new PharmacyDispenseContextService(_db, new FixedTimeProvider(FixedNowUtc));
        var ctx = await contextService.GetContextAsync(9, "RX-202610-0001");

        Assert.Equal("DISPENSED", ctx.Status);
        Assert.DoesNotContain(ctx.Steps, s => s.DisabledReasonCode == PharmacyDispenseContextService.ReasonUnpricedMedicine);
        var review = Assert.Single(ctx.Steps, s => s.Code == PharmacyDispenseContextService.StepReviewPayment);
        Assert.Equal("COMPLETED", review.State);
    }
}
