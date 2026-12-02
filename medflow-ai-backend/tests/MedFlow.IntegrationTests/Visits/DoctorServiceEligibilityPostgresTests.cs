using MedFlow.Application.DTOs.Reception;
using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Services.Reception;
using MedFlow.Application.Services.Visits;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Exceptions;
using MedFlow.IntegrationTests.Auth;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.IntegrationTests.Visits;

[CollectionDefinition("DoctorServiceEligibilitySerial", DisableParallelization = true)]
public sealed class DoctorServiceEligibilitySerialCollection
{
}

/// <summary>
/// VIS-202612-1151 on real PostgreSQL: an active DoctorServiceAuthorization grants service
/// scope even when the doctor's specialty differs from the service's specialty.
/// </summary>
[Collection("DoctorServiceEligibilitySerial")]
public sealed class DoctorServiceEligibilityPostgresTests : AuthTestBase
{
    private const long ReceptionUserId = 5;
    private const long HospitalId = 1;

    private readonly FixedClock _clock = new(new DateTime(2026, 12, 2, 9, 0, 0, DateTimeKind.Unspecified));

    public DoctorServiceEligibilityPostgresTests(TestWebAppFactory factory)
        : base(factory)
    {
    }

    [Fact]
    public async Task VIS1151_AuthorizedDoctorWithDifferentSpecialty_CanBeAssigned()
    {
        if (!await Db.Database.CanConnectAsync()) return;
        var fx = await CreateFixtureAsync("A1");
        try
        {
            var service = new VisitDoctorAssignmentService(Db, _clock);

            var response = await service.AssignDoctorAsync(
                ReceptionUserId,
                fx.VisitCode,
                new AssignDoctorToVisitRequest(DoctorCode: fx.DoctorACode));

            Assert.Equal(fx.DoctorAId, response.AssignedDoctorId);
            Assert.Equal(fx.DoctorACode, response.AssignedDoctorCode);
        }
        finally
        {
            await CleanupAsync(fx);
        }
    }

    [Fact]
    public async Task AuthorizedDoctorWithDifferentSpecialty_IsListedAsAvailable()
    {
        if (!await Db.Database.CanConnectAsync()) return;
        var fx = await CreateFixtureAsync("A2");
        try
        {
            var service = new VisitDoctorAssignmentService(Db, _clock);

            var result = await service.GetAssignableDoctorsAsync(ReceptionUserId, fx.VisitCode);

            var doctor = Assert.Single(result.Doctors, d => d.DoctorId == fx.DoctorAId);
            Assert.True(doctor.IsServiceAuthorized);
            Assert.True(doctor.IsCompatible);
            Assert.True(doctor.IsAvailable);
            Assert.Null(doctor.UnavailableReason);
        }
        finally
        {
            await CleanupAsync(fx);
        }
    }

    [Fact]
    public async Task DoctorWithoutServiceAuthorization_IsBlockedByAuthorizationRule()
    {
        if (!await Db.Database.CanConnectAsync()) return;
        var fx = await CreateFixtureAsync("A3");
        try
        {
            var service = new VisitDoctorAssignmentService(Db, _clock);

            var ex = await Assert.ThrowsAsync<ValidationException>(() => service.AssignDoctorAsync(
                ReceptionUserId,
                fx.VisitCode,
                new AssignDoctorToVisitRequest(DoctorCode: fx.DoctorCCode)));

            Assert.Contains("chưa được phân quyền", ex.Message);
        }
        finally
        {
            await CleanupAsync(fx);
        }
    }

    [Fact]
    public async Task InactiveDepartmentStillBlocksAssignment()
    {
        if (!await Db.Database.CanConnectAsync()) return;
        var fx = await CreateFixtureAsync("A4");
        try
        {
            var department = await Db.Departments.SingleAsync(d => d.Id == fx.DepartmentId);
            department.IsActive = false;
            await Db.SaveChangesAsync();

            var service = new VisitDoctorAssignmentService(Db, _clock);

            var ex = await Assert.ThrowsAsync<ConflictException>(() => service.AssignDoctorAsync(
                ReceptionUserId,
                fx.VisitCode,
                new AssignDoctorToVisitRequest(DoctorCode: fx.DoctorACode)));

            Assert.Contains("tạm ngưng", ex.Message);
        }
        finally
        {
            await CleanupAsync(fx);
        }
    }

