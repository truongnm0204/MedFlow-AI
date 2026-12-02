using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Services.Reception;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Enums;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;

namespace MedFlow.UnitTests.Reception;

public sealed class ReceptionAppointmentDetailServiceTests : IDisposable
{
    private sealed class FixedTimeProvider : TimeProvider
    {
        private readonly DateTimeOffset _utcNow;

        public FixedTimeProvider(DateTimeOffset utcNow) => _utcNow = utcNow;

        public override DateTimeOffset GetUtcNow() => _utcNow;
    }

    private sealed class AppointmentDetailTestDbContext : DbContext, IApplicationDbContext
    {
        public AppointmentDetailTestDbContext(DbContextOptions<AppointmentDetailTestDbContext> options)
            : base(options)
        {
        }

        private static NotSupportedException NotUsed() =>
            new("Not needed for ReceptionAppointmentDetailService unit tests.");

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
        public DbSet<ServicePrice> ServicePrices => throw NotUsed();
        public DbSet<HospitalPolicy> HospitalPolicies => Set<HospitalPolicy>();
        public DbSet<Appointment> Appointments => Set<Appointment>();
        public DbSet<PatientFamilyLink> PatientFamilyLinks => throw NotUsed();
        public DbSet<Visit> Visits => throw NotUsed();
        public DbSet<QueueEntry> QueueEntries => throw NotUsed();
        public DbSet<Payment> Payments => throw NotUsed();

        public Task<IDbContextTransaction> BeginTransactionAsync(CancellationToken ct = default)
            => Database.BeginTransactionAsync(ct);

        protected override void OnModelCreating(ModelBuilder modelBuilder)
        {
            modelBuilder.Ignore<DoctorServiceAuthorization>();
            modelBuilder.Ignore<AuthSession>();
            modelBuilder.Ignore<AuthVerificationChallenge>();
            modelBuilder.Ignore<ServicePrice>();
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
            modelBuilder.Entity<HospitalPolicy>().HasKey(p => p.Id);
            modelBuilder.Entity<Department>().HasKey(d => d.Id);
            modelBuilder.Entity<Specialty>().HasKey(s => s.Id);
            modelBuilder.Entity<Patient>().HasKey(p => p.Id);
            modelBuilder.Entity<AuditLog>().HasKey(a => a.Id);
            modelBuilder.Entity<AuditLog>().Ignore(a => a.IpAddress);

            modelBuilder.Entity<Staff>(b =>
            {
                b.HasKey(s => s.Id);
                b.HasOne(s => s.Department).WithMany().HasForeignKey(s => s.DepartmentId);
            });

            modelBuilder.Entity<Doctor>(b =>
            {
                b.HasKey(d => d.Id);
                b.HasOne(d => d.Staff).WithOne(s => s.Doctor).HasForeignKey<Doctor>(d => d.StaffId);
                b.HasOne(d => d.Specialty).WithMany().HasForeignKey(d => d.SpecialtyId);
            });

            modelBuilder.Entity<HospitalRoom>(b =>
            {
                b.HasKey(r => r.Id);
                b.HasOne(r => r.Department).WithMany(d => d.HospitalRooms).HasForeignKey(r => r.DepartmentId);
            });

            modelBuilder.Entity<Service>(b =>
            {
                b.HasKey(s => s.Id);
                b.HasOne(s => s.Department).WithMany(d => d.Services).HasForeignKey(s => s.DepartmentId);
                b.HasOne(s => s.Specialty).WithMany(sp => sp.Services).HasForeignKey(s => s.SpecialtyId);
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
                b.HasOne(a => a.Slot).WithMany(s => s.Appointments).HasForeignKey(a => a.SlotId);
                b.HasOne(a => a.Patient).WithMany().HasForeignKey(a => a.PatientId);
            });
        }
    }

    private static readonly DateTimeOffset FixedUtcNow =
        new(2026, 12, 1, 2, 0, 0, TimeSpan.Zero);

    private readonly AppointmentDetailTestDbContext _db;
    private readonly ReceptionAppointmentDetailService _service;

    public ReceptionAppointmentDetailServiceTests()
    {
        var options = new DbContextOptionsBuilder<AppointmentDetailTestDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .Options;

        _db = new AppointmentDetailTestDbContext(options);
        _db.Database.EnsureCreated();

        Seed();
        _service = new ReceptionAppointmentDetailService(_db, new FixedTimeProvider(FixedUtcNow));
    }

    public void Dispose() => _db.Dispose();

