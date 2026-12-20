using System.Net;
using System.Text.Json;
using MedFlow.Application.DTOs.Reception;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Services.Reception;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Enums;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.EntityFrameworkCore.Storage;

namespace MedFlow.UnitTests.Reception;

public sealed class CreateWalkInVisitServiceTests : IDisposable
{
    private sealed class FixedTimeProvider : TimeProvider
    {
        private DateTimeOffset _utcNow;

        public FixedTimeProvider(DateTimeOffset utcNow)
        {
            _utcNow = utcNow;
        }

        public void SetUtcNow(DateTimeOffset utcNow) => _utcNow = utcNow;

        public override DateTimeOffset GetUtcNow() => _utcNow;
    }

    private sealed class WalkInTestDbContext : DbContext, IApplicationDbContext
    {
        public WalkInTestDbContext(DbContextOptions<WalkInTestDbContext> options)
            : base(options)
        {
        }

        private static NotSupportedException NotUsed() =>
            new("Not needed for CreateWalkInVisitService unit tests.");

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
        public DbSet<ServicePrice> ServicePrices => Set<ServicePrice>();
        public DbSet<HospitalPolicy> HospitalPolicies => Set<HospitalPolicy>();
        public DbSet<Appointment> Appointments => Set<Appointment>();
        public DbSet<PatientFamilyLink> PatientFamilyLinks => throw NotUsed();
        public DbSet<Visit> Visits => Set<Visit>();
        public DbSet<VisitCharge> VisitCharges => Set<VisitCharge>();
        public DbSet<QueueEntry> QueueEntries => Set<QueueEntry>();
        public DbSet<Payment> Payments => Set<Payment>();
        public DbSet<QueueServicePoint> QueueServicePoints => Set<QueueServicePoint>();

        public Task<IDbContextTransaction> BeginTransactionAsync(CancellationToken ct = default)
            => Database.BeginTransactionAsync(ct);

        protected override void OnModelCreating(ModelBuilder modelBuilder)
        {
            modelBuilder.Ignore<AuthSession>();
            modelBuilder.Ignore<AuthVerificationChallenge>();
            modelBuilder.Ignore<DoctorServiceAuthorization>();
            modelBuilder.Ignore<PatientFamilyLink>();

            modelBuilder.Entity<User>().HasKey(u => u.Id);
            modelBuilder.Entity<Role>().HasKey(r => r.Id);
            modelBuilder.Entity<Permission>().HasKey(p => p.Id);
            modelBuilder.Entity<UserRole>().HasKey(ur => new { ur.UserId, ur.RoleId });
            modelBuilder.Entity<RolePermission>().HasKey(rp => new { rp.RoleId, rp.PermissionId });
            modelBuilder.Entity<Patient>().HasKey(p => p.Id);
            modelBuilder.Entity<Hospital>().HasKey(h => h.Id);
            modelBuilder.Entity<HospitalPolicy>().HasKey(p => p.Id);
            modelBuilder.Entity<Department>().HasKey(d => d.Id);
            modelBuilder.Entity<Specialty>().HasKey(s => s.Id);
            modelBuilder.Entity<Service>(b =>
            {
                b.HasKey(s => s.Id);
                b.HasOne(s => s.Department).WithMany(d => d.Services).HasForeignKey(s => s.DepartmentId);
                b.HasOne(s => s.Specialty).WithMany().HasForeignKey(s => s.SpecialtyId);
            });
            modelBuilder.Entity<ServicePrice>(b =>
            {
                b.HasKey(p => p.Id);
                b.HasOne(p => p.Service).WithMany(s => s.ServicePrices).HasForeignKey(p => p.ServiceId);
            });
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
            modelBuilder.Entity<VisitCharge>().HasKey(c => c.Id);
            modelBuilder.Entity<QueueEntry>().HasKey(q => q.Id);
            modelBuilder.Entity<Payment>().HasKey(p => p.Id);
            modelBuilder.Entity<QueueServicePoint>().HasKey(sp => sp.Id);
            modelBuilder.Entity<AuditLog>(b =>
            {
                b.HasKey(a => a.Id);
                b.Property(a => a.IpAddress).HasConversion(
                    v => v == null ? null : v.ToString(),
                    v => v == null ? null : IPAddress.Parse(v));
            });
        }
    }

    // 2026-10-27T02:15:00Z == 2026-10-27 09:15:00 Vietnam time (UTC+7)
    private readonly FixedTimeProvider _timeProvider = new(
        new DateTimeOffset(2026, 10, 27, 2, 15, 0, TimeSpan.Zero));
    private readonly WalkInTestDbContext _db;
    private readonly CreateWalkInVisitService _service;

    public CreateWalkInVisitServiceTests()
    {
        var options = new DbContextOptionsBuilder<WalkInTestDbContext>()
            .UseInMemoryDatabase($"CreateWalkInVisitTests_{Guid.NewGuid():N}")
            .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
            .Options;

        _db = new WalkInTestDbContext(options);
        _service = new CreateWalkInVisitService(_db, _timeProvider);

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
            new Permission { Id = 11, Code = "HOSPITAL_CONFIG" });

        _db.RolePermissions.AddRange(
            new RolePermission { RoleId = 3, PermissionId = 3 },
            new RolePermission { RoleId = 3, PermissionId = 4 },
            new RolePermission { RoleId = 6, PermissionId = 3 },
            new RolePermission { RoleId = 7, PermissionId = 11 });

        _db.Hospitals.AddRange(
            new Hospital
            {
                Id = 1,
                HospitalCode = "HOS-DEMO-01",
                Name = "Bệnh viện Đa khoa MedFlow Sài Gòn",
                IsActive = true,
            },
            new Hospital
            {
                Id = 2,
                HospitalCode = "HOS-DEMO-02",
                Name = "Bệnh viện MedFlow Cơ sở 2",
                IsActive = true,
            });

        _db.Departments.AddRange(
            new Department
            {
                Id = 2,
                HospitalId = 1,
                DepartmentCode = "GI",
                Name = "Khoa Tiêu hóa",
                IsActive = true,
            },
            new Department
            {
                Id = 3,
                HospitalId = 1,
                DepartmentCode = "CARD",
                Name = "Khoa Tim mạch",
                IsActive = true,
            },
            new Department
            {
                Id = 20,
                HospitalId = 2,
                DepartmentCode = "DEP-H2",
                Name = "Khoa Nội CS2",
                IsActive = true,
            });

        _db.Specialties.AddRange(
            new Specialty
            {
                Id = 1,
                SpecialtyCode = "SPC-GI",
                Name = "Tiêu hóa",
                IsActive = true,
            },
            new Specialty
            {
                Id = 2,
                SpecialtyCode = "SPC-CARD",
                Name = "Tim mạch",
                IsActive = true,
            });