    [Fact]
    public async Task InactiveRoomStillBlocksAssignment()
    {
        if (!await Db.Database.CanConnectAsync()) return;
        var fx = await CreateFixtureAsync("A5");
        try
        {
            var room = await Db.HospitalRooms.SingleAsync(r => r.Id == fx.RoomId);
            room.Status = "MAINTENANCE";
            await Db.SaveChangesAsync();

            var service = new VisitDoctorAssignmentService(Db, _clock);

            var ex = await Assert.ThrowsAsync<ConflictException>(() => service.AssignDoctorAsync(
                ReceptionUserId,
                fx.VisitCode,
                new AssignDoctorToVisitRequest(DoctorCode: fx.DoctorACode, RoomCode: fx.RoomCode)));

            Assert.Contains("không khả dụng", ex.Message);
        }
        finally
        {
            await CleanupAsync(fx);
        }
    }

    [Fact]
    public async Task ReturnCoordination_AuthorizedDifferentSpecialtyDoctor_IsEligible()
    {
        if (!await Db.Database.CanConnectAsync()) return;
        var fx = await CreateFixtureAsync("A6");
        try
        {
            var service = new ReturnCoordinationService(Db, _clock);

            var context = await service.GetReturnCoordinationContextAsync(ReceptionUserId, fx.VisitCode);

            var doctor = Assert.Single(context.EligibleDoctors, d => d.DoctorId == fx.DoctorAId);
            Assert.DoesNotContain(
                doctor.IneligibleReasons,
                reason => reason.Contains("chuyên khoa", StringComparison.OrdinalIgnoreCase));
        }
        finally
        {
            await CleanupAsync(fx);
        }
    }

    [Fact]
    public async Task ReassignSlot_ToAuthorizedDoctorWithDifferentSpecialty_Succeeds()
    {
        if (!await Db.Database.CanConnectAsync()) return;
        var fx = await CreateFixtureAsync("A7");
        try
        {
            var service = new ReceptionAppointmentReassignService(Db, _clock);

            var response = await service.ReassignSlotAsync(
                ReceptionUserId,
                fx.ReassignAppointmentCode,
                new ReceptionReassignSlotRequest(
                    TargetSlotId: fx.TargetSlotId,
                    Reason: "Đổi bác sĩ đã được phân quyền dịch vụ"));

            Assert.Equal(fx.DoctorAId, response.DoctorId);
            Assert.Equal(fx.TargetSlotId, response.NewSlotId);
        }
        finally
        {
            await CleanupAsync(fx);
        }
    }