    private void Seed()
    {
        _db.Hospitals.AddRange(
            new Hospital { Id = 1, Name = "Bệnh viện MedFlow", IsActive = true },
            new Hospital { Id = 2, Name = "Cơ sở khác", IsActive = true });

        _db.HospitalPolicies.Add(new HospitalPolicy
        {
            Id = 1,
            HospitalId = 1,
            PolicyType = "QUEUE",
            PolicyKey = "grace_minutes",
            PolicyValue = """{"minutes":12}""",
            PolicyVersion = 1,
        });

        _db.Users.Add(new User
        {
            Id = 5,
            Email = "reception01@medflow.test",
            AccountStatus = AccountStatus.ACTIVE,
        });
        _db.Roles.AddRange(
            new Role { Id = 2, Code = "DOCTOR", Name = "Bác sĩ" },
            new Role { Id = 3, Code = "RECEPTION", Name = "Lễ tân" });
        _db.Permissions.Add(new Permission { Id = 3, Code = "PATIENT_CHECKIN" });
        _db.UserRoles.Add(new UserRole { UserId = 5, RoleId = 3 });
        _db.RolePermissions.Add(new RolePermission { RoleId = 3, PermissionId = 3 });

        _db.Staff.Add(new Staff
        {
            Id = 3,
            UserId = 5,
            HospitalId = 1,
            DepartmentId = 10,
            StaffCode = "STAFF-0003",
            FullName = "Lễ tân Lê Lan",
            Status = "ACTIVE",
        });

        _db.Departments.AddRange(
            new Department { Id = 10, HospitalId = 1, Name = "Khoa Nội Tổng Quát" },
            new Department { Id = 20, HospitalId = 2, Name = "Khoa Ngoại" });
        _db.Specialties.Add(new Specialty { Id = 30, Name = "Nội tiêu hóa" });

        _db.Staff.Add(new Staff
        {
            Id = 50,
            UserId = 3,
            HospitalId = 1,
            DepartmentId = 10,
            StaffCode = "DOC-0001",
            FullName = "BS. Trần Văn Hùng",
            Status = "ACTIVE",
        });
        _db.Doctors.Add(new Doctor
        {
            Id = 1,
            StaffId = 50,
            HospitalId = 1,
            SpecialtyId = 30,
            DoctorCode = "BS-0001",
            IsActive = true,
        });

        _db.Services.AddRange(
            new Service
            {
                Id = 1,
                HospitalId = 1,
                DepartmentId = 10,
                SpecialtyId = 30,
                ServiceCode = "DV-NOI-01",
                Name = "Khám Nội Tổng Quát",
                ServiceType = "EXAMINATION",
                IsActive = true,
            },
            new Service
            {
                Id = 2,
                HospitalId = 2,
                DepartmentId = 20,
                ServiceCode = "DV-NGOAI-01",
                Name = "Khám Ngoại",
                ServiceType = "EXAMINATION",
                IsActive = true,
            });

        _db.HospitalRooms.Add(new HospitalRoom
        {
            Id = 1,
            HospitalId = 1,
            DepartmentId = 10,
            RoomCode = "P101",
            Name = "Phòng 101",
            RoomType = "EXAMINATION",
            Status = "ACTIVE",
        });

        _db.ExaminationSlots.AddRange(
            new ExaminationSlot
            {
                Id = 1,
                ServiceId = 1,
                DoctorId = 1,
                RoomId = 1,
                StartsAt = new DateTime(2026, 12, 1, 9, 0, 0),
                EndsAt = new DateTime(2026, 12, 1, 9, 30, 0),
                Capacity = 5,
                Status = "OPEN",
            },
            new ExaminationSlot
            {
                Id = 2,
                ServiceId = 2,
                StartsAt = new DateTime(2026, 12, 1, 10, 0, 0),
                EndsAt = new DateTime(2026, 12, 1, 10, 30, 0),
                Capacity = 5,
                Status = "OPEN",
            });

        _db.Patients.AddRange(
            new Patient
            {
                Id = 100,
                PatientCode = "PAT-0100",
                FullName = "Nguyễn Văn An",
                Gender = "MALE",
                DateOfBirth = new DateOnly(1988, 5, 14),
                Phone = "0901234567",
                Email = "patient100@medflow.test",
                Address = "123 Nguyễn Trãi, Quận 1",
                IdentificationHash = "hash-verified",
                IdentificationLast4 = "2345",
                Status = "ACTIVE",
            },
            new Patient
            {
                Id = 101,
                PatientCode = "PAT-0101",
                FullName = "Trần Thị Bình",
                Gender = "NỮ",
                DateOfBirth = new DateOnly(1992, 8, 20),
                Phone = "0907654321",
                Status = "ACTIVE",
            });

        _db.Appointments.AddRange(
            new Appointment
            {
                Id = 500,
                AppointmentCode = "APT-202612-0001",
                PatientId = 100,
                SlotId = 1,
                ReasonForVisit = "  Đau thượng vị kéo dài  ",
                Status = "BOOKED",
                BookingChannel = "ONLINE",
            },
            new Appointment
            {
                Id = 501,
                AppointmentCode = "APT-OTHER-HOSP",
                PatientId = 101,
                SlotId = 2,
                Status = "BOOKED",
                BookingChannel = "ONLINE",
            },
            new Appointment
            {
                Id = 502,
                AppointmentCode = "APT-UNVERIFIED",
                PatientId = 101,
                SlotId = 1,
                Status = "CONFIRMED",
                BookingChannel = "COUNTER",
            });

        _db.SaveChanges();
    }