        _db.Services.AddRange(
            new Service
            {
                Id = 1,
                HospitalId = 1,
                DepartmentId = 2,
                SpecialtyId = 1,
                ServiceCode = "EX-GI-01",
                Name = "Khám Tiêu hóa lần đầu",
                ServiceType = "EXAMINATION",
                IsActive = true,
            },
            new Service
            {
                Id = 2,
                HospitalId = 1,
                DepartmentId = 3,
                SpecialtyId = 2,
                ServiceCode = "EX-CARD-01",
                Name = "Khám Tim mạch lần đầu",
                ServiceType = "EXAMINATION",
                IsActive = true,
            },
            new Service
            {
                Id = 5,
                HospitalId = 1,
                DepartmentId = 2,
                SpecialtyId = 1,
                ServiceCode = "DG-GI-ENDO",
                Name = "Nội soi dạ dày chẩn đoán",
                ServiceType = "DIAGNOSTIC",
                IsActive = true,
            },
            new Service
            {
                Id = 20,
                HospitalId = 2,
                DepartmentId = 20,
                SpecialtyId = 1,
                ServiceCode = "EX-H2-01",
                Name = "Khám Nội CS2",
                ServiceType = "EXAMINATION",
                IsActive = true,
            });

        _db.ServicePrices.AddRange(
            new ServicePrice
            {
                Id = 1,
                ServiceId = 1,
                PriceAmount = 250_000m,
                EffectiveFrom = new DateTime(2026, 1, 1, 0, 0, 0),
                EffectiveTo = null,
            },
            new ServicePrice
            {
                Id = 2,
                ServiceId = 2,
                PriceAmount = 300_000m,
                EffectiveFrom = new DateTime(2026, 1, 1, 0, 0, 0),
                EffectiveTo = null,
            });

        _db.HospitalRooms.AddRange(
            new HospitalRoom
            {
                Id = 1,
                HospitalId = 1,
                DepartmentId = 2,
                RoomCode = "RM-001",
                Name = "Khám Tiêu hóa 101",
                RoomType = "EXAMINATION",
                Location = "Tầng 1 - Khu A",
                Capacity = 2,
                Status = "ACTIVE",
            },
            new HospitalRoom
            {
                Id = 3,
                HospitalId = 1,
                DepartmentId = 3,
                RoomCode = "RM-003",
                Name = "Khám Tim mạch 201",
                RoomType = "EXAMINATION",
                Location = "Tầng 1 - Khu B",
                Capacity = 2,
                Status = "ACTIVE",
            },
            new HospitalRoom
            {
                Id = 20,
                HospitalId = 2,
                DepartmentId = 20,
                RoomCode = "RM-201",
                Name = "Khám Nội 201",
                RoomType = "EXAMINATION",
                Location = "Tầng 2 - CS2",
                Capacity = 2,
                Status = "ACTIVE",
            });

        _db.Users.AddRange(
            new User
            {
                Id = 1,
                Email = "patient01@medflow.test",
                PasswordHash = "hash",
                AccountStatus = AccountStatus.ACTIVE,
            },
            new User
            {
                Id = 3,
                Email = "doctor01@medflow.test",
                PasswordHash = "hash",
                AccountStatus = AccountStatus.ACTIVE,
            },
            new User
            {
                Id = 5,
                Email = "reception01@medflow.test",
                PasswordHash = "hash",
                AccountStatus = AccountStatus.ACTIVE,
            },
            new User
            {
                Id = 11,
                Email = "hospital_admin01@medflow.test",
                PasswordHash = "hash",
                AccountStatus = AccountStatus.ACTIVE,
            },
            new User
            {
                Id = 13,
                Email = "system_admin01@medflow.test",
                PasswordHash = "hash",
                AccountStatus = AccountStatus.ACTIVE,
            },
            new User
            {
                Id = 25,
                Email = "reception_h2@medflow.test",
                PasswordHash = "hash",
                AccountStatus = AccountStatus.ACTIVE,
            });

        _db.UserRoles.AddRange(
            new UserRole { UserId = 1, RoleId = 1 },
            new UserRole { UserId = 3, RoleId = 2 },
            new UserRole { UserId = 5, RoleId = 3 },
            new UserRole { UserId = 11, RoleId = 6 },
            new UserRole { UserId = 13, RoleId = 7 },
            new UserRole { UserId = 25, RoleId = 3 });

        _db.Staff.AddRange(
            new Staff
            {
                Id = 1,
                UserId = 3,
                HospitalId = 1,
                DepartmentId = 2,
                StaffCode = "STF-DOC-01",
                FullName = "BS.CKI Nguyễn Văn Hùng",
                Status = "ACTIVE",
            },
            new Staff
            {
                Id = 3,
                UserId = 5,
                HospitalId = 1,
                DepartmentId = 2,
                StaffCode = "STF-REC-01",
                FullName = "Lê Thị Tiếp Đón",
                Status = "ACTIVE",
            },
            new Staff
            {
                Id = 6,
                UserId = 11,
                HospitalId = 1,
                DepartmentId = 2,
                StaffCode = "STF-ADM-01",
                FullName = "Quản Trị Bệnh Viện 1",
                Status = "ACTIVE",
            },
            new Staff
            {
                Id = 25,
                UserId = 25,
                HospitalId = 2,
                DepartmentId = 20,
                StaffCode = "STF-REC-H2",
                FullName = "Tiếp Đón CS2",
                Status = "ACTIVE",
            });

        _db.Doctors.Add(new Doctor
        {
            Id = 1,
            StaffId = 1,
            HospitalId = 1,
            SpecialtyId = 1,
            DoctorCode = "DOC-001",
            ProfessionalTitle = "BS.CKI",
            IsActive = true,
        });

        _db.QueueServicePoints.Add(new QueueServicePoint
        {
            Id = 1,
            HospitalId = 1,
            RoomId = 1,
            DoctorId = 1,
            ServiceId = 1,
            PointType = "DOCTOR",
            Name = "Hàng đợi Tiêu hóa 101",
            IsActive = true,
        });