    private async Task<Fixture> CreateFixtureAsync(string tag)
    {
        var suffix = $"{tag}{Guid.NewGuid():N}"[..10].ToUpperInvariant();
        var nowLocal = _clock.GetHospitalNow();

        var serviceSpecialty = new Specialty
        {
            SpecialtyCode = $"SV{suffix}",
            Name = $"Tiêu hóa {suffix}",
            IsActive = true,
        };
        var otherSpecialty = new Specialty
        {
            SpecialtyCode = $"OT{suffix}",
            Name = $"Tiêu hóa - Nội soi {suffix}",
            IsActive = true,
        };
        Db.Specialties.AddRange(serviceSpecialty, otherSpecialty);
        await Db.SaveChangesAsync();

        var department = new Department
        {
            HospitalId = HospitalId,
            DepartmentCode = $"D{suffix}",
            Name = $"Khoa test {suffix}",
            IsActive = true,
        };
        Db.Departments.Add(department);
        await Db.SaveChangesAsync();

        var room = new HospitalRoom
        {
            HospitalId = HospitalId,
            DepartmentId = department.Id,
            RoomCode = $"R{suffix}",
            Name = $"Phòng test {suffix}",
            RoomType = "EXAMINATION",
            Status = "ACTIVE",
            Capacity = 5,
        };
        Db.HospitalRooms.Add(room);
        await Db.SaveChangesAsync();

        var service = new Service
        {
            HospitalId = HospitalId,
            DepartmentId = department.Id,
            SpecialtyId = serviceSpecialty.Id,
            ServiceCode = $"EX{suffix}",
            Name = $"Khám test {suffix}",
            ServiceType = "EXAMINATION",
            IsActive = true,
            AllowsOnlineBooking = true,
        };
        Db.Services.Add(service);
        await Db.SaveChangesAsync();

        var staffA = NewStaff(suffix, "A", department.Id);
        var staffB = NewStaff(suffix, "B", department.Id);
        var staffC = NewStaff(suffix, "C", department.Id);
        Db.Staff.AddRange(staffA, staffB, staffC);
        await Db.SaveChangesAsync();

        var doctorA = NewDoctor(suffix, "A", staffA.Id, otherSpecialty.Id);
        var doctorB = NewDoctor(suffix, "B", staffB.Id, serviceSpecialty.Id);
        var doctorC = NewDoctor(suffix, "C", staffC.Id, otherSpecialty.Id);
        Db.Doctors.AddRange(doctorA, doctorB, doctorC);
        await Db.SaveChangesAsync();

        Db.DoctorServiceAuthorizations.AddRange(
            new DoctorServiceAuthorization { DoctorId = doctorA.Id, ServiceId = service.Id, IsActive = true },
            new DoctorServiceAuthorization { DoctorId = doctorB.Id, ServiceId = service.Id, IsActive = true });
        Db.QueueServicePoints.AddRange(
            new QueueServicePoint
            {
                HospitalId = HospitalId,
                RoomId = room.Id,
                DoctorId = doctorA.Id,
                ServiceId = service.Id,
                PointType = "DOCTOR",
                Name = $"Điểm BS A {suffix}",
                IsActive = true,
            },
            new QueueServicePoint
            {
                HospitalId = HospitalId,
                RoomId = room.Id,
                DoctorId = doctorB.Id,
                ServiceId = service.Id,
                PointType = "DOCTOR",
                Name = $"Điểm BS B {suffix}",
                IsActive = true,
            });
        await Db.SaveChangesAsync();

        var patient = new Patient
        {
            PatientCode = $"PT{suffix}",
            FullName = $"Bệnh nhân test {suffix}",
            Gender = "MALE",
            Status = "ACTIVE",
        };
        Db.Patients.Add(patient);
        await Db.SaveChangesAsync();

        var sourceSlot = NewSlot(service.Id, doctorB.Id, room.Id, nowLocal.AddHours(2));
        var targetSlot = NewSlot(service.Id, doctorA.Id, room.Id, nowLocal.AddHours(3));
        Db.ExaminationSlots.AddRange(sourceSlot, targetSlot);
        await Db.SaveChangesAsync();

        var appointment = new Appointment
        {
            AppointmentCode = $"APT{suffix}",
            PatientId = patient.Id,
            SlotId = sourceSlot.Id,
            BookingChannel = "COUNTER",
            Status = "BOOKED",
            BookedAt = nowLocal,
        };
        var reassignAppointment = new Appointment
        {
            AppointmentCode = $"RS{suffix}",
            PatientId = patient.Id,
            SlotId = sourceSlot.Id,
            BookingChannel = "COUNTER",
            Status = "BOOKED",
            BookedAt = nowLocal,
        };
        Db.Appointments.AddRange(appointment, reassignAppointment);
        await Db.SaveChangesAsync();

        var visit = new Visit
        {
            VisitCode = $"VIS{suffix}",
            PatientId = patient.Id,
            AppointmentId = appointment.Id,
            AssignedDoctorId = doctorB.Id,
            Status = "CHECKED_IN",
            CheckedInAt = nowLocal,
            CheckedInByStaffId = 3,
            ReasonForVisit = "Đau vùng thượng vị",
            LastPresentDate = DateOnly.FromDateTime(nowLocal),
            PresenceState = "PRESENT",
            PresenceSessionNo = 1,
            ReadyForReturnAt = nowLocal,
        };
        Db.Visits.Add(visit);
        await Db.SaveChangesAsync();

        return new Fixture
        {
            Suffix = suffix,
            DepartmentId = department.Id,
            RoomId = room.Id,
            RoomCode = room.RoomCode,
            ServiceId = service.Id,
            DoctorAId = doctorA.Id,
            DoctorACode = doctorA.DoctorCode,
            DoctorBId = doctorB.Id,
            DoctorCId = doctorC.Id,
            DoctorCCode = doctorC.DoctorCode,
            PatientId = patient.Id,
            SourceSlotId = sourceSlot.Id,
            TargetSlotId = targetSlot.Id,
            AppointmentId = appointment.Id,
            AppointmentCode = appointment.AppointmentCode!,
            ReassignAppointmentCode = reassignAppointment.AppointmentCode!,
            VisitId = visit.Id,
            VisitCode = visit.VisitCode!,
            SpecialtyIds = [serviceSpecialty.Id, otherSpecialty.Id],
            StaffIds = [staffA.Id, staffB.Id, staffC.Id],
            DoctorIds = [doctorA.Id, doctorB.Id, doctorC.Id],
        };
    }

    private static Staff NewStaff(string suffix, string label, long departmentId) => new()
    {
        HospitalId = HospitalId,
        DepartmentId = departmentId,
        StaffCode = $"STF{suffix}{label}",
        FullName = $"Bác sĩ test {label} {suffix}",
        Status = "ACTIVE",
    };

    private static Doctor NewDoctor(string suffix, string label, long staffId, long specialtyId) => new()
    {
        HospitalId = HospitalId,
        StaffId = staffId,
        DoctorCode = $"DOC{suffix}{label}",
        SpecialtyId = specialtyId,
        ProfessionalTitle = "BS.CKI",
        IsActive = true,
    };

    private static ExaminationSlot NewSlot(long serviceId, long doctorId, long roomId, DateTime startsAt) => new()
    {
        ServiceId = serviceId,
        DoctorId = doctorId,
        RoomId = roomId,
        StartsAt = startsAt,
        EndsAt = startsAt.AddMinutes(30),
        Capacity = 5,
        Status = "OPEN",
    };

