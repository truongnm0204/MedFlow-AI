using MedFlow.Application.DTOs.Scan;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Services.Policies;
using MedFlow.Application.Services.Scan;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Enums;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;

namespace MedFlow.UnitTests.Scan;

/// <summary>
/// Quét mã lịch hẹn: <c>lateAfter</c> lấy grace từ queue policy hiệu lực (không hard-code 15),
/// <c>slotEndsAt</c> lấy nguyên bản từ slot.
/// </summary>
public sealed class ScanResolveAppointmentLateSlotTests : IDisposable
{
    private static readonly DateTime BaseLocalTime = new(2026, 12, 2, 9, 0, 0, DateTimeKind.Unspecified);
    private static readonly DateTime SlotStartsAt = BaseLocalTime.AddDays(1);
    private static readonly DateTime SlotEndsAt = SlotStartsAt.AddMinutes(30);

    private sealed class FixedTimeProvider(DateTime hospitalLocal) : TimeProvider
    {
        private readonly DateTimeOffset _utcNow = new(
            MedFlow.Application.Common.Time.HospitalClock.ConvertHospitalLocalToUtc(hospitalLocal),
            TimeSpan.Zero);

        public override DateTimeOffset GetUtcNow() => _utcNow;
    }

    private sealed class ScanResolveDbContext : DbContext, IApplicationDbContext
    {
        public ScanResolveDbContext(DbContextOptions<ScanResolveDbContext> options)
            : base(options)
        {
        }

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
        public DbSet<HospitalRoom> HospitalRooms => Set<HospitalRoom>();
        public DbSet<Service> Services => Set<Service>();
        public DbSet<HospitalPolicy> HospitalPolicies => Set<HospitalPolicy>();
        public DbSet<Appointment> Appointments => Set<Appointment>();
        public DbSet<Visit> Visits => Set<Visit>();
        public DbSet<ScanCode> ScanCodes => Set<ScanCode>();

        public DbSet<DoctorServiceAuthorization> DoctorServiceAuthorizations => throw NotUsed();
        public DbSet<AuthSession> AuthSessions => throw NotUsed();
        public DbSet<AuthVerificationChallenge> AuthVerificationChallenges => throw NotUsed();
        public DbSet<Department> Departments => throw NotUsed();
        public DbSet<Specialty> Specialties => throw NotUsed();
        public DbSet<ServicePrice> ServicePrices => throw NotUsed();
        public DbSet<PatientFamilyLink> PatientFamilyLinks => throw NotUsed();
        public DbSet<QueueEntry> QueueEntries => throw NotUsed();
        public DbSet<Payment> Payments => throw NotUsed();

        public Task<IDbContextTransaction> BeginTransactionAsync(CancellationToken ct = default)
            => throw NotUsed();