    [Fact]
    public async Task GetAppointmentDetail_ByCode_MapsCheckInFieldsAndReturnsLast4Identity()
    {
        var result = await _service.GetAppointmentDetailAsync(5, "  apt-202612-0001 ", "127.0.0.1");

        Assert.Equal(500, result.AppointmentId);
        Assert.Equal("APT-202612-0001", result.AppointmentCode);
        Assert.Equal("PAT-0100", result.PatientCode);
        Assert.Equal("Nguyễn Văn An", result.PatientName);
        Assert.Equal("MALE", result.Gender);
        Assert.Equal(1988, result.BirthYear);
        Assert.Equal(new DateOnly(1988, 5, 14), result.DateOfBirth);
        Assert.Equal("********2345", result.IdentityCard);
        Assert.Equal("0901234567", result.PhoneNumber);
        Assert.Equal("BS. Trần Văn Hùng", result.DoctorName);
        Assert.Equal("Khoa Nội Tổng Quát", result.Department);
        Assert.Equal("Phòng 101", result.RoomName);
        Assert.Equal(new DateTime(2026, 12, 1, 9, 0, 0), result.ScheduledAt);
        Assert.Equal(new DateTime(2026, 12, 1, 9, 12, 0), result.LateAfter);
        Assert.Equal(new DateTime(2026, 12, 1, 9, 30, 0), result.SlotEndsAt);
        // Không có policy → mặc định 120 phút: 09:00 - 120 = 07:00.
        Assert.Equal(new DateTime(2026, 12, 1, 7, 0, 0), result.CheckInOpensAt);
        Assert.Equal(new DateOnly(2026, 12, 1), result.AppointmentDate);
        Assert.Equal("09:00 - 09:30", result.TimeRange);
        Assert.Equal("Đau thượng vị kéo dài", result.Reason);
        Assert.Equal("BOOKED", result.Status);

        // Không lộ PII ngoài check-in: DTO không có email/địa chỉ/hash.
        Assert.DoesNotContain("hash-verified", result.ToString(), StringComparison.Ordinal);
        Assert.DoesNotContain("patient100@medflow.test", result.ToString(), StringComparison.Ordinal);
    }

    [Fact]
    public async Task GetAppointmentDetail_RescheduleRequiredFlag_ReflectsReceptionNoteMarker()
    {
        var appointment = await _db.Appointments.SingleAsync(a => a.Id == 500);
        appointment.ReceptionNote =
            "[reschedule_required] Khung giờ SLT-001 đã đóng — cần liên hệ bệnh nhân dời lịch.";
        await _db.SaveChangesAsync();

        var flagged = await _service.GetAppointmentDetailAsync(5, "500");
        Assert.True(flagged.RescheduleRequired);

        var unflagged = await _service.GetAppointmentDetailAsync(5, "502");
        Assert.False(unflagged.RescheduleRequired);
    }

    [Fact]
    public async Task GetAppointmentDetail_ByNumericId_ResolvesSameAppointment()
    {
        var result = await _service.GetAppointmentDetailAsync(5, "500");

        Assert.Equal(500, result.AppointmentId);
        Assert.Equal("APT-202612-0001", result.AppointmentCode);
    }

    [Fact]
    public async Task GetAppointmentDetail_ChangedPolicyGrace_ChangesLateAfter()
    {
        var before = await _service.GetAppointmentDetailAsync(5, "500");
        Assert.Equal(new DateTime(2026, 12, 1, 9, 12, 0), before.LateAfter);

        var policy = await _db.HospitalPolicies.SingleAsync(p =>
            p.HospitalId == 1 && p.PolicyKey == "grace_minutes");
        policy.PolicyValue = """{"minutes":25}""";
        policy.PolicyVersion = 2;
        await _db.SaveChangesAsync();

        var after = await _service.GetAppointmentDetailAsync(5, "500");
        Assert.Equal(new DateTime(2026, 12, 1, 9, 25, 0), after.LateAfter);

        // Slot không đổi nên SlotEndsAt giữ nguyên; chỉ grace từ policy thay đổi LateAfter.
        Assert.Equal(before.SlotEndsAt, after.SlotEndsAt);
        Assert.NotEqual(before.LateAfter, after.LateAfter);
    }