    private async Task CleanupAsync(Fixture fx)
    {
        var appointmentIds = await Db.Appointments.AsNoTracking()
            .Where(a => a.PatientId == fx.PatientId)
            .Select(a => a.Id)
            .ToListAsync();
        var visitIds = await Db.Visits.AsNoTracking()
            .Where(v => v.Id == fx.VisitId)
            .Select(v => v.Id)
            .ToListAsync();
        var entityIds = appointmentIds.Select(id => id.ToString())
            .Concat(visitIds.Select(id => id.ToString()))
            .ToList();

        if (entityIds.Count > 0)
        {
            await Db.AuditLogs.Where(a => a.EntityId != null && entityIds.Contains(a.EntityId))
                .ExecuteDeleteAsync();
        }

        await Db.Notifications.Where(n => n.PatientId == fx.PatientId).ExecuteDeleteAsync();
        await Db.QueueEntries
            .Where(q =>
                (q.VisitId.HasValue && visitIds.Contains(q.VisitId.Value)) ||
                (q.AppointmentId.HasValue && appointmentIds.Contains(q.AppointmentId.Value)))
            .ExecuteDeleteAsync();
        await Db.Visits.Where(v => v.Id == fx.VisitId).ExecuteDeleteAsync();
        await Db.Appointments.Where(a => a.PatientId == fx.PatientId).ExecuteDeleteAsync();
        await Db.ExaminationSlots
            .Where(s => s.Id == fx.SourceSlotId || s.Id == fx.TargetSlotId)
            .ExecuteDeleteAsync();
        await Db.Patients.Where(p => p.Id == fx.PatientId).ExecuteDeleteAsync();

        await Db.DoctorServiceAuthorizations
            .Where(a => fx.DoctorIds.Contains(a.DoctorId))
            .ExecuteDeleteAsync();
        await Db.QueueServicePoints.Where(sp => sp.DoctorId.HasValue && fx.DoctorIds.Contains(sp.DoctorId.Value))
            .ExecuteDeleteAsync();
        await Db.Doctors.Where(d => fx.DoctorIds.Contains(d.Id)).ExecuteDeleteAsync();
        await Db.Staff.Where(s => fx.StaffIds.Contains(s.Id)).ExecuteDeleteAsync();
        await Db.Services.Where(s => s.Id == fx.ServiceId).ExecuteDeleteAsync();
        await Db.HospitalRooms.Where(r => r.Id == fx.RoomId).ExecuteDeleteAsync();
        await Db.Departments.Where(d => d.Id == fx.DepartmentId).ExecuteDeleteAsync();
        await Db.Specialties.Where(s => fx.SpecialtyIds.Contains(s.Id)).ExecuteDeleteAsync();
    }

    private sealed record Fixture
    {
        public required string Suffix { get; init; }
        public required long DepartmentId { get; init; }
        public required long RoomId { get; init; }
        public required string RoomCode { get; init; }
        public required long ServiceId { get; init; }
        public required long DoctorAId { get; init; }
        public required string DoctorACode { get; init; }
        public required long DoctorBId { get; init; }
        public required long DoctorCId { get; init; }
        public required string DoctorCCode { get; init; }
        public required long PatientId { get; init; }
        public required long SourceSlotId { get; init; }
        public required long TargetSlotId { get; init; }
        public required long AppointmentId { get; init; }
        public required string AppointmentCode { get; init; }
        public required string ReassignAppointmentCode { get; init; }
        public required long VisitId { get; init; }
        public required string VisitCode { get; init; }
        public required IReadOnlyList<long> SpecialtyIds { get; init; }
        public required IReadOnlyList<long> StaffIds { get; init; }
        public required IReadOnlyList<long> DoctorIds { get; init; }
    }

    private sealed class FixedClock : TimeProvider
    {
        private readonly long _utcTicks;

        public FixedClock(DateTime vietnamLocalTime)
        {
            var unspecified = DateTime.SpecifyKind(vietnamLocalTime, DateTimeKind.Unspecified);
            _utcTicks = new DateTimeOffset(unspecified, TimeSpan.FromHours(7)).UtcDateTime.Ticks;
        }

        public DateTime GetHospitalNow()
            => DateTime.SpecifyKind(
                TimeZoneInfo.ConvertTimeFromUtc(
                    new DateTime(_utcTicks, DateTimeKind.Utc),
                    MedFlow.Application.Common.Time.HospitalClock.TimeZone),
                DateTimeKind.Unspecified);

        public override DateTimeOffset GetUtcNow() => new(_utcTicks, TimeSpan.Zero);
    }
}
