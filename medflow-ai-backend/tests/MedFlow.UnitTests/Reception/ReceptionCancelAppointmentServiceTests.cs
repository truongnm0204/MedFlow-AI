using MedFlow.Application.DTOs.Appointments;
using MedFlow.Application.DTOs.Policies;
using MedFlow.Application.DTOs.Reception;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Appointments;
using MedFlow.Application.Services.Policies;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Enums;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.EntityFrameworkCore.Storage;

namespace MedFlow.UnitTests.Reception;

public sealed class ReceptionCancelAppointmentServiceTests : IDisposable
{
    private sealed class FixedTimeProvider : TimeProvider
    {
        private readonly DateTimeOffset _utcNow;
        public FixedTimeProvider(DateTimeOffset utcNow) => _utcNow = utcNow;
        public override DateTimeOffset GetUtcNow() => _utcNow;
    }

    private sealed class StubPolicyService : IAppointmentPolicyService
    {
        public Task<AppointmentPolicyDto> GetEffectiveAsync(long hospitalId, CancellationToken ct = default)
            => Task.FromResult(new AppointmentPolicyDto(
                BookingWindowDays: 30,
                BookingLeadHours: 2,
                MaxActiveBookings: 3,
                RescheduleMinimumHours: 12,
                MaxReschedules: 2,
                CancelMinimumHours: 6,
                NoShowGraceMinutes: 15,
                NoShowMaxCount: 3,
                NoShowLookbackDays: 90,
                NoShowBlockDays: 30,
                LastUpdatedAt: null));

        public Task<AppointmentPolicyDto> GetForAdminAsync(long userId, CancellationToken ct = default)
            => throw new NotSupportedException();

        public Task<AppointmentPolicyDto> UpdateForAdminAsync(
            long userId,
            UpdateAppointmentPolicyRequest request,
            string? ipAddress,
            CancellationToken ct = default)
            => throw new NotSupportedException();
    }

    private sealed class NoopBookingLock : IAppointmentBookingLock
    {
        public Task AcquireAsync(long patientId, long? doctorId, long slotId, CancellationToken ct = default)
            => Task.CompletedTask;
    }

    private sealed class RecordingAuditLogger : IAuditLogger
    {
        public List<(long? Actor, string Action, string EntityType, string? EntityId, object? Data)> Entries { get; } = new();

        public void Add(
            long? actorUserId,
            string action,
            string entityType,
            string? entityId,
            object? changeData,
            string? ipAddress)
            => Entries.Add((actorUserId, action, entityType, entityId, changeData));
    }

    private sealed class ThrowingDetailService : IAppointmentDetailService
    {
        public Task<AppointmentDetailDto> GetMyAppointmentDetailAsync(long userId, string? idOrCode, CancellationToken ct = default)
            => throw new NotSupportedException();

        public Task<AppointmentDetailDto> UpdateReasonAsync(long userId, string? idOrCode, UpdateAppointmentReasonRequest request, CancellationToken ct = default)
            => throw new NotSupportedException();
    }

    private sealed class CancelTestDbContext : DbContext, IApplicationDbContext
    {
        public CancelTestDbContext(DbContextOptions<CancelTestDbContext> options) : base(options)
        {
        }

        private static NotSupportedException NotUsed() => new("Not used in reception cancel unit tests.");

        public DbSet<User> Users => Set<User>();
        public DbSet<Role> Roles => Set<Role>();
        public DbSet<Permission> Permissions => Set<Permission>();
        public DbSet<UserRole> UserRoles => Set<UserRole>();
        public DbSet<RolePermission> RolePermissions => Set<RolePermission>();
        public DbSet<Patient> Patients => Set<Patient>();
        public DbSet<Staff> Staff => Set<Staff>();
        public DbSet<Doctor> Doctors => Set<Doctor>();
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

        public DbSet<DoctorServiceAuthorization> DoctorServiceAuthorizations => throw NotUsed();
        public DbSet<ServicePrice> ServicePrices => throw NotUsed();
        public DbSet<HospitalPolicy> HospitalPolicies => throw NotUsed();
        public DbSet<AuthSession> AuthSessions => throw NotUsed();
        public DbSet<AuthVerificationChallenge> AuthVerificationChallenges => throw NotUsed();
        public DbSet<Payment> Payments => throw NotUsed();

        public Task<IDbContextTransaction> BeginTransactionAsync(CancellationToken ct = default)
            => Database.BeginTransactionAsync(ct);