    [Fact]
    public async Task GetAppointmentDetail_ChangedCheckinEarlyPolicy_ChangesCheckInOpensAt()
    {
        var before = await _service.GetAppointmentDetailAsync(5, "500");
        Assert.Equal(new DateTime(2026, 12, 1, 7, 0, 0), before.CheckInOpensAt);

        _db.HospitalPolicies.Add(new HospitalPolicy
        {
            Id = 2,
            HospitalId = 1,
            PolicyType = "APPOINTMENT",
            PolicyKey = "checkin_early_minutes",
            PolicyValue = """{"minutes":60}""",
            PolicyVersion = 1,
        });
        await _db.SaveChangesAsync();

        var after = await _service.GetAppointmentDetailAsync(5, "500");
        Assert.Equal(new DateTime(2026, 12, 1, 8, 0, 0), after.CheckInOpensAt);
        Assert.Equal(before.ScheduledAt, after.ScheduledAt);
    }

    [Fact]
    public async Task GetAppointmentDetail_SlotWithoutStartsAt_LeavesLateAfterNullButKeepsSlotEndsAt()
    {
        _db.ExaminationSlots.Add(new ExaminationSlot
        {
            Id = 3,
            ServiceId = 1,
            DoctorId = 1,
            RoomId = 1,
            StartsAt = null,
            EndsAt = new DateTime(2026, 12, 1, 9, 45, 0),
            Capacity = 5,
            Status = "OPEN",
        });
        _db.Appointments.Add(new Appointment
        {
            Id = 503,
            AppointmentCode = "APT-NO-START",
            PatientId = 100,
            SlotId = 3,
            Status = "BOOKED",
            BookingChannel = "COUNTER",
        });
        await _db.SaveChangesAsync();

        var result = await _service.GetAppointmentDetailAsync(5, "APT-NO-START");

        Assert.Null(result.ScheduledAt);
        Assert.Null(result.LateAfter);
        Assert.Null(result.CheckInOpensAt);
        Assert.Equal(new DateTime(2026, 12, 1, 9, 45, 0), result.SlotEndsAt);
    }

    [Fact]
    public async Task GetAppointmentDetail_UnverifiedPatient_ReturnsNullIdentityCard()
    {
        var result = await _service.GetAppointmentDetailAsync(5, "APT-UNVERIFIED");

        Assert.Null(result.IdentityCard);
        Assert.Equal(new DateOnly(1992, 8, 20), result.DateOfBirth);
        Assert.Equal(1992, result.BirthYear);
        Assert.Equal("FEMALE", result.Gender);
        Assert.Equal("CONFIRMED", result.Status);
    }

    [Fact]
    public async Task GetAppointmentDetail_OtherHospital_ThrowsNotFound()
    {
        await Assert.ThrowsAsync<NotFoundException>(
            () => _service.GetAppointmentDetailAsync(5, "APT-OTHER-HOSP"));
    }

    [Fact]
    public async Task GetAppointmentDetail_UnknownAppointment_ThrowsNotFound()
    {
        await Assert.ThrowsAsync<NotFoundException>(
            () => _service.GetAppointmentDetailAsync(5, "APT-DOES-NOT-EXIST"));
    }

    [Fact]
    public async Task GetAppointmentDetail_MissingPatientCheckinPermission_ThrowsForbidden()
    {
        _db.RolePermissions.RemoveRange(_db.RolePermissions);
        await _db.SaveChangesAsync();

        var ex = await Assert.ThrowsAsync<ForbiddenException>(
            () => _service.GetAppointmentDetailAsync(5, "APT-202612-0001"));
        Assert.Contains("chưa được cấp quyền tiếp nhận bệnh nhân", ex.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task GetAppointmentDetail_NonReceptionRole_ThrowsForbidden()
    {
        _db.UserRoles.RemoveRange(_db.UserRoles);
        _db.UserRoles.Add(new UserRole { UserId = 5, RoleId = 2 });
        await _db.SaveChangesAsync();

        await Assert.ThrowsAsync<ForbiddenException>(
            () => _service.GetAppointmentDetailAsync(5, "APT-202612-0001"));
    }

    [Fact]
    public async Task GetAppointmentDetail_WritesExactlyOneAuditRowWithHospitalAndAction()
    {
        await _service.GetAppointmentDetailAsync(5, "APT-202612-0001", "127.0.0.1");

        var audit = Assert.Single(_db.AuditLogs);
        Assert.Equal(5, audit.ActorUserId);
        Assert.Equal(1, audit.HospitalId);
        Assert.Equal(ReceptionAppointmentDetailService.ViewedAction, audit.Action);
        Assert.Equal("APPOINTMENT", audit.EntityType);
        Assert.Equal("500", audit.EntityId);
        Assert.Contains("\"appointmentCode\":\"APT-202612-0001\"", audit.ChangeData, StringComparison.Ordinal);
        Assert.Equal(new DateTime(2026, 12, 1, 2, 0, 0), audit.OccurredAt);
    }
}
