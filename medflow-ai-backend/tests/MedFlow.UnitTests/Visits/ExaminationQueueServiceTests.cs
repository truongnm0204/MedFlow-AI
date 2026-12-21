using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Visits;
using MedFlow.Application.Services.Visits.Journey;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Enums;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.EntityFrameworkCore.Storage;

namespace MedFlow.UnitTests.Visits;

public sealed class ExaminationQueueServiceTests : IDisposable
{
    private sealed class FixedTimeProvider(DateTimeOffset utcNow) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => utcNow;
    }

    private sealed class ExaminationQueueTestDbContext : DbContext, IApplicationDbContext
    {
        private readonly bool _throwOnQueueServicePoints;
        private readonly bool _enableBillingAndDiagnosticSets;

        public ExaminationQueueTestDbContext(
            DbContextOptions<ExaminationQueueTestDbContext> options,
            bool throwOnQueueServicePoints = false,
            bool enableBillingAndDiagnosticSets = false)
            : base(options)
        {
            _throwOnQueueServicePoints = throwOnQueueServicePoints;
            _enableBillingAndDiagnosticSets = enableBillingAndDiagnosticSets;
        }

        private static NotSupportedException NotUsed() =>
            new("Not needed for ExaminationQueueService unit tests.");

        public DbSet<User> Users => Set<User>();
        public DbSet<Role> Roles => Set<Role>();
        public DbSet<Permission> Permissions => Set<Permission>();
        public DbSet<UserRole> UserRoles => Set<UserRole>();
        public DbSet<RolePermission> RolePermissions => Set<RolePermission>();
        public DbSet<Patient> Patients => Set<Patient>();
        public DbSet<Staff> Staff => Set<Staff>();
        public DbSet<Doctor> Doctors => Set<Doctor>();
        public DbSet<DoctorServiceAuthorization> DoctorServiceAuthorizations => throw NotUsed();
        public DbSet<ExaminationSlot> ExaminationSlots => Set<ExaminationSlot>();
        public DbSet<AuthSession> AuthSessions => throw NotUsed();
        public DbSet<AuthVerificationChallenge> AuthVerificationChallenges => throw NotUsed();
        public DbSet<AuditLog> AuditLogs => Set<AuditLog>();
        public DbSet<Hospital> Hospitals => Set<Hospital>();
        public DbSet<Department> Departments => Set<Department>();
        public DbSet<HospitalRoom> HospitalRooms => Set<HospitalRoom>();
        public DbSet<Specialty> Specialties => Set<Specialty>();
        public DbSet<Service> Services => Set<Service>();
        public DbSet<ServicePrice> ServicePrices => _enableBillingAndDiagnosticSets ? Set<ServicePrice>() : throw NotUsed();
        public DbSet<HospitalPolicy> HospitalPolicies => Set<HospitalPolicy>();
        public DbSet<Appointment> Appointments => Set<Appointment>();
        public DbSet<PatientFamilyLink> PatientFamilyLinks => throw NotUsed();
        public DbSet<Visit> Visits => Set<Visit>();
        public DbSet<VisitCharge> VisitCharges => _enableBillingAndDiagnosticSets ? Set<VisitCharge>() : throw NotUsed();
        public DbSet<DiagnosticOrder> DiagnosticOrders => _enableBillingAndDiagnosticSets ? Set<DiagnosticOrder>() : throw NotUsed();
        public DbSet<DiagnosticResult> DiagnosticResults => _enableBillingAndDiagnosticSets ? Set<DiagnosticResult>() : throw NotUsed();
        public DbSet<QueueEntry> QueueEntries => Set<QueueEntry>();
        public DbSet<Payment> Payments => _enableBillingAndDiagnosticSets ? Set<Payment>() : throw NotUsed();
        public DbSet<PaymentAllocation> PaymentAllocations => _enableBillingAndDiagnosticSets ? Set<PaymentAllocation>() : throw NotUsed();
        public DbSet<Prescription> Prescriptions => _enableBillingAndDiagnosticSets ? Set<Prescription>() : throw NotUsed();
        public DbSet<MedicationDispense> MedicationDispenses => _enableBillingAndDiagnosticSets ? Set<MedicationDispense>() : throw NotUsed();

        public DbSet<QueueServicePoint> QueueServicePoints =>
            _throwOnQueueServicePoints
                ? throw new NotSupportedException("QueueServicePoints DbSet is not configured in this test context.")
                : Set<QueueServicePoint>();
        public DbSet<QueueFairnessState> QueueFairnessStates => Set<QueueFairnessState>();

        public Task<IDbContextTransaction> BeginTransactionAsync(CancellationToken ct = default)
            => Database.BeginTransactionAsync(ct);

        protected override void OnModelCreating(ModelBuilder modelBuilder)
        {
            modelBuilder.Ignore<AuthSession>();
            modelBuilder.Ignore<AuthVerificationChallenge>();
            modelBuilder.Ignore<DoctorServiceAuthorization>();
            modelBuilder.Ignore<PatientFamilyLink>();

            modelBuilder.Entity<ServicePrice>().HasKey(p => p.Id);
            modelBuilder.Entity<VisitCharge>().HasKey(c => c.Id);
            modelBuilder.Entity<Payment>().HasKey(p => p.Id);
            modelBuilder.Entity<PaymentAllocation>().HasKey(a => a.Id);
            modelBuilder.Entity<Prescription>().HasKey(p => p.Id);
            modelBuilder.Entity<MedicationDispense>().HasKey(d => d.Id);
            modelBuilder.Entity<DiagnosticOrder>().HasKey(o => o.Id);
            modelBuilder.Entity<DiagnosticResult>().HasKey(r => r.Id);

            modelBuilder.Entity<User>().HasKey(u => u.Id);
            modelBuilder.Entity<Role>().HasKey(r => r.Id);
            modelBuilder.Entity<Permission>().HasKey(p => p.Id);
            modelBuilder.Entity<UserRole>().HasKey(ur => new { ur.UserId, ur.RoleId });
            modelBuilder.Entity<RolePermission>().HasKey(rp => new { rp.RoleId, rp.PermissionId });
            modelBuilder.Entity<Patient>().HasKey(p => p.Id);
            modelBuilder.Entity<Hospital>().HasKey(h => h.Id);
            modelBuilder.Entity<Department>().HasKey(d => d.Id);
            modelBuilder.Entity<Specialty>().HasKey(s => s.Id);
            modelBuilder.Entity<Service>().HasKey(s => s.Id);
            modelBuilder.Entity<HospitalPolicy>().HasKey(p => p.Id);
            modelBuilder.Entity<HospitalRoom>(b =>
            {
                b.HasKey(r => r.Id);
                b.HasOne(r => r.Department).WithMany(d => d.HospitalRooms).HasForeignKey(r => r.DepartmentId);
            });
            modelBuilder.Entity<Staff>(b =>
            {
                b.HasKey(s => s.Id);
                b.HasOne(s => s.User).WithOne(u => u.Staff).HasForeignKey<Staff>(s => s.UserId);
                b.HasOne(s => s.Department).WithMany().HasForeignKey(s => s.DepartmentId);
            });
            modelBuilder.Entity<Doctor>(b =>
            {
                b.HasKey(d => d.Id);
                b.HasOne(d => d.Staff).WithOne(s => s.Doctor).HasForeignKey<Doctor>(d => d.StaffId);
                b.HasOne(d => d.Specialty).WithMany().HasForeignKey(d => d.SpecialtyId);
            });
            modelBuilder.Entity<ExaminationSlot>(b =>
            {
                b.HasKey(s => s.Id);
                b.HasOne(s => s.Service).WithMany().HasForeignKey(s => s.ServiceId);
                b.HasOne(s => s.Doctor).WithMany(d => d.ExaminationSlots).HasForeignKey(s => s.DoctorId);
                b.HasOne(s => s.Room).WithMany().HasForeignKey(s => s.RoomId);
            });
            modelBuilder.Entity<Appointment>(b =>
            {
                b.HasKey(a => a.Id);
                b.HasOne(a => a.Patient).WithMany().HasForeignKey(a => a.PatientId);
                b.HasOne(a => a.Slot).WithMany(s => s.Appointments).HasForeignKey(a => a.SlotId);
            });
            modelBuilder.Entity<Visit>().HasKey(v => v.Id);
            modelBuilder.Entity<QueueEntry>().HasKey(q => q.Id);
            modelBuilder.Entity<QueueServicePoint>().HasKey(sp => sp.Id);
            modelBuilder.Entity<QueueFairnessState>().HasKey(s => new { s.ServicePointId, s.QueueDate });
            modelBuilder.Entity<AuditLog>().HasKey(a => a.Id);
            modelBuilder.Entity<AuditLog>().Ignore(a => a.IpAddress);
        }
    }

    private readonly DbContextOptions<ExaminationQueueTestDbContext> _dbOptions;
    private readonly ExaminationQueueTestDbContext _db;
    private readonly FixedTimeProvider _timeProvider;
    private readonly ExaminationQueueService _service;

    public ExaminationQueueServiceTests()
    {
        _dbOptions = new DbContextOptionsBuilder<ExaminationQueueTestDbContext>()
            .UseInMemoryDatabase($"ExaminationQueueServiceTests_{Guid.NewGuid():N}")
            .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
            .Options;

        _db = new ExaminationQueueTestDbContext(_dbOptions);
        // 2026-10-22 02:00 UTC == 2026-10-22 09:00 Vietnam time (morning shift)
        _timeProvider = new FixedTimeProvider(new DateTimeOffset(2026, 10, 22, 2, 0, 0, TimeSpan.Zero));
        _service = new ExaminationQueueService(_db, _timeProvider);

        SeedTestData();
    }

    public void Dispose()
    {
        _db.Dispose();
    }

    private void SeedTestData()
    {
        _db.Roles.AddRange(
            new Role { Id = 1, Code = "PATIENT", Name = "Bệnh nhân" },
            new Role { Id = 2, Code = "DOCTOR", Name = "Bác sĩ" },
            new Role { Id = 3, Code = "RECEPTION", Name = "Nhân viên tiếp đón" },
            new Role { Id = 6, Code = "HOSPITAL_ADMIN", Name = "Quản trị bệnh viện" },
            new Role { Id = 7, Code = "SYSTEM_ADMIN", Name = "Quản trị hệ thống" });

        _db.Permissions.AddRange(
            new Permission { Id = 3, Code = "PATIENT_CHECKIN" },
            new Permission { Id = 4, Code = "VISIT_ASSIGN" },
            new Permission { Id = 5, Code = "QUEUE_MANAGE" },
            new Permission { Id = 6, Code = "MEDICAL_RECORD_WRITE" },
            new Permission { Id = 10, Code = "UNRELATED_PERMISSION" },
            new Permission { Id = 11, Code = "HOSPITAL_CONFIG" });

        _db.RolePermissions.AddRange(
            new RolePermission { RoleId = 2, PermissionId = 6 },
            new RolePermission { RoleId = 3, PermissionId = 3 },
            new RolePermission { RoleId = 3, PermissionId = 4 },
            new RolePermission { RoleId = 3, PermissionId = 5 },
            new RolePermission { RoleId = 6, PermissionId = 5 },
            new RolePermission { RoleId = 7, PermissionId = 11 });

        _db.Hospitals.AddRange(
            new Hospital { Id = 1, HospitalCode = "HOS-01", Name = "Bệnh viện MedFlow 1", IsActive = true },
            new Hospital { Id = 2, HospitalCode = "HOS-02", Name = "Bệnh viện MedFlow 2", IsActive = true });

        _db.Departments.AddRange(
            new Department { Id = 1, HospitalId = 1, DepartmentCode = "OPD", Name = "Khoa Khám bệnh", IsActive = true },
            new Department { Id = 2, HospitalId = 1, DepartmentCode = "GI", Name = "Khoa Tiêu hóa", IsActive = true },
            new Department { Id = 3, HospitalId = 1, DepartmentCode = "CARD", Name = "Khoa Tim mạch", IsActive = true },
            new Department { Id = 4, HospitalId = 1, DepartmentCode = "DIA", Name = "Khoa Cận lâm sàng", IsActive = true },
            new Department { Id = 20, HospitalId = 2, DepartmentCode = "GI-2", Name = "Khoa Tiêu hóa BV2", IsActive = true });

        _db.Specialties.AddRange(
            new Specialty { Id = 1, SpecialtyCode = "GI", Name = "Tiêu hóa", IsActive = true },
            new Specialty { Id = 2, SpecialtyCode = "CARD", Name = "Tim mạch", IsActive = true });

        _db.Users.AddRange(
            new User { Id = 1, Email = "patient01@medflow.test", AccountStatus = AccountStatus.ACTIVE },
            new User { Id = 3, Email = "doctor01@medflow.test", AccountStatus = AccountStatus.ACTIVE },
            new User { Id = 5, Email = "reception01@medflow.test", AccountStatus = AccountStatus.ACTIVE },
            new User { Id = 11, Email = "hospital_admin01@medflow.test", AccountStatus = AccountStatus.ACTIVE },
            new User { Id = 13, Email = "system_admin01@medflow.test", AccountStatus = AccountStatus.ACTIVE },
            new User { Id = 25, Email = "reception_hos2@medflow.test", AccountStatus = AccountStatus.ACTIVE });

        _db.UserRoles.AddRange(
            new UserRole { UserId = 1, RoleId = 1 },
            new UserRole { UserId = 3, RoleId = 2 },
            new UserRole { UserId = 5, RoleId = 3 },
            new UserRole { UserId = 11, RoleId = 6 },
            new UserRole { UserId = 13, RoleId = 7 },
            new UserRole { UserId = 25, RoleId = 3 });

        _db.Staff.AddRange(
            new Staff { Id = 1, UserId = 3, HospitalId = 1, DepartmentId = 2, StaffCode = "STF-001", FullName = "BS Nguyễn Minh Đức", Status = "ACTIVE" },
            new Staff { Id = 2, UserId = null, HospitalId = 1, DepartmentId = 3, StaffCode = "STF-002", FullName = "BS Trần Thu Hà", Status = "ACTIVE" },
            new Staff { Id = 3, UserId = 5, HospitalId = 1, DepartmentId = 1, StaffCode = "STF-003", FullName = "Lễ tân Lê Lan", Status = "ACTIVE" },
            new Staff { Id = 9, UserId = 11, HospitalId = 1, DepartmentId = 1, StaffCode = "STF-009", FullName = "QLBV Phan Bình", Status = "ACTIVE" },
            new Staff { Id = 11, UserId = 13, HospitalId = 1, DepartmentId = 1, StaffCode = "STF-011", FullName = "QTHT Lưu Huy", Status = "ACTIVE" },
            new Staff { Id = 20, UserId = 25, HospitalId = 2, DepartmentId = 20, StaffCode = "STF-020", FullName = "Lễ tân BV2", Status = "ACTIVE" });

        _db.Doctors.AddRange(
            new Doctor { Id = 1, StaffId = 1, HospitalId = 1, DoctorCode = "DOC-001", SpecialtyId = 1, ProfessionalTitle = "BS.CKI", IsActive = true },
            new Doctor { Id = 2, StaffId = 2, HospitalId = 1, DoctorCode = "DOC-002", SpecialtyId = 2, ProfessionalTitle = "ThS.BS", IsActive = true },
            new Doctor { Id = 20, StaffId = null, HospitalId = 2, DoctorCode = "DOC-020", SpecialtyId = 1, ProfessionalTitle = "BS", IsActive = true });

        _db.HospitalRooms.AddRange(
            new HospitalRoom { Id = 1, HospitalId = 1, DepartmentId = 2, RoomCode = "RM-001", Name = "Khám Tiêu hóa 101", RoomType = "EXAMINATION", Location = "Tầng 1", Capacity = 2, Status = "ACTIVE" },
            new HospitalRoom { Id = 2, HospitalId = 1, DepartmentId = 2, RoomCode = "RM-002", Name = "Khám Tiêu hóa 102", RoomType = "EXAMINATION", Location = "Tầng 1", Capacity = 2, Status = "ACTIVE" },
            new HospitalRoom { Id = 3, HospitalId = 1, DepartmentId = 3, RoomCode = "RM-003", Name = "Khám Tim mạch 201", RoomType = "EXAMINATION", Location = "Tầng 2", Capacity = 2, Status = "ACTIVE" },
            new HospitalRoom { Id = 5, HospitalId = 1, DepartmentId = 4, RoomCode = "RM-005", Name = "Phòng Cận lâm sàng 205", RoomType = "DIAGNOSTIC", Location = "Tầng 2", Capacity = 1, Status = "ACTIVE" },
            new HospitalRoom { Id = 20, HospitalId = 2, DepartmentId = 20, RoomCode = "RM-201", Name = "Khám Tiêu hóa BV2", RoomType = "EXAMINATION", Location = "Tầng 1 BV2", Capacity = 2, Status = "ACTIVE" });

        _db.QueueServicePoints.AddRange(
            new QueueServicePoint { Id = 1, HospitalId = 1, RoomId = 1, DoctorId = 1, PointType = "DOCTOR", Name = "Hàng đợi bác sĩ 1", IsActive = true },
            new QueueServicePoint { Id = 2, HospitalId = 1, RoomId = 3, DoctorId = 2, PointType = "DOCTOR", Name = "Hàng đợi bác sĩ 2", IsActive = true },
            new QueueServicePoint { Id = 3, HospitalId = 1, RoomId = 5, DoctorId = null, PointType = "DIAGNOSTIC", Name = "Hàng đợi CLS", IsActive = true },
            new QueueServicePoint { Id = 20, HospitalId = 2, RoomId = 20, DoctorId = 20, PointType = "DOCTOR", Name = "Hàng đợi BV2", IsActive = true });

        _db.Services.AddRange(
            new Service { Id = 1, HospitalId = 1, DepartmentId = 2, SpecialtyId = 1, ServiceCode = "EX-GI-01", Name = "Khám Tiêu hóa lần đầu", ServiceType = "EXAMINATION", IsActive = true },
            new Service { Id = 2, HospitalId = 1, DepartmentId = 3, SpecialtyId = 2, ServiceCode = "EX-CARD-01", Name = "Khám Tim mạch lần đầu", ServiceType = "EXAMINATION", IsActive = true });

        _db.Patients.AddRange(
            new Patient { Id = 1, UserId = 1, PatientCode = "PAT-0001", FullName = "Nguyễn Văn An", DateOfBirth = new DateOnly(1990, 5, 10), Status = "ACTIVE" },
            new Patient { Id = 2, UserId = null, PatientCode = "PAT-0002", FullName = "Trần Thị Bình", DateOfBirth = new DateOnly(1952, 3, 15), Status = "ACTIVE" },
            new Patient { Id = 3, UserId = null, PatientCode = "PAT-0003", FullName = "Lê Hoàng Cường", DateOfBirth = new DateOnly(1988, 8, 20), Status = "ACTIVE" },
            new Patient { Id = 4, UserId = null, PatientCode = "PAT-0004", FullName = "Phạm Mai Dung", DateOfBirth = new DateOnly(1995, 1, 12), Status = "ACTIVE" },
            new Patient { Id = 5, UserId = null, PatientCode = "PAT-0005", FullName = "Hoàng Quốc Bảo", DateOfBirth = new DateOnly(1982, 11, 5), Status = "ACTIVE" },
            new Patient { Id = 20, UserId = null, PatientCode = "PAT-0020", FullName = "Bệnh nhân BV2", DateOfBirth = new DateOnly(1991, 4, 4), Status = "ACTIVE" });

        _db.ExaminationSlots.AddRange(
            new ExaminationSlot
            {
                Id = 1,
                ServiceId = 1,
                DoctorId = 1,
                RoomId = 1,
                StartsAt = new DateTime(2026, 10, 22, 8, 0, 0),
                EndsAt = new DateTime(2026, 10, 22, 9, 0, 0),
                Capacity = 5,
                Status = "OPEN",
            },
            new ExaminationSlot
            {
                Id = 2,
                ServiceId = 2,
                DoctorId = 2,
                RoomId = 3,
                StartsAt = new DateTime(2026, 10, 22, 8, 30, 0),
                EndsAt = new DateTime(2026, 10, 22, 9, 30, 0),
                Capacity = 5,
                Status = "OPEN",
            });

        _db.Appointments.AddRange(
            new Appointment { Id = 1, AppointmentCode = "APT-202610-0001", PatientId = 1, SlotId = 1, Status = "CHECKED_IN" },
            new Appointment { Id = 2, AppointmentCode = "APT-202610-0002", PatientId = 2, SlotId = 1, Status = "CHECKED_IN" },
            new Appointment { Id = 3, AppointmentCode = "APT-202610-0003", PatientId = 3, SlotId = 1, Status = "CHECKED_IN" },
            new Appointment { Id = 5, AppointmentCode = "APT-202610-0005", PatientId = 5, SlotId = 2, Status = "CHECKED_IN" });

        _db.Visits.AddRange(
            new Visit
            {
                Id = 1,
                VisitCode = "VIS-202610-0001",
                PatientId = 1,
                AppointmentId = 1,
                AssignedDoctorId = 1,
                ExaminationRoomId = 1,
                CheckedInByStaffId = 3,
                Status = "WAITING",
                CheckedInAt = new DateTime(2026, 10, 22, 7, 50, 0),
            },
            new Visit
            {
                Id = 2,
                VisitCode = "VIS-202610-0002",
                PatientId = 2,
                AppointmentId = 2,
                AssignedDoctorId = 1,
                ExaminationRoomId = 1,
                CheckedInByStaffId = 3,
                Status = "IN_CONSULTATION",
                CheckedInAt = new DateTime(2026, 10, 22, 7, 55, 0),
            },
            new Visit
            {
                Id = 3,
                VisitCode = "VIS-202610-0003",
                PatientId = 3,
                AppointmentId = 3,
                AssignedDoctorId = 1,
                ExaminationRoomId = 1,
                CheckedInByStaffId = 3,
                Status = "WAITING",
                CheckedInAt = new DateTime(2026, 10, 22, 8, 10, 0),
            },
            new Visit
            {
                Id = 4,
                VisitCode = "VIS-202610-0004",
                PatientId = 4,
                AppointmentId = null, // Walk-in
                AssignedDoctorId = 1,
                ExaminationRoomId = 1,
                CheckedInByStaffId = 3,
                Status = "COMPLETED",
                CheckedInAt = new DateTime(2026, 10, 22, 7, 30, 0),
                CompletedAt = new DateTime(2026, 10, 22, 7, 48, 0),
            },
            new Visit
            {
                Id = 5,
                VisitCode = "VIS-202610-0005",
                PatientId = 5,
                AppointmentId = 5,
                AssignedDoctorId = 2,
                ExaminationRoomId = 3,
                CheckedInByStaffId = 3,
                Status = "CALLED",
                CheckedInAt = new DateTime(2026, 10, 22, 8, 15, 0),
            },
            new Visit
            {
                Id = 20,
                VisitCode = "VIS-202610-0020",
                PatientId = 20,
                AppointmentId = null,
                AssignedDoctorId = 20,
                ExaminationRoomId = 20,
                CheckedInByStaffId = 20,
                Status = "WAITING",
                CheckedInAt = new DateTime(2026, 10, 22, 8, 0, 0),
            });

        _db.QueueEntries.AddRange(
            new QueueEntry
            {
                Id = 1,
                VisitId = 1,
                AppointmentId = 1,
                ServicePointId = 1,
                CurrentServicePointId = 1,
                QueueDate = new DateOnly(2026, 10, 22),
                QueueNumber = 2,
                QueueType = "EXAMINATION",
                Status = "WAITING",
                ScheduledAt = new DateTime(2026, 10, 22, 8, 0, 0),
                PresenceStatus = "PRESENT",
                ArrivedAt = new DateTime(2026, 10, 22, 7, 50, 0),
                ArrivalClass = "ON_TIME_OR_GRACE",
                ManualPriority = "NORMAL",
                ReadyAt = new DateTime(2026, 10, 22, 7, 51, 0),
            },
            new QueueEntry
            {
                Id = 2,
                VisitId = 2,
                AppointmentId = 2,
                ServicePointId = 1,
                CurrentServicePointId = 1,
                QueueDate = new DateOnly(2026, 10, 22),
                QueueNumber = 3,
                QueueType = "EXAMINATION",
                Status = "IN_PROGRESS",
                ScheduledAt = new DateTime(2026, 10, 22, 8, 0, 0),
                PresenceStatus = "PRESENT",
                ArrivedAt = new DateTime(2026, 10, 22, 7, 55, 0),
                ArrivalClass = "ON_TIME_OR_GRACE",
                ManualPriority = "ELDERLY",
                ReadyAt = new DateTime(2026, 10, 22, 7, 56, 0),
                CalledAt = new DateTime(2026, 10, 22, 8, 2, 0),
                StartedAt = new DateTime(2026, 10, 22, 8, 5, 0),
            },
            new QueueEntry
            {
                Id = 3,
                VisitId = 3,
                AppointmentId = 3,
                ServicePointId = 1,
                CurrentServicePointId = 1,
                QueueDate = new DateOnly(2026, 10, 22),
                QueueNumber = 4,
                QueueType = "EXAMINATION",
                Status = "WAITING",
                ScheduledAt = new DateTime(2026, 10, 22, 8, 0, 0),
                PresenceStatus = "PRESENT",
                ArrivedAt = new DateTime(2026, 10, 22, 8, 10, 0),
                ArrivalClass = "LATE",
                ManualPriority = "PREGNANT",
                ReadyAt = new DateTime(2026, 10, 22, 8, 11, 0),
            },
            new QueueEntry
            {
                Id = 4,
                VisitId = 4,
                AppointmentId = null,
                ServicePointId = 1,
                CurrentServicePointId = 1,
                QueueDate = new DateOnly(2026, 10, 22),
                QueueNumber = 1,
                QueueType = "EXAMINATION",
                Status = "COMPLETED",
                PresenceStatus = "PRESENT",
                ArrivedAt = new DateTime(2026, 10, 22, 7, 30, 0),
                ArrivalClass = "WALK_IN",
                ManualPriority = "NORMAL",
                StartedAt = new DateTime(2026, 10, 22, 7, 35, 0),
                CompletedAt = new DateTime(2026, 10, 22, 7, 48, 0),
            },
            new QueueEntry
            {
                Id = 5,
                VisitId = 5,
                AppointmentId = 5,
                ServicePointId = 2,
                CurrentServicePointId = 2,
                QueueDate = new DateOnly(2026, 10, 22),
                QueueNumber = 1,
                QueueType = "RETURN_CONSULTATION",
                Status = "CALLED",
                ScheduledAt = new DateTime(2026, 10, 22, 8, 30, 0),
                PresenceStatus = "PRESENT",
                ArrivedAt = new DateTime(2026, 10, 22, 8, 15, 0),
                ArrivalClass = "EARLY",
                ManualPriority = "NORMAL",
                CalledAt = new DateTime(2026, 10, 22, 8, 25, 0),
            },
            new QueueEntry
            {
                Id = 20,
                VisitId = 20,
                AppointmentId = null,
                ServicePointId = 20,
                CurrentServicePointId = 20,
                QueueDate = new DateOnly(2026, 10, 22),
                QueueNumber = 1,
                QueueType = "EXAMINATION",
                Status = "WAITING",
                PresenceStatus = "PRESENT",
                ArrivedAt = new DateTime(2026, 10, 22, 8, 0, 0),
                ArrivalClass = "WALK_IN",
                ManualPriority = "NORMAL",
            });

        _db.SaveChanges();
    }

    [Fact]
    public async Task GetExaminationQueueAsync_GroupsByServicePoint_SortsByServingOrder_AndExcludesOtherHospitals()
    {
        var result = await _service.GetExaminationQueueAsync(actorUserId: 5);

        Assert.Equal("2026-10-22", result.QueueDate);
        Assert.Equal("Bệnh viện MedFlow 1", result.FacilityName);
        Assert.Equal("Ca sáng (07:30 - 11:30)", result.ShiftLabel);

        // Hospital 1 has 2 QueueServicePoints (sp-1 -> RM-001, sp-2 -> RM-003) + 1 unlinked EXAMINATION room (sp-room-2 -> RM-002).
        // Diagnostic room RM-005 (sp-3) and Hospital 2 room RM-201 (sp-20) must be excluded.
        Assert.Equal(3, result.ServicePoints.Count);
        Assert.DoesNotContain(result.ServicePoints, sp => sp.RoomCode == "RM-005");
        Assert.DoesNotContain(result.ServicePoints, sp => sp.RoomCode == "RM-201");

        // Overall stats across Hospital 1 entries (5 total: 2 WAITING, 2 CALLED/IN_PROGRESS, 1 COMPLETED, 0 SKIPPED)
        Assert.Equal(5, result.Stats.TotalEntries);
        Assert.Equal(2, result.Stats.WaitingCount);
        Assert.Equal(2, result.Stats.CalledOrServingCount);
        Assert.Equal(1, result.Stats.CompletedCount);
        Assert.Equal(0, result.Stats.SkippedCount);
        Assert.Equal(3, result.Stats.ActiveServicePoints);

        // Verify sp-1 (RM-001) serving order:
        // IN_PROGRESS → due protected appointments by ScheduledAt then ReadySince (A002 07:51, PREGNANT A004 08:11
        // arrived within the 15' grace) → COMPLETED
        var sp1 = Assert.Single(result.ServicePoints, sp => sp.ServicePointId == "sp-1");
        Assert.Equal("RM-001", sp1.RoomCode);
        Assert.Equal("BS.CKI BS Nguyễn Minh Đức", sp1.DoctorName);
        Assert.Equal("A003", sp1.CurrentServingTicketNo);
        Assert.Equal("A002", sp1.NextTicketNo);
        Assert.Equal(2, sp1.WaitingCount);
        Assert.Equal(1, sp1.InProgressCount);
        Assert.Equal(1, sp1.CompletedCount);
        Assert.Equal(0, sp1.SkippedCount);

        Assert.Equal(4, sp1.Entries.Count);
        Assert.Equal(["A003", "A002", "A004", "A001"], sp1.Entries.Select(e => e.TicketNo!).ToArray());
        Assert.Equal([1, 2, 3, 4], sp1.Entries.Select(e => e.ServingOrder).ToArray());
        Assert.Equal(["IN_PROGRESS", "ELIGIBLE", "ELIGIBLE", "COMPLETED"], sp1.Entries.Select(e => e.QueueGroup!).ToArray());

        // Verify sp-2 (RM-003)
        var sp2 = Assert.Single(result.ServicePoints, sp => sp.ServicePointId == "sp-2");
        Assert.Equal("RM-003", sp2.RoomCode);
        Assert.Equal("R001", sp2.CurrentServingTicketNo);
        Assert.Null(sp2.NextTicketNo);
        Assert.Single(sp2.Entries);
        Assert.Equal("CALLED", sp2.Entries[0].Status);
        Assert.Equal("NORMAL", sp2.Entries[0].Priority);
        Assert.Equal("RETURN_CONSULTATION", sp2.Entries[0].QueueType);
    }

    [Fact]
    public async Task GetExaminationQueueAsync_WhenVisitTransferredToAnotherRoom_RoutesEntryToTargetRoomBucket()
    {
        // Transfer Visit 1 from RM-001 (id=1) to RM-002 (id=2)
        var visit1 = await _db.Visits.SingleAsync(v => v.Id == 1);
        visit1.ExaminationRoomId = 2;
        await _db.SaveChangesAsync();

        var result = await _service.GetExaminationQueueAsync(actorUserId: 5);

        var sp1 = Assert.Single(result.ServicePoints, sp => sp.RoomCode == "RM-001");
        Assert.DoesNotContain(sp1.Entries, e => e.VisitCode == "VIS-202610-0001");

        var spRoom2 = Assert.Single(result.ServicePoints, sp => sp.RoomCode == "RM-002");
        var movedEntry = Assert.Single(spRoom2.Entries);
        Assert.Equal("VIS-202610-0001", movedEntry.VisitCode);
        Assert.Equal("RM-002", movedEntry.RoomCode);
        Assert.Equal(1, movedEntry.ServingOrder);
        Assert.Equal(movedEntry.TicketNo, spRoom2.NextTicketNo);
    }

    [Fact]
    public async Task GetExaminationQueueAsync_ExaminationEntryInSecondRoomBucket_UsesCanonicalAPrefix()
    {
        // Regression for B028/BE-1: ticket prefix derives from the entry's queueType
        // (EXAMINATION -> A), never from the room/bucket index. A first-visit examination
        // patient routed to the SECOND bucket (sp-room-2 / RM-002) must still show A###,
        // never B###. A RETURN_CONSULTATION entry must show R### regardless of bucket.
        var visit1 = await _db.Visits.SingleAsync(v => v.Id == 1);
        visit1.ExaminationRoomId = 2; // transfer into the second bucket
        await _db.SaveChangesAsync();

        var result = await _service.GetExaminationQueueAsync(actorUserId: 5);

        var spRoom2 = Assert.Single(result.ServicePoints, sp => sp.RoomCode == "RM-002");
        var examEntry = Assert.Single(spRoom2.Entries);
        Assert.Equal("EXAMINATION", examEntry.QueueType);
        Assert.Equal($"A{examEntry.QueueNumber:D3}", examEntry.TicketNo);
        Assert.StartsWith("A", examEntry.TicketNo);
        Assert.False(examEntry.TicketNo!.StartsWith("B", StringComparison.Ordinal), "must never use the B bucket prefix");

        // Every EXAMINATION entry across all service points uses A; every RETURN_CONSULTATION uses R.
        var allEntries = result.ServicePoints.SelectMany(sp => sp.Entries).ToList();
        Assert.All(allEntries.Where(e => e.QueueType == "EXAMINATION"),
            e => Assert.StartsWith("A", e.TicketNo!));
        Assert.All(allEntries.Where(e => e.QueueType == "RETURN_CONSULTATION"),
            e => Assert.StartsWith("R", e.TicketNo!));
        Assert.DoesNotContain(allEntries, e => e.TicketNo!.StartsWith("B", StringComparison.Ordinal));
    }

    [Fact]
    public async Task GetExaminationQueueAsync_VisitOnlyCandidateWithoutQueueEntry_GetsNullTicketNo_AndOrderingIsUnchanged()
    {
        // Regression for the phantom/fallback STT bug: a checked-in visit whose examination
        // fee is not yet settled has NO real QueueEntry (BE deliberately does not issue STT).
        // The fallback number used internally to ORDER the bucket must never surface as the
        // displayed ticketNo — it is computed over bucket candidates and frequently diverges
        // from the real number allocated at payment time (service-point scope).

        // Unpaid walk-in checked in between the two paid WAITING entries (07:50 / 08:10).
        // (In this lightweight context the settlement reader cannot evaluate the fee gate, so
        // the candidate stays engine-eligible; what matters here is that its position is driven
        // by the same internal ordering key as before — only the displayed ticket changes.)
        _db.Visits.Add(new Visit
        {
            Id = 40,
            VisitCode = "VIS-202610-0040",
            PatientId = 4,
            AppointmentId = null,
            AssignedDoctorId = 1,
            ExaminationRoomId = 1,
            CheckedInByStaffId = 3,
            Status = "CHECKED_IN",
            CheckedInAt = new DateTime(2026, 10, 22, 8, 5, 0),
        });
        await _db.SaveChangesAsync();

        var result = await _service.GetExaminationQueueAsync(actorUserId: 5);

        var sp1 = Assert.Single(result.ServicePoints, sp => sp.ServicePointId == "sp-1");
        var entries = sp1.Entries;

        // ORDERING UNCHANGED: the visit-only candidate keeps the exact same position the
        // internal fallback ordering key gave it before the display change — A004 (pregnant,
        // fast-track tier) precedes it, and it precedes the COMPLETED walk-in, exactly as the
        // engine ordered the fallback-numbered candidate before this change.
        Assert.Equal(
            new string?[] { "A003", "A002", "A004", null, "A001" },
            entries.Select(e => e.TicketNo).ToArray());
        Assert.Equal(
            ["q-002", "q-001", "q-003", "vis-040", "q-004"],
            entries.Select(e => e.Id).ToArray());
        Assert.Equal([1, 2, 3, 4, 5], entries.Select(e => e.ServingOrder).ToArray());

        // The candidate without a QueueEntry gets ticketNo null (previously a phantom A###);
        // its queueNumber still carries the internal ordering key but is not a real STT.
        var unpaidEntry = entries.Single(e => e.VisitCode == "VIS-202610-0040");
        Assert.Null(unpaidEntry.TicketNo);
        Assert.True(unpaidEntry.QueueNumber > 0);
        Assert.Equal("WAITING", unpaidEntry.Status);
        Assert.False(unpaidEntry.IsExaminationFeePaid);

        // Candidates WITH a real QueueEntry still show their canonical tickets.
        Assert.Equal("A003", entries.Single(e => e.Id == "q-002").TicketNo);
        Assert.Equal("A002", entries.Single(e => e.Id == "q-001").TicketNo);
        Assert.Equal("A004", entries.Single(e => e.Id == "q-003").TicketNo);
        Assert.Equal("A001", entries.Single(e => e.Id == "q-004").TicketNo);

        // No phantom ticket may leak into the bucket header either: the first waiting
        // entries are paid here, so the next-ticket stays the canonical real one.
        Assert.Equal("A002", sp1.NextTicketNo);
        Assert.Equal("A003", sp1.CurrentServingTicketNo);
    }

    [Fact]
    public async Task GetDoctorAssignedQueueAsync_VisitOnlyCandidateWithoutQueueEntry_GetsNullTicketNo_AndOrderingIsUnchanged()
    {
        _db.Visits.Add(new Visit
        {
            Id = 41,
            VisitCode = "VIS-202610-0041",
            PatientId = 4,
            AppointmentId = null,
            AssignedDoctorId = 1,
            ExaminationRoomId = 1,
            CheckedInByStaffId = 3,
            Status = "CHECKED_IN",
            CheckedInAt = new DateTime(2026, 10, 22, 8, 5, 0),
        });
        await _db.SaveChangesAsync();

        var result = await _service.GetDoctorAssignedQueueAsync(actorUserId: 3);

        var sp = Assert.Single(result.ServicePoints);
        Assert.Equal("sp-1", sp.ServicePointId);
        Assert.Equal(
            new string?[] { "A003", "A002", "A004", null, "A001" },
            sp.Entries.Select(e => e.TicketNo).ToArray());
        Assert.Equal(
            ["q-002", "q-001", "q-003", "vis-041", "q-004"],
            sp.Entries.Select(e => e.Id).ToArray());
        Assert.Equal([1, 2, 3, 4, 5], sp.Entries.Select(e => e.ServingOrder).ToArray());

        var unpaidEntry = sp.Entries.Single(e => e.VisitCode == "VIS-202610-0041");
        Assert.Null(unpaidEntry.TicketNo);

        // Real queue entries keep canonical tickets on the doctor surface too.
        Assert.Equal("A002", sp.Entries.Single(e => e.Id == "q-001").TicketNo);
        Assert.Equal("A003", sp.CurrentServingTicketNo);
    }

    [Fact]
    public async Task GetExaminationQueueAsync_AppliesServicePointStatusPriorityVisitTypeAndKeywordFilters()
    {
        var byServicePoint = await _service.GetExaminationQueueAsync(
            actorUserId: 5,
            new GetExaminationQueueRequest(ServicePointId: "sp-1"));
        var singleSp = Assert.Single(byServicePoint.ServicePoints);
        Assert.Equal("sp-1", singleSp.ServicePointId);
        Assert.Equal(4, byServicePoint.Stats.TotalEntries);

        var byRoomCode = await _service.GetExaminationQueueAsync(
            actorUserId: 5,
            new GetExaminationQueueRequest(ServicePointId: "RM-003"));
        var roomSp = Assert.Single(byRoomCode.ServicePoints);
        Assert.Equal("RM-003", roomSp.RoomCode);
        Assert.Equal(1, byRoomCode.Stats.TotalEntries);

        var byStatusAndPriority = await _service.GetExaminationQueueAsync(
            actorUserId: 5,
            new GetExaminationQueueRequest(Status: "WAITING", Priority: "PREGNANT"));
        var urgentSp = Assert.Single(byStatusAndPriority.ServicePoints);
        var urgentEntry = Assert.Single(urgentSp.Entries);
        Assert.Equal("VIS-202610-0003", urgentEntry.VisitCode);
        Assert.Equal(1, urgentEntry.ServingOrder);

        var byWalkIn = await _service.GetExaminationQueueAsync(
            actorUserId: 5,
            new GetExaminationQueueRequest(VisitType: "WALK_IN"));
        var walkInEntry = Assert.Single(byWalkIn.ServicePoints.SelectMany(sp => sp.Entries));
        Assert.Equal("VIS-202610-0004", walkInEntry.VisitCode);
        Assert.Equal("WALK_IN", walkInEntry.VisitType);

        var byKeyword = await _service.GetExaminationQueueAsync(
            actorUserId: 5,
            new GetExaminationQueueRequest(Keyword: "Hoàng Quốc Bảo"));
        var keywordEntry = Assert.Single(byKeyword.ServicePoints.SelectMany(sp => sp.Entries));
        Assert.Equal("PAT-0005", keywordEntry.PatientCode);
    }

    [Fact]
    public async Task GetExaminationQueueAsync_DepartmentFilterAndActiveOnlyScopeEntriesAndTotals()
    {
        var byDepartment = await _service.GetExaminationQueueAsync(
            actorUserId: 5,
            new GetExaminationQueueRequest(DepartmentId: 2));
        Assert.Equal(4, byDepartment.Total);
        Assert.Equal(2, byDepartment.ServicePoints.Count);
        Assert.DoesNotContain(byDepartment.ServicePoints, sp => sp.RoomCode == "RM-003");

        var otherDepartment = await _service.GetExaminationQueueAsync(
            actorUserId: 5,
            new GetExaminationQueueRequest(DepartmentId: 3));
        var singleRoom = Assert.Single(otherDepartment.ServicePoints);
        Assert.Equal("RM-003", singleRoom.RoomCode);
        Assert.Equal(1, otherDepartment.Total);

        var activeOnly = await _service.GetExaminationQueueAsync(
            actorUserId: 5,
            new GetExaminationQueueRequest(ActiveOnly: true));
        Assert.Equal(4, activeOnly.Total);
        Assert.Equal(4, activeOnly.Stats.TotalEntries);
        Assert.Equal(0, activeOnly.Stats.CompletedCount);
        Assert.All(
            activeOnly.ServicePoints.SelectMany(sp => sp.Entries),
            entry => Assert.Contains(entry.Status, new[] { "WAITING", "READY", "CALLED", "IN_PROGRESS" }));
        Assert.Equal(3, activeOnly.ServicePoints.Single(sp => sp.ServicePointId == "sp-1").Entries.Count);

        var activeByStateAlias = await _service.GetExaminationQueueAsync(
            actorUserId: 5,
            new GetExaminationQueueRequest(State: "active"));
        Assert.Equal(activeOnly.Total, activeByStateAlias.Total);

        var activeInDepartment = await _service.GetExaminationQueueAsync(
            actorUserId: 5,
            new GetExaminationQueueRequest(DepartmentId: 2, ActiveOnly: true));
        var activeRoom = Assert.Single(activeInDepartment.ServicePoints);
        Assert.Equal("sp-1", activeRoom.ServicePointId);
        Assert.Equal(3, activeInDepartment.Total);
        Assert.Equal(3, activeRoom.Entries.Count);
    }

    [Fact]
    public async Task GetExaminationQueueAsync_SortByCheckInAscending_LeavesDefaultOrderUntouched()
    {
        var defaultResult = await _service.GetExaminationQueueAsync(
            actorUserId: 5,
            new GetExaminationQueueRequest(ServicePointId: "sp-1"));
        Assert.Equal(
            ["A003", "A002", "A004", "A001"],
            defaultResult.ServicePoints.SelectMany(sp => sp.Entries).Select(e => e.TicketNo!).ToArray());

        var sorted = await _service.GetExaminationQueueAsync(
            actorUserId: 5,
            new GetExaminationQueueRequest(ServicePointId: "sp-1", Sort: "checkin"));
        var sortedEntries = sorted.ServicePoints.SelectMany(sp => sp.Entries).ToList();
        Assert.Equal(["A001", "A002", "A003", "A004"], sortedEntries.Select(e => e.TicketNo!).ToArray());
        Assert.Equal([1, 2, 3, 4], sortedEntries.Select(e => e.ServingOrder).ToArray());
        Assert.Equal(4, sorted.Total);

        var orderByAlias = await _service.GetExaminationQueueAsync(
            actorUserId: 5,
            new GetExaminationQueueRequest(ServicePointId: "sp-1", OrderBy: "check-in"));
        Assert.Equal(
            ["A001", "A002", "A003", "A004"],
            orderByAlias.ServicePoints.SelectMany(sp => sp.Entries).Select(e => e.TicketNo!).ToArray());

        var firstPage = await _service.GetExaminationQueueAsync(
            actorUserId: 5,
            new GetExaminationQueueRequest(Sort: "checkin", Page: 1, PageSize: 2));
        Assert.Equal(5, firstPage.Total);
        Assert.Equal(
            ["A001", "A002"],
            firstPage.ServicePoints.SelectMany(sp => sp.Entries).Select(e => e.TicketNo!).ToArray());

        await Assert.ThrowsAsync<ValidationException>(() =>
            _service.GetExaminationQueueAsync(
                actorUserId: 5,
                new GetExaminationQueueRequest(Sort: "random")));
    }

    [Fact]
    public async Task GetRoomSummaryAsync_ReturnsPerRoomCountsCurrentNextAndSuspendedRooms()
    {
        var room2 = await _db.HospitalRooms.SingleAsync(r => r.Id == 2);
        room2.Status = "SUSPENDED";
        await _db.SaveChangesAsync();

        var summary = await _service.GetRoomSummaryAsync(actorUserId: 5);

        Assert.Equal("2026-10-22", summary.QueueDate);
        Assert.Equal(3, summary.TotalRooms);
        Assert.Equal(2, summary.ActiveRooms);
        Assert.Equal(1, summary.SuspendedRooms);
        Assert.Equal(2, summary.WaitingCount);
        Assert.Equal(2, summary.InProgressCount);
        Assert.Equal(1, summary.CompletedCount);

        var room1 = Assert.Single(summary.Rooms, r => r.RoomCode == "RM-001");
        Assert.True(room1.IsActive);
        Assert.Equal("ACTIVE", room1.Status);
        Assert.Equal("Khoa Tiêu hóa", room1.DepartmentName);
        Assert.Equal("BS.CKI BS Nguyễn Minh Đức", room1.DoctorName);
        Assert.Equal("Trần Thị Bình", room1.CurrentPatientName);
        Assert.Equal("A003", room1.CurrentTicketNo);
        Assert.Equal("Nguyễn Văn An", room1.NextPatientName);
        Assert.Equal("A002", room1.NextTicketNo);
        Assert.Equal(2, room1.WaitingCount);
        Assert.Equal(1, room1.InProgressCount);
        Assert.Equal(1, room1.CompletedCount);
        Assert.Equal(0, room1.SkippedCount);

        var room2Summary = Assert.Single(summary.Rooms, r => r.RoomCode == "RM-002");
        Assert.False(room2Summary.IsActive);
        Assert.Equal("SUSPENDED", room2Summary.Status);
        Assert.Null(room2Summary.CurrentPatientName);
        Assert.Null(room2Summary.NextPatientName);
        Assert.Equal(0, room2Summary.WaitingCount);

        var byDepartment = await _service.GetRoomSummaryAsync(
            actorUserId: 5,
            new GetRoomSummaryRequest(DepartmentId: 3));
        var onlyRoom = Assert.Single(byDepartment.Rooms);
        Assert.Equal("RM-003", onlyRoom.RoomCode);
        Assert.Equal("Hoàng Quốc Bảo", onlyRoom.CurrentPatientName);

        var byDate = await _service.GetRoomSummaryAsync(
            actorUserId: 5,
            new GetRoomSummaryRequest(Date: "2026-10-23"));
        Assert.Equal("2026-10-23", byDate.QueueDate);
        Assert.All(byDate.Rooms, r => Assert.Equal(0, r.WaitingCount + r.InProgressCount + r.CompletedCount));
    }

    [Fact]
    public async Task GetExaminationQueueAsync_WhenQueueServicePointsNotSupported_FallsBackToExaminationRooms()
    {
        await using var fallbackDb = new ExaminationQueueTestDbContext(_dbOptions, throwOnQueueServicePoints: true);
        var fallbackService = new ExaminationQueueService(fallbackDb, _timeProvider);

        var result = await fallbackService.GetExaminationQueueAsync(actorUserId: 5);

        Assert.Equal(3, result.ServicePoints.Count);
        Assert.Contains(result.ServicePoints, sp => sp.RoomCode == "RM-001" && sp.Entries.Count == 4);
        Assert.Contains(result.ServicePoints, sp => sp.RoomCode == "RM-003" && sp.Entries.Count == 1);
    }

    [Fact]
    public async Task GetExaminationQueueAsync_PaginatesFilteredEntries_AndReturnsStableTotalAndDates()
    {
        var firstPage = await _service.GetExaminationQueueAsync(
            actorUserId: 5,
            new GetExaminationQueueRequest(Page: 1, PageSize: 2));

        Assert.Equal("2026-10-22", firstPage.QueueDate);
        Assert.Equal(5, firstPage.Total);
        Assert.Equal(1, firstPage.Page);
        Assert.Equal(2, firstPage.PageSize);
        Assert.Equal(5, firstPage.Stats.TotalEntries);

        var firstPageEntries = firstPage.ServicePoints.SelectMany(sp => sp.Entries).ToList();
        Assert.Equal(2, firstPageEntries.Count);
        Assert.All(firstPageEntries, entry => Assert.Equal("2026-10-22", entry.Date));

        var secondPage = await _service.GetExaminationQueueAsync(
            actorUserId: 5,
            new GetExaminationQueueRequest(Page: 2, PageSize: 2));
        Assert.Equal(2, secondPage.ServicePoints.SelectMany(sp => sp.Entries).Count());
        Assert.Equal(5, secondPage.Total);

        var thirdPage = await _service.GetExaminationQueueAsync(
            actorUserId: 5,
            new GetExaminationQueueRequest(Page: 3, PageSize: 2));
        Assert.Single(thirdPage.ServicePoints.SelectMany(sp => sp.Entries));
        Assert.Equal(5, thirdPage.Total);

        var beyondLastPage = await _service.GetExaminationQueueAsync(
            actorUserId: 5,
            new GetExaminationQueueRequest(Page: 99, PageSize: 2));
        Assert.Empty(beyondLastPage.ServicePoints.SelectMany(sp => sp.Entries));
        Assert.Equal(5, beyondLastPage.Total);
        Assert.Equal(99, beyondLastPage.Page);

        var uniqueReturnedIds = new[]
        {
            firstPage,
            secondPage,
            thirdPage,
        }.SelectMany(page => page.ServicePoints).SelectMany(sp => sp.Entries).Select(e => e.Id).ToList();
        Assert.Equal(5, uniqueReturnedIds.Distinct().Count());
    }

    [Fact]
    public async Task GetExaminationQueueAsync_DateFilterAndLegacyQueueDateAliasScopeTheBoard()
    {
        var byDate = await _service.GetExaminationQueueAsync(
            actorUserId: 5,
            new GetExaminationQueueRequest(Date: "2026-10-22", PageSize: 100));
        Assert.Equal("2026-10-22", byDate.QueueDate);
        Assert.Equal(5, byDate.Total);
        Assert.All(
            byDate.ServicePoints.SelectMany(sp => sp.Entries),
            entry => Assert.Equal("2026-10-22", entry.Date));

        var byLegacyQueueDate = await _service.GetExaminationQueueAsync(
            actorUserId: 5,
            new GetExaminationQueueRequest(QueueDate: "2026-10-22", PageSize: 100));
        Assert.Equal(5, byLegacyQueueDate.Total);

        var noDataDay = await _service.GetExaminationQueueAsync(
            actorUserId: 5,
            new GetExaminationQueueRequest(Date: "2026-10-23"));
        Assert.Equal("2026-10-23", noDataDay.QueueDate);
        Assert.Equal(0, noDataDay.Total);
        Assert.Empty(noDataDay.ServicePoints.SelectMany(sp => sp.Entries));

        await Assert.ThrowsAsync<ValidationException>(() =>
            _service.GetExaminationQueueAsync(
                actorUserId: 5,
                new GetExaminationQueueRequest(Date: "2026-10-22", QueueDate: "2026-10-23")));
    }

    [Theory]
    [InlineData(0, 20)]
    [InlineData(1, 0)]
    [InlineData(1, 101)]
    public async Task GetExaminationQueueAsync_InvalidPagination_ThrowsValidationException(int page, int pageSize)
    {
        await Assert.ThrowsAsync<ValidationException>(() =>
            _service.GetExaminationQueueAsync(
                actorUserId: 5,
                new GetExaminationQueueRequest(Page: page, PageSize: pageSize)));
    }

    [Fact]
    public async Task GetExaminationQueueAsync_DefaultDateIsServerToday_WithoutHistoricalFallback()
    {
        var nextDayService = new ExaminationQueueService(
            _db,
            new FixedTimeProvider(new DateTimeOffset(2026, 10, 23, 2, 0, 0, TimeSpan.Zero)));

        var result = await nextDayService.GetExaminationQueueAsync(actorUserId: 5);

        Assert.Equal("2026-10-23", result.QueueDate);
        Assert.Equal(0, result.Total);
        Assert.Empty(result.ServicePoints.SelectMany(sp => sp.Entries));
    }

    [Theory]
    [InlineData("2026-99-99", null, null, null, null, null)]
    [InlineData("invalid-date", null, null, null, null, null)]
    [InlineData(null, "-1", null, null, null, null)]
    [InlineData(null, "0", null, null, null, null)]
    [InlineData(null, "<script>", null, null, null, null)]
    [InlineData(null, null, "UNKNOWN_STATUS", null, null, null)]
    [InlineData(null, null, null, "SUPER_VIP", null, null)]
    [InlineData(null, null, null, null, "EMERGENCY_TYPE", null)]
    [InlineData(null, null, null, null, null, "<img src=x>")]
    public async Task GetExaminationQueueAsync_InvalidFilterParameters_ThrowsValidationException(
        string? queueDate,
        string? servicePointId,
        string? status,
        string? priority,
        string? visitType,
        string? keyword)
    {
        var request = new GetExaminationQueueRequest(
            QueueDate: queueDate,
            ServicePointId: servicePointId,
            Status: status,
            Priority: priority,
            VisitType: visitType,
            Keyword: keyword);

        await Assert.ThrowsAsync<ValidationException>(() =>
            _service.GetExaminationQueueAsync(actorUserId: 5, request));
    }

    [Fact]
    public async Task GetExaminationQueueAsync_KeywordExceedingMaxLength_ThrowsValidationException()
    {
        var longKeyword = new string('A', 101);
        await Assert.ThrowsAsync<ValidationException>(() =>
            _service.GetExaminationQueueAsync(
                actorUserId: 5,
                new GetExaminationQueueRequest(Keyword: longKeyword)));
    }

    [Fact]
    public async Task GetExaminationQueueAsync_EnforcesTwoLayerAuthorizationAndOwnershipChecks()
    {
        // 1. Invalid actorUserId -> 401 UnauthorizedAccessException
        await Assert.ThrowsAsync<UnauthorizedAccessException>(() =>
            _service.GetExaminationQueueAsync(actorUserId: 0));

        // 2. Non-existent user -> 404 NotFoundException
        await Assert.ThrowsAsync<NotFoundException>(() =>
            _service.GetExaminationQueueAsync(actorUserId: 9999));

        // 3. Disallowed role (PATIENT=1, DOCTOR=3) -> 403 ForbiddenException
        await Assert.ThrowsAsync<ForbiddenException>(() =>
            _service.GetExaminationQueueAsync(actorUserId: 1));
        await Assert.ThrowsAsync<ForbiddenException>(() =>
            _service.GetExaminationQueueAsync(actorUserId: 3));

        // 4. Locked user -> 403 ForbiddenException
        var receptionUser = await _db.Users.SingleAsync(u => u.Id == 5);
        receptionUser.LockedUntil = _timeProvider.GetUtcNow().UtcDateTime.AddMinutes(15);
        await _db.SaveChangesAsync();

        await Assert.ThrowsAsync<ForbiddenException>(() =>
            _service.GetExaminationQueueAsync(actorUserId: 5));

        receptionUser.LockedUntil = null;
        await _db.SaveChangesAsync();

        // 5. Missing queue/reception permission -> 403 ForbiddenException
        var existingPerms = await _db.RolePermissions.Where(rp => rp.RoleId == 3).ToListAsync();
        _db.RolePermissions.RemoveRange(existingPerms);
        _db.RolePermissions.Add(new RolePermission { RoleId = 3, PermissionId = 10 });
        await _db.SaveChangesAsync();

        await Assert.ThrowsAsync<ForbiddenException>(() =>
            _service.GetExaminationQueueAsync(actorUserId: 5));

        _db.RolePermissions.RemoveRange(_db.RolePermissions.Where(rp => rp.RoleId == 3));
        _db.RolePermissions.AddRange(existingPerms);
        await _db.SaveChangesAsync();

        // 6. Inactive hospital -> 403 ForbiddenException
        var hospital1 = await _db.Hospitals.SingleAsync(h => h.Id == 1);
        hospital1.IsActive = false;
        await _db.SaveChangesAsync();

        await Assert.ThrowsAsync<ForbiddenException>(() =>
            _service.GetExaminationQueueAsync(actorUserId: 5));

        hospital1.IsActive = true;
        await _db.SaveChangesAsync();

        // 7. Hospital 2 reception staff sees only Hospital 2 queue
        var hos2Result = await _service.GetExaminationQueueAsync(actorUserId: 25);
        Assert.Equal("Bệnh viện MedFlow 2", hos2Result.FacilityName);
        var hos2Sp = Assert.Single(hos2Result.ServicePoints);
        Assert.Equal("RM-201", hos2Sp.RoomCode);
        Assert.Single(hos2Sp.Entries);
        Assert.Equal("VIS-202610-0020", hos2Sp.Entries[0].VisitCode);
    }

    private async Task SeedThreeTierScenarioAsync(bool withDurationPolicy)
    {
        var testDate = new DateOnly(2026, 10, 23);

        _db.Patients.AddRange(
            new Patient { Id = 101, PatientCode = "PAT-0101", FullName = "WalkIn Normal", DateOfBirth = new DateOnly(1990, 1, 1), Status = "ACTIVE" },
            new Patient { Id = 102, PatientCode = "PAT-0102", FullName = "Early Normal", DateOfBirth = new DateOnly(1990, 1, 1), Status = "ACTIVE" },
            new Patient { Id = 103, PatientCode = "PAT-0103", FullName = "Return Consultation", DateOfBirth = new DateOnly(1990, 1, 1), Status = "ACTIVE" },
            new Patient { Id = 104, PatientCode = "PAT-0104", FullName = "OnTime 0830", DateOfBirth = new DateOnly(1990, 1, 1), Status = "ACTIVE" },
            new Patient { Id = 105, PatientCode = "PAT-0105", FullName = "OnTime 0815", DateOfBirth = new DateOnly(1990, 1, 1), Status = "ACTIVE" },
            new Patient { Id = 106, PatientCode = "PAT-0106", FullName = "Late Stored Elderly", DateOfBirth = new DateOnly(1990, 1, 1), Status = "ACTIVE" },
            new Patient { Id = 107, PatientCode = "PAT-0107", FullName = "Auto Aged 75", DateOfBirth = testDate.AddYears(-75), Status = "ACTIVE" },
            new Patient { Id = 108, PatientCode = "PAT-0108", FullName = "Auto Aged 74", DateOfBirth = testDate.AddYears(-74), Status = "ACTIVE" });

        _db.ExaminationSlots.AddRange(
            new ExaminationSlot { Id = 101, ServiceId = 1, DoctorId = 1, RoomId = 1, StartsAt = new DateTime(2026, 10, 23, 9, 0, 0), EndsAt = new DateTime(2026, 10, 23, 9, 30, 0), Capacity = 5, Status = "OPEN" },
            new ExaminationSlot { Id = 102, ServiceId = 1, DoctorId = 1, RoomId = 1, StartsAt = new DateTime(2026, 10, 23, 8, 30, 0), EndsAt = new DateTime(2026, 10, 23, 9, 0, 0), Capacity = 5, Status = "OPEN" },
            new ExaminationSlot { Id = 103, ServiceId = 1, DoctorId = 1, RoomId = 1, StartsAt = new DateTime(2026, 10, 23, 8, 15, 0), EndsAt = new DateTime(2026, 10, 23, 8, 45, 0), Capacity = 5, Status = "OPEN" },
            new ExaminationSlot { Id = 104, ServiceId = 1, DoctorId = 1, RoomId = 1, StartsAt = new DateTime(2026, 10, 23, 8, 0, 0), EndsAt = new DateTime(2026, 10, 23, 8, 30, 0), Capacity = 5, Status = "OPEN" });

        _db.Appointments.AddRange(
            new Appointment { Id = 102, AppointmentCode = "APT-102", PatientId = 102, SlotId = 101, Status = "CHECKED_IN" },
            new Appointment { Id = 104, AppointmentCode = "APT-104", PatientId = 104, SlotId = 102, Status = "CHECKED_IN" },
            new Appointment { Id = 105, AppointmentCode = "APT-105", PatientId = 105, SlotId = 103, Status = "CHECKED_IN" },
            new Appointment { Id = 106, AppointmentCode = "APT-106", PatientId = 106, SlotId = 104, Status = "CHECKED_IN" });

        _db.Visits.AddRange(
            new Visit { Id = 101, VisitCode = "VIS-T-101", PatientId = 101, AppointmentId = null, AssignedDoctorId = 1, ExaminationRoomId = 1, Status = "WAITING", CheckedInAt = new DateTime(2026, 10, 23, 7, 40, 0) },
            new Visit { Id = 102, VisitCode = "VIS-T-102", PatientId = 102, AppointmentId = 102, AssignedDoctorId = 1, ExaminationRoomId = 1, Status = "WAITING", CheckedInAt = new DateTime(2026, 10, 23, 7, 45, 0) },
            new Visit { Id = 103, VisitCode = "VIS-T-103", PatientId = 103, AppointmentId = null, AssignedDoctorId = 1, ExaminationRoomId = 1, Status = "RETURN_CONSULTATION", CheckedInAt = new DateTime(2026, 10, 23, 7, 50, 0) },
            new Visit { Id = 104, VisitCode = "VIS-T-104", PatientId = 104, AppointmentId = 104, AssignedDoctorId = 1, ExaminationRoomId = 1, Status = "WAITING", CheckedInAt = new DateTime(2026, 10, 23, 8, 16, 0) },
            new Visit { Id = 105, VisitCode = "VIS-T-105", PatientId = 105, AppointmentId = 105, AssignedDoctorId = 1, ExaminationRoomId = 1, Status = "WAITING", CheckedInAt = new DateTime(2026, 10, 23, 8, 8, 0) },
            new Visit { Id = 106, VisitCode = "VIS-T-106", PatientId = 106, AppointmentId = 106, AssignedDoctorId = 1, ExaminationRoomId = 1, Status = "WAITING", CheckedInAt = new DateTime(2026, 10, 23, 8, 20, 0) },
            new Visit { Id = 107, VisitCode = "VIS-T-107", PatientId = 107, AppointmentId = null, AssignedDoctorId = 1, ExaminationRoomId = 1, Status = "WAITING", CheckedInAt = new DateTime(2026, 10, 23, 8, 25, 0) },
            new Visit { Id = 108, VisitCode = "VIS-T-108", PatientId = 108, AppointmentId = null, AssignedDoctorId = 1, ExaminationRoomId = 1, Status = "WAITING", CheckedInAt = new DateTime(2026, 10, 23, 7, 55, 0) });

        _db.QueueEntries.AddRange(
            new QueueEntry { Id = 101, VisitId = 101, ServicePointId = 1, CurrentServicePointId = 1, QueueDate = testDate, QueueNumber = 10, QueueType = "EXAMINATION", Status = "WAITING", ArrivalClass = "WALK_IN", ManualPriority = "NORMAL", ArrivedAt = new DateTime(2026, 10, 23, 7, 40, 0) },
            new QueueEntry { Id = 102, VisitId = 102, AppointmentId = 102, ServicePointId = 1, CurrentServicePointId = 1, QueueDate = testDate, QueueNumber = 11, QueueType = "EXAMINATION", Status = "READY", ScheduledAt = new DateTime(2026, 10, 23, 9, 0, 0), ArrivalClass = "EARLY", ManualPriority = "NORMAL", ArrivedAt = new DateTime(2026, 10, 23, 7, 45, 0) },
            new QueueEntry { Id = 103, VisitId = 103, ServicePointId = 1, CurrentServicePointId = 1, QueueDate = testDate, QueueNumber = 12, QueueType = "RETURN_CONSULTATION", Status = "WAITING", ArrivalClass = "WALK_IN", ManualPriority = "NORMAL", ArrivedAt = new DateTime(2026, 10, 23, 7, 50, 0) },
            new QueueEntry { Id = 104, VisitId = 104, AppointmentId = 104, ServicePointId = 1, CurrentServicePointId = 1, QueueDate = testDate, QueueNumber = 13, QueueType = "EXAMINATION", Status = "WAITING", ScheduledAt = new DateTime(2026, 10, 23, 8, 30, 0), ArrivalClass = "ON_TIME_OR_GRACE", ManualPriority = "NORMAL", ArrivedAt = new DateTime(2026, 10, 23, 8, 16, 0) },
            new QueueEntry { Id = 105, VisitId = 105, AppointmentId = 105, ServicePointId = 1, CurrentServicePointId = 1, QueueDate = testDate, QueueNumber = 14, QueueType = "EXAMINATION", Status = "READY", ScheduledAt = new DateTime(2026, 10, 23, 8, 15, 0), ArrivalClass = "ON_TIME_OR_GRACE", ManualPriority = "NORMAL", ArrivedAt = new DateTime(2026, 10, 23, 8, 8, 0) },
            new QueueEntry { Id = 106, VisitId = 106, AppointmentId = 106, ServicePointId = 1, CurrentServicePointId = 1, QueueDate = testDate, QueueNumber = 15, QueueType = "EXAMINATION", Status = "WAITING", ScheduledAt = new DateTime(2026, 10, 23, 8, 0, 0), ArrivalClass = "LATE", ManualPriority = "ELDERLY", ArrivedAt = new DateTime(2026, 10, 23, 8, 20, 0) },
            new QueueEntry { Id = 107, VisitId = 107, ServicePointId = 1, CurrentServicePointId = 1, QueueDate = testDate, QueueNumber = 16, QueueType = "EXAMINATION", Status = "WAITING", ArrivalClass = "WALK_IN", ManualPriority = null, ArrivedAt = new DateTime(2026, 10, 23, 8, 25, 0) },
            new QueueEntry { Id = 108, VisitId = 108, ServicePointId = 1, CurrentServicePointId = 1, QueueDate = testDate, QueueNumber = 17, QueueType = "EXAMINATION", Status = "WAITING", ArrivalClass = "WALK_IN", ManualPriority = null, ArrivedAt = new DateTime(2026, 10, 23, 7, 55, 0) });

        if (withDurationPolicy)
        {
            _db.HospitalPolicies.AddRange(
                new HospitalPolicy
                {
                    Id = 111,
                    HospitalId = 1,
                    QueueServicePointId = null,
                    PolicyType = "QUEUE",
                    PolicyKey = "expected_duration_minutes",
                    PolicyValue = "{\"minutes\":15}",
                    PolicyVersion = 1,
                    EffectiveFrom = new DateTime(2026, 10, 1, 0, 0, 0),
                },
                new HospitalPolicy
                {
                    Id = 112,
                    HospitalId = 1,
                    QueueServicePointId = null,
                    PolicyType = "QUEUE",
                    PolicyKey = "safety_buffer_minutes",
                    PolicyValue = "{\"minutes\":5}",
                    PolicyVersion = 1,
                    EffectiveFrom = new DateTime(2026, 10, 1, 0, 0, 0),
                });
        }

        await _db.SaveChangesAsync();
    }

    [Fact]
    public async Task GetExaminationQueueAsync_WithDurationPolicy_ElevatedAndReturnFastTrackWhenGapIsSafe()
    {
        await SeedThreeTierScenarioAsync(withDurationPolicy: true);

        var result = await _service.GetExaminationQueueAsync(
            actorUserId: 5,
            new GetExaminationQueueRequest(QueueDate: "2026-10-23", ServicePointId: "sp-1"));

        var sp1 = Assert.Single(result.ServicePoints);

        // Now is 2026-10-22 09:00, so every 2026-10-23 appointment is upcoming: 09:00 + 15 + 5 fits before them.
        // Tier 1 FIFO: VIS-T-103 (07:50, return), VIS-T-106 (08:20, stored ELDERLY), VIS-T-107 (08:25, aged 75)
        // Tier 2 by schedule: VIS-T-105 (08:15), VIS-T-104 (08:30)
        // Tier 4 FIFO: VIS-T-101 (07:40), VIS-T-102 (07:45), VIS-T-108 (07:55, aged 74)
        Assert.Equal(
            ["VIS-T-103", "VIS-T-106", "VIS-T-107", "VIS-T-105", "VIS-T-104", "VIS-T-101", "VIS-T-102", "VIS-T-108"],
            sp1.Entries.Select(e => e.VisitCode).ToArray());
        Assert.Equal([12, 15, 16, 14, 13, 10, 11, 17], sp1.Entries.Select(e => e.QueueNumber).ToArray());
    }

    [Fact]
    public async Task GetExaminationQueueAsync_WithoutDurationPolicy_ElevatedAndReturnDoNotJumpProtectedAppointments_Age75ThresholdAndQueueTypeFilter()
    {
        await SeedThreeTierScenarioAsync(withDurationPolicy: false);

        var result = await _service.GetExaminationQueueAsync(
            actorUserId: 5,
            new GetExaminationQueueRequest(QueueDate: "2026-10-23", ServicePointId: "sp-1"));

        var sp1 = Assert.Single(result.ServicePoints);
        Assert.Equal(8, sp1.Entries.Count);

        // Expected order (no expected duration → the safe-gap gate cannot pass while protected appointments exist):
        // Tier 2 by schedule: VIS-T-105 (sched 08:15), VIS-T-104 (sched 08:30)
        // Tier 4 FIFO: VIS-T-101 (07:40), VIS-T-102 (07:45), VIS-T-103 (07:50), VIS-T-108 (07:55),
        //              VIS-T-106 (08:20, LATE ELDERLY), VIS-T-107 (08:25, aged 75)
        Assert.Equal(
            ["VIS-T-105", "VIS-T-104", "VIS-T-101", "VIS-T-102", "VIS-T-103", "VIS-T-108", "VIS-T-106", "VIS-T-107"],
            sp1.Entries.Select(e => e.VisitCode).ToArray());
        Assert.Equal([1, 2, 3, 4, 5, 6, 7, 8], sp1.Entries.Select(e => e.ServingOrder).ToArray());
        Assert.Equal([14, 13, 10, 11, 12, 17, 15, 16], sp1.Entries.Select(e => e.QueueNumber).ToArray());

        var aged75Entry = sp1.Entries.Single(e => e.VisitCode == "VIS-T-107");
        Assert.Equal("ELDERLY", aged75Entry.Priority);

        var aged74Entry = sp1.Entries.Single(e => e.VisitCode == "VIS-T-108");
        Assert.Equal("NORMAL", aged74Entry.Priority);

        var returnEntry = sp1.Entries.Single(e => e.VisitCode == "VIS-T-103");
        Assert.Equal("RETURN_CONSULTATION", returnEntry.QueueType);
        Assert.Equal("NORMAL", returnEntry.Priority);

        // Filter by QueueType = RETURN_CONSULTATION returns only that entry
        var filteredReturn = await _service.GetExaminationQueueAsync(
            actorUserId: 5,
            new GetExaminationQueueRequest(QueueDate: "2026-10-23", QueueType: "RETURN_CONSULTATION"));
        var singleFiltered = Assert.Single(filteredReturn.ServicePoints.SelectMany(sp => sp.Entries));
        Assert.Equal("VIS-T-103", singleFiltered.VisitCode);

        // Invalid QueueType filter throws ValidationException
        await Assert.ThrowsAsync<ValidationException>(() =>
            _service.GetExaminationQueueAsync(
                actorUserId: 5,
                new GetExaminationQueueRequest(QueueDate: "2026-10-23", QueueType: "BAD")));
    }

    private void SeedEarlyArrivalScenario(int? expectedDurationMinutes = 15)
    {
        _db.ExaminationSlots.AddRange(
            new ExaminationSlot
            {
                Id = 3,
                ServiceId = 1,
                DoctorId = 1,
                RoomId = 2,
                StartsAt = new DateTime(2026, 10, 22, 9, 30, 0),
                EndsAt = new DateTime(2026, 10, 22, 10, 0, 0),
                Capacity = 5,
                Status = "OPEN",
            },
            new ExaminationSlot
            {
                Id = 4,
                ServiceId = 1,
                DoctorId = 1,
                RoomId = 2,
                StartsAt = new DateTime(2026, 10, 22, 10, 0, 0),
                EndsAt = new DateTime(2026, 10, 22, 10, 30, 0),
                Capacity = 5,
                Status = "OPEN",
            });

        _db.Appointments.AddRange(
            new Appointment
            {
                Id = 31,
                AppointmentCode = "APT-202610-0031",
                PatientId = 1,
                SlotId = 3,
                Status = "BOOKED",
            },
            new Appointment
            {
                Id = 30,
                AppointmentCode = "APT-202610-0030",
                PatientId = 4,
                SlotId = 4,
                Status = "CHECKED_IN",
            });

        _db.Visits.Add(new Visit
        {
            Id = 30,
            VisitCode = "VIS-202610-0030",
            PatientId = 4,
            AppointmentId = 30,
            AssignedDoctorId = 1,
            ExaminationRoomId = 2,
            CheckedInByStaffId = 3,
            Status = "WAITING",
            CheckedInAt = new DateTime(2026, 10, 22, 8, 40, 0),
        });

        _db.QueueEntries.AddRange(
            new QueueEntry
            {
                Id = 31,
                VisitId = null,
                AppointmentId = 31,
                ServicePointId = null,
                CurrentServicePointId = null,
                QueueDate = new DateOnly(2026, 10, 22),
                QueueNumber = 1,
                QueueType = "EXAMINATION",
                Status = "RESERVED",
                PresenceStatus = "NOT_ARRIVED",
                ScheduledAt = new DateTime(2026, 10, 22, 9, 30, 0),
                StateVersion = 1,
            },
            new QueueEntry
            {
                Id = 30,
                VisitId = 30,
                AppointmentId = 30,
                ServicePointId = null,
                CurrentServicePointId = null,
                QueueDate = new DateOnly(2026, 10, 22),
                QueueNumber = 2,
                QueueType = "EXAMINATION",
                Status = "WAITING",
                PresenceStatus = "PRESENT",
                ScheduledAt = new DateTime(2026, 10, 22, 10, 0, 0),
                ArrivedAt = new DateTime(2026, 10, 22, 8, 40, 0),
                StateVersion = 1,
            });

        _db.HospitalPolicies.AddRange(
            new HospitalPolicy
            {
                Id = 101,
                HospitalId = 1,
                QueueServicePointId = null,
                PolicyType = "QUEUE",
                PolicyKey = "grace_minutes",
                PolicyValue = "{\"minutes\":15}",
                PolicyVersion = 1,
                EffectiveFrom = new DateTime(2026, 10, 1, 0, 0, 0),
            },
            new HospitalPolicy
            {
                Id = 102,
                HospitalId = 1,
                QueueServicePointId = null,
                PolicyType = "QUEUE",
                PolicyKey = "safety_buffer_minutes",
                PolicyValue = "{\"minutes\":5}",
                PolicyVersion = 1,
                EffectiveFrom = new DateTime(2026, 10, 1, 0, 0, 0),
            });

        if (expectedDurationMinutes.HasValue)
        {
            _db.HospitalPolicies.Add(new HospitalPolicy
            {
                Id = 103,
                HospitalId = 1,
                QueueServicePointId = null,
                PolicyType = "QUEUE",
                PolicyKey = "expected_duration_minutes",
                PolicyValue = $"{{\"minutes\":{expectedDurationMinutes.Value}}}",
                PolicyVersion = 1,
                EffectiveFrom = new DateTime(2026, 10, 1, 0, 0, 0),
            });
        }

        _db.SaveChanges();
    }

    [Fact]
    public async Task ApplyEarlyArrivalBackfillAsync_SafeBackfill_UpdatesReadyStatusServingOrderAndWritesAuditLog()
    {
        SeedEarlyArrivalScenario(expectedDurationMinutes: 15);

        var response = await _service.ApplyEarlyArrivalBackfillAsync(
            actorUserId: 5,
            idOrCode: "q-030",
            request: new EarlyArrivalBackfillRequest(
                ServicePointId: "sp-room-2",
                ActionMode: "SAFE_BACKFILL",
                ArrivalClass: "EARLY",
                Reason: "Bệnh nhân đến sớm, phòng trống an toàn",
                Notes: "Đã kiểm tra lịch hẹn kế tiếp",
                AcknowledgeAppointmentProtection: true),
            ipAddress: "127.0.0.1");

        Assert.Equal("q-030", response.QueueEntryId);
        Assert.Equal("WAITING", response.PreviousStatus);
        Assert.Equal("READY", response.CurrentStatus);
        Assert.True(response.IsBackfilled);
        Assert.Equal("EARLY", response.ArrivalClass);
        Assert.Equal(1, response.ServingOrder);
        Assert.Equal(2, response.QueueNumber);
        Assert.Equal(2, response.StateVersion);
        Assert.True(response.UpdatedEntry.IsBackfilled);
        Assert.Equal("09:00", response.UpdatedEntry.BackfillUpdatedAt);

        var dbEntry = await _db.QueueEntries.SingleAsync(q => q.Id == 30);
        Assert.Equal("READY", dbEntry.Status);
        Assert.Equal(new DateTime(2026, 10, 22, 9, 0, 0), dbEntry.BackfilledAt);
        Assert.Equal("Bệnh nhân đến sớm, phòng trống an toàn", dbEntry.BackfillReason);
        Assert.Equal(2, dbEntry.StateVersion);

        var audit = Assert.Single(_db.AuditLogs);
        Assert.Equal(ExaminationQueueService.EarlyArrivalBackfillAction, audit.Action);
        Assert.Equal("30", audit.EntityId);
        Assert.Equal(1, audit.HospitalId);
    }

    [Fact]
    public async Task ApplyEarlyArrivalBackfillAsync_WhenDurationExceedsSafeGap_ThrowsConflictExceptionWithoutMutating()
    {
        SeedEarlyArrivalScenario(expectedDurationMinutes: 30);

        var ex = await Assert.ThrowsAsync<ConflictException>(() =>
            _service.ApplyEarlyArrivalBackfillAsync(
                actorUserId: 5,
                idOrCode: "q-030",
                request: new EarlyArrivalBackfillRequest(
                    ServicePointId: "sp-room-2",
                    ActionMode: "SAFE_BACKFILL",
                    ArrivalClass: "EARLY",
                    Reason: "Bệnh nhân đến sớm, xin khám trước",
                    Notes: null,
                    AcknowledgeAppointmentProtection: true)));

        Assert.Contains("09:30", ex.Message);

        var dbEntry = await _db.QueueEntries.SingleAsync(q => q.Id == 30);
        Assert.Equal("WAITING", dbEntry.Status);
        Assert.Equal(1, dbEntry.StateVersion);
        Assert.Null(dbEntry.BackfilledAt);
        Assert.Empty(_db.AuditLogs);
    }

    [Fact]
    public async Task ApplyEarlyArrivalBackfillAsync_WhenDurationPolicyMissing_ThrowsConflictException()
    {
        SeedEarlyArrivalScenario(expectedDurationMinutes: null);

        var ex = await Assert.ThrowsAsync<ConflictException>(() =>
            _service.ApplyEarlyArrivalBackfillAsync(
                actorUserId: 5,
                idOrCode: "q-030",
                request: new EarlyArrivalBackfillRequest(
                    ServicePointId: "sp-room-2",
                    ActionMode: "SAFE_BACKFILL",
                    ArrivalClass: "EARLY",
                    Reason: "Bệnh nhân đến sớm, xin khám trước",
                    Notes: null,
                    AcknowledgeAppointmentProtection: true)));

        Assert.Contains("Chưa xác định", ex.Message);
    }

    [Fact]
    public async Task ApplyEarlyArrivalBackfillAsync_HoldForSlot_SetsWaitingAndBlockedReason()
    {
        SeedEarlyArrivalScenario(expectedDurationMinutes: 15);

        var response = await _service.ApplyEarlyArrivalBackfillAsync(
            actorUserId: 5,
            idOrCode: "q-030",
            request: new EarlyArrivalBackfillRequest(
                ServicePointId: "sp-room-2",
                ActionMode: "HOLD_FOR_SLOT",
                ArrivalClass: "EARLY",
                Reason: "Giữ chờ đúng khung giờ hẹn 10:00",
                Notes: null,
                AcknowledgeAppointmentProtection: false));

        Assert.Equal("WAITING", response.CurrentStatus);
        Assert.Equal("Giữ chờ tới khung giờ hẹn 10:00 (Bảo vệ lịch hẹn đúng giờ)", response.BlockedReason);
        Assert.False(response.IsBackfilled);
        Assert.Equal(2, response.StateVersion);
        Assert.False(response.UpdatedEntry.IsEligible);
        Assert.Equal("BLOCKED", response.UpdatedEntry.IneligibleReason);
        Assert.Equal("NOT_ELIGIBLE", response.UpdatedEntry.QueueGroup);
    }

    [Fact]
    public async Task ApplyEarlyArrivalBackfillAsync_SecondSafeBackfill_ThrowsConflictException()
    {
        SeedEarlyArrivalScenario(expectedDurationMinutes: 15);

        var req = new EarlyArrivalBackfillRequest(
            ServicePointId: "sp-room-2",
            ActionMode: "SAFE_BACKFILL",
            ArrivalClass: "EARLY",
            Reason: "Bệnh nhân đến sớm, phòng trống an toàn",
            Notes: null,
            AcknowledgeAppointmentProtection: true);

        await _service.ApplyEarlyArrivalBackfillAsync(5, "q-030", req);

        var ex = await Assert.ThrowsAsync<ConflictException>(() =>
            _service.ApplyEarlyArrivalBackfillAsync(5, "q-030", req));

        Assert.Contains("trước đó", ex.Message);
    }

    [Fact]
    public async Task ApplyEarlyArrivalBackfillAsync_MismatchedServicePoint_ThrowsConflictException()
    {
        SeedEarlyArrivalScenario(expectedDurationMinutes: 15);

        await Assert.ThrowsAsync<ConflictException>(() =>
            _service.ApplyEarlyArrivalBackfillAsync(
                actorUserId: 5,
                idOrCode: "q-030",
                request: new EarlyArrivalBackfillRequest(
                    ServicePointId: "sp-1",
                    ActionMode: "SAFE_BACKFILL",
                    ArrivalClass: "EARLY",
                    Reason: "Bệnh nhân đến sớm, phòng trống",
                    Notes: null,
                    AcknowledgeAppointmentProtection: true)));
    }

    [Fact]
    public async Task ApplyEarlyArrivalBackfillAsync_InvalidReasonOrMissingAcknowledge_ThrowsValidationException()
    {
        SeedEarlyArrivalScenario(expectedDurationMinutes: 15);

        await Assert.ThrowsAsync<ValidationException>(() =>
            _service.ApplyEarlyArrivalBackfillAsync(
                actorUserId: 5,
                idOrCode: "q-030",
                request: new EarlyArrivalBackfillRequest(
                    ServicePointId: "sp-room-2",
                    ActionMode: "SAFE_BACKFILL",
                    ArrivalClass: "EARLY",
                    Reason: "abc",
                    Notes: null,
                    AcknowledgeAppointmentProtection: true)));

        await Assert.ThrowsAsync<ValidationException>(() =>
            _service.ApplyEarlyArrivalBackfillAsync(
                actorUserId: 5,
                idOrCode: "q-030",
                request: new EarlyArrivalBackfillRequest(
                    ServicePointId: "sp-room-2",
                    ActionMode: "SAFE_BACKFILL",
                    ArrivalClass: "EARLY",
                    Reason: "Lý do hợp lệ từ 5 ký tự",
                    Notes: null,
                    AcknowledgeAppointmentProtection: false)));
    }

    [Fact]
    public async Task ApplyEarlyArrivalBackfillAsync_CrossHospitalActor_ThrowsNotFoundException()
    {
        SeedEarlyArrivalScenario(expectedDurationMinutes: 15);

        await Assert.ThrowsAsync<NotFoundException>(() =>
            _service.ApplyEarlyArrivalBackfillAsync(
                actorUserId: 25,
                idOrCode: "q-030",
                request: new EarlyArrivalBackfillRequest(
                    ServicePointId: "sp-room-2",
                    ActionMode: "SAFE_BACKFILL",
                    ArrivalClass: "EARLY",
                    Reason: "Bệnh nhân đến sớm, phòng trống",
                    Notes: null,
                    AcknowledgeAppointmentProtection: true)));
    }

    private void SeedMissedTurnScenario(string entryStatus)
    {
        _db.ExaminationSlots.Add(new ExaminationSlot
        {
            Id = 40,
            ServiceId = 1,
            DoctorId = 1,
            RoomId = 2,
            StartsAt = new DateTime(2026, 10, 22, 8, 30, 0),
            EndsAt = new DateTime(2026, 10, 22, 9, 0, 0),
            Capacity = 5,
            Status = "OPEN",
        });

        _db.Appointments.Add(new Appointment
        {
            Id = 40,
            AppointmentCode = "APT-202610-0040",
            PatientId = 1,
            SlotId = 40,
            Status = "CHECKED_IN",
        });

        _db.Visits.AddRange(
            new Visit
            {
                Id = 40,
                VisitCode = "VIS-202610-0040",
                PatientId = 1,
                AppointmentId = 40,
                AssignedDoctorId = 1,
                ExaminationRoomId = 2,
                CheckedInByStaffId = 3,
                Status = entryStatus == "CALLED" ? "CALLED" : "WAITING",
                CheckedInAt = new DateTime(2026, 10, 22, 8, 25, 0),
            },
            new Visit
            {
                Id = 41,
                VisitCode = "VIS-202610-0041",
                PatientId = 4,
                AppointmentId = null,
                AssignedDoctorId = 1,
                ExaminationRoomId = 2,
                CheckedInByStaffId = 3,
                Status = "WAITING",
                CheckedInAt = new DateTime(2026, 10, 22, 8, 20, 0),
            });

        _db.QueueEntries.AddRange(
            new QueueEntry
            {
                Id = 40,
                VisitId = 40,
                AppointmentId = 40,
                ServicePointId = null,
                CurrentServicePointId = null,
                QueueDate = new DateOnly(2026, 10, 22),
                QueueNumber = 1,
                QueueType = "EXAMINATION",
                Status = entryStatus,
                PresenceStatus = entryStatus == "CALLED" ? "PRESENT" : "LEFT",
                BlockedReason = entryStatus == "SKIPPED" ? "Vắng mặt khi gọi số" : null,
                ScheduledAt = new DateTime(2026, 10, 22, 8, 30, 0),
                ArrivedAt = new DateTime(2026, 10, 22, 8, 25, 0),
                CalledAt = new DateTime(2026, 10, 22, 8, 35, 0),
                StateVersion = 3,
            },
            new QueueEntry
            {
                Id = 41,
                VisitId = 41,
                AppointmentId = null,
                ServicePointId = null,
                CurrentServicePointId = null,
                QueueDate = new DateOnly(2026, 10, 22),
                QueueNumber = 2,
                QueueType = "EXAMINATION",
                Status = "WAITING",
                PresenceStatus = "PRESENT",
                ArrivedAt = new DateTime(2026, 10, 22, 8, 20, 0),
                ReadyAt = new DateTime(2026, 10, 22, 8, 20, 0),
                StateVersion = 1,
            });

        // Stage E2 single-active invariant: restoring/minting a ticket for Patient 1 would
        // conflict with the still-active base-seed queue entry q-001 (same patient, same day).
        // Close it so the missed-turn scenario leaves no other active serving queue.
        var staleEntry = _db.QueueEntries.Single(q => q.Id == 1);
        staleEntry.Status = "COMPLETED";
        staleEntry.CompletedAt = new DateTime(2026, 10, 22, 8, 15, 0);
        var staleVisit = _db.Visits.Single(v => v.Id == 1);
        staleVisit.Status = "COMPLETED";
        staleVisit.CompletedAt = new DateTime(2026, 10, 22, 8, 15, 0);

        _db.HospitalPolicies.Add(new HospitalPolicy
        {
            Id = 141,
            HospitalId = 1,
            QueueServicePointId = null,
            PolicyType = "QUEUE",
            PolicyKey = "grace_minutes",
            PolicyValue = "{\"minutes\":15}",
            PolicyVersion = 1,
            EffectiveFrom = new DateTime(2026, 10, 1, 0, 0, 0),
        });

        _db.SaveChanges();
    }

    [Fact]
    public async Task MarkMissedTurnAsync_CalledEntry_SetsSkippedKeepsQueueNumberAndWritesAudit()
    {
        SeedMissedTurnScenario("CALLED");

        var reason = "Gọi 3 lần không có mặt tại buồng khám";
        var response = await _service.MarkMissedTurnAsync(
            actorUserId: 5,
            idOrCode: "q-040",
            request: new MarkMissedTurnRequest(
                ServicePointId: "sp-room-2",
                Reason: reason,
                Notes: "Bệnh nhân ra ngoài lấy nước",
                ExpectedStateVersion: 3),
            ipAddress: "127.0.0.1");

        Assert.Equal("q-040", response.QueueEntryId);
        Assert.Equal("MISSED_TURN", response.Action);
        Assert.Equal("CALLED", response.PreviousStatus);
        Assert.Equal("SKIPPED", response.CurrentStatus);
        Assert.Equal("LEFT", response.PresenceStatus);
        Assert.Equal(1, response.QueueNumber);
        Assert.Equal(2, response.ServingOrder);
        Assert.Equal(3, response.PreviousStateVersion);
        Assert.Equal(4, response.StateVersion);
        Assert.Equal(reason, response.BlockedReason);

        var dbEntry = await _db.QueueEntries.SingleAsync(q => q.Id == 40);
        Assert.Equal("SKIPPED", dbEntry.Status);
        Assert.Equal("LEFT", dbEntry.PresenceStatus);
        Assert.Equal(reason, dbEntry.BlockedReason);
        Assert.Equal(1, dbEntry.QueueNumber);
        Assert.Equal(4, dbEntry.StateVersion);

        var audit = Assert.Single(_db.AuditLogs);
        Assert.Equal(ExaminationQueueService.MissedTurnAction, audit.Action);
        Assert.Equal("40", audit.EntityId);
    }

    [Fact]
    public async Task MarkMissedTurnAsync_NonCalledEntry_ThrowsConflictWithoutMutating()
    {
        SeedMissedTurnScenario("CALLED");

        await Assert.ThrowsAsync<ConflictException>(() =>
            _service.MarkMissedTurnAsync(
                actorUserId: 5,
                idOrCode: "q-041",
                request: new MarkMissedTurnRequest(
                    ServicePointId: "sp-room-2",
                    Reason: "Gọi nhầm lượt đang chờ",
                    Notes: null,
                    ExpectedStateVersion: 1)));

        var dbEntry = await _db.QueueEntries.SingleAsync(q => q.Id == 41);
        Assert.Equal("WAITING", dbEntry.Status);
        Assert.Equal(1, dbEntry.StateVersion);
        Assert.Empty(_db.AuditLogs);
    }

    [Fact]
    public async Task RestoreSkippedTurnAsync_ReturnAfterGrace_ReclassifiesLateAndQueuesFifoFromReturn()
    {
        SeedMissedTurnScenario("SKIPPED");

        var response = await _service.RestoreSkippedTurnAsync(
            actorUserId: 5,
            idOrCode: "q-040",
            request: new RestoreQueueTurnRequest(
                ServicePointId: "sp-room-2",
                ConfirmPresent: true,
                Reason: "Bệnh nhân đã quay lại quầy tiếp đón lúc 09:00",
                Notes: "Quá thời gian ân hạn 15 phút",
                ExpectedStateVersion: 3),
            ipAddress: "127.0.0.1");

        Assert.Equal("RESTORE_TURN", response.Action);
        Assert.Equal("SKIPPED", response.PreviousStatus);
        Assert.Equal("READY", response.CurrentStatus);
        Assert.Equal("PRESENT", response.PresenceStatus);
        Assert.Equal("LATE", response.ArrivalClass);
        Assert.False(response.IsAppointmentProtected);
        Assert.Equal(1, response.QueueNumber);
        Assert.Equal(2, response.ServingOrder);
        Assert.Equal(4, response.StateVersion);

        var dbEntry = await _db.QueueEntries.SingleAsync(q => q.Id == 40);
        Assert.Equal("READY", dbEntry.Status);
        Assert.Equal("PRESENT", dbEntry.PresenceStatus);
        Assert.Equal("LATE", dbEntry.ArrivalClass);
        Assert.Null(dbEntry.CalledAt);
        Assert.Null(dbEntry.BlockedReason);

        var audit = Assert.Single(_db.AuditLogs);
        Assert.Equal(ExaminationQueueService.RestoreTurnAction, audit.Action);
        Assert.Equal("40", audit.EntityId);
    }

    [Fact]
    public async Task RestoreSkippedTurnAsync_ReturnWithinGrace_KeepsAppointmentProtection()
    {
        SeedMissedTurnScenario("SKIPPED");

        var withinGraceClock = new FixedTimeProvider(new DateTimeOffset(2026, 10, 22, 1, 40, 0, TimeSpan.Zero));
        var serviceWithinGrace = new ExaminationQueueService(_db, withinGraceClock);

        var response = await serviceWithinGrace.RestoreSkippedTurnAsync(
            actorUserId: 5,
            idOrCode: "q-040",
            request: new RestoreQueueTurnRequest(
                ServicePointId: "sp-room-2",
                ConfirmPresent: true,
                Reason: "Bệnh nhân quay lại lúc 08:40 trong thời gian ân hạn",
                Notes: null,
                ExpectedStateVersion: 3));

        Assert.Equal("READY", response.CurrentStatus);
        Assert.Equal("ON_TIME_OR_GRACE", response.ArrivalClass);
        Assert.True(response.IsAppointmentProtected);
        Assert.Equal(1, response.ServingOrder);
        Assert.Equal(1, response.QueueNumber);

        var dbEntry = await _db.QueueEntries.SingleAsync(q => q.Id == 40);
        Assert.Equal("ON_TIME_OR_GRACE", dbEntry.ArrivalClass);
    }

    [Fact]
    public async Task RestoreSkippedTurnAsync_ValidationAndConcurrencyGuards()
    {
        SeedMissedTurnScenario("SKIPPED");

        await Assert.ThrowsAsync<ValidationException>(() =>
            _service.RestoreSkippedTurnAsync(
                actorUserId: 5,
                idOrCode: "q-040",
                request: new RestoreQueueTurnRequest(
                    ServicePointId: "sp-room-2",
                    ConfirmPresent: false,
                    Reason: "Chưa xác nhận bệnh nhân có mặt",
                    Notes: null,
                    ExpectedStateVersion: 3)));

        await Assert.ThrowsAsync<ConflictException>(() =>
            _service.RestoreSkippedTurnAsync(
                actorUserId: 5,
                idOrCode: "q-040",
                request: new RestoreQueueTurnRequest(
                    ServicePointId: "sp-room-2",
                    ConfirmPresent: true,
                    Reason: "Phiên bản trạng thái cũ không khớp",
                    Notes: null,
                    ExpectedStateVersion: 2)));

        await Assert.ThrowsAsync<ConflictException>(() =>
            _service.RestoreSkippedTurnAsync(
                actorUserId: 5,
                idOrCode: "q-041",
                request: new RestoreQueueTurnRequest(
                    ServicePointId: "sp-room-2",
                    ConfirmPresent: true,
                    Reason: "Lượt đang ở trạng thái WAITING không phải SKIPPED",
                    Notes: null,
                    ExpectedStateVersion: 1)));
    }

    [Fact]
    public async Task GetDoctorAssignedQueueAsync_ReturnsOnlyActorServicePointInEngineOrder()
    {
        var result = await _service.GetDoctorAssignedQueueAsync(actorUserId: 3);

        Assert.Equal("2026-10-22", result.QueueDate);
        Assert.Equal("Bệnh viện MedFlow 1", result.FacilityName);
        Assert.Equal("BS.CKI BS Nguyễn Minh Đức", result.DoctorName);

        var sp = Assert.Single(result.ServicePoints);
        Assert.Equal("sp-1", sp.ServicePointId);
        Assert.Equal(["A003", "A002", "A004", "A001"], sp.Entries.Select(e => e.TicketNo!).ToArray());
        Assert.Equal([1, 2, 3, 4], sp.Entries.Select(e => e.ServingOrder).ToArray());
        Assert.Equal(["IN_PROGRESS", "ELIGIBLE", "ELIGIBLE", "COMPLETED"], sp.Entries.Select(e => e.QueueGroup!).ToArray());
        Assert.Equal("A003", sp.CurrentServingTicketNo);
        Assert.Equal("A002", sp.NextEligibleTicketNo);
        Assert.Equal(new DoctorAssignedQueueStatsDto(4, 1, 0, 2, 0, 0, 1), sp.Stats);
        Assert.Equal(sp.Stats, result.Stats);
        Assert.DoesNotContain(sp.Entries, e => e.VisitCode == "VIS-202610-0005");
    }

    [Fact]
    public async Task GetDoctorAssignedQueueAsync_ClassifiesNotEligibleReasons()
    {
        var notArrived = await _db.QueueEntries.SingleAsync(q => q.Id == 1);
        notArrived.PresenceStatus = "NOT_ARRIVED";

        _db.Visits.AddRange(
            new Visit { Id = 30, VisitCode = "VIS-202610-0030", PatientId = 4, AppointmentId = null, AssignedDoctorId = 1, ExaminationRoomId = 1, Status = "RETURN_CONSULTATION", CheckedInAt = new DateTime(2026, 10, 22, 8, 40, 0) },
            new Visit { Id = 31, VisitCode = "VIS-202610-0031", PatientId = 5, AppointmentId = null, AssignedDoctorId = 1, ExaminationRoomId = 1, Status = "WAITING", CheckedInAt = new DateTime(2026, 10, 22, 8, 45, 0) });

        _db.QueueEntries.AddRange(
            new QueueEntry { Id = 30, VisitId = 30, ServicePointId = 1, CurrentServicePointId = 1, QueueDate = new DateOnly(2026, 10, 22), QueueNumber = 5, QueueType = "RETURN_CONSULTATION", Status = "WAITING", PresenceStatus = "PRESENT", ArrivedAt = new DateTime(2026, 10, 22, 8, 40, 0) },
            new QueueEntry { Id = 31, VisitId = 30, ServicePointId = 3, CurrentServicePointId = 3, QueueDate = new DateOnly(2026, 10, 22), QueueNumber = 1, QueueType = "DIAGNOSTIC", Status = "WAITING" },
            new QueueEntry { Id = 32, VisitId = 31, ServicePointId = 1, CurrentServicePointId = 1, QueueDate = new DateOnly(2026, 10, 22), QueueNumber = 6, QueueType = "EXAMINATION", Status = "WAITING", PresenceStatus = "PRESENT", ArrivedAt = new DateTime(2026, 10, 22, 8, 45, 0), BlockedReason = "Thiếu điều kiện khám" });

        await _db.SaveChangesAsync();

        var result = await _service.GetDoctorAssignedQueueAsync(actorUserId: 3);
        var entries = Assert.Single(result.ServicePoints).Entries.ToDictionary(e => e.TicketNo!);

        Assert.Equal("NOT_ARRIVED", entries["A002"].IneligibleReason);
        Assert.Equal("AWAITING_RESULTS", entries["R005"].IneligibleReason);
        Assert.Equal("BLOCKED", entries["A006"].IneligibleReason);
        Assert.All(new[] { "A002", "R005", "A006" }, t => Assert.Equal("NOT_ELIGIBLE", entries[t].QueueGroup));
        Assert.Equal(3, result.Stats.NotEligibleCount);

        var diagnostic = await _db.QueueEntries.SingleAsync(q => q.Id == 31);
        diagnostic.Status = "COMPLETED";
        diagnostic.CompletedAt = new DateTime(2026, 10, 22, 8, 55, 0);
        await _db.SaveChangesAsync();

        var afterResults = await _service.GetDoctorAssignedQueueAsync(actorUserId: 3);
        var returnEntry = Assert.Single(Assert.Single(afterResults.ServicePoints).Entries, e => e.TicketNo == "R005");
        Assert.Equal("ELIGIBLE", returnEntry.QueueGroup);
        Assert.Null(returnEntry.IneligibleReason);
    }

    [Fact]
    public async Task GetDoctorAssignedQueueAsync_EnforcesDoctorAccess()
    {
        await Assert.ThrowsAsync<UnauthorizedAccessException>(() =>
            _service.GetDoctorAssignedQueueAsync(actorUserId: 0));
        await Assert.ThrowsAsync<ForbiddenException>(() =>
            _service.GetDoctorAssignedQueueAsync(actorUserId: 5));
        await Assert.ThrowsAsync<ForbiddenException>(() =>
            _service.GetDoctorAssignedQueueAsync(actorUserId: 1));

        var doctor = await _db.Doctors.SingleAsync(d => d.Id == 1);
        doctor.IsActive = false;
        await _db.SaveChangesAsync();

        await Assert.ThrowsAsync<ForbiddenException>(() =>
            _service.GetDoctorAssignedQueueAsync(actorUserId: 3));
    }

    [Fact]
    public async Task GetDoctorAssignedQueueAsync_DoctorWithoutServicePoint_ReturnsEmpty()
    {
        _db.Users.Add(new User { Id = 30, Email = "doctor30@medflow.test", AccountStatus = AccountStatus.ACTIVE });
        _db.UserRoles.Add(new UserRole { UserId = 30, RoleId = 2 });
        _db.Staff.Add(new Staff { Id = 30, UserId = 30, HospitalId = 1, DepartmentId = 2, StaffCode = "STF-030", FullName = "BS Không Phòng", Status = "ACTIVE" });
        _db.Doctors.Add(new Doctor { Id = 30, StaffId = 30, HospitalId = 1, DoctorCode = "DOC-030", SpecialtyId = 1, IsActive = true });
        await _db.SaveChangesAsync();

        var result = await _service.GetDoctorAssignedQueueAsync(actorUserId: 30);

        Assert.Empty(result.ServicePoints);
        Assert.Equal(new DoctorAssignedQueueStatsDto(0, 0, 0, 0, 0, 0, 0), result.Stats);
        Assert.Equal("2026-10-22", result.QueueDate);
    }

    [Fact]
    public async Task GetDoctorAssignedQueueAsync_InvalidQueueDate_ThrowsValidationException()
    {
        await Assert.ThrowsAsync<ValidationException>(() =>
            _service.GetDoctorAssignedQueueAsync(
                actorUserId: 3,
                new GetDoctorAssignedQueueRequest(QueueDate: "2026/10/22")));
    }

    private async Task PrepareCleanServicePointOneAsync()
    {
        var sp1Entries = await _db.QueueEntries
            .Where(q => q.Id != 5 && q.Id != 20)
            .ToListAsync();
        _db.QueueEntries.RemoveRange(sp1Entries);

        var sp1Visits = await _db.Visits
            .Where(v => v.Id != 5 && v.Id != 20)
            .ToListAsync();
        _db.Visits.RemoveRange(sp1Visits);

        await _db.SaveChangesAsync();
    }

    [Fact]
    public async Task CallNextPatientAsync_DueAppointmentOverridesEarlyWalkIn_UpdatesStatusStateVersionFairnessAndWritesAudit()
    {
        await PrepareCleanServicePointOneAsync();

        _db.ExaminationSlots.Add(new ExaminationSlot
        {
            Id = 50,
            ServiceId = 1,
            DoctorId = 1,
            RoomId = 1,
            StartsAt = new DateTime(2026, 10, 22, 9, 0, 0),
            EndsAt = new DateTime(2026, 10, 22, 9, 30, 0),
            Capacity = 5,
            Status = "OPEN",
        });
        _db.Appointments.Add(new Appointment
        {
            Id = 50,
            AppointmentCode = "APT-202610-0050",
            PatientId = 1,
            SlotId = 50,
            Status = "CHECKED_IN",
        });
        _db.Visits.AddRange(
            new Visit
            {
                Id = 50,
                VisitCode = "VIS-202610-0050",
                PatientId = 4,
                AppointmentId = null,
                AssignedDoctorId = 1,
                ExaminationRoomId = 1,
                CheckedInByStaffId = 3,
                Status = "WAITING",
                CheckedInAt = new DateTime(2026, 10, 22, 8, 15, 0),
            },
            new Visit
            {
                Id = 51,
                VisitCode = "VIS-202610-0051",
                PatientId = 1,
                AppointmentId = 50,
                AssignedDoctorId = 1,
                ExaminationRoomId = 1,
                CheckedInByStaffId = 3,
                Status = "WAITING",
                CheckedInAt = new DateTime(2026, 10, 22, 8, 50, 0),
            });
        _db.QueueEntries.AddRange(
            new QueueEntry
            {
                Id = 50,
                VisitId = 50,
                ServicePointId = 1,
                CurrentServicePointId = 1,
                QueueDate = new DateOnly(2026, 10, 22),
                QueueNumber = 1,
                QueueType = "EXAMINATION",
                Status = "WAITING",
                PresenceStatus = "PRESENT",
                ArrivalClass = "WALK_IN",
                ArrivedAt = new DateTime(2026, 10, 22, 8, 15, 0),
                ReadyAt = new DateTime(2026, 10, 22, 8, 15, 0),
                StateVersion = 1,
            },
            new QueueEntry
            {
                Id = 51,
                VisitId = 51,
                AppointmentId = 50,
                ServicePointId = 1,
                CurrentServicePointId = 1,
                QueueDate = new DateOnly(2026, 10, 22),
                QueueNumber = 2,
                QueueType = "EXAMINATION",
                Status = "WAITING",
                PresenceStatus = "PRESENT",
                ArrivalClass = "ON_TIME_OR_GRACE",
                ScheduledAt = new DateTime(2026, 10, 22, 9, 0, 0),
                ArrivedAt = new DateTime(2026, 10, 22, 8, 50, 0),
                ReadyAt = new DateTime(2026, 10, 22, 8, 50, 0),
                StateVersion = 2,
            });
        await _db.SaveChangesAsync();

        var res = await _service.CallNextPatientAsync(
            actorUserId: 5,
            servicePointId: "sp-1",
            request: new CallNextPatientRequest(Notes: "Gọi đúng giờ hẹn"),
            ipAddress: "127.0.0.1");

        Assert.Equal("CALLED", res.Outcome);
        Assert.Equal("APPOINTMENT_DUE", res.SelectionReason);
        Assert.NotNull(res.CalledEntry);
        Assert.Equal("q-051", res.CalledEntry!.Id);
        Assert.Equal("CALLED", res.CalledEntry.Status);
        Assert.Equal("09:00", res.CalledEntry.CalledAt);
        Assert.Equal(2, res.PreviousStateVersion);
        Assert.Equal(3, res.StateVersion);

        // (i) queueNumber of all entries unchanged after calling
        Assert.Equal(2, res.Entries.Single(e => e.Id == "q-051").QueueNumber);
        Assert.Equal(1, res.Entries.Single(e => e.Id == "q-050").QueueNumber);

        var dbEntry = await _db.QueueEntries.SingleAsync(q => q.Id == 51);
        Assert.Equal("CALLED", dbEntry.Status);
        Assert.Equal(3, dbEntry.StateVersion);
        Assert.Equal(new DateTime(2026, 10, 22, 9, 0, 0), dbEntry.CalledAt);

        var audit = Assert.Single(_db.AuditLogs);
        Assert.Equal(ExaminationQueueService.CallNextAction, audit.Action);
        Assert.Equal("51", audit.EntityId);

        var fairness = await _db.QueueFairnessStates.SingleAsync(s => s.ServicePointId == 1);
        Assert.Equal(0, fairness.ConsecutivePriorityStarted);
        Assert.Equal(51, fairness.LastStartedQueueEntryId);
    }

    [Fact]
    public async Task CallNextPatientAsync_AllNotArrived_ReturnsNoEligiblePatientWithoutMutatingOrAuditing()
    {
        await PrepareCleanServicePointOneAsync();

        _db.Visits.Add(new Visit
        {
            Id = 52,
            VisitCode = "VIS-202610-0052",
            PatientId = 1,
            AssignedDoctorId = 1,
            ExaminationRoomId = 1,
            Status = "WAITING",
        });
        _db.QueueEntries.Add(new QueueEntry
        {
            Id = 52,
            VisitId = 52,
            ServicePointId = 1,
            CurrentServicePointId = 1,
            QueueDate = new DateOnly(2026, 10, 22),
            QueueNumber = 1,
            QueueType = "EXAMINATION",
            Status = "WAITING",
            PresenceStatus = "NOT_ARRIVED",
            StateVersion = 1,
        });
        await _db.SaveChangesAsync();

        var res = await _service.CallNextPatientAsync(actorUserId: 5, servicePointId: "sp-1");

        Assert.Equal("NO_ELIGIBLE_PATIENT", res.Outcome);
        Assert.Null(res.CalledEntry);
        Assert.Null(res.SelectionReason);
        Assert.Null(res.StateVersion);
        Assert.Empty(_db.AuditLogs);
        Assert.Empty(_db.QueueFairnessStates);

        var dbEntry = await _db.QueueEntries.SingleAsync(q => q.Id == 52);
        Assert.Equal("WAITING", dbEntry.Status);
        Assert.Equal(1, dbEntry.StateVersion);
    }

    [Fact]
    public async Task CallNextPatientAsync_BucketHasCalledOrInProgressEntry_ThrowsConflictException()
    {
        // sp-2 has Visit 5 / QueueEntry 5 in CALLED status in default seed
        await Assert.ThrowsAsync<ConflictException>(() =>
            _service.CallNextPatientAsync(actorUserId: 5, servicePointId: "sp-2"));

        // sp-1 has Visit 2 / QueueEntry 2 in IN_PROGRESS status in default seed
        await Assert.ThrowsAsync<ConflictException>(() =>
            _service.CallNextPatientAsync(actorUserId: 5, servicePointId: "sp-1"));
    }

    [Fact]
    public async Task CallNextPatientAsync_UpcomingProtectedSlotWithinRequiredWindow_ReturnsHoldForSlot()
    {
        await PrepareCleanServicePointOneAsync();

        _db.ExaminationSlots.Add(new ExaminationSlot
        {
            Id = 53,
            ServiceId = 1,
            DoctorId = 1,
            RoomId = 1,
            StartsAt = new DateTime(2026, 10, 22, 9, 10, 0),
            EndsAt = new DateTime(2026, 10, 22, 9, 40, 0),
            Capacity = 5,
            Status = "OPEN",
        });
        _db.Appointments.Add(new Appointment
        {
            Id = 53,
            AppointmentCode = "APT-202610-0053",
            PatientId = 1,
            SlotId = 53,
            Status = "CONFIRMED",
        });
        _db.Visits.Add(new Visit
        {
            Id = 54,
            VisitCode = "VIS-202610-0054",
            PatientId = 4,
            AssignedDoctorId = 1,
            ExaminationRoomId = 1,
            CheckedInByStaffId = 3,
            Status = "WAITING",
            CheckedInAt = new DateTime(2026, 10, 22, 8, 45, 0),
        });
        _db.QueueEntries.AddRange(
            new QueueEntry
            {
                Id = 53,
                AppointmentId = 53,
                ServicePointId = 1,
                CurrentServicePointId = 1,
                QueueDate = new DateOnly(2026, 10, 22),
                QueueNumber = 1,
                QueueType = "EXAMINATION",
                Status = "WAITING",
                PresenceStatus = "NOT_ARRIVED",
                ScheduledAt = new DateTime(2026, 10, 22, 9, 10, 0),
                StateVersion = 1,
            },
            new QueueEntry
            {
                Id = 54,
                VisitId = 54,
                ServicePointId = 1,
                CurrentServicePointId = 1,
                QueueDate = new DateOnly(2026, 10, 22),
                QueueNumber = 2,
                QueueType = "EXAMINATION",
                Status = "WAITING",
                PresenceStatus = "PRESENT",
                ArrivalClass = "WALK_IN",
                ArrivedAt = new DateTime(2026, 10, 22, 8, 45, 0),
                ReadyAt = new DateTime(2026, 10, 22, 8, 45, 0),
                StateVersion = 1,
            });
        _db.HospitalPolicies.AddRange(
            new HospitalPolicy
            {
                Id = 153,
                HospitalId = 1,
                PolicyType = "QUEUE",
                PolicyKey = "expected_duration_minutes",
                PolicyValue = "{\"minutes\":15}",
                PolicyVersion = 1,
            },
            new HospitalPolicy
            {
                Id = 154,
                HospitalId = 1,
                PolicyType = "QUEUE",
                PolicyKey = "safety_buffer_minutes",
                PolicyValue = "{\"minutes\":5}",
                PolicyVersion = 1,
            });
        await _db.SaveChangesAsync();

        var res = await _service.CallNextPatientAsync(actorUserId: 5, servicePointId: "sp-1");

        Assert.Equal("HOLD_FOR_SLOT", res.Outcome);
        Assert.Contains("Không đủ khoảng trống", res.Message);
        Assert.Null(res.CalledEntry);
        Assert.Empty(_db.AuditLogs);
    }

    [Fact]
    public async Task CallNextPatientAsync_FairnessRatio1To1WithCounterAt1_SelectsNormalOverElderlyAndUpdatesCounterToMinus1()
    {
        await PrepareCleanServicePointOneAsync();

        _db.Visits.AddRange(
            new Visit
            {
                Id = 55,
                VisitCode = "VIS-202610-0055",
                PatientId = 2, // Elderly (1952)
                AssignedDoctorId = 1,
                ExaminationRoomId = 1,
                CheckedInByStaffId = 3,
                Status = "WAITING",
                CheckedInAt = new DateTime(2026, 10, 22, 8, 30, 0),
            },
            new Visit
            {
                Id = 56,
                VisitCode = "VIS-202610-0056",
                PatientId = 4, // Normal (1995)
                AssignedDoctorId = 1,
                ExaminationRoomId = 1,
                CheckedInByStaffId = 3,
                Status = "WAITING",
                CheckedInAt = new DateTime(2026, 10, 22, 8, 20, 0),
            });
        _db.QueueEntries.AddRange(
            new QueueEntry
            {
                Id = 55,
                VisitId = 55,
                ServicePointId = 1,
                CurrentServicePointId = 1,
                QueueDate = new DateOnly(2026, 10, 22),
                QueueNumber = 1,
                QueueType = "EXAMINATION",
                Status = "WAITING",
                PresenceStatus = "PRESENT",
                ManualPriority = "ELDERLY",
                ArrivedAt = new DateTime(2026, 10, 22, 8, 30, 0),
                ReadyAt = new DateTime(2026, 10, 22, 8, 30, 0),
                StateVersion = 1,
            },
            new QueueEntry
            {
                Id = 56,
                VisitId = 56,
                ServicePointId = 1,
                CurrentServicePointId = 1,
                QueueDate = new DateOnly(2026, 10, 22),
                QueueNumber = 2,
                QueueType = "EXAMINATION",
                Status = "WAITING",
                PresenceStatus = "PRESENT",
                ManualPriority = "NORMAL",
                ArrivedAt = new DateTime(2026, 10, 22, 8, 20, 0),
                ReadyAt = new DateTime(2026, 10, 22, 8, 20, 0),
                StateVersion = 1,
            });
        _db.HospitalPolicies.Add(new HospitalPolicy
        {
            Id = 155,
            HospitalId = 1,
            PolicyType = "QUEUE",
            PolicyKey = "walkin_priority_ratio",
            PolicyValue = "{\"priority\":1,\"normal\":1}",
            PolicyVersion = 1,
        });
        _db.QueueFairnessStates.Add(new QueueFairnessState
        {
            ServicePointId = 1,
            QueueDate = new DateOnly(2026, 10, 22),
            ConsecutivePriorityStarted = 1,
            LastStartedQueueEntryId = 10,
            PolicyVersion = 1,
        });
        await _db.SaveChangesAsync();

        var res = await _service.CallNextPatientAsync(actorUserId: 5, servicePointId: "sp-1");

        Assert.Equal("CALLED", res.Outcome);
        Assert.Equal("FIFO", res.SelectionReason);
        Assert.NotNull(res.CalledEntry);
        Assert.Equal("q-056", res.CalledEntry!.Id);

        var fairness = await _db.QueueFairnessStates.SingleAsync(s => s.ServicePointId == 1);
        Assert.Equal(-1, fairness.ConsecutivePriorityStarted);
        Assert.Equal(56, fairness.LastStartedQueueEntryId);
    }

    [Fact]
    public async Task CallNextPatientAsync_ReturnConsultationWithOpenDiagnostic_SkipsUntilDiagnosticCompleted()
    {
        await PrepareCleanServicePointOneAsync();

        _db.Visits.AddRange(
            new Visit
            {
                Id = 57,
                VisitCode = "VIS-202610-0057",
                PatientId = 1,
                AssignedDoctorId = 1,
                ExaminationRoomId = 1,
                CheckedInByStaffId = 3,
                Status = "RETURN_CONSULTATION",
                CheckedInAt = new DateTime(2026, 10, 22, 8, 0, 0),
            },
            new Visit
            {
                Id = 58,
                VisitCode = "VIS-202610-0058",
                PatientId = 4,
                AssignedDoctorId = 1,
                ExaminationRoomId = 1,
                CheckedInByStaffId = 3,
                Status = "WAITING",
                CheckedInAt = new DateTime(2026, 10, 22, 8, 30, 0),
            });
        _db.QueueEntries.AddRange(
            new QueueEntry
            {
                Id = 57,
                VisitId = 57,
                ServicePointId = 1,
                CurrentServicePointId = 1,
                QueueDate = new DateOnly(2026, 10, 22),
                QueueNumber = 1,
                QueueType = "RETURN_CONSULTATION",
                Status = "WAITING",
                PresenceStatus = "PRESENT",
                ArrivedAt = new DateTime(2026, 10, 22, 8, 10, 0),
                ReadyAt = new DateTime(2026, 10, 22, 8, 10, 0),
                StateVersion = 1,
            },
            new QueueEntry
            {
                Id = 58,
                VisitId = 57,
                ServicePointId = 3,
                CurrentServicePointId = 3,
                QueueDate = new DateOnly(2026, 10, 22),
                QueueNumber = 1,
                QueueType = "DIAGNOSTIC",
                Status = "WAITING",
                PresenceStatus = "PRESENT",
                StateVersion = 1,
            },
            new QueueEntry
            {
                Id = 59,
                VisitId = 58,
                ServicePointId = 1,
                CurrentServicePointId = 1,
                QueueDate = new DateOnly(2026, 10, 22),
                QueueNumber = 2,
                QueueType = "EXAMINATION",
                Status = "WAITING",
                PresenceStatus = "PRESENT",
                ManualPriority = "NORMAL",
                ArrivedAt = new DateTime(2026, 10, 22, 8, 30, 0),
                ReadyAt = new DateTime(2026, 10, 22, 8, 30, 0),
                StateVersion = 1,
            });
        await _db.SaveChangesAsync();

        var res = await _service.CallNextPatientAsync(actorUserId: 5, servicePointId: "sp-1");

        Assert.Equal("CALLED", res.Outcome);
        Assert.Equal("q-059", res.CalledEntry!.Id);
        Assert.Equal("FIFO", res.SelectionReason);

        var calledEntry = await _db.QueueEntries.SingleAsync(q => q.Id == 59);
        calledEntry.Status = "COMPLETED";
        calledEntry.CompletedAt = new DateTime(2026, 10, 22, 8, 55, 0);
        var calledVisit = await _db.Visits.SingleAsync(v => v.Id == 58);
        calledVisit.Status = "COMPLETED";
        calledVisit.CompletedAt = new DateTime(2026, 10, 22, 8, 55, 0);

        var diagEntry = await _db.QueueEntries.SingleAsync(q => q.Id == 58);
        diagEntry.Status = "COMPLETED";
        diagEntry.CompletedAt = new DateTime(2026, 10, 22, 8, 58, 0);
        await _db.SaveChangesAsync();

        var secondCall = await _service.CallNextPatientAsync(actorUserId: 5, servicePointId: "sp-1");
        Assert.Equal("CALLED", secondCall.Outcome);
        Assert.Equal("q-057", secondCall.CalledEntry!.Id);
        Assert.Equal("RETURN_CONSULTATION", secondCall.SelectionReason);

        var returnVisit = await _db.Visits.SingleAsync(v => v.Id == 57);
        Assert.Equal("RETURN_CONSULTATION", returnVisit.Status);
    }

    [Fact]
    public async Task CallNextPatientAsync_DoctorOwnershipAndServicePointFilterGuards()
    {
        await PrepareCleanServicePointOneAsync();

        var sp2Entry = await _db.QueueEntries.SingleAsync(q => q.Id == 5);
        sp2Entry.Status = "WAITING";
        var sp2Visit = await _db.Visits.SingleAsync(v => v.Id == 5);
        sp2Visit.Status = "WAITING";

        _db.Visits.Add(new Visit
        {
            Id = 60,
            VisitCode = "VIS-202610-0060",
            PatientId = 4,
            AssignedDoctorId = 1,
            ExaminationRoomId = 1,
            CheckedInByStaffId = 3,
            Status = "WAITING",
            CheckedInAt = new DateTime(2026, 10, 22, 8, 30, 0),
        });
        _db.QueueEntries.Add(new QueueEntry
        {
            Id = 60,
            VisitId = 60,
            ServicePointId = 1,
            CurrentServicePointId = 1,
            QueueDate = new DateOnly(2026, 10, 22),
            QueueNumber = 1,
            QueueType = "EXAMINATION",
            Status = "WAITING",
            PresenceStatus = "PRESENT",
            ManualPriority = "ELDERLY",
            ArrivedAt = new DateTime(2026, 10, 22, 8, 30, 0),
            ReadyAt = new DateTime(2026, 10, 22, 8, 30, 0),
            StateVersion = 1,
        });
        await _db.SaveChangesAsync();

        // (g) Doctor 1 (userId 3) calling sp-2 (owned by Doctor 2) -> ForbiddenException
        await Assert.ThrowsAsync<ForbiddenException>(() =>
            _service.CallNextPatientAsync(actorUserId: 3, servicePointId: "sp-2"));

        // (h) Unconfigured room bucket, non-existent service point, empty filter
        await Assert.ThrowsAsync<ConflictException>(() =>
            _service.CallNextPatientAsync(actorUserId: 5, servicePointId: "sp-room-2"));
        await Assert.ThrowsAsync<NotFoundException>(() =>
            _service.CallNextPatientAsync(actorUserId: 5, servicePointId: "sp-99999"));
        await Assert.ThrowsAsync<ValidationException>(() =>
            _service.CallNextPatientAsync(actorUserId: 5, servicePointId: ""));

        // (g) Doctor 1 calling own service point sp-1 -> CALLED
        var res = await _service.CallNextPatientAsync(actorUserId: 3, servicePointId: "sp-1");
        Assert.Equal("CALLED", res.Outcome);
        Assert.Equal("PRIORITY", res.SelectionReason);
        Assert.Equal("q-060", res.CalledEntry!.Id);
    }

    [Fact]
    public async Task CreateReturnToDoctorQueueEntryAsync_WhenDiagnosticResultsReadyAndPresent_ClosesExamEntryAllocatesQueueNumberAndFastTracksInTier1()
    {
        await PrepareCleanServicePointOneAsync();

        _db.Visits.AddRange(
            new Visit
            {
                Id = 70,
                VisitCode = "VIS-202610-0070",
                PatientId = 1,
                AppointmentId = 1,
                AssignedDoctorId = 1,
                ExaminationRoomId = 1,
                CheckedInByStaffId = 3,
                Status = "IN_PROGRESS",
                CheckedInAt = new DateTime(2026, 10, 22, 7, 50, 0),
            },
            new Visit
            {
                Id = 71,
                VisitCode = "VIS-202610-0071",
                PatientId = 4,
                AssignedDoctorId = 1,
                ExaminationRoomId = 1,
                CheckedInByStaffId = 3,
                Status = "WAITING",
                CheckedInAt = new DateTime(2026, 10, 22, 8, 5, 0),
            });

        _db.QueueEntries.AddRange(
            new QueueEntry
            {
                Id = 70,
                VisitId = 70,
                AppointmentId = 1,
                ServicePointId = 1,
                CurrentServicePointId = 1,
                QueueDate = new DateOnly(2026, 10, 22),
                QueueNumber = 1,
                QueueType = "EXAMINATION",
                Status = "IN_PROGRESS",
                PresenceStatus = "PRESENT",
                ManualPriority = "ELDERLY",
                ArrivedAt = new DateTime(2026, 10, 22, 7, 50, 0),
                ReadyAt = new DateTime(2026, 10, 22, 7, 50, 0),
                CalledAt = new DateTime(2026, 10, 22, 7, 55, 0),
                StartedAt = new DateTime(2026, 10, 22, 7, 56, 0),
                StateVersion = 2,
            },
            new QueueEntry
            {
                Id = 71,
                VisitId = 71,
                ServicePointId = 1,
                CurrentServicePointId = 1,
                QueueDate = new DateOnly(2026, 10, 22),
                QueueNumber = 2,
                QueueType = "EXAMINATION",
                Status = "READY",
                PresenceStatus = "PRESENT",
                ManualPriority = "NORMAL",
                ArrivalClass = "WALK_IN",
                ArrivedAt = new DateTime(2026, 10, 22, 8, 5, 0),
                ReadyAt = new DateTime(2026, 10, 22, 8, 5, 0),
                StateVersion = 1,
            },
            new QueueEntry
            {
                Id = 72,
                VisitId = 70,
                ServicePointId = 3,
                CurrentServicePointId = 3,
                QueueDate = new DateOnly(2026, 10, 22),
                QueueNumber = 1,
                QueueType = "DIAGNOSTIC",
                Status = "COMPLETED",
                CompletedAt = new DateTime(2026, 10, 22, 8, 25, 0),
                StateVersion = 2,
            });
        await _db.SaveChangesAsync();

        var res = await _service.CreateReturnToDoctorQueueEntryAsync(
            actorUserId: 5,
            idOrCode: "q-070",
            request: new CreateReturnToDoctorQueueEntryRequest(
                ServicePointId: "sp-1",
                ConfirmPresent: true,
                Reason: "Bệnh nhân đã hoàn tất xét nghiệm máu và X-quang, quay lại đọc kết quả",
                Notes: "Đủ kết quả CLS bắt buộc",
                ExpectedStateVersion: 2),
            ipAddress: "127.0.0.1");

        Assert.Equal("CREATED", res.ActionOutcome);
        Assert.Equal("q-070", res.PreviousQueueEntryId);
        Assert.Equal("IN_PROGRESS", res.PreviousStatus);
        Assert.Equal("READY", res.CurrentStatus);
        Assert.Equal("RETURN_CONSULTATION", res.QueueType);
        Assert.Equal("ELDERLY", res.Priority);
        Assert.Equal("PRESENT", res.PresenceStatus);
        Assert.Equal("WALK_IN", res.ArrivalClass);
        Assert.Equal(3, res.QueueNumber);
        Assert.True(res.FinalResultRequired);
        Assert.True(res.AllDiagnosticResultsReady);
        Assert.Equal(0, res.OpenDiagnosticCount);
        Assert.True(res.IsEligible);
        Assert.Equal("ELIGIBLE", res.QueueGroup);
        Assert.Null(res.IneligibleReason);
        Assert.True(res.CanSafeBackfill);
        Assert.False(res.IsAppointmentProtected);
        Assert.Equal(1, res.ServingOrder);
        Assert.Equal(2, res.PreviousStateVersion);
        Assert.Equal(1, res.StateVersion);

        var priorExamEntry = await _db.QueueEntries.SingleAsync(q => q.Id == 70);
        Assert.Equal("COMPLETED", priorExamEntry.Status);
        Assert.NotNull(priorExamEntry.CompletedAt);
        Assert.Equal(3, priorExamEntry.StateVersion);

        var updatedVisit = await _db.Visits.SingleAsync(v => v.Id == 70);
        Assert.Equal("RETURN_CONSULTATION", updatedVisit.Status);

        var audit = await _db.AuditLogs.SingleAsync(a => a.Action == ExaminationQueueService.ReturnToDoctorAction);
        Assert.Equal(QueueStatusService.QueueEntryEntityType, audit.EntityType);

        var callNext = await _service.CallNextPatientAsync(actorUserId: 5, servicePointId: "sp-1");
        Assert.Equal("CALLED", callNext.Outcome);
        Assert.Equal(res.QueueEntryId, callNext.CalledEntry!.Id);
        Assert.Equal("RETURN_CONSULTATION", callNext.SelectionReason);
    }

    [Fact]
    public async Task CreateReturnToDoctorQueueEntryAsync_WhileDiagnosticOpenCreatesWaitingAndBlocksActivationUntilDiagnosticCompleted()
    {
        await PrepareCleanServicePointOneAsync();

        _db.Visits.Add(new Visit
        {
            Id = 75,
            VisitCode = "VIS-202610-0075",
            PatientId = 4,
            AssignedDoctorId = 1,
            ExaminationRoomId = 1,
            CheckedInByStaffId = 3,
            Status = "AWAITING_DIAGNOSTIC",
            CheckedInAt = new DateTime(2026, 10, 22, 8, 0, 0),
        });

        _db.QueueEntries.AddRange(
            new QueueEntry
            {
                Id = 75,
                VisitId = 75,
                ServicePointId = 1,
                CurrentServicePointId = 1,
                QueueDate = new DateOnly(2026, 10, 22),
                QueueNumber = 1,
                QueueType = "EXAMINATION",
                Status = "COMPLETED",
                CompletedAt = new DateTime(2026, 10, 22, 8, 15, 0),
                PresenceStatus = "PRESENT",
                ManualPriority = "NORMAL",
                ArrivedAt = new DateTime(2026, 10, 22, 8, 0, 0),
                StateVersion = 2,
            },
            new QueueEntry
            {
                Id = 76,
                VisitId = 75,
                ServicePointId = 3,
                CurrentServicePointId = 3,
                QueueDate = new DateOnly(2026, 10, 22),
                QueueNumber = 1,
                QueueType = "DIAGNOSTIC",
                Status = "IN_PROGRESS",
                PresenceStatus = "PRESENT",
                StateVersion = 1,
            });
        await _db.SaveChangesAsync();

        // Stage E2 single-active invariant (STRICT): minting a RETURN_CONSULTATION ticket while
        // the patient's DIAGNOSTIC queue is still IN_PROGRESS must conflict — enrollment is only
        // allowed sequentially once the prior ticket is completed.
        await Assert.ThrowsAsync<ConflictException>(() =>
            _service.CreateReturnToDoctorQueueEntryAsync(
                actorUserId: 5,
                idOrCode: "VIS-202610-0075",
                request: new CreateReturnToDoctorQueueEntryRequest(
                    ServicePointId: "sp-1",
                    ConfirmPresent: true,
                    Reason: "Tiếp nhận bệnh nhân quay lại buồng khám chờ kết quả siêu âm",
                    Notes: "Đang chờ kết quả CLS")));

        // Call-next has nothing eligible on sp-1 while no return ticket exists.
        var noCall = await _service.CallNextPatientAsync(actorUserId: 5, servicePointId: "sp-1");
        Assert.Equal("NO_ELIGIBLE_PATIENT", noCall.Outcome);

        // Complete the diagnostic entry — the sequential workflow then succeeds.
        var diagEntry = await _db.QueueEntries.SingleAsync(q => q.Id == 76);
        diagEntry.Status = "COMPLETED";
        diagEntry.CompletedAt = new DateTime(2026, 10, 22, 8, 28, 0);
        await _db.SaveChangesAsync();

        var created = await _service.CreateReturnToDoctorQueueEntryAsync(
            actorUserId: 5,
            idOrCode: "VIS-202610-0075",
            request: new CreateReturnToDoctorQueueEntryRequest(
                ServicePointId: "sp-1",
                ConfirmPresent: true,
                Reason: "Kết quả siêu âm đã hoàn tất, tiếp nhận bệnh nhân quay lại đọc kết quả"));

        Assert.Equal("CREATED", created.ActionOutcome);
        Assert.Equal("READY", created.CurrentStatus);
        Assert.Equal("RETURN_CONSULTATION", created.QueueType);
        Assert.Equal(2, created.QueueNumber);
        Assert.True(created.FinalResultRequired);
        Assert.True(created.AllDiagnosticResultsReady);
        Assert.Equal(0, created.OpenDiagnosticCount);
        Assert.True(created.IsEligible);
        Assert.Equal("ELIGIBLE", created.QueueGroup);
        Assert.Null(created.IneligibleReason);
        Assert.Equal(1, created.StateVersion);

        var updatedVisit = await _db.Visits.SingleAsync(v => v.Id == 75);
        Assert.Equal("RETURN_CONSULTATION", updatedVisit.Status);

        // Duplicate activation when already READY throws ConflictException.
        await Assert.ThrowsAsync<ConflictException>(() =>
            _service.CreateReturnToDoctorQueueEntryAsync(
                actorUserId: 5,
                idOrCode: created.QueueEntryId,
                request: new CreateReturnToDoctorQueueEntryRequest(
                    ServicePointId: "sp-1",
                    ConfirmPresent: true,
                    Reason: "Kích hoạt trùng khi đã READY",
                    ExpectedStateVersion: 1)));

        // Call-next picks the ready return-consultation ticket.
        var callNext = await _service.CallNextPatientAsync(actorUserId: 5, servicePointId: "sp-1");
        Assert.Equal("CALLED", callNext.Outcome);
        Assert.Equal(created.QueueEntryId, callNext.CalledEntry!.Id);
        Assert.Equal("RETURN_CONSULTATION", callNext.SelectionReason);
    }

    [Fact]
    public async Task CreateReturnToDoctorQueueEntryAsync_ValidationOwnershipAndConcurrencyGuards()
    {
        await PrepareCleanServicePointOneAsync();

        _db.Visits.Add(new Visit
        {
            Id = 80,
            VisitCode = "VIS-202610-0080",
            PatientId = 4,
            AssignedDoctorId = 1,
            ExaminationRoomId = 1,
            CheckedInByStaffId = 3,
            Status = "IN_PROGRESS",
            CheckedInAt = new DateTime(2026, 10, 22, 8, 10, 0),
        });
        _db.QueueEntries.Add(new QueueEntry
        {
            Id = 80,
            VisitId = 80,
            ServicePointId = 1,
            CurrentServicePointId = 1,
            QueueDate = new DateOnly(2026, 10, 22),
            QueueNumber = 1,
            QueueType = "EXAMINATION",
            Status = "IN_PROGRESS",
            PresenceStatus = "PRESENT",
            ManualPriority = "NORMAL",
            ArrivedAt = new DateTime(2026, 10, 22, 8, 10, 0),
            StateVersion = 2,
        });
        await _db.SaveChangesAsync();

        // ExpectedStateVersion mismatch -> 409 Conflict
        await Assert.ThrowsAsync<ConflictException>(() =>
            _service.CreateReturnToDoctorQueueEntryAsync(
                actorUserId: 5,
                idOrCode: "q-080",
                request: new CreateReturnToDoctorQueueEntryRequest(
                    ServicePointId: "sp-1",
                    ConfirmPresent: true,
                    Reason: "Kiểm tra sai state version",
                    ExpectedStateVersion: 99)));

        // Wrong service point filter -> 409 Conflict
        await Assert.ThrowsAsync<ConflictException>(() =>
            _service.CreateReturnToDoctorQueueEntryAsync(
                actorUserId: 5,
                idOrCode: "q-080",
                request: new CreateReturnToDoctorQueueEntryRequest(
                    ServicePointId: "sp-2",
                    ConfirmPresent: true,
                    Reason: "Kiểm tra sai điểm phục vụ")));

        // Doctor 1 (actorUserId: 3) attempting to operate on sp-2 (Doctor 2's entry Id=5) -> 403 Forbidden
        var sp2Entry = await _db.QueueEntries.SingleAsync(q => q.Id == 5);
        sp2Entry.Status = "WAITING";
        var sp2Visit = await _db.Visits.SingleAsync(v => v.Id == 5);
        sp2Visit.Status = "RETURN_CONSULTATION";
        await _db.SaveChangesAsync();

        await Assert.ThrowsAsync<ForbiddenException>(() =>
            _service.CreateReturnToDoctorQueueEntryAsync(
                actorUserId: 3,
                idOrCode: "q-005",
                request: new CreateReturnToDoctorQueueEntryRequest(
                    ServicePointId: "sp-2",
                    ConfirmPresent: true,
                    Reason: "Bác sĩ phòng 1 thao tác trên phòng 2")));

        // Other hospital entry (Id=20 in hospital 2) -> 403 Forbidden
        await Assert.ThrowsAsync<ForbiddenException>(() =>
            _service.CreateReturnToDoctorQueueEntryAsync(
                actorUserId: 5,
                idOrCode: "q-020",
                request: new CreateReturnToDoctorQueueEntryRequest(
                    ConfirmPresent: true,
                    Reason: "Thao tác trên bệnh viện khác")));
    }

    [Fact]
    public async Task CreateReturnToDoctorQueueEntryAsync_FairnessRotationAndAppointmentProtection_InterleavesWithNormalAndRespectsProtectedSlot()
    {
        await PrepareCleanServicePointOneAsync();

        _db.HospitalPolicies.Add(new HospitalPolicy
        {
            Id = 250,
            HospitalId = 1,
            QueueServicePointId = 1,
            PolicyType = "QUEUE",
            PolicyKey = "walkin_priority_ratio",
            PolicyValue = "{\"priority\":1,\"normal\":1}",
            PolicyVersion = 2,
            EffectiveFrom = new DateTime(2026, 10, 1, 0, 0, 0),
        });

        _db.Visits.AddRange(
            new Visit
            {
                Id = 81,
                VisitCode = "VIS-202610-0081",
                PatientId = 1,
                AppointmentId = 1,
                AssignedDoctorId = 1,
                ExaminationRoomId = 1,
                CheckedInByStaffId = 3,
                Status = "IN_PROGRESS",
                CheckedInAt = new DateTime(2026, 10, 22, 7, 45, 0),
            },
            new Visit
            {
                Id = 82,
                VisitCode = "VIS-202610-0082",
                PatientId = 4,
                AssignedDoctorId = 1,
                ExaminationRoomId = 1,
                CheckedInByStaffId = 3,
                Status = "IN_PROGRESS",
                CheckedInAt = new DateTime(2026, 10, 22, 7, 50, 0),
            },
            new Visit
            {
                Id = 83,
                VisitCode = "VIS-202610-0083",
                // Stage E2 single-active invariant: must differ from PatientId 4 (visit 82's
                // patient) so q-083 does not block minting the return ticket for visit 82.
                PatientId = 3,
                AssignedDoctorId = 1,
                ExaminationRoomId = 1,
                CheckedInByStaffId = 3,
                Status = "WAITING",
                CheckedInAt = new DateTime(2026, 10, 22, 8, 0, 0),
            });

        _db.QueueEntries.AddRange(
            new QueueEntry
            {
                Id = 81,
                VisitId = 81,
                AppointmentId = 1,
                ServicePointId = 1,
                CurrentServicePointId = 1,
                QueueDate = new DateOnly(2026, 10, 22),
                QueueNumber = 1,
                QueueType = "EXAMINATION",
                Status = "COMPLETED",
                CompletedAt = new DateTime(2026, 10, 22, 8, 10, 0),
                PresenceStatus = "PRESENT",
                ManualPriority = "NORMAL",
                ArrivedAt = new DateTime(2026, 10, 22, 7, 45, 0),
                StateVersion = 2,
            },
            new QueueEntry
            {
                Id = 82,
                VisitId = 82,
                ServicePointId = 1,
                CurrentServicePointId = 1,
                QueueDate = new DateOnly(2026, 10, 22),
                QueueNumber = 2,
                QueueType = "EXAMINATION",
                Status = "COMPLETED",
                CompletedAt = new DateTime(2026, 10, 22, 8, 12, 0),
                PresenceStatus = "PRESENT",
                ManualPriority = "NORMAL",
                ArrivedAt = new DateTime(2026, 10, 22, 7, 50, 0),
                StateVersion = 2,
            },
            new QueueEntry
            {
                Id = 83,
                VisitId = 83,
                ServicePointId = 1,
                CurrentServicePointId = 1,
                QueueDate = new DateOnly(2026, 10, 22),
                QueueNumber = 3,
                QueueType = "EXAMINATION",
                Status = "READY",
                PresenceStatus = "PRESENT",
                ManualPriority = "NORMAL",
                ArrivalClass = "WALK_IN",
                ArrivedAt = new DateTime(2026, 10, 22, 8, 0, 0),
                ReadyAt = new DateTime(2026, 10, 22, 8, 0, 0),
                StateVersion = 1,
            });
        await _db.SaveChangesAsync();

        var return1 = await _service.CreateReturnToDoctorQueueEntryAsync(
            actorUserId: 5,
            idOrCode: "VIS-202610-0081",
            request: new CreateReturnToDoctorQueueEntryRequest(
                ServicePointId: "sp-1",
                ConfirmPresent: true,
                Reason: "Khám lại đọc kết quả CLS bệnh nhân 1"));

        var return2 = await _service.CreateReturnToDoctorQueueEntryAsync(
            actorUserId: 5,
            idOrCode: "VIS-202610-0082",
            request: new CreateReturnToDoctorQueueEntryRequest(
                ServicePointId: "sp-1",
                ConfirmPresent: true,
                Reason: "Khám lại đọc kết quả CLS bệnh nhân 2"));

        Assert.Equal("READY", return1.CurrentStatus);
        Assert.False(return1.IsAppointmentProtected);
        Assert.Equal("READY", return2.CurrentStatus);

        // Call 1: return1 (RETURN_CONSULTATION) is called first (counter: 0 -> 1)
        var call1 = await _service.CallNextPatientAsync(actorUserId: 5, servicePointId: "sp-1");
        Assert.Equal("CALLED", call1.Outcome);
        Assert.Equal(return1.QueueEntryId, call1.CalledEntry!.Id);
        Assert.Equal("RETURN_CONSULTATION", call1.SelectionReason);

        var return1Entity = await _db.QueueEntries.SingleAsync(q => q.VisitId == 81 && q.QueueType == "RETURN_CONSULTATION");
        return1Entity.Status = "COMPLETED";
        return1Entity.CompletedAt = new DateTime(2026, 10, 22, 8, 35, 0);
        var visit81 = await _db.Visits.SingleAsync(v => v.Id == 81);
        visit81.Status = "COMPLETED";
        visit81.CompletedAt = new DateTime(2026, 10, 22, 8, 35, 0);
        await _db.SaveChangesAsync();

        // Call 2: with ratio 1:1 and counter=1, fairness rotation promotes NORMAL entry (q-083) ahead of return2
        var call2 = await _service.CallNextPatientAsync(actorUserId: 5, servicePointId: "sp-1");
        Assert.Equal("CALLED", call2.Outcome);
        Assert.Equal("q-083", call2.CalledEntry!.Id);
        Assert.Equal("FIFO", call2.SelectionReason);
    }

    [Fact]
    public async Task ExaminationQueueService_ClearedRolePermissionsOrMissingStaffHospitalId_FailsClosedWithForbidden()
    {
        var staff = await _db.Staff.SingleAsync(s => s.UserId == 5);
        staff.HospitalId = null;
        await _db.SaveChangesAsync();

        await Assert.ThrowsAsync<ForbiddenException>(() =>
            _service.GetExaminationQueueAsync(actorUserId: 5));

        staff.HospitalId = 1;
        _db.RolePermissions.RemoveRange(_db.RolePermissions);
        await _db.SaveChangesAsync();

        foreach (var actorId in new[] { 5L, 11L, 13L })
        {
            await Assert.ThrowsAsync<ForbiddenException>(() =>
                _service.GetExaminationQueueAsync(actorUserId: actorId));
        }

        await Assert.ThrowsAsync<ForbiddenException>(() =>
            _service.GetDoctorAssignedQueueAsync(actorUserId: 3));
    }

    [Fact]
    public async Task Phase05_PayBeforeServiceUnroutedIsolationAndDiagnosticResultGate_Enforced()
    {
        var opts = new DbContextOptionsBuilder<ExaminationQueueTestDbContext>()
            .UseInMemoryDatabase($"ExamQueuePhase05_{Guid.NewGuid():N}")
            .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
            .Options;

        using var db = new ExaminationQueueTestDbContext(opts, enableBillingAndDiagnosticSets: true);
        db.Hospitals.Add(new Hospital { Id = 1, HospitalCode = "H1", Name = "BV 1", IsActive = true });
        db.Departments.Add(new Department { Id = 2, HospitalId = 1, DepartmentCode = "GI", Name = "Tiêu hóa", IsActive = true });
        db.Specialties.Add(new Specialty { Id = 1, SpecialtyCode = "GI", Name = "Tiêu hóa", IsActive = true });
        db.Roles.Add(new Role { Id = 3, Code = "RECEPTION", Name = "Lễ tân" });
        db.Permissions.Add(new Permission { Id = 5, Code = "QUEUE_MANAGE" });
        db.RolePermissions.Add(new RolePermission { RoleId = 3, PermissionId = 5 });
        db.Users.Add(new User { Id = 5, Email = "rec@medflow.test", AccountStatus = AccountStatus.ACTIVE });
        db.UserRoles.Add(new UserRole { UserId = 5, RoleId = 3 });
        db.Staff.AddRange(
            new Staff { Id = 1, HospitalId = 1, DepartmentId = 2, StaffCode = "STF-1", FullName = "BS Đức", Status = "ACTIVE" },
            new Staff { Id = 3, UserId = 5, HospitalId = 1, DepartmentId = 2, StaffCode = "STF-3", FullName = "Lễ tân", Status = "ACTIVE" });
        db.Doctors.Add(new Doctor { Id = 1, StaffId = 1, HospitalId = 1, DoctorCode = "DOC-1", SpecialtyId = 1, IsActive = true });
        db.HospitalRooms.Add(new HospitalRoom { Id = 1, HospitalId = 1, DepartmentId = 2, RoomCode = "RM-001", Name = "Phòng 101", RoomType = "EXAMINATION", Capacity = 1, Status = "ACTIVE" });
        db.QueueServicePoints.Add(new QueueServicePoint { Id = 1, HospitalId = 1, RoomId = 1, DoctorId = 1, PointType = "DOCTOR", Name = "SP 1", IsActive = true });
        db.Services.Add(new Service { Id = 1, HospitalId = 1, DepartmentId = 2, SpecialtyId = 1, ServiceCode = "EX-01", Name = "Khám Tiêu hóa", ServiceType = "EXAMINATION", IsActive = true });
        db.Patients.AddRange(
            new Patient { Id = 1, PatientCode = "PAT-1", FullName = "BN Chưa Đóng Phí", Status = "ACTIVE" },
            new Patient { Id = 2, PatientCode = "PAT-2", FullName = "BN Chưa Phân Buồng", Status = "ACTIVE" },
            new Patient { Id = 3, PatientCode = "PAT-3", FullName = "BN Đã Đóng Phí", Status = "ACTIVE" },
            new Patient { Id = 4, PatientCode = "PAT-4", FullName = "BN Chờ Kết Quả CLS", Status = "ACTIVE" });

        var nowLocal = new DateTime(2026, 10, 22, 9, 0, 0);
        var queueDate = new DateOnly(2026, 10, 22);

        // Visit 1: Routed to SP 1, UNPAID required charge (#1 in queue)
        // Visit 2: Unrouted walk-in (RoomId = null, DoctorId = null, ServicePointId = null) with WAIVED charge -> must NOT leak into SP 1!
        // Visit 3: Routed to SP 1, PAID required charge (#2 in queue)
        // Visit 4: AWAITING_RESULTS with unfinalized DiagnosticOrder -> cannot activate RETURN_CONSULTATION to READY
        db.Visits.AddRange(
            new Visit { Id = 1, VisitCode = "VIS-UNPAID", PatientId = 1, AssignedDoctorId = 1, ExaminationRoomId = 1, CheckedInByStaffId = 3, Status = "WAITING", CheckedInAt = nowLocal.AddMinutes(-20) },
            new Visit { Id = 2, VisitCode = "VIS-UNROUTED", PatientId = 2, AssignedDoctorId = null, ExaminationRoomId = null, CheckedInByStaffId = 3, Status = "CHECKED_IN", CheckedInAt = nowLocal.AddMinutes(-18) },
            new Visit { Id = 3, VisitCode = "VIS-PAID", PatientId = 3, AssignedDoctorId = 1, ExaminationRoomId = 1, CheckedInByStaffId = 3, Status = "WAITING", CheckedInAt = nowLocal.AddMinutes(-10) },
            new Visit { Id = 4, VisitCode = "VIS-CLS", PatientId = 4, AssignedDoctorId = 1, ExaminationRoomId = 1, CheckedInByStaffId = 3, Status = "AWAITING_RESULTS", CheckedInAt = nowLocal.AddMinutes(-40) });

        var c1 = VisitCharge.CreateExamination(1, 1, 200_000m, nowLocal, waived: false);
        c1.Id = 101;
        var c2 = VisitCharge.CreateExamination(2, 1, 0m, nowLocal, waived: true);
        c2.Id = 102;
        var c3 = VisitCharge.CreateExamination(3, 1, 200_000m, nowLocal, waived: false);
        c3.Id = 103;
        var c4 = VisitCharge.CreateExamination(4, 1, 0m, nowLocal, waived: true);
        c4.Id = 104;
        db.VisitCharges.AddRange(c1, c2, c3, c4);

        var p3 = Payment.CreateForCharge(3, 103, 200_000m, nowLocal);
        p3.Id = 301;
        p3.PaymentCode = "MF301";
        p3.Status = "PAID";
        p3.PaidAt = nowLocal;
        db.Payments.Add(p3);

        db.QueueEntries.AddRange(
            new QueueEntry { Id = 1, VisitId = 1, ServicePointId = 1, CurrentServicePointId = 1, QueueDate = queueDate, QueueNumber = 1, QueueType = "EXAMINATION", Status = "WAITING", PresenceStatus = "PRESENT", ArrivalClass = "WALK_IN", ManualPriority = "NORMAL", StateVersion = 1, ArrivedAt = nowLocal.AddMinutes(-20) },
            new QueueEntry { Id = 2, VisitId = 2, ServicePointId = null, CurrentServicePointId = null, QueueDate = queueDate, QueueNumber = 2, QueueType = "EXAMINATION", Status = "WAITING", PresenceStatus = "PRESENT", ArrivalClass = "WALK_IN", ManualPriority = "NORMAL", StateVersion = 1, ArrivedAt = nowLocal.AddMinutes(-18) },
            new QueueEntry { Id = 3, VisitId = 3, ServicePointId = 1, CurrentServicePointId = 1, QueueDate = queueDate, QueueNumber = 3, QueueType = "EXAMINATION", Status = "WAITING", PresenceStatus = "PRESENT", ArrivalClass = "WALK_IN", ManualPriority = "NORMAL", StateVersion = 1, ArrivedAt = nowLocal.AddMinutes(-10) },
            new QueueEntry { Id = 4, VisitId = 4, ServicePointId = 1, CurrentServicePointId = 1, QueueDate = queueDate, QueueNumber = 4, QueueType = "EXAMINATION", Status = "COMPLETED", PresenceStatus = "PRESENT", StateVersion = 2, CompletedAt = nowLocal.AddMinutes(-30) });

        db.DiagnosticOrders.Add(new DiagnosticOrder { Id = 900, VisitId = 4, ServiceId = 1, OrderingDoctorId = 1, Status = "IN_PROGRESS", RequiredForConclusion = true, OrderedAt = nowLocal.AddMinutes(-25) });
        await db.SaveChangesAsync();

        var svc = new ExaminationQueueService(db, _timeProvider);

        // Queue board exposes UNPAID_EXAMINATION_FEE on Visit 1 and excludes unrouted Visit 2 from SP 1,
        // while exposing unrouted Visit 2 in UnroutedEntries so reception can find & route it.
        var board = await svc.GetExaminationQueueAsync(actorUserId: 5);
        var allBoardEntries = board.ServicePoints.SelectMany(sp => sp.Entries).ToList();
        Assert.DoesNotContain(allBoardEntries, e => e.VisitCode == "VIS-UNROUTED");
        var unroutedEntry = Assert.Single(board.UnroutedEntries ?? [], e => e.VisitCode == "VIS-UNROUTED");
        Assert.Equal("WALK_IN", unroutedEntry.VisitType);
        Assert.Equal("Chưa phân buồng", unroutedEntry.RoomName);
        var unpaidDto = Assert.Single(allBoardEntries, e => e.VisitCode == "VIS-UNPAID");
        Assert.Equal("UNPAID_EXAMINATION_FEE", unpaidDto.BlockedReason);

        // CallNext skips unpaid Visit 1 and calls paid Visit 3!
        var callPaid = await svc.CallNextPatientAsync(actorUserId: 5, servicePointId: "sp-1");
        Assert.Equal("CALLED", callPaid.Outcome);
        Assert.Equal("VIS-PAID", callPaid.CalledEntry!.VisitCode);

        // Complete Visit 3 so room is idle; now ONLY unpaid Visit 1 remains -> CallNext throws 409 Conflict!
        var q3 = await db.QueueEntries.SingleAsync(q => q.Id == 3);
        q3.Status = "COMPLETED";
        q3.CompletedAt = nowLocal;
        var v3 = await db.Visits.SingleAsync(v => v.Id == 3);
        v3.Status = "COMPLETED";
        v3.CompletedAt = nowLocal;
        await db.SaveChangesAsync();

        await Assert.ThrowsAsync<ConflictException>(() =>
            svc.CallNextPatientAsync(actorUserId: 5, servicePointId: "sp-1"));

        // RETURN_CONSULTATION gate:
        // 1) First call with unfinalized DiagnosticOrder creates a WAITING return entry (NOT READY!)
        var pendingReturn = await svc.CreateReturnToDoctorQueueEntryAsync(
            actorUserId: 5,
            idOrCode: "VIS-CLS",
            request: new CreateReturnToDoctorQueueEntryRequest(
                ServicePointId: "sp-1",
                ConfirmPresent: true,
                DiagnosticResultsReady: true,
                Reason: "Tạo lượt khám lại khi chưa có kết quả CLS hoàn tất"));
        Assert.Equal("WAITING", pendingReturn.CurrentStatus);

        // 2) Attempting to activate that WAITING return entry to READY while DiagnosticResult is still unfinalized -> 409 Conflict
        await Assert.ThrowsAsync<ConflictException>(() =>
            svc.CreateReturnToDoctorQueueEntryAsync(
                actorUserId: 5,
                idOrCode: "VIS-CLS",
                request: new CreateReturnToDoctorQueueEntryRequest(
                    ServicePointId: "sp-1",
                    ConfirmPresent: true,
                    DiagnosticResultsReady: true,
                    Reason: "Thử kích hoạt khi chưa có kết quả CLS hoàn tất")));

        // Once DiagnosticResult is finalized, activation to READY succeeds!
        db.DiagnosticResults.Add(new DiagnosticResult
        {
            Id = 901,
            DiagnosticOrderId = 900,
            Status = "FINALIZED",
            FinalizedAt = nowLocal,
        });
        await db.SaveChangesAsync();

        var activatedReturn = await svc.CreateReturnToDoctorQueueEntryAsync(
            actorUserId: 5,
            idOrCode: "VIS-CLS",
            request: new CreateReturnToDoctorQueueEntryRequest(
                ServicePointId: "sp-1",
                ConfirmPresent: true,
                DiagnosticResultsReady: true,
                Reason: "Đã có kết quả CLS hoàn tất"));
        Assert.Equal("READY", activatedReturn.CurrentStatus);

        // Regression: when QueueServicePoint Id = 15 (RoomId = 34) coexists with an uncovered room whose RoomId = 15 (sp-room-15),
        // filtering by "sp-15" or "15" MUST return ONLY sp-15 (never colliding with sp-room-15), while "sp-room-15" returns ONLY sp-room-15!
        db.HospitalRooms.AddRange(
            new HospitalRoom { Id = 15, HospitalId = 1, DepartmentId = 1, RoomCode = "BK-COLLIDE-15", Name = "Phòng Không SP 15", RoomType = "EXAMINATION", Capacity = 2, Status = "ACTIVE" },
            new HospitalRoom { Id = 34, HospitalId = 1, DepartmentId = 1, RoomCode = "P-SP15-R34", Name = "Phòng Của SP 15", RoomType = "EXAMINATION", Capacity = 2, Status = "ACTIVE" });
        db.QueueServicePoints.Add(
            new QueueServicePoint { Id = 15, HospitalId = 1, RoomId = 34, DoctorId = 1, PointType = "ROOM", Name = "SP 15 Phòng 34", IsActive = true });
        await db.SaveChangesAsync();

        var onlySp15 = await svc.GetExaminationQueueAsync(actorUserId: 5, new GetExaminationQueueRequest(ServicePointId: "sp-15"));
        Assert.Equal("sp-15", Assert.Single(onlySp15.ServicePoints).ServicePointId);

        var onlyNumeric15 = await svc.GetExaminationQueueAsync(actorUserId: 5, new GetExaminationQueueRequest(ServicePointId: "15"));
        Assert.Equal("sp-15", Assert.Single(onlyNumeric15.ServicePoints).ServicePointId);

        var onlySpRoom15 = await svc.GetExaminationQueueAsync(actorUserId: 5, new GetExaminationQueueRequest(ServicePointId: "sp-room-15"));
        Assert.Equal("sp-room-15", Assert.Single(onlySpRoom15.ServicePoints).ServicePointId);
    }

    [Fact]
    public async Task GetExaminationQueue_IsExaminationFeePaid_TrueForSettledExamCharge_FalseWhenNoCharge()
    {
        var opts = new DbContextOptionsBuilder<ExaminationQueueTestDbContext>()
            .UseInMemoryDatabase($"ExamFeePaid_{Guid.NewGuid():N}")
            .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
            .Options;

        using var db = new ExaminationQueueTestDbContext(opts, enableBillingAndDiagnosticSets: true);
        db.Hospitals.Add(new Hospital { Id = 1, HospitalCode = "H1", Name = "BV 1", IsActive = true });
        db.Departments.Add(new Department { Id = 2, HospitalId = 1, DepartmentCode = "GI", Name = "Tiêu hóa", IsActive = true });
        db.Specialties.Add(new Specialty { Id = 1, SpecialtyCode = "GI", Name = "Tiêu hóa", IsActive = true });
        db.Roles.Add(new Role { Id = 3, Code = "RECEPTION", Name = "Lễ tân" });
        db.Permissions.Add(new Permission { Id = 5, Code = "QUEUE_MANAGE" });
        db.RolePermissions.Add(new RolePermission { RoleId = 3, PermissionId = 5 });
        db.Users.Add(new User { Id = 5, Email = "rec@medflow.test", AccountStatus = AccountStatus.ACTIVE });
        db.UserRoles.Add(new UserRole { UserId = 5, RoleId = 3 });
        db.Staff.AddRange(
            new Staff { Id = 1, HospitalId = 1, DepartmentId = 2, StaffCode = "STF-1", FullName = "BS Đức", Status = "ACTIVE" },
            new Staff { Id = 3, UserId = 5, HospitalId = 1, DepartmentId = 2, StaffCode = "STF-3", FullName = "Lễ tân", Status = "ACTIVE" });
        db.Doctors.Add(new Doctor { Id = 1, StaffId = 1, HospitalId = 1, DoctorCode = "DOC-1", SpecialtyId = 1, IsActive = true });
        db.HospitalRooms.Add(new HospitalRoom { Id = 1, HospitalId = 1, DepartmentId = 2, RoomCode = "RM-001", Name = "Phòng 101", RoomType = "EXAMINATION", Capacity = 1, Status = "ACTIVE" });
        db.QueueServicePoints.Add(new QueueServicePoint { Id = 1, HospitalId = 1, RoomId = 1, DoctorId = 1, PointType = "DOCTOR", Name = "SP 1", IsActive = true });
        db.Services.Add(new Service { Id = 1, HospitalId = 1, DepartmentId = 2, SpecialtyId = 1, ServiceCode = "EX-01", Name = "Khám Tiêu hóa", ServiceType = "EXAMINATION", IsActive = true });
        db.Patients.AddRange(
            new Patient { Id = 1, PatientCode = "PAT-1", FullName = "BN Đã Đóng Phí", Status = "ACTIVE" },
            new Patient { Id = 2, PatientCode = "PAT-2", FullName = "BN Chưa Có Phí", Status = "ACTIVE" });

        var nowLocal = new DateTime(2026, 10, 22, 9, 0, 0);
        var queueDate = new DateOnly(2026, 10, 22);
        db.Visits.AddRange(
            new Visit { Id = 1, VisitCode = "VIS-FEE-PAID", PatientId = 1, AssignedDoctorId = 1, ExaminationRoomId = 1, CheckedInByStaffId = 3, Status = "WAITING", CheckedInAt = nowLocal.AddMinutes(-20) },
            new Visit { Id = 2, VisitCode = "VIS-NO-CHARGE", PatientId = 2, AssignedDoctorId = 1, ExaminationRoomId = 1, CheckedInByStaffId = 3, Status = "WAITING", CheckedInAt = nowLocal.AddMinutes(-10) });

        var examCharge = VisitCharge.CreateExamination(1, 1, 200_000m, nowLocal, waived: false);
        examCharge.Id = 101;
        db.VisitCharges.Add(examCharge);
        var payment = Payment.CreateForCharge(1, 101, 200_000m, nowLocal);
        payment.Id = 201;
        payment.PaymentCode = "MFFEE201";
        payment.Status = "PAID";
        payment.PaidAt = nowLocal;
        db.Payments.Add(payment);

        db.QueueEntries.AddRange(
            new QueueEntry { Id = 1, VisitId = 1, ServicePointId = 1, CurrentServicePointId = 1, QueueDate = queueDate, QueueNumber = 1, QueueType = "EXAMINATION", Status = "WAITING", PresenceStatus = "PRESENT", ArrivalClass = "WALK_IN", ManualPriority = "NORMAL", StateVersion = 1, ArrivedAt = nowLocal.AddMinutes(-20) },
            new QueueEntry { Id = 2, VisitId = 2, ServicePointId = 1, CurrentServicePointId = 1, QueueDate = queueDate, QueueNumber = 2, QueueType = "EXAMINATION", Status = "WAITING", PresenceStatus = "PRESENT", ArrivalClass = "WALK_IN", ManualPriority = "NORMAL", StateVersion = 1, ArrivedAt = nowLocal.AddMinutes(-10) });
        await db.SaveChangesAsync();

        var svc = new ExaminationQueueService(db, _timeProvider);
        var board = await svc.GetExaminationQueueAsync(actorUserId: 5);
        var entries = board.ServicePoints.SelectMany(sp => sp.Entries).ToList();

        var paidEntry = Assert.Single(entries, e => e.VisitCode == "VIS-FEE-PAID");
        Assert.True(paidEntry.IsExaminationFeePaid);
        var missingChargeEntry = Assert.Single(entries, e => e.VisitCode == "VIS-NO-CHARGE");
        Assert.False(missingChargeEntry.IsExaminationFeePaid);
    }

    [Fact]
    public async Task GetExaminationQueue_MultipleVisits_CallsJourneyAndUnpaidBatchOncePerRequest()
    {
        var stub = new CountingJourneyService();
        var svc = new ExaminationQueueService(_db, _timeProvider, journeyService: stub);

        var board = await svc.GetExaminationQueueAsync(actorUserId: 5);

        Assert.Equal(1, stub.JourneyBatchCalls);
        Assert.Equal(1, stub.UnpaidBatchCalls);
        Assert.True(stub.LastJourneyVisitCount > 1);
        Assert.True(stub.LastUnpaidVisitCount > 1);
        Assert.Contains(
            board.ServicePoints.SelectMany(sp => sp.Entries),
            e => e.CurrentStep == "IN_CONSULTATION" && e.UnpaidCount == 1);
    }

    private sealed class CountingJourneyService : IVisitJourneyService
    {
        public int JourneyBatchCalls { get; private set; }
        public int UnpaidBatchCalls { get; private set; }
        public int LastJourneyVisitCount { get; private set; }
        public int LastUnpaidVisitCount { get; private set; }

        public Task<IReadOnlyDictionary<long, VisitJourneyDto>> GetJourneysAsync(
            IReadOnlyCollection<Visit> visits,
            CancellationToken ct = default)
        {
            JourneyBatchCalls++;
            LastJourneyVisitCount = visits.Count;
            IReadOnlyDictionary<long, VisitJourneyDto> result = visits.ToDictionary(
                v => v.Id,
                v => new VisitJourneyDto(
                    VisitCode: v.VisitCode ?? string.Empty,
                    VisitStatus: v.Status ?? string.Empty,
                    CurrentStep: VisitJourneySteps.InConsultation,
                    StatusLabel: VisitJourneyLabels.StatusBannerLabel(VisitJourneySteps.InConsultation),
                    NextAction: null,
                    PendingDiagnostics: [],
                    PendingResults: [],
                    ReturnQueue: null));
            return Task.FromResult(result);
        }

        public Task<VisitJourneyDto?> GetJourneyAsync(Visit visit, CancellationToken ct = default)
            => Task.FromResult<VisitJourneyDto?>(null);

        public Task<VisitTimelineDto> GetTimelineAsync(Visit visit, CancellationToken ct = default)
            => Task.FromResult(new VisitTimelineDto(
                VisitId: visit.Id,
                VisitCode: visit.VisitCode ?? string.Empty,
                VisitStatus: visit.Status ?? string.Empty,
                CurrentStageCode: VisitTimelinePhases.FirstConsultation,
                GeneratedAt: DateTime.MinValue,
                Stages: []));

        public Task<IReadOnlyDictionary<long, VisitUnpaidSummaryDto>> GetUnpaidSummariesAsync(
            IReadOnlyCollection<long> visitIds,
            CancellationToken ct = default)
        {
            UnpaidBatchCalls++;
            LastUnpaidVisitCount = visitIds.Count;
            IReadOnlyDictionary<long, VisitUnpaidSummaryDto> result = visitIds.ToDictionary(
                id => id,
                _ => new VisitUnpaidSummaryDto(100_000m, 1));
            return Task.FromResult(result);
        }
    }
}
