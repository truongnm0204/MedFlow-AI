using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Kpi;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Services.Kpi;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Enums;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;

namespace MedFlow.UnitTests.Kpi;

public sealed class KpiDashboardServiceTests : IDisposable
{
    private static readonly DateTime FixedNowUtc = new(2026, 12, 2, 3, 0, 0, DateTimeKind.Utc);
    private static readonly DateOnly Day = new(2026, 12, 2);
    private static readonly DateTime DayStart = Day.ToDateTime(TimeOnly.MinValue, DateTimeKind.Unspecified);

    private sealed class FixedTimeProvider(DateTimeOffset nowUtc) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => nowUtc;
        public override TimeZoneInfo LocalTimeZone => TimeZoneInfo.Utc;
    }

    private sealed class KpiTestDbContext(DbContextOptions<KpiTestDbContext> options)
        : DbContext(options), IApplicationDbContext
    {
        private static NotSupportedException NotUsed() =>
            new("Not needed for KpiDashboardService unit tests.");

        public DbSet<User> Users => Set<User>();
        public DbSet<Role> Roles => Set<Role>();
        public DbSet<Permission> Permissions => Set<Permission>();
        public DbSet<UserRole> UserRoles => Set<UserRole>();
        public DbSet<RolePermission> RolePermissions => Set<RolePermission>();
        public DbSet<Patient> Patients => throw NotUsed();
        public DbSet<Staff> Staff => Set<Staff>();
        public DbSet<Doctor> Doctors => Set<Doctor>();
        public DbSet<DoctorServiceAuthorization> DoctorServiceAuthorizations => throw NotUsed();
        public DbSet<ExaminationSlot> ExaminationSlots => Set<ExaminationSlot>();
        public DbSet<AuthSession> AuthSessions => throw NotUsed();
        public DbSet<AuthVerificationChallenge> AuthVerificationChallenges => throw NotUsed();
        public DbSet<AuditLog> AuditLogs => Set<AuditLog>();
        public DbSet<Hospital> Hospitals => Set<Hospital>();
        public DbSet<Department> Departments => throw NotUsed();
        public DbSet<HospitalRoom> HospitalRooms => Set<HospitalRoom>();
        public DbSet<Specialty> Specialties => throw NotUsed();
        public DbSet<Service> Services => Set<Service>();
        public DbSet<ServicePrice> ServicePrices => throw NotUsed();
        public DbSet<HospitalPolicy> HospitalPolicies => throw NotUsed();
        public DbSet<Appointment> Appointments => Set<Appointment>();
        public DbSet<PatientFamilyLink> PatientFamilyLinks => throw NotUsed();
        public DbSet<Visit> Visits => Set<Visit>();
        public DbSet<QueueEntry> QueueEntries => Set<QueueEntry>();
        public DbSet<Payment> Payments => Set<Payment>();
        public DbSet<DiagnosticOrder> DiagnosticOrders => Set<DiagnosticOrder>();

        public Task<IDbContextTransaction> BeginTransactionAsync(CancellationToken ct = default)
            => Database.BeginTransactionAsync(ct);

        protected override void OnModelCreating(ModelBuilder modelBuilder)
        {
            modelBuilder.Ignore<Patient>();
            modelBuilder.Ignore<DoctorServiceAuthorization>();
            modelBuilder.Ignore<AuthSession>();
            modelBuilder.Ignore<AuthVerificationChallenge>();
            modelBuilder.Ignore<Department>();
            modelBuilder.Ignore<Specialty>();
            modelBuilder.Ignore<ServicePrice>();
            modelBuilder.Ignore<HospitalPolicy>();
            modelBuilder.Ignore<PatientFamilyLink>();

            modelBuilder.Entity<User>().HasKey(user => user.Id);
            modelBuilder.Entity<User>().Ignore(user => user.Patient);
            modelBuilder.Entity<User>().Ignore(user => user.Staff);
            modelBuilder.Entity<User>().Ignore(user => user.AuthSessions);

            modelBuilder.Entity<Role>().HasKey(role => role.Id);
            modelBuilder.Entity<Role>().Ignore(role => role.UserRoles);
            modelBuilder.Entity<Role>().Ignore(role => role.RolePermissions);
            modelBuilder.Entity<Permission>().HasKey(permission => permission.Id);
            modelBuilder.Entity<Permission>().Ignore(permission => permission.RolePermissions);
            modelBuilder.Entity<UserRole>().HasKey(userRole => new { userRole.UserId, userRole.RoleId });
            modelBuilder.Entity<UserRole>().Ignore(userRole => userRole.User);
            modelBuilder.Entity<UserRole>().Ignore(userRole => userRole.Role);
            modelBuilder.Entity<RolePermission>().HasKey(rolePermission => new
            {
                rolePermission.RoleId,
                rolePermission.PermissionId,
            });
            modelBuilder.Entity<RolePermission>().Ignore(rolePermission => rolePermission.Role);
            modelBuilder.Entity<RolePermission>().Ignore(rolePermission => rolePermission.Permission);

            modelBuilder.Entity<Hospital>().HasKey(hospital => hospital.Id);

            modelBuilder.Entity<Staff>().HasKey(staff => staff.Id);
            modelBuilder.Entity<Staff>().Ignore(staff => staff.User);
            modelBuilder.Entity<Staff>().Ignore(staff => staff.Department);
            modelBuilder.Entity<Staff>().Ignore(staff => staff.Doctor);

            modelBuilder.Entity<Doctor>().HasKey(doctor => doctor.Id);
            modelBuilder.Entity<Doctor>().Ignore(doctor => doctor.Specialty);
            modelBuilder.Entity<Doctor>().Ignore(doctor => doctor.ServiceAuthorizations);
            modelBuilder.Entity<Doctor>().Ignore(doctor => doctor.ExaminationSlots);
            modelBuilder.Entity<Doctor>()
                .HasOne(doctor => doctor.Staff)
                .WithOne(staff => staff.Doctor)
                .HasForeignKey<Doctor>(doctor => doctor.StaffId);

            modelBuilder.Entity<HospitalRoom>().HasKey(room => room.Id);
            modelBuilder.Entity<HospitalRoom>().Ignore(room => room.Department);

            modelBuilder.Entity<Service>().HasKey(service => service.Id);
            modelBuilder.Entity<Service>().Ignore(service => service.Department);
            modelBuilder.Entity<Service>().Ignore(service => service.Specialty);
            modelBuilder.Entity<Service>().Ignore(service => service.ServicePrices);

            modelBuilder.Entity<ExaminationSlot>().HasKey(slot => slot.Id);
            modelBuilder.Entity<ExaminationSlot>().Ignore(slot => slot.Service);
            modelBuilder.Entity<ExaminationSlot>().Ignore(slot => slot.Doctor);
            modelBuilder.Entity<ExaminationSlot>().Ignore(slot => slot.Room);
            modelBuilder.Entity<ExaminationSlot>().Ignore(slot => slot.Appointments);

            modelBuilder.Entity<Appointment>().HasKey(appointment => appointment.Id);
            modelBuilder.Entity<Appointment>().Ignore(appointment => appointment.Slot);
            modelBuilder.Entity<Appointment>().Ignore(appointment => appointment.Patient);

            modelBuilder.Entity<Visit>().HasKey(visit => visit.Id);
            modelBuilder.Entity<QueueEntry>().HasKey(entry => entry.Id);
            modelBuilder.Entity<Payment>().HasKey(payment => payment.Id);
            modelBuilder.Entity<DiagnosticOrder>().HasKey(order => order.Id);
            modelBuilder.Entity<AuditLog>().HasKey(log => log.Id);
            modelBuilder.Entity<AuditLog>().Ignore(log => log.ActorUser);
        }
    }

    private readonly KpiTestDbContext _db;
    private readonly KpiDashboardService _service;

    public KpiDashboardServiceTests()
    {
        var options = new DbContextOptionsBuilder<KpiTestDbContext>()
            .UseInMemoryDatabase($"KpiDashboardTests_{Guid.NewGuid():N}")
            .Options;

        _db = new KpiTestDbContext(options);
        Seed();
        _service = new KpiDashboardService(_db, new FixedTimeProvider(new DateTimeOffset(FixedNowUtc)));
    }

    [Fact]
    public async Task DoctorKpis_Day_ComputesEveryMetricOnce()
    {
        var result = await _service.GetDoctorKpisAsync(11, new GetKpiDashboardRequest("DAY", Day));

        Assert.Equal(31, result.DoctorId);
        Assert.Equal("DOC-31", result.DoctorCode);
        Assert.Equal(Day, result.Range.FromDate);
        Assert.Equal(Day, result.Range.ToDate);

        var stats = result.Stats;
        Assert.Equal(3, stats.AssignedPatients);
        Assert.Equal(1, stats.WaitingNow);
        Assert.Equal(1, stats.InDiagnosticsNow);
        Assert.Equal(20.0, stats.AverageConsultationMinutes);
        Assert.Equal(10.0, stats.AverageWaitMinutes);
        Assert.Equal(1, stats.CompletedInPeriod);
        Assert.Equal(2, stats.DiagnosticVisitCount);
        Assert.Equal(3, stats.AssignedVisitCount);
        Assert.Equal(66.7, stats.DiagnosticOrderRatePercent);
        Assert.Equal(1, Hour(stats.VisitsByHour, 9));
        Assert.Equal(0, Hour(stats.VisitsByHour, 10));
    }

    [Fact]
    public async Task DoctorKpis_Week_ExtendsRangeWithoutCountingQueueEntriesAsVisits()
    {
        var result = await _service.GetDoctorKpisAsync(
            11,
            new GetKpiDashboardRequest("WEEK", new DateOnly(2026, 12, 2)));

        Assert.Equal(new DateOnly(2026, 11, 30), result.Range.FromDate);
        Assert.Equal(new DateOnly(2026, 12, 6), result.Range.ToDate);

        var stats = result.Stats;
        Assert.Equal(4, stats.AssignedPatients);
        Assert.Equal(4, stats.AssignedVisitCount);
        Assert.Equal(2, stats.CompletedInPeriod);
        Assert.Equal(20.0, stats.AverageConsultationMinutes);
        Assert.Equal(5.0, stats.AverageWaitMinutes);
        Assert.Equal(50.0, stats.DiagnosticOrderRatePercent);
        Assert.Equal(2, Hour(stats.VisitsByHour, 9));
    }

    [Fact]
    public async Task ReceptionKpis_Day_ComputesEveryMetricSeparatedByEntity()
    {
        var result = await _service.GetReceptionKpisAsync(12, new GetKpiDashboardRequest("DAY", Day));

        var stats = result.Stats;
        Assert.Equal(1, stats.AppointmentsAwaitingCheckIn);
        Assert.Equal(5, stats.IntakeCapacity.SlotCapacity);
        Assert.Equal(3, stats.IntakeCapacity.BookedAppointments);
        Assert.Equal(4, stats.IntakeCapacity.IntakeVisits);
        Assert.Equal(80.0, stats.IntakeCapacity.UtilizationPercent);
        Assert.Equal(1, stats.EarlyBackfillCount);
        Assert.Equal(1, stats.LateRecoveryCount);
        Assert.Equal(4, stats.DueAppointments);
        Assert.Equal(1, stats.NoShowAppointments);
        Assert.Equal(25.0, stats.NoShowRatePercent);
        Assert.Equal(2, stats.WalkInVisits);
        Assert.Equal(2, stats.ScheduledVisits);
        Assert.Equal(1, stats.ArrivalBreakdown.Early);
        Assert.Equal(1, stats.ArrivalBreakdown.OnTimeOrGrace);
        Assert.Equal(1, stats.ArrivalBreakdown.Late);
        Assert.Equal(1, Hour(stats.CheckInsByHour, 8));
        Assert.Equal(2, Hour(stats.CheckInsByHour, 9));
        Assert.Equal(1, Hour(stats.CheckInsByHour, 10));

        Assert.Equal(3, stats.PaymentsCollected.Count);
        Assert.Equal(1_349_000m, stats.PaymentsCollected.TotalAmount);
        Assert.Equal(1_149_000m, stats.PaymentsCollected.CashAmount);
        Assert.Equal(200_000m, stats.PaymentsCollected.VietQrAmount);
        Assert.Equal(0m, stats.PaymentsCollected.OtherAmount);
    }

    [Fact]
    public async Task ReceptionKpis_Week_UsesWeeklyAppointmentsSlotsAndPayments()
    {
        var result = await _service.GetReceptionKpisAsync(
            12,
            new GetKpiDashboardRequest("WEEK", new DateOnly(2026, 12, 2)));

        var stats = result.Stats;
        Assert.Equal(2, stats.AppointmentsAwaitingCheckIn);
        Assert.Equal(9, stats.IntakeCapacity.SlotCapacity);
        Assert.Equal(4, stats.IntakeCapacity.BookedAppointments);
        Assert.Equal(5, stats.IntakeCapacity.IntakeVisits);
        Assert.Equal(55.6, stats.IntakeCapacity.UtilizationPercent);
        Assert.Equal(1, stats.EarlyBackfillCount);
        Assert.Equal(1, stats.LateRecoveryCount);
        Assert.Equal(1, stats.ArrivalBreakdown.Early);
        Assert.Equal(2, stats.ArrivalBreakdown.OnTimeOrGrace);
        Assert.Equal(1, stats.ArrivalBreakdown.Late);
        Assert.Equal(3, Hour(stats.CheckInsByHour, 9));
        Assert.Equal(4, stats.PaymentsCollected.Count);
        Assert.Equal(1_449_000m, stats.PaymentsCollected.TotalAmount);
        Assert.Equal(1_249_000m, stats.PaymentsCollected.CashAmount);
    }

    [Fact]
    public async Task AdminKpis_Day_ComputesRoomUtilizationAndDoctorCapacity()
    {
        var result = await _service.GetAdminKpisAsync(13, new GetKpiDashboardRequest("DAY", Day));

        var stats = result.Stats;
        Assert.Equal(3, stats.RoomUtilization.ActiveRooms);
        Assert.Equal(2, stats.RoomUtilization.RoomsUsed);
        Assert.Equal(66.7, stats.RoomUtilization.UtilizationPercent);

        Assert.Equal(2, stats.DoctorCapacity.ActiveDoctors);
        Assert.Equal(2, stats.DoctorCapacity.DoctorsWithSlots);
        Assert.Equal(5, stats.DoctorCapacity.SlotCapacity);
        Assert.Equal(3, stats.DoctorCapacity.BookedAppointments);
        Assert.Equal(60.0, stats.DoctorCapacity.SlotUtilizationPercent);
        Assert.Equal(2, stats.DoctorCapacity.CompletedVisits);
        Assert.Equal(1.0, stats.DoctorCapacity.CompletedVisitsPerDoctor);
        Assert.NotNull(stats.VisitsByHour);
        Assert.Equal(24, stats.VisitsByHour.Count);
    }

    [Fact]
    public async Task AdminKpis_DepartmentFilter_ScopesRoomsAndDoctorsToDepartment()
    {
        var result = await _service.GetAdminKpisAsync(
            13,
            new GetKpiDashboardRequest("DAY", Day, DepartmentId: 9999));

        Assert.Equal(0, result.Stats.RoomUtilization.ActiveRooms);
        Assert.Equal(0, result.Stats.RoomUtilization.RoomsUsed);
        Assert.Equal(0, result.Stats.DoctorCapacity.ActiveDoctors);
        Assert.Equal(0, result.Stats.DoctorCapacity.CompletedVisits);
    }

    [Fact]
    public async Task AdminKpis_Week_UsesWeeklySlotsAndCompletedVisits()
    {
        var result = await _service.GetAdminKpisAsync(
            13,
            new GetKpiDashboardRequest("WEEK", new DateOnly(2026, 12, 2)));

        var stats = result.Stats;
        Assert.Equal(9, stats.DoctorCapacity.SlotCapacity);
        Assert.Equal(4, stats.DoctorCapacity.BookedAppointments);
        Assert.Equal(44.4, stats.DoctorCapacity.SlotUtilizationPercent);
        Assert.Equal(3, stats.DoctorCapacity.CompletedVisits);
        Assert.Equal(1.5, stats.DoctorCapacity.CompletedVisitsPerDoctor);
    }

    [Theory]
    [InlineData(null, null, "DAY", 2026, 12, 2, 2026, 12, 2)]
    [InlineData("WEEK", null, "WEEK", 2026, 11, 30, 2026, 12, 6)]
    [InlineData("day", "2026-12-01", "DAY", 2026, 12, 1, 2026, 12, 1)]
    public void ResolveRange_NormalizesPeriodAndAnchor(
        string? period,
        string? dateText,
        string expectedPeriod,
        int fromYear,
        int fromMonth,
        int fromDay,
        int toYear,
        int toMonth,
        int toDay)
    {
        DateOnly? date = dateText is null ? null : DateOnly.Parse(dateText, System.Globalization.CultureInfo.InvariantCulture);

        var range = KpiMetrics.ResolveRange(period, date, Day);

        Assert.Equal(expectedPeriod, range.Period);
        Assert.Equal(new DateOnly(fromYear, fromMonth, fromDay), range.FromDate);
        Assert.Equal(new DateOnly(toYear, toMonth, toDay), range.ToDate);
    }

    [Fact]
    public void ResolveRange_RejectsUnknownPeriod()
    {
        Assert.Throws<ValidationException>(() => KpiMetrics.ResolveRange("MONTH", Day, Day));
    }

    [Fact]
    public async Task DoctorKpis_RejectsNonDoctorRole()
    {
        await Assert.ThrowsAsync<ForbiddenException>(() =>
            _service.GetDoctorKpisAsync(12, new GetKpiDashboardRequest()));
    }

    private static int Hour(IReadOnlyList<KpiHourlyPointDto> points, int hour)
        => Assert.Single(points, point => point.Hour == hour).Count;

    private void Seed()
    {
        _db.Hospitals.Add(new Hospital
        {
            Id = 1,
            HospitalCode = "KPI-HOSP",
            Name = "Bệnh viện KPI",
            IsActive = true,
        });

        _db.Roles.AddRange(
            new Role { Id = 1, Code = "DOCTOR", Name = "Doctor" },
            new Role { Id = 2, Code = "RECEPTION", Name = "Reception" },
            new Role { Id = 3, Code = "HOSPITAL_ADMIN", Name = "Hospital Admin" });

        _db.Permissions.Add(new Permission { Id = 1, Code = "MEDICAL_RECORD_WRITE" });
        _db.Permissions.Add(new Permission { Id = 2, Code = "PATIENT_CHECKIN" });
        _db.Permissions.Add(new Permission { Id = 3, Code = "HOSPITAL_CONFIG" });

        _db.RolePermissions.Add(new RolePermission { RoleId = 1, PermissionId = 1 });
        _db.RolePermissions.Add(new RolePermission { RoleId = 2, PermissionId = 2 });
        _db.RolePermissions.Add(new RolePermission { RoleId = 3, PermissionId = 3 });

        _db.Users.AddRange(
            new User { Id = 11, Email = "doctor@medflow.test", AccountStatus = AccountStatus.ACTIVE },
            new User { Id = 12, Email = "reception@medflow.test", AccountStatus = AccountStatus.ACTIVE },
            new User { Id = 13, Email = "admin@medflow.test", AccountStatus = AccountStatus.ACTIVE });

        _db.UserRoles.AddRange(
            new UserRole { UserId = 11, RoleId = 1 },
            new UserRole { UserId = 12, RoleId = 2 },
            new UserRole { UserId = 13, RoleId = 3 });

        _db.Staff.AddRange(
            new Staff { Id = 21, UserId = 11, HospitalId = 1, StaffCode = "S21", FullName = "Doctor One", Status = "ACTIVE" },
            new Staff { Id = 22, UserId = 12, HospitalId = 1, StaffCode = "S22", FullName = "Reception One", Status = "ACTIVE" },
            new Staff { Id = 23, UserId = 13, HospitalId = 1, StaffCode = "S23", FullName = "Admin One", Status = "ACTIVE" },
            new Staff { Id = 24, HospitalId = 1, StaffCode = "S24", FullName = "Doctor Two", Status = "ACTIVE" },
            new Staff { Id = 25, HospitalId = 1, StaffCode = "S25", FullName = "Doctor Retired", Status = "ACTIVE" });

        _db.Doctors.AddRange(
            new Doctor { Id = 31, StaffId = 21, HospitalId = 1, DoctorCode = "DOC-31", ProfessionalTitle = "Bác sĩ", IsActive = true },
            new Doctor { Id = 32, StaffId = 24, HospitalId = 1, DoctorCode = "DOC-32", IsActive = true },
            new Doctor { Id = 33, StaffId = 25, HospitalId = 1, DoctorCode = "DOC-33", IsActive = false });

        _db.HospitalRooms.AddRange(
            new HospitalRoom { Id = 41, HospitalId = 1, RoomCode = "R41", Name = "Phòng 41", RoomType = "EXAMINATION", Status = "ACTIVE" },
            new HospitalRoom { Id = 42, HospitalId = 1, RoomCode = "R42", Name = "Phòng 42", RoomType = "EXAMINATION", Status = "ACTIVE" },
            new HospitalRoom { Id = 43, HospitalId = 1, RoomCode = "R43", Name = "Phòng 43", RoomType = "EXAMINATION", Status = "MAINTENANCE" },
            new HospitalRoom { Id = 44, HospitalId = 1, RoomCode = "R44", Name = "Phòng 44", RoomType = "EXAMINATION", Status = "ACTIVE" });

        _db.Services.Add(new Service
        {
            Id = 51,
            HospitalId = 1,
            ServiceCode = "SRV-51",
            Name = "Khám nội",
            ServiceType = "EXAMINATION",
            IsActive = true,
        });

        var day = DayStart;
        _db.ExaminationSlots.AddRange(
            new ExaminationSlot { Id = 61, RoomId = 41, DoctorId = 31, ServiceId = 51, StartsAt = day.AddHours(9), EndsAt = day.AddHours(9).AddMinutes(30), Capacity = 3, Status = "OPEN" },
            new ExaminationSlot { Id = 62, RoomId = 42, DoctorId = 32, ServiceId = 51, StartsAt = day.AddHours(9).AddMinutes(30), EndsAt = day.AddHours(10), Capacity = 2, Status = "OPEN" },
            new ExaminationSlot { Id = 63, RoomId = 41, DoctorId = 31, ServiceId = 51, StartsAt = day.AddHours(11), EndsAt = day.AddHours(11).AddMinutes(30), Capacity = 1, Status = "CLOSED" },
            new ExaminationSlot { Id = 64, RoomId = 41, DoctorId = 31, ServiceId = 51, StartsAt = day.AddDays(1).AddHours(9), EndsAt = day.AddDays(1).AddHours(9).AddMinutes(30), Capacity = 4, Status = "OPEN" });

        _db.Appointments.AddRange(
            new Appointment { Id = 71, PatientId = 81, SlotId = 61, Status = "BOOKED", BookedAt = day.AddHours(8) },
            new Appointment { Id = 72, PatientId = 82, SlotId = 61, Status = "COMPLETED", BookedAt = day.AddHours(8) },
            new Appointment { Id = 73, PatientId = 83, SlotId = 62, Status = "NO_SHOW", BookedAt = day.AddHours(8) },
            new Appointment { Id = 74, PatientId = 84, SlotId = 62, Status = "CANCELLED", BookedAt = day.AddHours(8) },
            new Appointment { Id = 75, PatientId = 85, SlotId = 64, Status = "BOOKED", BookedAt = day.AddHours(8) },
            new Appointment { Id = 76, PatientId = 86, SlotId = 61, Status = "BOOKED", BookedAt = day.AddHours(8) });

        _db.Visits.AddRange(
            new Visit { Id = 91, PatientId = 82, AppointmentId = 72, AssignedDoctorId = 31, ExaminationRoomId = 41, Status = "COMPLETED", CheckedInAt = day.AddHours(8).AddMinutes(50), CompletedAt = day.AddHours(9).AddMinutes(30), CompletedByDoctorId = 31 },
            new Visit { Id = 92, PatientId = 86, AppointmentId = 76, AssignedDoctorId = 31, ExaminationRoomId = 41, Status = "WAITING", CheckedInAt = day.AddHours(9).AddMinutes(10) },
            new Visit { Id = 93, PatientId = 87, AssignedDoctorId = 31, ExaminationRoomId = 41, Status = "AWAITING_RESULTS", CheckedInAt = day.AddHours(9).AddMinutes(20) },
            new Visit { Id = 94, PatientId = 88, AssignedDoctorId = 32, ExaminationRoomId = 42, Status = "COMPLETED", CheckedInAt = day.AddHours(10).AddMinutes(5), CompletedAt = day.AddHours(10).AddMinutes(40), CompletedByDoctorId = 32 },
            new Visit { Id = 95, PatientId = 89, AssignedDoctorId = 31, ExaminationRoomId = 41, Status = "COMPLETED", CheckedInAt = day.AddDays(-1).AddHours(9), CompletedAt = day.AddDays(-1).AddHours(9).AddMinutes(30), CompletedByDoctorId = 31 });

        _db.QueueEntries.AddRange(
            new QueueEntry { Id = 101, VisitId = 91, AppointmentId = 72, QueueDate = Day, QueueNumber = 1, QueueType = "EXAMINATION", Status = "COMPLETED", ScheduledAt = day.AddHours(9), ArrivedAt = day.AddHours(8).AddMinutes(50), ArrivalClass = "EARLY", CalledAt = day.AddHours(9), StartedAt = day.AddHours(9).AddMinutes(5), CompletedAt = day.AddHours(9).AddMinutes(25) },
            new QueueEntry { Id = 102, VisitId = 92, AppointmentId = 76, QueueDate = Day, QueueNumber = 2, QueueType = "EXAMINATION", Status = "WAITING", ScheduledAt = day.AddHours(9), ArrivedAt = day.AddHours(9).AddMinutes(10), ArrivalClass = "ON_TIME_OR_GRACE" },
            new QueueEntry { Id = 103, VisitId = 93, QueueDate = Day, QueueNumber = 1, QueueType = "DIAGNOSTIC", Status = "IN_PROGRESS", ArrivedAt = day.AddHours(9).AddMinutes(20), StartedAt = day.AddHours(9).AddMinutes(25) },
            new QueueEntry { Id = 104, VisitId = 94, QueueDate = Day, QueueNumber = 1, QueueType = "EXAMINATION", Status = "COMPLETED", ArrivedAt = day.AddHours(10).AddMinutes(5), ArrivalClass = "LATE", CalledAt = day.AddHours(10).AddMinutes(10), StartedAt = day.AddHours(10).AddMinutes(10), CompletedAt = day.AddHours(10).AddMinutes(35) },
            new QueueEntry { Id = 105, VisitId = 95, QueueDate = Day.AddDays(-1), QueueNumber = 1, QueueType = "EXAMINATION", Status = "COMPLETED", ArrivedAt = day.AddDays(-1).AddHours(9), ArrivalClass = "ON_TIME_OR_GRACE", CalledAt = day.AddDays(-1).AddHours(9), StartedAt = day.AddDays(-1).AddHours(9).AddMinutes(5), CompletedAt = day.AddDays(-1).AddHours(9).AddMinutes(25) });

        _db.DiagnosticOrders.AddRange(
            new DiagnosticOrder { Id = 111, VisitId = 91, OrderingDoctorId = 31, Status = "ORDERED", SelectionStatus = "ACCEPTED" },
            new DiagnosticOrder { Id = 112, VisitId = 92, OrderingDoctorId = 31, Status = "ORDERED", SelectionStatus = "DECLINED" },
            new DiagnosticOrder { Id = 113, VisitId = 93, OrderingDoctorId = 31, Status = "CONFIRMED", SelectionStatus = "ACCEPTED" });

        _db.Payments.AddRange(
            new Payment { Id = 121, VisitId = 91, Amount = 150_000m, Status = "PAID", PaymentMethod = "CASH", PaidAt = day.AddHours(9).AddMinutes(30) },
            new Payment { Id = 122, VisitId = 92, Amount = 200_000m, Status = "PAID", PaymentMethod = "VIETQR", PaidAt = day.AddHours(9).AddMinutes(15) },
            new Payment { Id = 123, VisitId = 94, Amount = 999_000m, Status = "PAID", PaymentMethod = "CASH", PaidAt = day.AddHours(10).AddMinutes(40) },
            new Payment { Id = 124, VisitId = 91, Amount = 50_000m, Status = "PENDING", PaymentMethod = "CASH", CreatedAt = day.AddHours(9) },
            new Payment { Id = 125, VisitId = 95, Amount = 100_000m, Status = "PAID", PaymentMethod = "CASH", PaidAt = day.AddDays(-1).AddHours(9).AddMinutes(30) });

        _db.AuditLogs.AddRange(
            new AuditLog
            {
                Id = 131,
                HospitalId = 1,
                Action = "QUEUE_EARLY_ARRIVAL_BACKFILL",
                EntityType = "QUEUE_ENTRY",
                EntityId = "102",
                ChangeData = """{"actionMode":"SAFE_BACKFILL"}""",
                OccurredAt = new DateTime(2026, 12, 2, 2, 0, 0, DateTimeKind.Utc),
            },
            new AuditLog
            {
                Id = 132,
                HospitalId = 1,
                Action = "QUEUE_EARLY_ARRIVAL_BACKFILL",
                EntityType = "QUEUE_ENTRY",
                EntityId = "102",
                ChangeData = """{"actionMode":"HOLD_FOR_SLOT"}""",
                OccurredAt = new DateTime(2026, 12, 2, 2, 5, 0, DateTimeKind.Utc),
            },
            new AuditLog
            {
                Id = 133,
                HospitalId = 1,
                Action = "QUEUE_TURN_RESTORED",
                EntityType = "QUEUE_ENTRY",
                EntityId = "102",
                OccurredAt = new DateTime(2026, 12, 2, 2, 10, 0, DateTimeKind.Utc),
            });

        _db.SaveChanges();
    }

    public void Dispose() => _db.Dispose();
}
