using MedFlow.Application.Services.Patients;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Enums;
using MedFlow.Domain.Exceptions;
using MedFlow.UnitTests.Appointments;

namespace MedFlow.UnitTests.Patients;

public sealed class PatientHomeServiceTests : IDisposable
{
    private readonly AppointmentReadTestDb.Context _db;
    private readonly PatientHomeService _service;

    public PatientHomeServiceTests()
    {
        _db = AppointmentReadTestDb.CreateSeeded();
        _service = new PatientHomeService(
            _db,
            new AppointmentReadTestDb.FixedTimeProvider(AppointmentReadTestDb.DefaultUtcNow));
    }

    public void Dispose() => _db.Dispose();

    [Fact]
    public async Task GetMyHome_ReturnsProfileMetricsAndUpcomingForSelfAndActiveFamily()
    {
        var result = await _service.GetMyHomeAsync(1);

        Assert.Equal("PAT-0001", result.PatientCode);
        Assert.Equal("Nguyễn Văn An", result.FullName);
        Assert.False(result.IsVerified);
        Assert.Equal(2, result.Metrics.UpcomingAppointmentsCount);
        Assert.Equal(1, result.Metrics.FamilyMembersCount);
        Assert.Equal(1, result.Metrics.CompletedVisitsCount);
        Assert.Equal(0, result.Metrics.ActivePrescriptionsCount);
        Assert.NotEmpty(result.LastUpdatedLabel);

        Assert.Equal(2, result.UpcomingAppointments.Count);

        var child = result.UpcomingAppointments[0];
        Assert.Equal("102", child.Id);
        Assert.Equal("APT-202611-0102", child.AppointmentCode);
        Assert.Equal("Tiêu hóa", child.SpecialtyName);
        Assert.Equal("BS.CKI Nguyễn Minh Đức", child.DoctorName);
        Assert.Equal("Khám Tiêu hóa 101", child.RoomName);
        Assert.Equal("Ngày mai, 03/11/2026", child.ScheduledDate);
        Assert.Equal("09:00 - 09:30", child.ScheduledTime);
        Assert.Equal("Lê Minh Chi (Con)", child.PatientName);
        Assert.Equal("CONFIRMED", child.Status);

        var self = result.UpcomingAppointments[1];
        Assert.Equal("103", self.Id);
        Assert.Equal("04/11/2026", self.ScheduledDate);
        Assert.Equal("14:00 - 14:30", self.ScheduledTime);
        Assert.Equal("Nguyễn Văn An (Bản thân)", self.PatientName);
        Assert.Equal("CONFIRMED", self.Status);
    }

    [Fact]
    public async Task GetMyHome_SetsVerifiedFlagFromIdentityHash()
    {
        var patient = await _db.Patients.FindAsync(1L);
        patient!.IdentificationHashHmac = "hashed-value";
        await _db.SaveChangesAsync();

        var result = await _service.GetMyHomeAsync(1);

        Assert.True(result.IsVerified);
    }

    [Fact]
    public async Task GetMyHome_MapsPendingAndCheckedInAndExcludesTerminalAppointments()
    {
        await AddAppointmentAsync(201, patientId: 1, new DateTime(2026, 11, 5, 9, 0, 0), "PENDING");
        await AddAppointmentAsync(202, patientId: 1, new DateTime(2026, 11, 5, 10, 0, 0), "CONFIRMED",
            visitStatus: "WAITING");
        await AddAppointmentAsync(203, patientId: 1, new DateTime(2026, 11, 5, 11, 0, 0), "CONFIRMED",
            visitStatus: "COMPLETED");
        await AddAppointmentAsync(204, patientId: 1, new DateTime(2026, 11, 5, 13, 0, 0), "CANCELLED");
        await AddAppointmentAsync(205, patientId: 1, new DateTime(2026, 11, 5, 14, 0, 0), "COMPLETED");

        var result = await _service.GetMyHomeAsync(1);
        var byId = result.UpcomingAppointments.ToDictionary(a => a.Id);

        Assert.Equal("PENDING", byId["201"].Status);
        Assert.Equal("CHECKED_IN", byId["202"].Status);
        Assert.DoesNotContain("203", byId.Keys);
        Assert.DoesNotContain("204", byId.Keys);
        Assert.DoesNotContain("205", byId.Keys);
        Assert.Equal(4, result.Metrics.UpcomingAppointmentsCount);
    }