        _db.Patients.AddRange(
            new Patient
            {
                Id = 1,
                UserId = 1,
                PatientCode = "BN-2024-0021",
                FullName = "Trần Minh Đức",
                DateOfBirth = new DateOnly(1985, 5, 10),
                Gender = "MALE",
                Phone = "0936888999",
                Status = "ACTIVE",
            },
            new Patient
            {
                Id = 2,
                PatientCode = "BN-2024-0022",
                FullName = "Nguyễn Thị Lan",
                DateOfBirth = new DateOnly(1945, 3, 20), // Age 81 (>= 75 ELDERLY)
                Gender = "FEMALE",
                Phone = "0912345678",
                Status = "ACTIVE",
            },
            new Patient
            {
                Id = 3,
                PatientCode = "BN-2024-0023",
                FullName = "Bé Nguyễn Gia Bảo",
                DateOfBirth = new DateOnly(2021, 6, 1), // Age 5 (< 6 CHILD_UNDER_6)
                Gender = "MALE",
                Phone = "0912345679",
                Status = "ACTIVE",
            },
            new Patient
            {
                Id = 4,
                PatientCode = "BN-2024-0024",
                FullName = "Trần Gia Hân",
                DateOfBirth = new DateOnly(2019, 6, 1), // Age 7 (no longer under 6)
                Gender = "FEMALE",
                Phone = "0912345680",
                Status = "ACTIVE",
            });

