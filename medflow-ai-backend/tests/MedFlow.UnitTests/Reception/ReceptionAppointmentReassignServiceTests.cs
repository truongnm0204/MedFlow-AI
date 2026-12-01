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

public sealed class ReceptionAppointmentReassignServiceTests : IDisposable
{
    private sealed class FixedTimeProvider : TimeProvider
    {
        private readonly DateTimeOffset _utcNow;
        public FixedTimeProvider(DateTimeOffset utcNow) => _utcNow = utcNow;
        public override DateTimeOffset GetUtcNow() => _utcNow;
    }

    private sealed class ReassignTestDbContext : DbContext, IApplicationDbContext
    {
        public ReassignTestDbContext(DbContextOptions<ReassignTestDbContext> options) : base(options)
        {
        }

        private static NotSupportedException NotUsed() => new("Not used in reassign unit tests.");

        public DbSet<User> Users => Set<User>();
        public DbSet<Role> Roles => Set<Role>();
        public DbSet<Permission> Permissions => Set<Permission>();
        public DbSet<UserRole> UserRoles => Set<UserRole>();
        public DbSet<RolePermission> RolePermissions => Set<RolePermission>();
        public DbSet<Patient> Patients => Set<Patient>();
        public DbSet<Staff> Staff => Set<Staff>();
        public DbSet<Doctor> Doctors => Set<Doctor>();
        public DbSet<DoctorServiceAuthorization> DoctorServiceAuthorizations => Set<DoctorServiceAuthorization>();
        public DbSet<ExaminationSlot> ExaminationSlots => Set<ExaminationSlot>();
        public DbSet<AuditLog> AuditLogs => Set<AuditLog>();
        public DbSet<Hospital> Hospitals => Set<Hospital>();
        public DbSet<Department> Departments => Set<Department>();
        public DbSet<HospitalRoom> HospitalRooms => Set<HospitalRoom>();
        public DbSet<Specialty> Specialties => Set<Specialty>();
        public DbSet<Service> Services => Set<Service>();
        public DbSet<Appointment> Appointments => Set<Appointment>();
        public DbSet<Visit> Visits => Set<Visit>();
        public DbSet<QueueEntry> QueueEntries => Set<QueueEntry>();
        public DbSet<Notification> Notifications => Set<Notification>();
        public DbSet<PatientFamilyLink> PatientFamilyLinks => Set<PatientFamilyLink>();

        public DbSet<ServicePrice> ServicePrices => throw NotUsed();
        public DbSet<AuthSession> AuthSessions => throw NotUsed();
        public DbSet<AuthVerificationChallenge> AuthVerificationChallenges => throw NotUsed();
        public DbSet<HospitalPolicy> HospitalPolicies => throw NotUsed();
        public DbSet<Payment> Payments => throw NotUsed();

        public Task<IDbContextTransaction> BeginTransactionAsync(CancellationToken ct = default)
            => Database.BeginTransactionAsync(ct);

