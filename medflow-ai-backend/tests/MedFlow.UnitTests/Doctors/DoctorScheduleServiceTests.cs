using MedFlow.Application.DTOs.DoctorSchedule;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Services.Doctors;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Enums;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;

namespace MedFlow.UnitTests.Doctors;

public sealed class DoctorScheduleServiceTests : IDisposable
{
    private sealed class FixedTimeProvider(DateTimeOffset utcNow) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => utcNow;
    }

    private sealed class DoctorScheduleTestDbContext : DbContext, IApplicationDbContext
    {
        public DoctorScheduleTestDbContext(DbContextOptions<DoctorScheduleTestDbContext> options)
            : base(options)
        {
        }

        private static NotSupportedException NotUsed()
            => new("DbSet này không được dùng trong DoctorScheduleServiceTests.");

        public DbSet<User> Users => Set<User>();
        public DbSet<Role> Roles => Set<Role>();
        public DbSet<Permission> Permissions => throw NotUsed();
        public DbSet<UserRole> UserRoles => Set<UserRole>();
        public DbSet<RolePermission> RolePermissions => throw NotUsed();
        public DbSet<Patient> Patients => Set<Patient>();
        public DbSet<Staff> Staff => Set<Staff>();
        public DbSet<Doctor> Doctors => Set<Doctor>();
        public DbSet<DoctorServiceAuthorization> DoctorServiceAuthorizations => throw NotUsed();
        public DbSet<ExaminationSlot> ExaminationSlots => Set<ExaminationSlot>();
        public DbSet<AuthSession> AuthSessions => throw NotUsed();
        public DbSet<AuthVerificationChallenge> AuthVerificationChallenges => throw NotUsed();
        public DbSet<AuditLog> AuditLogs => throw NotUsed();
        public DbSet<Hospital> Hospitals => Set<Hospital>();
        public DbSet<Department> Departments => Set<Department>();
        public DbSet<HospitalRoom> HospitalRooms => Set<HospitalRoom>();
        public DbSet<Specialty> Specialties => Set<Specialty>();
        public DbSet<Service> Services => Set<Service>();
        public DbSet<ServicePrice> ServicePrices => throw NotUsed();
        public DbSet<HospitalPolicy> HospitalPolicies => throw NotUsed();
        public DbSet<Appointment> Appointments => Set<Appointment>();
        public DbSet<PatientFamilyLink> PatientFamilyLinks => throw NotUsed();
        public DbSet<Visit> Visits => Set<Visit>();
        public DbSet<QueueEntry> QueueEntries => throw NotUsed();
        public DbSet<Payment> Payments => throw NotUsed();

        public Task<IDbContextTransaction> BeginTransactionAsync(CancellationToken ct = default)
            => Database.BeginTransactionAsync(ct);

        protected override void OnModelCreating(ModelBuilder modelBuilder)
        {
            modelBuilder.Ignore<Permission>();
            modelBuilder.Ignore<RolePermission>();
            modelBuilder.Ignore<DoctorServiceAuthorization>();
            modelBuilder.Ignore<AuthSession>();
            modelBuilder.Ignore<AuthVerificationChallenge>();
            modelBuilder.Ignore<AuditLog>();
            modelBuilder.Ignore<ServicePrice>();
            modelBuilder.Ignore<HospitalPolicy>();
            modelBuilder.Ignore<PatientFamilyLink>();
            modelBuilder.Ignore<QueueEntry>();
            modelBuilder.Ignore<Payment>();

            modelBuilder.Entity<User>().HasKey(u => u.Id);
            modelBuilder.Entity<Role>().HasKey(r => r.Id);
            modelBuilder.Entity<UserRole>().HasKey(ur => new { ur.UserId, ur.RoleId });
            modelBuilder.Entity<Patient>().HasKey(p => p.Id);
            modelBuilder.Entity<Staff>(b =>
            {
                b.HasKey(s => s.Id);
                b.HasOne(s => s.User).WithOne(u => u.Staff).HasForeignKey<Staff>(s => s.UserId);
                b.HasOne(s => s.Department).WithMany().HasForeignKey(s => s.DepartmentId);
            });
            modelBuilder.Entity<Hospital>().HasKey(h => h.Id);
            modelBuilder.Entity<Department>().HasKey(d => d.Id);
            modelBuilder.Entity<HospitalRoom>(b =>
            {
                b.HasKey(r => r.Id);
                b.HasOne(r => r.Department).WithMany(d => d.HospitalRooms).HasForeignKey(r => r.DepartmentId);
            });
            modelBuilder.Entity<Specialty>().HasKey(s => s.Id);
            modelBuilder.Entity<Doctor>(b =>
            {
                b.HasKey(d => d.Id);
                b.HasOne(d => d.Staff).WithOne(s => s.Doctor).HasForeignKey<Doctor>(d => d.StaffId);
                b.HasOne(d => d.Specialty).WithMany().HasForeignKey(d => d.SpecialtyId);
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
                b.HasOne(s => s.Doctor).WithMany(d => d.ExaminationSlots).HasForeignKey(s => s.DoctorId);
                b.HasOne(s => s.Service).WithMany().HasForeignKey(s => s.ServiceId);
                b.HasOne(s => s.Room).WithMany().HasForeignKey(s => s.RoomId);
            });
            modelBuilder.Entity<Appointment>(b =>
            {
                b.HasKey(a => a.Id);
                b.HasOne(a => a.Slot).WithMany(s => s.Appointments).HasForeignKey(a => a.SlotId);
                b.HasOne(a => a.Patient).WithMany().HasForeignKey(a => a.PatientId);
            });
            modelBuilder.Entity<Visit>().HasKey(v => v.Id);
        }
    }

    private static readonly DateTimeOffset FixedNowUtc = new(2026, 12, 2, 3, 0, 0, TimeSpan.Zero);
    private static readonly DateOnly Today = new(2026, 12, 2);

    private readonly DoctorScheduleTestDbContext _db;
    private readonly DoctorScheduleService _sut;

    public DoctorScheduleServiceTests()
    {
        var options = new DbContextOptionsBuilder<DoctorScheduleTestDbContext>()
            .UseInMemoryDatabase($"DoctorScheduleTests_{Guid.NewGuid()}")
            .Options;

        _db = new DoctorScheduleTestDbContext(options);
        SeedData(_db);
        _sut = new DoctorScheduleService(_db, new FixedTimeProvider(FixedNowUtc));
    }

    public void Dispose() => _db.Dispose();

    private static void SeedData(DoctorScheduleTestDbContext db)
    {
        db.Hospitals.AddRange(
            new Hospital { Id = 1, HospitalCode = "HOS-A", Name = "Bệnh viện A", IsActive = true },
            new Hospital { Id = 2, HospitalCode = "HOS-B", Name = "Bệnh viện B", IsActive = true });

        db.Departments.AddRange(
            new Department { Id = 1, HospitalId = 1, DepartmentCode = "DEPT-A", Name = "Khoa A", IsActive = true },
            new Department { Id = 2, HospitalId = 2, DepartmentCode = "DEPT-B", Name = "Khoa B", IsActive = true });

        db.Specialties.AddRange(
            new Specialty { Id = 1, SpecialtyCode = "CARD", Name = "Tim mạch", IsActive = true });

        db.HospitalRooms.AddRange(
            new HospitalRoom
            {
                Id = 1,
                HospitalId = 1,
                DepartmentId = 1,
                RoomCode = "RM-A",
                Name = "Khám A",
                RoomType = "EXAMINATION",
                Location = "Tầng 1",
                Capacity = 5,
                Status = "ACTIVE",
            },
            new HospitalRoom
            {
                Id = 2,
                HospitalId = 2,
                DepartmentId = 2,
                RoomCode = "RM-B",
                Name = "Khám B",
                RoomType = "EXAMINATION",
                Location = "Tầng 2",
                Capacity = 5,
                Status = "ACTIVE",
            });

        db.Services.AddRange(
            new Service { Id = 1, HospitalId = 1, DepartmentId = 1, ServiceCode = "SVC-A", Name = "Khám A", ServiceType = "EXAMINATION", IsActive = true },
            new Service { Id = 2, HospitalId = 2, DepartmentId = 2, ServiceCode = "SVC-B", Name = "Khám B", ServiceType = "EXAMINATION", IsActive = true });

        db.Roles.AddRange(
            new Role { Id = 2, Code = "DOCTOR", Name = "Bác sĩ" },
            new Role { Id = 6, Code = "HOSPITAL_ADMIN", Name = "Quản trị bệnh viện" },
            new Role { Id = 7, Code = "SYSTEM_ADMIN", Name = "Quản trị hệ thống" });

        db.Users.AddRange(
            new User { Id = 3, Email = "doctor.a@medflow.test", AccountStatus = AccountStatus.ACTIVE },
            new User { Id = 4, Email = "doctor.b@medflow.test", AccountStatus = AccountStatus.ACTIVE },
            new User { Id = 11, Email = "admin.a@medflow.test", AccountStatus = AccountStatus.ACTIVE },
            new User { Id = 12, Email = "admin.b@medflow.test", AccountStatus = AccountStatus.ACTIVE },
            new User { Id = 13, Email = "sysadmin@medflow.test", AccountStatus = AccountStatus.ACTIVE });

        db.UserRoles.AddRange(
            new UserRole { UserId = 3, RoleId = 2 },
            new UserRole { UserId = 4, RoleId = 2 },
            new UserRole { UserId = 11, RoleId = 6 },
            new UserRole { UserId = 12, RoleId = 6 },
            new UserRole { UserId = 13, RoleId = 7 });

        db.Staff.AddRange(
            new Staff { Id = 1, UserId = 3, HospitalId = 1, DepartmentId = 1, StaffCode = "STF-A1", FullName = "BS Nguyễn Văn A", Status = "ACTIVE" },
            new Staff { Id = 2, UserId = 4, HospitalId = 2, DepartmentId = 2, StaffCode = "STF-B1", FullName = "BS Trần Văn B", Status = "ACTIVE" },
            new Staff { Id = 9, UserId = 11, HospitalId = 1, DepartmentId = 1, StaffCode = "STF-ADMA", FullName = "QL A", Status = "ACTIVE" },
            new Staff { Id = 10, UserId = 12, HospitalId = 2, DepartmentId = 2, StaffCode = "STF-ADMB", FullName = "QL B", Status = "ACTIVE" });

        db.Doctors.AddRange(
            new Doctor
            {
                Id = 1,
                StaffId = 1,
                HospitalId = 1,
                DoctorCode = "DOC-A",
                SpecialtyId = 1,
                ProfessionalTitle = "BS.CKI",
                QualificationsSummary = "Bác sĩ chuyên khoa I",
                LicenseNumber = "LIC-A",
                YearsOfExperience = 10,
                IsActive = true,
            },
            new Doctor
            {
                Id = 2,
                StaffId = 2,
                HospitalId = 2,
                DoctorCode = "DOC-B",
                SpecialtyId = 1,
                ProfessionalTitle = "ThS",
                IsActive = true,
            });

        db.Patients.AddRange(
            new Patient { Id = 1, PatientCode = "PAT-01", FullName = "Nguyễn Bệnh Nhân 1", Status = "ACTIVE" },
            new Patient { Id = 2, PatientCode = "PAT-02", FullName = "Nguyễn Bệnh Nhân 2", Status = "ACTIVE" },
            new Patient { Id = 3, PatientCode = "PAT-03", FullName = "Nguyễn Bệnh Nhân 3", Status = "ACTIVE" });

        db.ExaminationSlots.AddRange(
            new ExaminationSlot
            {
                Id = 1,
                DoctorId = 1,
                ServiceId = 1,
                RoomId = 1,
                StartsAt = new DateTime(2026, 12, 3, 9, 0, 0, DateTimeKind.Unspecified),
                EndsAt = new DateTime(2026, 12, 3, 9, 30, 0, DateTimeKind.Unspecified),
                Capacity = 3,
                Status = "OPEN",
            },
            new ExaminationSlot
            {
                Id = 2,
                DoctorId = 1,
                ServiceId = 1,
                RoomId = 1,
                StartsAt = new DateTime(2026, 12, 3, 10, 0, 0, DateTimeKind.Unspecified),
                EndsAt = new DateTime(2026, 12, 3, 10, 30, 0, DateTimeKind.Unspecified),
                Capacity = 3,
                Status = "CLOSED",
            },
            new ExaminationSlot
            {
                Id = 3,
                DoctorId = 1,
                ServiceId = 1,
                RoomId = 1,
                StartsAt = new DateTime(2026, 12, 10, 9, 0, 0, DateTimeKind.Unspecified),
                EndsAt = new DateTime(2026, 12, 10, 9, 30, 0, DateTimeKind.Unspecified),
                Capacity = 3,
                Status = "OPEN",
            },
            new ExaminationSlot
            {
                Id = 4,
                DoctorId = 2,
                ServiceId = 2,
                RoomId = 2,
                StartsAt = new DateTime(2026, 12, 3, 9, 0, 0, DateTimeKind.Unspecified),
                EndsAt = new DateTime(2026, 12, 3, 9, 30, 0, DateTimeKind.Unspecified),
                Capacity = 3,
                Status = "OPEN",
            });

        db.Appointments.AddRange(
            new Appointment
            {
                Id = 1,
                AppointmentCode = "APT-01",
                PatientId = 1,
                SlotId = 1,
                Status = "CONFIRMED",
                BookedAt = new DateTime(2026, 12, 1, 8, 0, 0, DateTimeKind.Unspecified),
            },
            new Appointment
            {
                Id = 2,
                AppointmentCode = "APT-02",
                PatientId = 2,
                SlotId = 1,
                Status = "CANCELLED",
                BookedAt = new DateTime(2026, 12, 1, 8, 5, 0, DateTimeKind.Unspecified),
            },
            new Appointment
            {
                Id = 3,
                AppointmentCode = "APT-03",
                PatientId = 3,
                SlotId = 1,
                Status = "BOOKED",
                BookedAt = new DateTime(2026, 12, 1, 8, 10, 0, DateTimeKind.Unspecified),
            });

        db.Visits.Add(new Visit
        {
            Id = 1,
            VisitCode = "VIS-01",
            PatientId = 1,
            AppointmentId = 1,
            AssignedDoctorId = 1,
            Status = "IN_CONSULTATION",
            CheckedInAt = new DateTime(2026, 12, 3, 8, 50, 0, DateTimeKind.Unspecified),
        });

        db.SaveChanges();
    }

    [Fact]
    public async Task GetSchedule_DoctorOwn_ReturnsOnlyRangeSlotsWithRoomAndService()
    {
        var result = await _sut.GetScheduleAsync(
            3,
            new GetDoctorScheduleRequest(FromDate: Today.AddDays(1), ToDate: Today.AddDays(1)));

        Assert.Equal(1L, result.DoctorId);
        Assert.Equal("DOC-A", result.DoctorCode);
        Assert.Equal("2026-12-03", result.FromDate);
        Assert.Equal("2026-12-03", result.ToDate);
        Assert.Equal(2, result.Shifts.Count);

        var openShift = result.Shifts[0];
        Assert.Equal(1L, openShift.ShiftId);
        Assert.Equal("2026-12-03", openShift.Date);
        Assert.Equal("Thứ Năm", openShift.DayOfWeek);
        Assert.Equal("09:00", openShift.StartTime);
        Assert.Equal("09:30", openShift.EndTime);
        Assert.Equal("RM-A", openShift.RoomCode);
        Assert.Equal("Phòng RM-A - Tầng 1", openShift.Room);
        Assert.Equal("SVC-A", openShift.ServiceCode);
        Assert.Equal("Khám A", openShift.ServiceName);
        Assert.Equal(3, openShift.Capacity);
        Assert.Equal(2, openShift.BookedCount);
        Assert.Equal("OPEN", openShift.Status);
        Assert.Equal("Đang mở", openShift.StatusLabel);

        Assert.Equal("CLOSED", result.Shifts[1].Status);
    }

    [Fact]
    public async Task GetSchedule_DefaultRange_ReturnsSevenDayWindow()
    {
        var result = await _sut.GetScheduleAsync(3, new GetDoctorScheduleRequest());

        Assert.Equal("2026-12-02", result.FromDate);
        Assert.Equal("2026-12-08", result.ToDate);
        Assert.Equal(2, result.Shifts.Count);
    }

    [Theory]
    [InlineData("2026-12-05", "2026-12-01")]
    [InlineData("2026-12-01", "2027-02-01")]
    public async Task GetSchedule_InvalidRange_ThrowsValidation(string from, string to)
    {
        var request = new GetDoctorScheduleRequest(
            FromDate: DateOnly.Parse(from),
            ToDate: DateOnly.Parse(to));

        await Assert.ThrowsAsync<ValidationException>(() => _sut.GetScheduleAsync(3, request));
    }

    [Fact]
    public async Task GetSchedule_DoctorRequestsAnotherDoctor_ThrowsForbidden()
    {
        await Assert.ThrowsAsync<ForbiddenException>(() => _sut.GetScheduleAsync(
            3,
            new GetDoctorScheduleRequest(DoctorId: 2, FromDate: Today.AddDays(1), ToDate: Today.AddDays(1))));
    }

    [Fact]
    public async Task GetSchedule_HospitalAdmin_AllowsOwnHospitalAndBlocksOtherHospital()
    {
        var ownHospital = await _sut.GetScheduleAsync(
            11,
            new GetDoctorScheduleRequest(DoctorId: 1, FromDate: Today.AddDays(1), ToDate: Today.AddDays(1)));

        Assert.Equal(1L, ownHospital.DoctorId);

        await Assert.ThrowsAsync<ForbiddenException>(() => _sut.GetScheduleAsync(
            11,
            new GetDoctorScheduleRequest(DoctorId: 2, FromDate: Today.AddDays(1), ToDate: Today.AddDays(1))));
    }

    [Fact]
    public async Task GetSchedule_HospitalAdminWithoutDoctorId_ThrowsValidation()
    {
        await Assert.ThrowsAsync<ValidationException>(() =>
            _sut.GetScheduleAsync(11, new GetDoctorScheduleRequest()));
    }

    [Fact]
    public async Task GetShiftPatients_ReturnsRegisteredPatientsWithoutSensitivePii()
    {
        var result = await _sut.GetShiftPatientsAsync(3, 1, new GetShiftPatientsRequest());

        Assert.Equal(1L, result.ShiftId);
        Assert.Equal("2026-12-03", result.Date);
        Assert.Equal("09:00", result.StartTime);
        Assert.Equal("09:30", result.EndTime);
        Assert.Equal(1L, result.DoctorId);
        Assert.Equal("BS.CKI Nguyễn Văn A", result.DoctorName);
        Assert.Equal("RM-A", result.RoomCode);
        Assert.Equal("Khám A", result.ServiceName);
        Assert.Equal(2, result.Patients.Count);

        var first = result.Patients[0];
        Assert.Equal("APT-01", first.AppointmentCode);
        Assert.Equal("PAT-01", first.PatientCode);
        Assert.Equal("Nguyễn Bệnh Nhân 1", first.PatientName);
        Assert.Equal("IN_CONSULTATION", first.Status);
        Assert.Equal("CONFIRMED", first.AppointmentStatus);
        Assert.Equal("IN_CONSULTATION", first.VisitStatus);
        Assert.Equal("09:00", first.ScheduledTime);

        var second = result.Patients[1];
        Assert.Equal("PAT-03", second.PatientCode);
        Assert.Equal("BOOKED", second.Status);
        Assert.Null(second.VisitStatus);

        Assert.DoesNotContain(
            typeof(ShiftPatientDto).GetProperties(),
            p => p.Name.Contains("Phone", StringComparison.OrdinalIgnoreCase) ||
                 p.Name.Contains("Address", StringComparison.OrdinalIgnoreCase) ||
                 p.Name.Contains("Birth", StringComparison.OrdinalIgnoreCase));
    }

    [Fact]
    public async Task GetShiftPatients_SlotOfAnotherDoctor_ThrowsForbidden()
    {
        await Assert.ThrowsAsync<ForbiddenException>(() =>
            _sut.GetShiftPatientsAsync(3, 4, new GetShiftPatientsRequest()));
    }

    [Fact]
    public async Task GetProfile_DoctorOwn_ReturnsDoctorStaffAndContactFields()
    {
        var result = await _sut.GetProfileAsync(3, new GetDoctorProfileRequest());

        Assert.Equal(1L, result.DoctorId);
        Assert.Equal(3L, result.UserId);
        Assert.Equal("DOC-A", result.DoctorCode);
        Assert.Equal("STF-A1", result.StaffCode);
        Assert.Equal("BS Nguyễn Văn A", result.FullName);
        Assert.Equal("BS.CKI Nguyễn Văn A", result.DisplayName);
        Assert.Equal("BS.CKI", result.ProfessionalTitle);
        Assert.Equal("Tim mạch", result.SpecialtyName);
        Assert.Equal("Khoa A", result.DepartmentName);
        Assert.Equal("HOS-A", result.HospitalCode);
        Assert.Equal("doctor.a@medflow.test", result.Email);
        Assert.Null(result.Phone);
        Assert.Equal("LIC-A", result.LicenseNumber);
        Assert.True(result.IsActive);
    }

    [Fact]
    public async Task GetProfile_HospitalAdminSameHospitalAllowed_OtherHospitalBlocked()
    {
        var ownHospital = await _sut.GetProfileAsync(11, new GetDoctorProfileRequest(DoctorId: 1));
        Assert.Equal("DOC-A", ownHospital.DoctorCode);

        await Assert.ThrowsAsync<ForbiddenException>(() =>
            _sut.GetProfileAsync(11, new GetDoctorProfileRequest(DoctorId: 2)));
    }
}