        protected override void OnModelCreating(ModelBuilder modelBuilder)
        {
            modelBuilder.Ignore<DoctorServiceAuthorization>();
            modelBuilder.Ignore<ServicePrice>();
            modelBuilder.Ignore<HospitalPolicy>();
            modelBuilder.Ignore<AuthSession>();
            modelBuilder.Ignore<AuthVerificationChallenge>();
            modelBuilder.Ignore<Payment>();

            modelBuilder.Entity<User>(b => b.HasKey(u => u.Id));
            modelBuilder.Entity<Role>(b => b.HasKey(r => r.Id));
            modelBuilder.Entity<Permission>(b => b.HasKey(p => p.Id));
            modelBuilder.Entity<UserRole>(b => b.HasKey(ur => new { ur.UserId, ur.RoleId }));
            modelBuilder.Entity<RolePermission>(b => b.HasKey(rp => new { rp.RoleId, rp.PermissionId }));
            modelBuilder.Entity<Hospital>(b => b.HasKey(h => h.Id));
            modelBuilder.Entity<Department>(b => b.HasKey(d => d.Id));
            modelBuilder.Entity<Specialty>(b => b.HasKey(s => s.Id));
            modelBuilder.Entity<AuditLog>(b =>
            {
                b.HasKey(a => a.Id);
                b.Ignore(a => a.ActorUser);
                b.Ignore(a => a.IpAddress);
            });
            modelBuilder.Entity<Patient>(b =>
            {
                b.HasKey(p => p.Id);
                b.HasOne(p => p.User).WithOne(u => u.Patient).HasForeignKey<Patient>(p => p.UserId);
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

    private readonly CancelTestDbContext _db;
    private readonly RecordingAuditLogger _audit = new();
    private readonly AppointmentCancelService _service;

    public ReceptionCancelAppointmentServiceTests()
    {
        var options = new DbContextOptionsBuilder<CancelTestDbContext>()
            .UseInMemoryDatabase($"ReceptionCancelTests_{Guid.NewGuid():N}")
            .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
            .Options;

        _db = new CancelTestDbContext(options);
        _db.Database.EnsureCreated();
        Seed();
        var time = new FixedTimeProvider(FixedUtcNow);
        _service = new AppointmentCancelService(
            _db,
            new StubPolicyService(),
            new NoopBookingLock(),
            _audit,
            new ThrowingDetailService(),
            time);
    }

    public void Dispose() => _db.Dispose();

    private void Seed()
    {
        _db.Hospitals.Add(new Hospital { Id = 1, Name = "Bệnh viện MedFlow", IsActive = true });
        _db.Users.Add(new User { Id = 5, Email = "reception01@medflow.test", AccountStatus = AccountStatus.ACTIVE });
        _db.Roles.Add(new Role { Id = 3, Code = "RECEPTION", Name = "Lễ tân" });
        _db.Permissions.Add(new Permission { Id = 3, Code = "PATIENT_CHECKIN" });
        _db.UserRoles.Add(new UserRole { UserId = 5, RoleId = 3 });
        _db.RolePermissions.Add(new RolePermission { RoleId = 3, PermissionId = 3 });
        _db.Departments.Add(new Department { Id = 2, HospitalId = 1, Name = "Khoa Tiêu hóa" });
        _db.Specialties.Add(new Specialty { Id = 1, Name = "Tiêu hóa" });
        _db.HospitalRooms.Add(new HospitalRoom { Id = 1, HospitalId = 1, DepartmentId = 2, RoomCode = "RM-001", Name = "Khám Tiêu hóa 101", Status = "ACTIVE" });
        _db.Staff.AddRange(
            new Staff { Id = 3, UserId = 5, HospitalId = 1, DepartmentId = 2, StaffCode = "STF-003", FullName = "Lễ tân Lê Lan", Status = "ACTIVE" },
            new Staff { Id = 10, HospitalId = 1, DepartmentId = 2, StaffCode = "STF-001", FullName = "BS Nguyễn Minh Đức", Status = "ACTIVE" });
        _db.Doctors.Add(new Doctor { Id = 1, StaffId = 10, HospitalId = 1, SpecialtyId = 1, DoctorCode = "DOC-001", IsActive = true });
        _db.Services.Add(new Service { Id = 1, HospitalId = 1, DepartmentId = 2, SpecialtyId = 1, ServiceCode = "EX-GI-01", Name = "Khám Tiêu hóa lần đầu", ServiceType = "EXAMINATION", IsActive = true });

        var day = new DateTime(2026, 12, 2);
        _db.ExaminationSlots.Add(new ExaminationSlot
        {
            Id = 100,
            ServiceId = 1,
            DoctorId = 1,
            RoomId = 1,
            StartsAt = day.AddHours(10),
            EndsAt = day.AddHours(10.5),
            Capacity = 5,
            Status = "OPEN",
        });

        _db.Patients.AddRange(
            new Patient { Id = 100, PatientCode = "PAT-0100", FullName = "Nguyễn Văn An", Email = "patient100@medflow.test", Status = "ACTIVE" },
            new Patient { Id = 101, PatientCode = "PAT-0101", FullName = "Trần Thị Bình", Email = "patient101@medflow.test", Status = "ACTIVE" },
            new Patient { Id = 102, PatientCode = "PAT-0102", FullName = "Lê Văn Chi", Email = "patient102@medflow.test", Status = "ACTIVE" });

        _db.Appointments.AddRange(
            new Appointment { Id = 500, AppointmentCode = "APT-202612-0500", PatientId = 100, SlotId = 100, Status = "BOOKED", BookingChannel = "ONLINE" },
            new Appointment { Id = 501, AppointmentCode = "APT-202612-0501", PatientId = 101, SlotId = 100, Status = "CONFIRMED", BookingChannel = "ONLINE" },
            new Appointment { Id = 502, AppointmentCode = "APT-202612-0502", PatientId = 102, SlotId = 100, Status = "CHECKED_IN", BookingChannel = "COUNTER" });

        _db.SaveChanges();
    }

    [Fact]
    public async Task CancelAtReception_HappyPath_CancelsReleasesSlotAuditsAndNotifies()
    {
        var beforeActive = await _db.Appointments.CountAsync(a =>
            a.SlotId == 100 && a.Status != null && a.Status.ToUpper() != "CANCELLED");
        Assert.Equal(3, beforeActive);

        var result = await _service.CancelAppointmentAtReceptionAsync(
            5,
            "APT-202612-0500",
            new ReceptionCancelAppointmentRequest("Bệnh nhân không đồng ý ca thay thế"),
            "127.0.0.1");

        Assert.Equal(500, result.AppointmentId);
        Assert.Equal("APT-202612-0500", result.AppointmentCode);
        Assert.Equal("CANCELLED", result.Status);
        Assert.Equal("Bệnh nhân không đồng ý ca thay thế", result.Reason);

        var stored = await _db.Appointments.AsNoTracking().FirstAsync(a => a.Id == 500);
        Assert.Equal("CANCELLED", stored.Status);
        Assert.Equal("Bệnh nhân không đồng ý ca thay thế", stored.CancellationReason);
        Assert.Equal(5, stored.CancelledByUserId);

        var afterActive = await _db.Appointments.CountAsync(a =>
            a.SlotId == 100 && a.Status != null && a.Status.ToUpper() != "CANCELLED");
        Assert.Equal(2, afterActive);

        var audit = Assert.Single(_audit.Entries);
        Assert.Equal(5L, audit.Actor);
        Assert.Equal(AppointmentCancelService.CancelledAtReceptionAuditAction, audit.Action);
        Assert.Equal("APPOINTMENT", audit.EntityType);
        Assert.Equal("500", audit.EntityId);

        Assert.Single(await _db.Notifications.Where(n =>
            n.NotificationType == Notification.TypeAppointmentCancelled &&
            n.AppointmentId == 500).ToListAsync());
    }

    [Fact]
    public async Task CancelAtReception_CheckedInAppointment_ThrowsConflict()
    {
        var ex = await Assert.ThrowsAsync<ConflictException>(() =>
            _service.CancelAppointmentAtReceptionAsync(
                5,
                "502",
                new ReceptionCancelAppointmentRequest("Bệnh nhân không đồng ý ca thay thế")));

        Assert.Contains("[CANCEL_CHECKED_IN]", ex.Message);
        var stored = await _db.Appointments.AsNoTracking().FirstAsync(a => a.Id == 502);
        Assert.Equal("CHECKED_IN", stored.Status);
    }

    [Fact]
    public async Task CancelAtReception_VisitExists_ThrowsConflict()
    {
        _db.Visits.Add(new Visit
        {
            Id = 900,
            PatientId = 100,
            AppointmentId = 500,
            Status = "WAITING",
            CheckedInAt = new DateTime(2026, 12, 2, 9, 30, 0),
        });
        await _db.SaveChangesAsync();

        var ex = await Assert.ThrowsAsync<ConflictException>(() =>
            _service.CancelAppointmentAtReceptionAsync(
                5,
                "500",
                new ReceptionCancelAppointmentRequest("Bệnh nhân không đồng ý ca thay thế")));

        Assert.Contains("[CANCEL_CHECKED_IN]", ex.Message);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("   ")]
    public async Task CancelAtReception_MissingReason_ThrowsValidation(string? reason)
    {
        var ex = await Assert.ThrowsAsync<ValidationException>(() =>
            _service.CancelAppointmentAtReceptionAsync(
                5,
                "500",
                new ReceptionCancelAppointmentRequest(reason)));

        Assert.Contains("[CANCEL_REASON_REQUIRED]", ex.Message);
        var stored = await _db.Appointments.AsNoTracking().FirstAsync(a => a.Id == 500);
        Assert.Equal("BOOKED", stored.Status);
    }

    [Fact]
    public async Task CancelAtReception_ReasonTooLong_ThrowsValidation()
    {
        var ex = await Assert.ThrowsAsync<ValidationException>(() =>
            _service.CancelAppointmentAtReceptionAsync(
                5,
                "500",
                new ReceptionCancelAppointmentRequest(new string('a', 501))));

        Assert.Contains("[CANCEL_REASON_TOO_LONG]", ex.Message);
    }
}