        protected override void OnModelCreating(ModelBuilder modelBuilder)
        {
            modelBuilder.Ignore<ServicePrice>();
            modelBuilder.Ignore<AuthSession>();
            modelBuilder.Ignore<AuthVerificationChallenge>();
            modelBuilder.Ignore<HospitalPolicy>();
            modelBuilder.Ignore<Payment>();

            modelBuilder.Entity<User>(b => b.HasKey(u => u.Id));
            modelBuilder.Entity<Role>(b => b.HasKey(r => r.Id));
            modelBuilder.Entity<Permission>(b => b.HasKey(p => p.Id));
            modelBuilder.Entity<UserRole>(b => b.HasKey(ur => new { ur.UserId, ur.RoleId }));
            modelBuilder.Entity<RolePermission>(b => b.HasKey(rp => new { rp.RoleId, rp.PermissionId }));
            modelBuilder.Entity<Hospital>(b => b.HasKey(h => h.Id));
            modelBuilder.Entity<Department>(b => b.HasKey(d => d.Id));
            modelBuilder.Entity<Specialty>(b => b.HasKey(s => s.Id));
            modelBuilder.Entity<Patient>(b =>
            {
                b.HasKey(p => p.Id);
                b.HasOne(p => p.User).WithOne(u => u.Patient).HasForeignKey<Patient>(p => p.UserId);
            });
            modelBuilder.Entity<AuditLog>(b =>
            {
                b.HasKey(a => a.Id);
                b.Ignore(a => a.ActorUser);
                b.Ignore(a => a.IpAddress);
            });
            modelBuilder.Entity<Staff>(b =>
            {
                b.HasKey(s => s.Id);
                b.Ignore(s => s.User);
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
                b.HasOne(s => s.Department).WithMany().HasForeignKey(s => s.DepartmentId);
                b.HasOne(s => s.Specialty).WithMany().HasForeignKey(s => s.SpecialtyId);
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
            modelBuilder.Entity<DoctorServiceAuthorization>(b => b.HasKey(a => new { a.DoctorId, a.ServiceId }));
            modelBuilder.Entity<Visit>(b => b.HasKey(v => v.Id));
            modelBuilder.Entity<QueueEntry>(b => b.HasKey(q => q.Id));
            modelBuilder.Entity<PatientFamilyLink>(b => b.HasKey(l => new { l.OwnerPatientId, l.MemberPatientId }));
            modelBuilder.Entity<Notification>(b =>
            {
                b.HasKey(n => n.Id);
                b.Ignore(n => n.Patient);
                b.Ignore(n => n.Appointment);
                b.Ignore(n => n.Visit);
            });
        }
    }

    private static readonly DateTimeOffset FixedUtcNow =
        new(2026, 12, 2, 2, 0, 0, TimeSpan.Zero); // 09:00 giờ Việt Nam

    private readonly ReassignTestDbContext _db;
    private readonly ReceptionAppointmentReassignService _service;

    public ReceptionAppointmentReassignServiceTests()
    {
        var options = new DbContextOptionsBuilder<ReassignTestDbContext>()
            .UseInMemoryDatabase($"ReassignTests_{Guid.NewGuid():N}")
            .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
            .Options;

        _db = new ReassignTestDbContext(options);
        _db.Database.EnsureCreated();
        Seed();
        _service = new ReceptionAppointmentReassignService(_db, new FixedTimeProvider(FixedUtcNow));
    }

    public void Dispose() => _db.Dispose();

    private void Seed()
    {
        _db.Hospitals.AddRange(
            new Hospital { Id = 1, Name = "Bệnh viện MedFlow", IsActive = true },
            new Hospital { Id = 2, Name = "Cơ sở khác", IsActive = true });

        _db.Users.Add(new User
        {
            Id = 5,
            Email = "reception01@medflow.test",
            AccountStatus = AccountStatus.ACTIVE,
        });
        _db.Roles.Add(new Role { Id = 3, Code = "RECEPTION", Name = "Lễ tân" });
        _db.Permissions.Add(new Permission { Id = 3, Code = "PATIENT_CHECKIN" });
        _db.UserRoles.Add(new UserRole { UserId = 5, RoleId = 3 });
        _db.RolePermissions.Add(new RolePermission { RoleId = 3, PermissionId = 3 });

        _db.Departments.Add(new Department { Id = 2, HospitalId = 1, Name = "Khoa Tiêu hóa" });
        _db.Specialties.Add(new Specialty { Id = 1, Name = "Tiêu hóa" });
        _db.HospitalRooms.AddRange(
            new HospitalRoom { Id = 1, HospitalId = 1, DepartmentId = 2, RoomCode = "RM-001", Name = "Khám Tiêu hóa 101", Status = "ACTIVE" },
            new HospitalRoom { Id = 2, HospitalId = 1, DepartmentId = 2, RoomCode = "RM-002", Name = "Khám Tiêu hóa 102", Status = "ACTIVE" });

        _db.Staff.AddRange(
            new Staff { Id = 3, UserId = 5, HospitalId = 1, DepartmentId = 2, StaffCode = "STF-003", FullName = "Lễ tân Lê Lan", Status = "ACTIVE" },
            new Staff { Id = 10, HospitalId = 1, DepartmentId = 2, StaffCode = "STF-001", FullName = "BS Nguyễn Minh Đức", Status = "ACTIVE" },
            new Staff { Id = 11, HospitalId = 1, DepartmentId = 2, StaffCode = "STF-013", FullName = "BS Lê Hoàng Nam", Status = "ACTIVE" },
            new Staff { Id = 12, HospitalId = 1, DepartmentId = 2, StaffCode = "STF-014", FullName = "BS Ngưng Hoạt Động", Status = "ACTIVE" });

        _db.Doctors.AddRange(
            new Doctor { Id = 1, StaffId = 10, HospitalId = 1, SpecialtyId = 1, DoctorCode = "DOC-001", IsActive = true },
            new Doctor { Id = 2, StaffId = 11, HospitalId = 1, SpecialtyId = 1, DoctorCode = "DOC-003", IsActive = true },
            new Doctor { Id = 3, StaffId = 12, HospitalId = 1, SpecialtyId = 1, DoctorCode = "DOC-004", IsActive = false },
            new Doctor { Id = 4, StaffId = null, HospitalId = 1, SpecialtyId = 1, DoctorCode = "DOC-005", IsActive = true });

        _db.Services.AddRange(
            new Service { Id = 1, HospitalId = 1, DepartmentId = 2, SpecialtyId = 1, ServiceCode = "EX-GI-01", Name = "Khám Tiêu hóa lần đầu", ServiceType = "EXAMINATION", IsActive = true },
            new Service { Id = 3, HospitalId = 1, DepartmentId = 2, SpecialtyId = 1, ServiceCode = "EX-GI-02", Name = "Khám Tiêu hóa tái khám", ServiceType = "EXAMINATION", IsActive = true });

        _db.DoctorServiceAuthorizations.AddRange(
            new DoctorServiceAuthorization { DoctorId = 1, ServiceId = 1, IsActive = true },
            new DoctorServiceAuthorization { DoctorId = 2, ServiceId = 1, IsActive = true },
            new DoctorServiceAuthorization { DoctorId = 2, ServiceId = 3, IsActive = true },
            new DoctorServiceAuthorization { DoctorId = 3, ServiceId = 1, IsActive = true });

        var day = new DateTime(2026, 12, 2);
        _db.ExaminationSlots.AddRange(
            new ExaminationSlot { Id = 100, ServiceId = 1, DoctorId = 1, RoomId = 1, StartsAt = day.AddHours(10), EndsAt = day.AddHours(10.5), Capacity = 5, Status = "OPEN" },
            new ExaminationSlot { Id = 200, ServiceId = 1, DoctorId = 2, RoomId = 2, StartsAt = day.AddHours(10.5), EndsAt = day.AddHours(11), Capacity = 2, Status = "OPEN" },
            new ExaminationSlot { Id = 208, ServiceId = 1, DoctorId = 2, RoomId = 2, StartsAt = day.AddHours(9.5), EndsAt = day.AddHours(10), Capacity = 3, Status = "OPEN" },
            new ExaminationSlot { Id = 201, ServiceId = 1, DoctorId = 3, RoomId = 2, StartsAt = day.AddHours(11), EndsAt = day.AddHours(11.5), Capacity = 5, Status = "OPEN" },
            new ExaminationSlot { Id = 202, ServiceId = 1, DoctorId = 4, RoomId = 2, StartsAt = day.AddHours(11.5), EndsAt = day.AddHours(12), Capacity = 5, Status = "OPEN" },
            new ExaminationSlot { Id = 203, ServiceId = 1, DoctorId = 2, RoomId = 2, StartsAt = day.AddHours(13), EndsAt = day.AddHours(13.5), Capacity = 1, Status = "OPEN" },
            new ExaminationSlot { Id = 204, ServiceId = 1, DoctorId = 2, RoomId = 2, StartsAt = day.AddDays(1).AddHours(10), EndsAt = day.AddDays(1).AddHours(10.5), Capacity = 5, Status = "OPEN" },
            new ExaminationSlot { Id = 205, ServiceId = 3, DoctorId = 2, RoomId = 2, StartsAt = day.AddHours(14), EndsAt = day.AddHours(14.5), Capacity = 5, Status = "OPEN" },
            new ExaminationSlot { Id = 207, ServiceId = 1, DoctorId = 2, RoomId = 2, StartsAt = day.AddHours(8.5), EndsAt = day.AddHours(9), Capacity = 5, Status = "OPEN" });

        _db.Patients.AddRange(
            new Patient { Id = 100, PatientCode = "PAT-0100", FullName = "Nguyễn Văn An", Email = "patient100@medflow.test", Status = "ACTIVE" },
            new Patient { Id = 101, PatientCode = "PAT-0101", FullName = "Trần Thị Bình", Email = "patient101@medflow.test", Status = "ACTIVE" });

        _db.Appointments.AddRange(
            new Appointment
            {
                Id = 500,
                AppointmentCode = "APT-202612-0500",
                PatientId = 100,
                SlotId = 100,
                Status = "BOOKED",
                BookingChannel = "ONLINE",
                ReceptionNote = "Ghi chú cũ | [RESCHEDULE_REQUIRED] Khung giờ SLT-100 đã đóng — cần dời lịch.",
            },
            new Appointment
            {
                Id = 501,
                AppointmentCode = "APT-202612-0501",
                PatientId = 101,
                SlotId = 203,
                Status = "BOOKED",
                BookingChannel = "ONLINE",
            });

        _db.SaveChanges();
    }

    [Fact]
    public async Task GetAlternativeSlots_ReturnsSameServiceSameDayOtherDoctor_ExcludesInactiveUnauthorizedAndFull()
    {
        var slots = await _service.GetAlternativeSlotsAsync(5, "APT-202612-0500");

        Assert.Equal([208L, 200L], slots.Select(s => s.SlotId).ToArray());
        Assert.All(slots, s =>
        {
            Assert.Equal(2L, s.DoctorId);
            Assert.Equal("BS Lê Hoàng Nam", s.DoctorName);
            Assert.Equal("RM-002", s.RoomCode);
            Assert.Equal("Khám Tiêu hóa 102", s.RoomName);
        });
        Assert.Equal(3, slots[0].RemainingSlots);
        Assert.Equal(2, slots[1].RemainingSlots);
        Assert.Equal("MORNING", slots[0].Shift);
        Assert.Equal("10:30 - 11:00", slots[1].TimeRange);

        Assert.DoesNotContain(slots, s => s.SlotId == 201); // bác sĩ inactive
        Assert.DoesNotContain(slots, s => s.SlotId == 202); // chưa phân quyền dịch vụ
        Assert.DoesNotContain(slots, s => s.SlotId == 203); // hết chỗ
        Assert.DoesNotContain(slots, s => s.SlotId == 204); // khác ngày
        Assert.DoesNotContain(slots, s => s.SlotId == 205); // khác dịch vụ
        Assert.DoesNotContain(slots, s => s.SlotId == 207); // đã qua giờ
    }

    [Fact]
    public async Task ReassignSlot_HappyPath_MovesBookingClearsMarkerAuditsAndNotifies()
    {
        var result = await _service.ReassignSlotAsync(
            5,
            "APT-202612-0500",
            new ReceptionReassignSlotRequest(200L, "Bác sĩ Đức nghỉ đột xuất"),
            "127.0.0.1");

        Assert.Equal(500, result.AppointmentId);
        Assert.Equal(200, result.NewSlotId);
        Assert.Equal(2, result.DoctorId);
        Assert.Equal("BS Lê Hoàng Nam", result.DoctorName);
        Assert.NotEqual(0, result.NewAppointmentId);
        Assert.False(string.IsNullOrWhiteSpace(result.NewAppointmentCode));

        var source = await _db.Appointments.AsNoTracking().FirstAsync(a => a.Id == 500);
        Assert.Equal("CANCELLED", source.Status);
        Assert.Equal("Bác sĩ Đức nghỉ đột xuất", source.CancellationReason);
        Assert.Equal("Ghi chú cũ", source.ReceptionNote);

        var replacement = await _db.Appointments.AsNoTracking().FirstAsync(a => a.Id == result.NewAppointmentId);
        Assert.Equal(200L, replacement.SlotId);
        Assert.Equal(500L, replacement.RescheduledFromAppointmentId);
        Assert.Equal("BOOKED", replacement.Status);
        Assert.Null(replacement.ReceptionNote);

        Assert.Single(await _db.AuditLogs.Where(a =>
            a.Action == ReceptionAppointmentReassignService.ReassignedAtReceptionAuditAction &&
            a.EntityId == "500").ToListAsync());
        Assert.Single(await _db.Notifications.Where(n =>
            n.NotificationType == Notification.TypeAppointmentRescheduled &&
            n.AppointmentId == result.NewAppointmentId).ToListAsync());
    }

    [Fact]
    public async Task ReassignSlot_TargetFull_ThrowsConflict()
    {
        var ex = await Assert.ThrowsAsync<ConflictException>(() =>
            _service.ReassignSlotAsync(
                5,
                "500",
                new ReceptionReassignSlotRequest(203L, "Bác sĩ nghỉ, chuyển ca")));

        Assert.Contains("[REASSIGN_SLOT_FULL]", ex.Message);
        var source = await _db.Appointments.AsNoTracking().FirstAsync(a => a.Id == 500);
        Assert.Equal("BOOKED", source.Status);
    }

    [Fact]
    public async Task ReassignSlot_DifferentService_ThrowsValidation()
    {
        var ex = await Assert.ThrowsAsync<ValidationException>(() =>
            _service.ReassignSlotAsync(
                5,
                "500",
                new ReceptionReassignSlotRequest(205L, "Bác sĩ nghỉ, chuyển ca")));

        Assert.Contains("[REASSIGN_DIFFERENT_SERVICE]", ex.Message);
    }

    [Fact]
    public async Task ReassignSlot_DifferentDay_ThrowsValidation()
    {
        var ex = await Assert.ThrowsAsync<ValidationException>(() =>
            _service.ReassignSlotAsync(
                5,
                "500",
                new ReceptionReassignSlotRequest(204L, "Bác sĩ nghỉ, chuyển ca")));

        Assert.Contains("[REASSIGN_DIFFERENT_DAY]", ex.Message);
    }

    [Fact]
    public async Task ReassignSlot_MissingReason_ThrowsValidation()
    {
        await Assert.ThrowsAsync<ValidationException>(() =>
            _service.ReassignSlotAsync(
                5,
                "500",
                new ReceptionReassignSlotRequest(200L, "  ")));
    }

    [Fact]
    public async Task ReassignSlot_CheckedInAppointment_ThrowsConflict()
    {
        var appointment = await _db.Appointments.FirstAsync(a => a.Id == 500);
        appointment.Status = "CHECKED_IN";
        await _db.SaveChangesAsync();

        await Assert.ThrowsAsync<ConflictException>(() =>
            _service.ReassignSlotAsync(
                5,
                "500",
                new ReceptionReassignSlotRequest(200L, "Bác sĩ nghỉ, chuyển ca")));
    }
}