    [Fact]
    public async Task GetMyHome_CountsAllUpcomingButReturnsOnlyFive()
    {
        for (var i = 0; i < 6; i++)
        {
            await AddAppointmentAsync(
                300 + i,
                patientId: 1,
                new DateTime(2026, 11, 10 + i, 8, 0, 0),
                "BOOKED");
        }

        var result = await _service.GetMyHomeAsync(1);

        Assert.Equal(8, result.Metrics.UpcomingAppointmentsCount);
        Assert.Equal(PatientHomeService.MaxUpcomingAppointments, result.UpcomingAppointments.Count);
        Assert.Equal("102", result.UpcomingAppointments[0].Id);
        Assert.Equal("302", result.UpcomingAppointments[4].Id);
    }

    [Fact]
    public async Task GetMyHome_CountsOnlyActivePrescriptionsInOwnedScope()
    {
        _db.Visits.AddRange(
            new Visit { Id = 601, PatientId = 1, Status = "COMPLETED" },
            new Visit { Id = 602, PatientId = 3, Status = "COMPLETED" },
            new Visit { Id = 603, AppointmentId = 102, Status = "CHECKED_IN" },
            new Visit { Id = 604, PatientId = 2, Status = "COMPLETED" });

        _db.Prescriptions.AddRange(
            new Prescription { Id = 701, VisitId = 601, Status = "ISSUED" },
            new Prescription { Id = 702, VisitId = 602, Status = "PREPARING" },
            new Prescription { Id = 703, VisitId = 603, Status = "READY" },
            new Prescription { Id = 704, VisitId = 601, Status = "DISPENSED" },
            new Prescription { Id = 705, VisitId = 604, Status = "ISSUED" },
            new Prescription { Id = 706, VisitId = null, Status = "ISSUED" });

        await _db.SaveChangesAsync();

        var result = await _service.GetMyHomeAsync(1);

        Assert.Equal(3, result.Metrics.ActivePrescriptionsCount);
    }

    [Fact]
    public async Task GetMyHome_UserWithoutPatientRecord_ThrowsNotFound()
    {
        await Assert.ThrowsAsync<NotFoundException>(() => _service.GetMyHomeAsync(999));
    }

    [Fact]
    public async Task GetMyHome_InactiveUser_ThrowsUnauthorized()
    {
        _db.Users.Add(new User { Id = 9, Email = "inactive@medflow.test", AccountStatus = AccountStatus.INACTIVE });
        _db.Patients.Add(new Patient { Id = 9, UserId = 9, PatientCode = "PAT-0009", FullName = "Khóa", Status = "ACTIVE" });
        await _db.SaveChangesAsync();

        await Assert.ThrowsAsync<UnauthorizedAccessException>(() => _service.GetMyHomeAsync(9));
    }

    [Fact]
    public async Task GetMyHome_NonPositiveUser_ThrowsUnauthorized()
    {
        await Assert.ThrowsAsync<UnauthorizedAccessException>(() => _service.GetMyHomeAsync(0));
    }

    private async Task AddAppointmentAsync(
        long id,
        long patientId,
        DateTime startsAt,
        string status,
        string? visitStatus = null)
    {
        var slot = new ExaminationSlot
        {
            Id = id + 5000,
            ServiceId = 1,
            DoctorId = 1,
            RoomId = 1,
            StartsAt = startsAt,
            EndsAt = startsAt.AddMinutes(30),
            Capacity = 5,
            Status = "OPEN",
        };
        _db.ExaminationSlots.Add(slot);
        _db.Appointments.Add(new Appointment
        {
            Id = id,
            PatientId = patientId,
            SlotId = slot.Id,
            AppointmentCode = $"APT-{id}",
            Status = status,
        });

        if (visitStatus is not null)
        {
            _db.Visits.Add(new Visit
            {
                Id = id + 8000,
                AppointmentId = id,
                Status = visitStatus,
            });
        }

        await _db.SaveChangesAsync();
    }
}