        protected override void OnModelCreating(ModelBuilder modelBuilder)
        {
            modelBuilder.Ignore<DoctorServiceAuthorization>();
            modelBuilder.Ignore<AuthSession>();
            modelBuilder.Ignore<AuthVerificationChallenge>();
            modelBuilder.Ignore<Specialty>();
            modelBuilder.Ignore<ServicePrice>();
            modelBuilder.Ignore<PatientFamilyLink>();
            modelBuilder.Ignore<QueueEntry>();
            modelBuilder.Ignore<Payment>();

            modelBuilder.Entity<User>(b =>
            {
                b.HasKey(u => u.Id);
                b.Ignore(u => u.UserRoles);
                b.Ignore(u => u.Staff);
                b.Ignore(u => u.Patient);
                b.Ignore(u => u.AuthSessions);
            });
            modelBuilder.Entity<Role>(b =>
            {
                b.HasKey(r => r.Id);
                b.Ignore(r => r.UserRoles);
                b.Ignore(r => r.RolePermissions);
            });
            modelBuilder.Entity<Permission>(b =>
            {
                b.HasKey(p => p.Id);
                b.Ignore(p => p.RolePermissions);
            });
            modelBuilder.Entity<UserRole>(b =>
            {
                b.HasKey(ur => new { ur.UserId, ur.RoleId });
                b.Ignore(ur => ur.User);
                b.Ignore(ur => ur.Role);
            });
            modelBuilder.Entity<RolePermission>(b =>
            {
                b.HasKey(rp => new { rp.RoleId, rp.PermissionId });
                b.Ignore(rp => rp.Role);
                b.Ignore(rp => rp.Permission);
            });
            modelBuilder.Entity<Patient>(b =>
            {
                b.HasKey(p => p.Id);
                b.Ignore(p => p.User);
            });
            modelBuilder.Entity<Staff>(b =>
            {
                b.HasKey(s => s.Id);
                b.Ignore(s => s.User);
                b.Ignore(s => s.Department);
                b.Ignore(s => s.Doctor);
            });
            modelBuilder.Entity<Doctor>(b =>
            {
                b.HasKey(d => d.Id);
                b.Ignore(d => d.Staff);
                b.Ignore(d => d.Specialty);
                b.Ignore(d => d.ServiceAuthorizations);
                b.Ignore(d => d.ExaminationSlots);
            });
            modelBuilder.Entity<Hospital>(b => b.HasKey(h => h.Id));
            modelBuilder.Entity<Department>(b =>
            {
                b.HasKey(d => d.Id);
                b.Ignore(d => d.Services);
                b.Ignore(d => d.HospitalRooms);
            });
            modelBuilder.Entity<Service>(b =>
            {
                b.HasKey(s => s.Id);
                b.HasOne(s => s.Department).WithMany().HasForeignKey(s => s.DepartmentId);
                b.Ignore(s => s.Specialty);
                b.Ignore(s => s.ServicePrices);
            });
            modelBuilder.Entity<HospitalRoom>(b =>
            {
                b.HasKey(r => r.Id);
                b.HasOne(r => r.Department).WithMany().HasForeignKey(r => r.DepartmentId);
            });
            modelBuilder.Entity<ExaminationSlot>(b =>
            {
                b.HasKey(s => s.Id);
                b.HasOne(s => s.Service).WithMany().HasForeignKey(s => s.ServiceId);
                b.HasOne(s => s.Room).WithMany().HasForeignKey(s => s.RoomId);
                b.HasOne(s => s.Doctor).WithMany().HasForeignKey(s => s.DoctorId);
                b.Ignore(s => s.Appointments);
            });
            modelBuilder.Entity<Appointment>(b =>
            {
                b.HasKey(a => a.Id);
                b.HasOne(a => a.Slot).WithMany().HasForeignKey(a => a.SlotId);
                b.HasOne(a => a.Patient).WithMany().HasForeignKey(a => a.PatientId);
            });
            modelBuilder.Entity<Visit>(b => b.HasKey(v => v.Id));
            modelBuilder.Entity<ScanCode>(b => b.HasKey(s => s.Id));
            modelBuilder.Entity<HospitalPolicy>(b => b.HasKey(p => p.Id));
            modelBuilder.Entity<AuditLog>(b => b.HasKey(a => a.Id));
        }

        private static NotSupportedException NotUsed()
            => new("DbSet này không được dùng trong ScanResolveAppointmentLateSlotTests.");
    }

    private readonly ScanResolveDbContext _db;
    private readonly ScanResolveService _sut;

    public ScanResolveAppointmentLateSlotTests()
    {
        var options = new DbContextOptionsBuilder<ScanResolveDbContext>()
            .UseInMemoryDatabase($"scan-resolve-late-{Guid.NewGuid():N}")
            .Options;
        _db = new ScanResolveDbContext(options);
        _sut = new ScanResolveService(_db, new FixedTimeProvider(BaseLocalTime));
        Seed().GetAwaiter().GetResult();
    }

    [Fact]
    public async Task ResolveAppointment_UsesEffectiveQueueGrace_AndOriginalSlotEnd()
    {
        var response = await _sut.ResolveAsync(_receptionUserId, "AP-23456789BC");

        var target = Assert.IsType<ScanResolveTargetDto>(response.Target);
        Assert.NotNull(target.LateAfter);
        Assert.NotNull(target.SlotEndsAt);
        Assert.Equal(SlotStartsAt.AddMinutes(9), target.LateAfter!.Value);
        Assert.Equal(SlotEndsAt, target.SlotEndsAt!.Value);
        Assert.Equal(SlotStartsAt.AddMinutes(-45), target.CheckInOpensAt!.Value);

        // Đổi grace + check-in early policy → các mốc đổi theo; chứng minh không hard-code.
        var grace = await _db.HospitalPolicies.SingleAsync(
            p => p.PolicyKey == QueuePolicyKeys.GraceMinutes);
        grace.PolicyValue = "{\"minutes\":27}";
        grace.PolicyVersion = 2;
        var early = await _db.HospitalPolicies.SingleAsync(
            p => p.PolicyKey == "checkin_early_minutes");
        early.PolicyValue = "{\"minutes\":15}";
        early.PolicyVersion = 2;
        await _db.SaveChangesAsync();

        var changed = await _sut.ResolveAsync(_receptionUserId, "AP-23456789BC");
        Assert.Equal(SlotStartsAt.AddMinutes(27), changed.Target!.LateAfter!.Value);
        Assert.Equal(SlotEndsAt, changed.Target.SlotEndsAt!.Value);
        Assert.Equal(SlotStartsAt.AddMinutes(-15), changed.Target.CheckInOpensAt!.Value);
    }