        _db.SaveChanges();
    }

    [Fact]
    public async Task CreateWalkInVisitAsync_ValidPayloadWithCodes_CreatesVisitQueuePaymentAndAuditLog()
    {
        var request = new CreateWalkInVisitRequest(
            PatientCode: "BN-2024-0021",
            DepartmentCode: "GI",
            ServiceCode: "EX-GI-01",
            ClinicalPriority: "STANDARD",
            ReasonForVisit: "Đau thượng vị sau ăn kèm ợ chua kéo dài 2 ngày.",
            Symptoms: ["Đau thượng vị", "Ợ hơi/ợ chua", "đau thượng vị"],
            PaymentMethod: "VIETQR",
            BloodPressure: "120/80",
            HeartRate: 78,
            Temperature: 36.8,
            IsIdentityVerified: true,
            IsInsuranceVerified: false,
            Notes: "Bệnh nhân đến trực tiếp tại quầy.");

        var result = await _service.CreateWalkInVisitAsync(
            actorUserId: 5,
            request: request,
            ipAddress: "192.168.1.25");

        Assert.True(result.VisitId > 0);
        Assert.Equal($"VIS-202610-{result.VisitId:D4}", result.VisitCode);
        Assert.Equal($"TKT-{result.VisitCode}", result.TicketCode);
        Assert.Equal("A001", result.TicketNo);
        Assert.Equal(1, result.QueueNumber);
        Assert.Equal("A001", result.QueueNumberFormatted);
        Assert.Equal("WAITING", result.QueueStatus);
        Assert.Equal("PRESENT", result.PresenceStatus);
        Assert.Equal("WALK_IN", result.ArrivalClass);
        Assert.Equal("NORMAL", result.ManualPriority);
        Assert.Equal("NORMAL", result.Priority);
        Assert.Equal("STANDARD", result.ClinicalPriority);
        Assert.Equal("CHECKED_IN", result.VisitStatus);
        Assert.Equal("WALK_IN", result.VisitType);
        Assert.Equal(1L, result.PatientId);
        Assert.Equal("BN-2024-0021", result.PatientCode);
        Assert.Equal("Trần Minh Đức", result.PatientName);
        Assert.Equal(2L, result.DepartmentId);
        Assert.Equal("Khoa Tiêu hóa", result.DepartmentName);
        Assert.Equal(1L, result.ServiceId);
        Assert.Equal("EX-GI-01", result.ServiceCode);
        Assert.Equal("Khám Tiêu hóa lần đầu", result.ServiceName);
        Assert.Equal(250_000m, result.ServicePrice);
        Assert.Equal("250.000 VNĐ", result.PriceFormatted);
        Assert.Equal("VIETQR", result.PaymentMethod);
        Assert.Equal("PENDING", result.PaymentStatus);
        Assert.Equal(2, result.Symptoms.Count); // Deduplicated case-insensitively
        Assert.Equal("09:15", result.ReceptionTime);

        var savedVisit = await _db.Visits.FirstOrDefaultAsync(v => v.Id == result.VisitId);
        Assert.NotNull(savedVisit);
        Assert.Null(savedVisit!.AppointmentId);
        Assert.Equal("CHECKED_IN", savedVisit.Status);

        var savedQueue = await _db.QueueEntries.FirstOrDefaultAsync(q => q.Id == result.QueueEntryId);
        Assert.NotNull(savedQueue);
        Assert.Equal(result.VisitId, savedQueue!.VisitId);
        Assert.Null(savedQueue.AppointmentId);
        Assert.Equal("EXAMINATION", savedQueue.QueueType);
        Assert.Equal("WAITING", savedQueue.Status);
        Assert.Equal("PRESENT", savedQueue.PresenceStatus);
        Assert.Equal("WALK_IN", savedQueue.ArrivalClass);

        var savedPayment = await _db.Payments.FirstOrDefaultAsync(p => p.VisitId == result.VisitId);
        Assert.NotNull(savedPayment);
        Assert.Equal(250_000m, savedPayment!.Amount);
        Assert.Equal("PENDING", savedPayment.Status);
        Assert.Equal("CHARGE", savedPayment.PaymentScope);

        var savedCharge = await _db.VisitCharges.SingleAsync(c => c.VisitId == result.VisitId);
        Assert.Equal(savedCharge.Id, savedPayment.VisitChargeId);
        Assert.Equal("EXAMINATION", savedCharge.ChargeType);
        Assert.Equal("REQUIRED", savedCharge.PaymentRequirement);
        Assert.Null(savedQueue.ServicePointId);
        Assert.Null(savedQueue.CurrentServicePointId);

        var savedAudit = await _db.AuditLogs.FirstOrDefaultAsync(
            a => a.Action == CreateWalkInVisitService.WalkInVisitCreatedAction &&
                 a.EntityId == result.VisitId.ToString());
        Assert.NotNull(savedAudit);
        Assert.Equal(5L, savedAudit!.ActorUserId);
        Assert.Equal(1L, savedAudit.HospitalId);
    }

    [Theory]
    [InlineData("AWAITING_RESULTS")]
    [InlineData("WAITING")]
    [InlineData("CHECKED_IN")]
    [InlineData("AWAITING_DIAGNOSTIC")]
    [InlineData("RETURN_CONSULTATION")]
    public async Task CreateWalkInVisitAsync_RoomFilledWithWaitingOrDiagnosticPendingVisits_StillAccepted(string occupantStatus)
    {
        // ADR 0080: room capacity only counts patients being called/in consultation.
        // A room (capacity 1) fully occupied by WAITING / CHECKED_IN / AWAITING_* / RETURN_CONSULTATION
        // visits must NOT block walk-in reception — the old rule jammed intake for days.
        var room = await _db.HospitalRooms.FirstAsync(r => r.Id == 1);
        room.Capacity = 1;

        _db.Visits.Add(new Visit
        {
            Id = 900,
            VisitCode = "VIS-202610-0900",
            PatientId = 2,
            ExaminationRoomId = 1,
            AssignedDoctorId = 1,
            Status = occupantStatus,
            CheckedInAt = new DateTime(2026, 10, 25, 8, 0, 0), // multi-day-old episode
        });
        if (occupantStatus == "AWAITING_RESULTS")
        {
            // ensure the AWAITING_RESULTS case is a genuinely stale multi-day episode
            _db.Visits.Local.Single(v => v.Id == 900).CheckedInAt = new DateTime(2026, 10, 20, 8, 0, 0);
        }
        await _db.SaveChangesAsync();

        var result = await _service.CreateWalkInVisitAsync(
            actorUserId: 5,
            request: new CreateWalkInVisitRequest(
                PatientId: "1",
                DepartmentId: "2",
                ServiceId: "1",
                DoctorCode: "DOC-001",
                RoomCode: "RM-001",
                ReasonForVisit: "Đau thượng vị, phòng chỉ có người chờ/kết quả cũ.",
                PaymentMethod: "CASHIER",
                IsIdentityVerified: true));

        Assert.Equal(1L, result.RoomId);
        Assert.Equal("WAITING", result.VisitStatus);
    }

    [Fact]
    public async Task CreateWalkInVisitAsync_RoomAtFullConsultationCapacity_StillAcceptedAtIntake()
    {
        // ADR 0080: even when the room is genuinely full of in-consultation patients,
        // intake is NOT blocked — the call-time gatekeeper (QueueStatusService/call-next)
        // is the single enforcement point for room capacity.
        var room = await _db.HospitalRooms.FirstAsync(r => r.Id == 1);
        room.Capacity = 1;

        _db.Visits.Add(new Visit
        {
            Id = 901,
            VisitCode = "VIS-202610-0901",
            PatientId = 2,
            ExaminationRoomId = 1,
            AssignedDoctorId = 1,
            Status = "IN_PROGRESS",
            CheckedInAt = new DateTime(2026, 10, 27, 8, 30, 0),
        });
        await _db.SaveChangesAsync();

        var result = await _service.CreateWalkInVisitAsync(
            actorUserId: 5,
            request: new CreateWalkInVisitRequest(
                PatientId: "1",
                DepartmentId: "2",
                ServiceId: "1",
                DoctorCode: "DOC-001",
                RoomCode: "RM-001",
                ReasonForVisit: "Tiếp nhận vãng lai khi phòng đang có ca khám.",
                PaymentMethod: "CASHIER",
                IsIdentityVerified: true));

        Assert.Equal(1L, result.RoomId);
    }

    [Fact]
    public async Task CreateWalkInVisitAsync_WithDoctorAndRoomAssigned_SetsVisitStatusWaiting()
    {
        var request = new CreateWalkInVisitRequest(
            PatientId: "2",
            DepartmentId: "2",
            ServiceId: "1",
            Priority: "ELDERLY",
            PriorityVerificationConfirmed: true,
            DoctorCode: "DOC-001",
            RoomCode: "RM-001",
            ReasonForVisit: "Khám tiêu hóa định kỳ cho người cao tuổi.",
            PaymentMethod: "CASHIER",
            IsIdentityVerified: true);

        var result = await _service.CreateWalkInVisitAsync(actorUserId: 5, request: request);

        Assert.Equal("WAITING", result.VisitStatus);
        Assert.Equal("ELDERLY", result.ManualPriority);
        Assert.Equal("ELDERLY", result.Priority);
        Assert.Equal("PRIORITY", result.ClinicalPriority);
        Assert.Equal(1L, result.DoctorId);
        Assert.Equal("DOC-001", result.DoctorCode);
        Assert.Equal(1L, result.RoomId);
        Assert.Equal("RM-001", result.RoomCode);
        Assert.Equal("CASHIER", result.PaymentMethod);
        Assert.Equal(0, await _db.Payments.CountAsync(p => p.VisitId == result.VisitId));
        var cashierCharge = await _db.VisitCharges.SingleAsync(c => c.VisitId == result.VisitId);
        Assert.Equal(250_000m, cashierCharge.UnitPrice);
        Assert.Equal("REQUIRED", cashierCharge.PaymentRequirement);
    }

    [Fact]
    public async Task CreateWalkInVisitAsync_OutsideWorkingHoursWithoutRoom_Throws409WithCodeAndNoRows()
    {
        // 2026-10-27T15:00:00Z == 22:00 Vietnam time, outside morning/afternoon/evening windows.
        _timeProvider.SetUtcNow(new DateTimeOffset(2026, 10, 27, 15, 0, 0, TimeSpan.Zero));

        var ex = await Assert.ThrowsAsync<ConflictException>(() =>
            _service.CreateWalkInVisitAsync(
                actorUserId: 5,
                request: new CreateWalkInVisitRequest(
                    PatientId: "1",
                    DepartmentId: "2",
                    ServiceId: "1",
                    IsIdentityVerified: true,
                    ReasonForVisit: "Bệnh nhân đến quầy ngoài giờ tiếp nhận.")));

        Assert.Equal(CreateWalkInVisitService.OutsideWorkingHoursMessage, ex.Message);
        Assert.Contains(CreateWalkInVisitService.OutsideWorkingHoursCode, ex.Message);
        Assert.Equal(0, await _db.Visits.CountAsync());
        Assert.Equal(0, await _db.QueueEntries.CountAsync());
    }

    [Fact]
    public async Task CreateWalkInVisitAsync_DiagnosticEveningOnCallWindow_IsStillClosedToWalkIn()
    {
        // 2026-10-27T11:00:00Z == 18:00 Vietnam time (EveningOnCall 17:00-21:00, diagnostic-only).
        _timeProvider.SetUtcNow(new DateTimeOffset(2026, 10, 27, 11, 0, 0, TimeSpan.Zero));

        var ex = await Assert.ThrowsAsync<ConflictException>(() =>
            _service.CreateWalkInVisitAsync(
                actorUserId: 5,
                request: new CreateWalkInVisitRequest(
                    PatientId: "1",
                    DepartmentId: "2",
                    ServiceId: "1",
                    IsIdentityVerified: true,
                    ReasonForVisit: "Bệnh nhân đến quầy trong ca trực tối.")));

        Assert.Equal(CreateWalkInVisitService.OutsideWorkingHoursMessage, ex.Message);
        Assert.Equal(0, await _db.Visits.CountAsync());
    }

    [Fact]
    public async Task CreateWalkInVisitAsync_OutsideWorkingHoursWithDoctorAndRoom_Throws409WithCode()
    {
        // 2026-10-27T15:00:00Z == 22:00 Vietnam time. Selecting a doctor/room does not authorize
        // after-hours reception; only appointment check-in remains available outside hours.
        _timeProvider.SetUtcNow(new DateTimeOffset(2026, 10, 27, 15, 0, 0, TimeSpan.Zero));

        var ex = await Assert.ThrowsAsync<ConflictException>(() =>
            _service.CreateWalkInVisitAsync(
                actorUserId: 5,
                request: new CreateWalkInVisitRequest(
                    PatientId: "1",
                    DepartmentId: "2",
                    ServiceId: "1",
                    DoctorCode: "DOC-001",
                    RoomCode: "RM-001",
                    IsIdentityVerified: true,
                    ReasonForVisit: "Bệnh nhân ngoài giờ đã chọn trước bác sĩ và buồng.")));

        Assert.Equal(CreateWalkInVisitService.OutsideWorkingHoursMessage, ex.Message);
        Assert.Equal(0, await _db.Visits.CountAsync());
        Assert.Equal(0, await _db.QueueEntries.CountAsync());
    }

    [Fact]
    public async Task GetWalkInVisitByIdOrCodeAsync_AfterCreation_ReconstructsFullDetails()
    {
        var created = await _service.CreateWalkInVisitAsync(
            actorUserId: 5,
            request: new CreateWalkInVisitRequest(
                PatientId: "1",
                DepartmentId: "2",
                ServiceId: "1",
                ReasonForVisit: "Đau vùng thượng vị kèm đầy hơi.",
                Symptoms: ["Đau thượng vị"],
                BloodPressure: "118/76",
                HeartRate: 72,
                Temperature: 36.5,
                PaymentMethod: "VIETQR",
                IsIdentityVerified: true));

        var loaded = await _service.GetWalkInVisitByIdOrCodeAsync(
            actorUserId: 5,
            visitIdOrCode: created.VisitCode);

        Assert.Equal(created.VisitId, loaded.VisitId);
        Assert.Equal(created.VisitCode, loaded.VisitCode);
        Assert.Equal(created.TicketNo, loaded.TicketNo);
        Assert.Equal("VIETQR", loaded.PaymentMethod);
        Assert.Equal("250.000 VNĐ", loaded.PriceFormatted);
        Assert.Equal("118/76", loaded.BloodPressure);
        Assert.Equal(72, loaded.HeartRate);
        Assert.Equal(36.5, loaded.Temperature);
        Assert.Single(loaded.Symptoms);
    }

    [Fact]
    public async Task GetWalkInCatalogAsync_ReturnsHospitalScopedDepartmentsServicesAndSymptoms()
    {
        var catalog = await _service.GetWalkInCatalogAsync(actorUserId: 5);

        Assert.Equal(1L, catalog.HospitalId);
        Assert.Equal(2, catalog.Departments.Count);
        Assert.Contains(catalog.Departments, d => d.Code == "GI" && d.Services.Any(s => s.Code == "EX-GI-01" && s.Price == 250_000m));
        // Diagnostic service DG-GI-ENDO must be excluded from walk-in examination catalog
        Assert.DoesNotContain(catalog.Departments.SelectMany(d => d.Services), s => s.Code == "DG-GI-ENDO");
        Assert.NotEmpty(catalog.SymptomOptions);
    }

    [Theory]
    [InlineData(0L, typeof(UnauthorizedAccessException))]
    [InlineData(1L, typeof(ForbiddenException))] // PATIENT
    [InlineData(3L, typeof(ForbiddenException))] // DOCTOR
    public async Task CreateWalkInVisitAsync_UnauthorizedActor_ThrowsExpectedException(
        long actorUserId,
        Type expectedExceptionType)
    {
        var request = new CreateWalkInVisitRequest(
            PatientId: "1",
            DepartmentId: "2",
            ServiceId: "1",
            IsIdentityVerified: true,
            ReasonForVisit: "Đau thượng vị kéo dài.");

        await Assert.ThrowsAsync(
            expectedExceptionType,
            () => _service.CreateWalkInVisitAsync(actorUserId, request));
    }

    [Fact]
    public async Task CreateWalkInVisitAsync_CrossHospitalDepartmentOrService_ThrowsForbiddenException()
    {
        var request = new CreateWalkInVisitRequest(
            PatientId: "1",
            DepartmentId: "20", // Hospital 2
            ServiceId: "20",
            IsIdentityVerified: true,
            ReasonForVisit: "Khám nội tổng quát.");

        await Assert.ThrowsAsync<ForbiddenException>(
            () => _service.CreateWalkInVisitAsync(actorUserId: 5, request: request));
    }

    [Theory]
    [InlineData("URGENT")]
    [InlineData("EMERGENCY")]
    [InlineData("INVALID_PRIORITY")]
    public async Task CreateWalkInVisitAsync_InvalidOutpatientPriority_ThrowsValidationException(string priority)
    {
        var request = new CreateWalkInVisitRequest(
            PatientId: "1",
            DepartmentId: "2",
            ServiceId: "1",
            Priority: priority,
            IsIdentityVerified: true,
            ReasonForVisit: "Đau thượng vị cấp.");

        await Assert.ThrowsAsync<ValidationException>(
            () => _service.CreateWalkInVisitAsync(actorUserId: 5, request: request));
    }

    [Fact]
    public async Task CreateWalkInVisitAsync_IneligibleElderlyOrPregnantPriority_ThrowsValidationException()
    {
        // Patient 1 is born in 1985 (41 years old < 75) and MALE
        await Assert.ThrowsAsync<ValidationException>(() =>
            _service.CreateWalkInVisitAsync(
                actorUserId: 5,
                request: new CreateWalkInVisitRequest(
                    PatientId: "1",
                    DepartmentId: "2",
                    ServiceId: "1",
                    Priority: "ELDERLY",
                    IsIdentityVerified: true,
                    ReasonForVisit: "Khám tiêu hóa.")));

        await Assert.ThrowsAsync<ValidationException>(() =>
            _service.CreateWalkInVisitAsync(
                actorUserId: 5,
                request: new CreateWalkInVisitRequest(
                    PatientId: "1",
                    DepartmentId: "2",
                    ServiceId: "1",
                    Priority: "PREGNANT",
                    IsIdentityVerified: true,
                    ReasonForVisit: "Khám tiêu hóa.")));
    }

    [Fact]
    public async Task CreateWalkInVisitAsync_PatientUnderSixWithoutChosenPriority_DerivesChildPriority()
    {
        var result = await _service.CreateWalkInVisitAsync(
            actorUserId: 5,
            request: new CreateWalkInVisitRequest(
                PatientId: "3",
                DepartmentId: "2",
                ServiceId: "1",
                IsIdentityVerified: true,
                ReasonForVisit: "Trẻ sốt cao và ho nhiều ngày."));

        Assert.Equal("CHILD_UNDER_6", result.Priority);
        Assert.Equal("NORMAL", result.ManualPriority);
        Assert.Equal("PRIORITY", result.ClinicalPriority);

        var savedQueue = await _db.QueueEntries.AsNoTracking().SingleAsync(q => q.Id == result.QueueEntryId);
        Assert.Equal("NORMAL", savedQueue.ManualPriority);
    }

    [Fact]
    public async Task CreateWalkInVisitAsync_ChildPriorityForPatientSixOrOlder_ThrowsValidationException()
    {
        await Assert.ThrowsAsync<ValidationException>(() =>
            _service.CreateWalkInVisitAsync(
                actorUserId: 5,
                request: new CreateWalkInVisitRequest(
                    PatientId: "4",
                    DepartmentId: "2",
                    ServiceId: "1",
                    Priority: "CHILD_UNDER_6",
                    PriorityVerificationConfirmed: true,
                    IsIdentityVerified: true,
                    ReasonForVisit: "Trẻ khám tiêu hóa định kỳ.")));
    }

    [Theory]
    [InlineData("DISABLED_SEVERE")]
    [InlineData("DISABLED_VERY_SEVERE")]
    [InlineData("MERITORIOUS")]
    public async Task CreateWalkInVisitAsync_DocumentVerifiedPriorityWithoutConfirmation_ThrowsValidationException(
        string priority)
    {
        await Assert.ThrowsAsync<ValidationException>(() =>
            _service.CreateWalkInVisitAsync(
                actorUserId: 5,
                request: new CreateWalkInVisitRequest(
                    PatientId: "1",
                    DepartmentId: "2",
                    ServiceId: "1",
                    Priority: priority,
                    IsIdentityVerified: true,
                    ReasonForVisit: "Khám tiêu hóa theo diện ưu tiên.")));
    }

    [Theory]
    [InlineData("CHILD_UNDER_6", "3")]
    [InlineData("DISABLED_SEVERE", "1")]
    [InlineData("DISABLED_VERY_SEVERE", "1")]
    [InlineData("MERITORIOUS", "1")]
    public async Task CreateWalkInVisitAsync_DocumentVerifiedPriorityWithConfirmation_AppliesElevatedPriority(
        string priority,
        string patientId)
    {
        var result = await _service.CreateWalkInVisitAsync(
            actorUserId: 5,
            request: new CreateWalkInVisitRequest(
                PatientId: patientId,
                DepartmentId: "2",
                ServiceId: "1",
                Priority: priority,
                PriorityVerificationConfirmed: true,
                IsIdentityVerified: true,
                ReasonForVisit: "Khám tiêu hóa theo diện ưu tiên đã xác minh giấy tờ."));

        Assert.Equal(priority, result.ManualPriority);
        Assert.Equal(priority, result.Priority);
        Assert.Equal("PRIORITY", result.ClinicalPriority);

        var savedQueue = await _db.QueueEntries.AsNoTracking().SingleAsync(q => q.Id == result.QueueEntryId);
        Assert.Equal(priority, savedQueue.ManualPriority);
    }

    [Fact]
    public async Task CreateWalkInVisitAsync_DiagnosticServiceOrDepartmentMismatch_ThrowsValidationException()
    {
        // Service 5 is DIAGNOSTIC
        await Assert.ThrowsAsync<ValidationException>(() =>
            _service.CreateWalkInVisitAsync(
                actorUserId: 5,
                request: new CreateWalkInVisitRequest(
                    PatientId: "1",
                    DepartmentId: "2",
                    ServiceId: "5",
                    IsIdentityVerified: true,
                    ReasonForVisit: "Nội soi dạ dày.")));

        // Service 2 belongs to Department 3 (CARD), not Department 2 (GI)
        await Assert.ThrowsAsync<ValidationException>(() =>
            _service.CreateWalkInVisitAsync(
                actorUserId: 5,
                request: new CreateWalkInVisitRequest(
                    PatientId: "1",
                    DepartmentId: "2",
                    ServiceId: "2",
                    IsIdentityVerified: true,
                    ReasonForVisit: "Khám tim mạch.")));
    }

    [Fact]
    public async Task CreateWalkInVisitAsync_DuplicateActiveSameDayVisit_ThrowsConflictException()
    {
        var request = new CreateWalkInVisitRequest(
            PatientId: "1",
            DepartmentId: "2",
            ServiceId: "1",
            IsIdentityVerified: true,
            ReasonForVisit: "Đau thượng vị sau ăn.");

        await _service.CreateWalkInVisitAsync(actorUserId: 5, request: request);

        await Assert.ThrowsAsync<ConflictException>(
            () => _service.CreateWalkInVisitAsync(actorUserId: 5, request: request));
    }

    [Fact]
    public async Task PatientWithNoShowToday_CanCreateWalkIn()
    {
        // TC15 (ADR 0079): a patient whose morning appointment was swept to NO_SHOW is
        // handled as a new walk-in — NO_SHOW is not an active blocker for either the
        // same-day visit scan or the same-day appointment scan.
        var slot = new ExaminationSlot
        {
            Id = 51,
            ServiceId = 1,
            DoctorId = 1,
            RoomId = 1,
            StartsAt = new DateTime(2026, 10, 27, 8, 0, 0),
            EndsAt = new DateTime(2026, 10, 27, 8, 30, 0),
            Capacity = 5,
            Status = "OPEN",
        };
        _db.ExaminationSlots.Add(slot);
        _db.Appointments.Add(new Appointment
        {
            Id = 51,
            AppointmentCode = "APT-202610-0051",
            PatientId = 1,
            SlotId = 51,
            Status = "NO_SHOW",
            ReasonForVisit = "Đặt lịch sáng nhưng vắng mặt",
        });
        await _db.SaveChangesAsync();

        var request = new CreateWalkInVisitRequest(
            PatientId: "1",
            DepartmentId: "2",
            ServiceId: "1",
            IsIdentityVerified: true,
            ReasonForVisit: "Bệnh nhân quay lại sau khi vắng mặt lịch hẹn sáng.");

        var result = await _service.CreateWalkInVisitAsync(actorUserId: 5, request: request);

        Assert.True(result.VisitId > 0);
        Assert.Equal("CHECKED_IN", result.VisitStatus);

        var savedVisit = await _db.Visits.FirstOrDefaultAsync(v => v.Id == result.VisitId);
        Assert.NotNull(savedVisit);
        Assert.Null(savedVisit!.AppointmentId);
    }

    [Fact]
    public async Task CreateWalkInVisitAsync_PatientHasActiveScheduledAppointmentToday_ThrowsConflictException()
    {
        var slot = new ExaminationSlot
        {
            Id = 50,
            ServiceId = 1,
            DoctorId = 1,
            RoomId = 1,
            StartsAt = new DateTime(2026, 10, 27, 10, 0, 0),
            EndsAt = new DateTime(2026, 10, 27, 10, 30, 0),
            Capacity = 5,
            Status = "OPEN",
        };
        _db.ExaminationSlots.Add(slot);
        _db.Appointments.Add(new Appointment
        {
            Id = 50,
            AppointmentCode = "APT-202610-0050",
            PatientId = 1,
            SlotId = 50,
            Status = "BOOKED",
            ReasonForVisit = "Đã đặt lịch hẹn trước",
        });
        await _db.SaveChangesAsync();

        var request = new CreateWalkInVisitRequest(
            PatientId: "1",
            DepartmentId: "2",
            ServiceId: "1",
            IsIdentityVerified: true,
            ReasonForVisit: "Bệnh nhân đến quầy xin khám vãng lai.");

        await Assert.ThrowsAsync<ConflictException>(
            () => _service.CreateWalkInVisitAsync(actorUserId: 5, request: request));
    }

    [Fact]
    public async Task CreateWalkInVisitAsync_MissingExpiredOrFutureServicePrice_Throws409ConflictWithoutPartialRows()
    {
        _db.Services.AddRange(
            new Service
            {
                Id = 31,
                HospitalId = 1,
                DepartmentId = 2,
                SpecialtyId = 1,
                ServiceCode = "EX-GI-UNPRICED",
                Name = "Khám Tiêu hóa chưa cấu hình giá",
                ServiceType = "EXAMINATION",
                IsActive = true,
            },
            new Service
            {
                Id = 32,
                HospitalId = 1,
                DepartmentId = 2,
                SpecialtyId = 1,
                ServiceCode = "EX-GI-EXPIRED",
                Name = "Khám Tiêu hóa hết hạn giá",
                ServiceType = "EXAMINATION",
                IsActive = true,
            },
            new Service
            {
                Id = 33,
                HospitalId = 1,
                DepartmentId = 2,
                SpecialtyId = 1,
                ServiceCode = "EX-GI-FUTURE",
                Name = "Khám Tiêu hóa chưa tới ngày hiệu lực",
                ServiceType = "EXAMINATION",
                IsActive = true,
            });

        _db.ServicePrices.AddRange(
            new ServicePrice
            {
                Id = 32,
                ServiceId = 32,
                PriceAmount = 180_000m,
                EffectiveFrom = new DateTime(2025, 1, 1),
                EffectiveTo = new DateTime(2026, 10, 26, 23, 59, 59),
            },
            new ServicePrice
            {
                Id = 33,
                ServiceId = 33,
                PriceAmount = 190_000m,
                EffectiveFrom = new DateTime(2026, 10, 28, 0, 0, 0),
                EffectiveTo = null,
            });
        await _db.SaveChangesAsync();

        foreach (var code in new[] { "EX-GI-UNPRICED", "EX-GI-EXPIRED", "EX-GI-FUTURE" })
        {
            var ex = await Assert.ThrowsAsync<ConflictException>(() =>
                _service.CreateWalkInVisitAsync(
                    actorUserId: 5,
                    request: new CreateWalkInVisitRequest(
                        PatientId: "1",
                        DepartmentId: "2",
                        ServiceCode: code,
                        IsIdentityVerified: true,
                        ReasonForVisit: "Khám tiêu hóa kiểm tra bảng giá.")));

            Assert.Equal(CreateWalkInVisitService.UnpricedWalkInServiceMessage, ex.Message);
        }

        Assert.Equal(0, await _db.Visits.CountAsync());
        Assert.Equal(0, await _db.QueueEntries.CountAsync());
        Assert.Equal(0, await _db.Payments.CountAsync());

        var catalog = await _service.GetWalkInCatalogAsync(actorUserId: 5);
        var giServices = catalog.Departments.Single(d => d.Code == "GI").Services;
        var unpricedItem = giServices.Single(s => s.Code == "EX-GI-UNPRICED");
        Assert.Null(unpricedItem.Price);
        Assert.False(unpricedItem.HasEffectivePrice);
        Assert.Equal("Chưa cập nhật", unpricedItem.PriceFormatted);
    }

    [Fact]
    public async Task CreateWalkInVisitAsync_ZeroConfiguredServicePrice_AllowsRegistrationWithoutPendingPayment()
    {
        _db.Services.Add(new Service
        {
            Id = 34,
            HospitalId = 1,
            DepartmentId = 2,
            SpecialtyId = 1,
            ServiceCode = "EX-GI-FREE",
            Name = "Khám tầm soát miễn phí",
            ServiceType = "EXAMINATION",
            IsActive = true,
        });
        _db.ServicePrices.Add(new ServicePrice
        {
            Id = 34,
            ServiceId = 34,
            PriceAmount = 0m,
            EffectiveFrom = new DateTime(2026, 10, 1),
            EffectiveTo = null,
        });
        await _db.SaveChangesAsync();

        var result = await _service.CreateWalkInVisitAsync(
            actorUserId: 5,
            request: new CreateWalkInVisitRequest(
                PatientId: "1",
                DepartmentId: "2",
                ServiceCode: "EX-GI-FREE",
                IsIdentityVerified: true,
                ReasonForVisit: "Khám tầm soát chương trình cộng đồng."));

        Assert.Equal(0m, result.ServicePrice);
        Assert.Equal("0 VNĐ", result.PriceFormatted);
        Assert.Equal("WAIVED", result.PaymentStatus);
        Assert.Equal(1, await _db.Visits.CountAsync());
        Assert.Equal(0, await _db.Payments.CountAsync(p => p.VisitId == result.VisitId));
    }

    [Fact]
    public async Task GetWalkInVisitByIdOrCodeAsync_HistoricalVisitWithoutPrice_ReturnsUnpricedWithoutThrowing()
    {
        _db.Services.Add(new Service
        {
            Id = 35,
            HospitalId = 1,
            DepartmentId = 2,
            SpecialtyId = 1,
            ServiceCode = "EX-HIST-UNPRICED",
            Name = "Khám lịch sử chưa gán giá",
            ServiceType = "EXAMINATION",
            IsActive = true,
        });
        _db.Visits.Add(new Visit
        {
            Id = 900,
            VisitCode = "VIS-202609-0900",
            PatientId = 1,
            CheckedInByStaffId = 3,
            ReasonForVisit = "Lượt khám lịch sử",
            Status = "CHECKED_IN",
            CheckedInAt = new DateTime(2026, 9, 15, 8, 30, 0),
        });
        _db.AuditLogs.Add(new AuditLog
        {
            ActorUserId = 5,
            HospitalId = 1,
            Action = CreateWalkInVisitService.WalkInVisitCreatedAction,
            EntityType = "VISIT",
            EntityId = "900",
            Reason = "Lượt khám lịch sử",
            ChangeData = JsonSerializer.Serialize(new
            {
                departmentId = 2L,
                serviceId = 35L,
            }),
            OccurredAt = new DateTime(2026, 9, 15, 1, 30, 0, DateTimeKind.Utc),
        });
        await _db.SaveChangesAsync();

        var loaded = await _service.GetWalkInVisitByIdOrCodeAsync(actorUserId: 5, visitIdOrCode: "VIS-202609-0900");

        Assert.Null(loaded.ServicePrice);
        Assert.Equal("Chưa cập nhật", loaded.PriceFormatted);
        Assert.Equal("UNPRICED", loaded.PaymentStatus);
        Assert.False(loaded.IsIdentityVerified);
    }

    [Fact]
    public async Task CreateWalkInVisitAsync_OmittedIdentityVerified_ThrowsValidationException()
    {
        var request = new CreateWalkInVisitRequest(
            PatientId: "1",
            DepartmentId: "2",
            ServiceId: "1",
            ReasonForVisit: "Đau thượng vị sau ăn.");

        await Assert.ThrowsAsync<ValidationException>(() =>
            _service.CreateWalkInVisitAsync(actorUserId: 5, request: request));
    }

    [Fact]
    public async Task WalkInService_ClearedRolePermissionsOrMissingStaffHospitalId_FailsClosed()
    {
        var receptionStaff = await _db.Staff.SingleAsync(s => s.UserId == 5);
        receptionStaff.HospitalId = null;
        await _db.SaveChangesAsync();

        await Assert.ThrowsAsync<ForbiddenException>(() =>
            _service.GetWalkInCatalogAsync(actorUserId: 5));

        receptionStaff.HospitalId = 1;

        var sysAdminStaff = await _db.Staff.FirstOrDefaultAsync(s => s.UserId == 13);
        if (sysAdminStaff is not null)
        {
            sysAdminStaff.HospitalId = null;
        }
        await _db.SaveChangesAsync();

        await Assert.ThrowsAsync<ValidationException>(() =>
            _service.GetWalkInCatalogAsync(actorUserId: 13));

        _db.RolePermissions.RemoveRange(_db.RolePermissions);
        await _db.SaveChangesAsync();

        foreach (var actorId in new[] { 5L, 11L, 13L })
        {
            await Assert.ThrowsAsync<ForbiddenException>(() =>
                _service.GetWalkInCatalogAsync(actorUserId: actorId));
        }
    }

    [Fact]
    public async Task CreateWalkInVisitAsync_NoPriorCompletedVisit_DefaultsToFirstVisit()
    {
        var result = await _service.CreateWalkInVisitAsync(
            actorUserId: 5,
            request: new CreateWalkInVisitRequest(
                PatientId: "1",
                DepartmentId: "2",
                ServiceId: "1",
                IsIdentityVerified: true,
                ReasonForVisit: "Khám tiêu hóa lần đầu."));

        Assert.Equal("FIRST_VISIT", result.VisitPurpose);
        Assert.Null(result.FollowUpOfVisitId);

        var saved = await _db.Visits.SingleAsync(v => v.Id == result.VisitId);
        Assert.Equal("FIRST_VISIT", saved.VisitPurpose);
        Assert.Null(saved.FollowUpOfVisitId);
    }

    [Fact]
    public async Task CreateWalkInVisitAsync_PriorCompletedVisit_ClassifiesFollowUpAndLinksLatestVisit()
    {
        _db.Visits.AddRange(
            new Visit
            {
                Id = 801,
                VisitCode = "VIS-202601-0801",
                PatientId = 1,
                ReasonForVisit = "Khám cũ",
                Status = "COMPLETED",
                CheckedInAt = new DateTime(2026, 1, 5, 8, 0, 0),
                CompletedAt = new DateTime(2026, 1, 5, 9, 0, 0),
            },
            new Visit
            {
                Id = 802,
                VisitCode = "VIS-202602-0802",
                PatientId = 1,
                ReasonForVisit = "Khám cũ hơn",
                Status = "COMPLETED",
                CheckedInAt = new DateTime(2026, 2, 5, 8, 0, 0),
                CompletedAt = new DateTime(2026, 2, 5, 9, 0, 0),
            });
        await _db.SaveChangesAsync();

        var result = await _service.CreateWalkInVisitAsync(
            actorUserId: 5,
            request: new CreateWalkInVisitRequest(
                PatientId: "1",
                DepartmentId: "2",
                ServiceId: "1",
                IsIdentityVerified: true,
                ReasonForVisit: "Tái khám tiêu hóa."));

        Assert.Equal("FOLLOW_UP", result.VisitPurpose);
        Assert.Equal(802, result.FollowUpOfVisitId);

        var saved = await _db.Visits.SingleAsync(v => v.Id == result.VisitId);
        Assert.Equal("FOLLOW_UP", saved.VisitPurpose);
        Assert.Equal(802, saved.FollowUpOfVisitId);
    }

    [Fact]
    public async Task CreateWalkInVisitAsync_ExplicitHealthCheckup_OverridesPriorVisitClassification()
    {
        _db.Visits.Add(new Visit
        {
            Id = 803,
            VisitCode = "VIS-202603-0803",
            PatientId = 1,
            Status = "COMPLETED",
            CheckedInAt = new DateTime(2026, 3, 5, 8, 0, 0),
            CompletedAt = new DateTime(2026, 3, 5, 9, 0, 0),
        });
        await _db.SaveChangesAsync();

        var result = await _service.CreateWalkInVisitAsync(
            actorUserId: 5,
            request: new CreateWalkInVisitRequest(
                PatientId: "1",
                DepartmentId: "2",
                ServiceId: "1",
                IsIdentityVerified: true,
                ReasonForVisit: "Khám sức khỏe định kỳ.",
                VisitPurpose: "health_checkup"));

        Assert.Equal("HEALTH_CHECKUP", result.VisitPurpose);
        Assert.Null(result.FollowUpOfVisitId);
    }

    [Fact]
    public async Task CreateWalkInVisitAsync_InvalidVisitPurpose_ThrowsValidationExceptionWithoutVisit()
    {
        await Assert.ThrowsAsync<ValidationException>(() =>
            _service.CreateWalkInVisitAsync(
                actorUserId: 5,
                request: new CreateWalkInVisitRequest(
                    PatientId: "1",
                    DepartmentId: "2",
                    ServiceId: "1",
                    IsIdentityVerified: true,
                    ReasonForVisit: "Khám bệnh.",
                    VisitPurpose: "EMERGENCY")));

        Assert.Equal(0, await _db.Visits.CountAsync());
    }
}