    [Fact]
    public async Task ResolveAppointment_WithoutCheckinEarlyPolicy_UsesDefault120Minutes()
    {
        var early = await _db.HospitalPolicies.SingleAsync(
            p => p.PolicyKey == "checkin_early_minutes");
        _db.HospitalPolicies.Remove(early);
        await _db.SaveChangesAsync();

        var response = await _sut.ResolveAsync(_receptionUserId, "AP-23456789BC");

        Assert.Equal(SlotStartsAt.AddMinutes(-120), response.Target!.CheckInOpensAt!.Value);
    }

    [Fact]
    public async Task ScanResolveTargetDto_DefaultsAppointmentWindowFieldsToNull()
    {
        var target = new ScanResolveTargetDto();

        Assert.Null(target.LateAfter);
        Assert.Null(target.SlotEndsAt);
        Assert.Null(target.CheckInOpensAt);
    }

    private long _receptionUserId;

    private async Task Seed()
    {
        var hospital = new Hospital
        {
            HospitalCode = $"SCN{Guid.NewGuid():N}"[..12],
            Name = "Bệnh viện Scan",
            IsActive = true,
        };
        _db.Hospitals.Add(hospital);
        await _db.SaveChangesAsync();

        var patient = new Patient
        {
            PatientCode = $"SCP{Guid.NewGuid():N}"[..12],
            FullName = "Bệnh nhân Scan",
            Gender = "FEMALE",
            Status = "ACTIVE",
        };
        _db.Patients.Add(patient);

        var user = new User
        {
            Email = $"scan-{Guid.NewGuid():N}@medflow.test",
            PasswordHash = "test-only",
            AccountStatus = AccountStatus.ACTIVE,
        };
        _db.Users.Add(user);

        var role = new Role { Code = RoleNames.Reception, Name = "Quầy tiếp đón" };
        var permission = new Permission { Code = PermissionCodes.PatientCheckin };
        _db.Roles.Add(role);
        _db.Permissions.Add(permission);
        await _db.SaveChangesAsync();

        _db.UserRoles.Add(new UserRole { UserId = user.Id, RoleId = role.Id });
        _db.RolePermissions.Add(new RolePermission { RoleId = role.Id, PermissionId = permission.Id });
        _db.Staff.Add(new Staff
        {
            UserId = user.Id,
            HospitalId = hospital.Id,
            StaffCode = $"SCS{Guid.NewGuid():N}"[..12],
            FullName = "Nhân sự quầy",
            Status = "ACTIVE",
        });
        await _db.SaveChangesAsync();
        _receptionUserId = user.Id;

        var service = new Service
        {
            HospitalId = hospital.Id,
            ServiceCode = $"SVC{Guid.NewGuid():N}"[..12],
            Name = "Khám nội tổng quát",
            ServiceType = "EXAMINATION",
            IsActive = true,
        };
        var room = new HospitalRoom
        {
            HospitalId = hospital.Id,
            RoomCode = $"RM{Guid.NewGuid():N}"[..12],
            Name = "Phòng khám",
            RoomType = "EXAMINATION",
            Status = "ACTIVE",
        };
        _db.Services.Add(service);
        _db.HospitalRooms.Add(room);
        await _db.SaveChangesAsync();

        var slot = new ExaminationSlot
        {
            ServiceId = service.Id,
            RoomId = room.Id,
            StartsAt = SlotStartsAt,
            EndsAt = SlotEndsAt,
            Capacity = 10,
            Status = "OPEN",
        };
        _db.ExaminationSlots.Add(slot);
        await _db.SaveChangesAsync();

        var appointment = new Appointment
        {
            AppointmentCode = $"APT{Guid.NewGuid():N}"[..12],
            PatientId = patient.Id,
            SlotId = slot.Id,
            Status = "BOOKED",
            BookedAt = BaseLocalTime,
        };
        _db.Appointments.Add(appointment);
        _db.HospitalPolicies.Add(new HospitalPolicy
        {
            HospitalId = hospital.Id,
            PolicyType = QueuePolicyKeys.PolicyType,
            PolicyKey = QueuePolicyKeys.GraceMinutes,
            PolicyValue = "{\"minutes\":9}",
            PolicyVersion = 1,
            EffectiveFrom = BaseLocalTime.AddDays(-1),
        });
        _db.HospitalPolicies.Add(new HospitalPolicy
        {
            HospitalId = hospital.Id,
            PolicyType = "APPOINTMENT",
            PolicyKey = "checkin_early_minutes",
            PolicyValue = "{\"minutes\":45}",
            PolicyVersion = 1,
            EffectiveFrom = BaseLocalTime.AddDays(-1),
        });
        await _db.SaveChangesAsync();

        _db.ScanCodes.Add(new ScanCode
        {
            Code = "AP-23456789BC",
            TargetType = ScanCodeTargetTypes.Appointment,
            TargetId = appointment.Id,
            HospitalId = hospital.Id,
            CreatedAt = BaseLocalTime,
        });
        await _db.SaveChangesAsync();
    }

    public void Dispose() => _db.Dispose();
}
