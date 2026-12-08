using MedFlow.Application.Services.Capacity;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Exceptions;
using MedFlow.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.UnitTests.Capacity;

public sealed class DoctorCapacityGuardTests : IDisposable
{
    private static readonly DateTime LocalNow = new(2026, 12, 3, 8, 0, 0, DateTimeKind.Unspecified);
    private static readonly DateTimeOffset UtcNow = new(2026, 12, 3, 1, 0, 0, TimeSpan.Zero);
    private const long DoctorId = 901;

    private readonly MedFlowDbContext _db;
    private readonly DoctorCapacityGuard _guard;

    public DoctorCapacityGuardTests()
    {
        _db = new MedFlowDbContext(
            new DbContextOptionsBuilder<MedFlowDbContext>()
                .UseInMemoryDatabase($"CapacityGuardTests_{Guid.NewGuid():N}")
                .Options,
            new FixedTimeProvider(UtcNow));
        _guard = new DoctorCapacityGuard(_db, new FixedTimeProvider(UtcNow));
    }

    public void Dispose() => _db.Dispose();

    [Fact]
    public async Task DailyLimit_BlocksNextPatient_WithDailyCode()
    {
        AddSetting(dailyLimit: 1, shiftLimit: null);
        AddAppointment(1, new DateTime(2026, 12, 3, 9, 0, 0), "BOOKED");

        var ex = await Assert.ThrowsAsync<ConflictException>(() =>
            _guard.EnsureWithinAsync(DoctorId, new DateTime(2026, 12, 3, 10, 0, 0)));

        Assert.Contains(DoctorCapacityGuard.DailyCapacityReachedCode, ex.Message);
    }

    [Fact]
    public async Task ShiftLimit_BlocksOnlySameShift()
    {
        AddSetting(dailyLimit: null, shiftLimit: 1);
        AddAppointment(1, new DateTime(2026, 12, 3, 9, 0, 0), "BOOKED");

        var afternoon = await _guard.EvaluateAsync(DoctorId, new DateTime(2026, 12, 3, 14, 0, 0));
        Assert.Equal(0, afternoon.ShiftUsed);

        var ex = await Assert.ThrowsAsync<ConflictException>(() =>
            _guard.EnsureWithinAsync(DoctorId, new DateTime(2026, 12, 3, 10, 0, 0)));
        Assert.Contains(DoctorCapacityGuard.ShiftCapacityReachedCode, ex.Message);
    }

    [Fact]
    public async Task NullLimits_DoNotBlock()
    {
        AddSetting(dailyLimit: null, shiftLimit: null);
        AddAppointment(1, new DateTime(2026, 12, 3, 9, 0, 0), "BOOKED");
        AddAppointment(2, new DateTime(2026, 12, 3, 10, 0, 0), "BOOKED");

        await _guard.EnsureWithinAsync(DoctorId, new DateTime(2026, 12, 3, 11, 0, 0));
    }

    [Fact]
    public async Task Cancelled_AndNoShow_NotCounted_CompletedStillCounts()
    {
        // ADR 0079: CANCELLED and NO_SHOW release capacity; every other status still counts.
        AddSetting(dailyLimit: 1, shiftLimit: null);
        AddAppointment(1, new DateTime(2026, 12, 3, 9, 0, 0), "CANCELLED");

        var afterCancel = await _guard.EvaluateAsync(DoctorId, new DateTime(2026, 12, 3, 10, 0, 0));
        Assert.Equal(0, afterCancel.DailyUsed);
        await _guard.EnsureWithinAsync(DoctorId, new DateTime(2026, 12, 3, 10, 0, 0));

        AddAppointment(2, new DateTime(2026, 12, 3, 10, 30, 0), "NO_SHOW");

        var afterNoShow = await _guard.EvaluateAsync(DoctorId, new DateTime(2026, 12, 3, 11, 0, 0));
        Assert.Equal(0, afterNoShow.DailyUsed);
        await _guard.EnsureWithinAsync(DoctorId, new DateTime(2026, 12, 3, 11, 0, 0));

        AddAppointment(3, new DateTime(2026, 12, 3, 11, 15, 0), "COMPLETED");

        var afterCompleted = await _guard.EvaluateAsync(DoctorId, new DateTime(2026, 12, 3, 11, 30, 0));
        Assert.Equal(1, afterCompleted.DailyUsed);

        var ex = await Assert.ThrowsAsync<ConflictException>(() =>
            _guard.EnsureWithinAsync(DoctorId, new DateTime(2026, 12, 3, 11, 45, 0)));
        Assert.Contains(DoctorCapacityGuard.DailyCapacityReachedCode, ex.Message);
    }

    [Fact]
    public async Task NoShowWalkInVisit_NotCounted_BookedAppointmentHoldsCapacity()
    {
        // ADR 0079: NO_SHOW walk-in releases capacity; an unchecked-in BOOKED appointment
        // keeps holding its seat until cancelled or swept to NO_SHOW.
        AddSetting(dailyLimit: 1, shiftLimit: null);
        _db.Visits.Add(new Visit
        {
            Id = 41,
            AppointmentId = null,
            AssignedDoctorId = DoctorId,
            Status = "NO_SHOW",
            CheckedInAt = new DateTime(2026, 12, 3, 8, 30, 0),
        });
        await _db.SaveChangesAsync();

        var usage = await _guard.EvaluateAsync(DoctorId, new DateTime(2026, 12, 3, 9, 0, 0));
        Assert.Equal(0, usage.DailyUsed);
        await _guard.EnsureWithinAsync(DoctorId, new DateTime(2026, 12, 3, 9, 0, 0));

        AddAppointment(2, new DateTime(2026, 12, 3, 9, 30, 0), "BOOKED");

        var afterBooking = await _guard.EvaluateAsync(DoctorId, new DateTime(2026, 12, 3, 9, 45, 0));
        Assert.Equal(1, afterBooking.DailyUsed);

        var ex = await Assert.ThrowsAsync<ConflictException>(() =>
            _guard.EnsureWithinAsync(DoctorId, new DateTime(2026, 12, 3, 10, 0, 0)));
        Assert.Contains(DoctorCapacityGuard.DailyCapacityReachedCode, ex.Message);
    }

    [Fact]
    public async Task QueueManeuvers_And_ReturnConsultation_DoNotDoubleCount()
    {
        AddSetting(dailyLimit: 1, shiftLimit: 1);
        AddAppointment(1, new DateTime(2026, 12, 3, 9, 0, 0), "CHECKED_IN");
        _db.Visits.Add(new Visit
        {
            Id = 11,
            AppointmentId = 1,
            AssignedDoctorId = DoctorId,
            Status = "RETURN_CONSULTATION",
            CheckedInAt = new DateTime(2026, 12, 3, 8, 55, 0),
        });
        _db.QueueEntries.AddRange(
            new QueueEntry
            {
                Id = 21,
                VisitId = 11,
                AppointmentId = 1,
                QueueDate = new DateOnly(2026, 12, 3),
                QueueType = "EXAMINATION",
                Status = "READY",
                BackfilledAt = new DateTime(2026, 12, 3, 8, 50, 0),
                BackfillReason = "EARLY_ARRIVAL_BACKFILL",
            },
            new QueueEntry
            {
                Id = 22,
                VisitId = 11,
                AppointmentId = 1,
                QueueDate = new DateOnly(2026, 12, 3),
                QueueType = "RETURN_CONSULTATION",
                Status = "WAITING",
            });
        await _db.SaveChangesAsync();

        var usage = await _guard.EvaluateAsync(DoctorId, new DateTime(2026, 12, 3, 9, 30, 0));

        Assert.Equal(1, usage.DailyUsed);
        Assert.Equal(1, usage.ShiftUsed);
    }

    [Fact]
    public async Task WalkInVisit_CountsOnce_AndCancelledWalkInDoesNot()
    {
        AddSetting(dailyLimit: 1, shiftLimit: null);
        _db.Visits.AddRange(
            new Visit
            {
                Id = 31,
                AppointmentId = null,
                AssignedDoctorId = DoctorId,
                Status = "WAITING",
                CheckedInAt = new DateTime(2026, 12, 3, 8, 30, 0),
            },
            new Visit
            {
                Id = 32,
                AppointmentId = null,
                AssignedDoctorId = DoctorId,
                Status = "CANCELLED",
                CheckedInAt = new DateTime(2026, 12, 3, 8, 45, 0),
            });
        await _db.SaveChangesAsync();

        var usage = await _guard.EvaluateAsync(DoctorId, new DateTime(2026, 12, 3, 9, 0, 0));
        Assert.Equal(1, usage.DailyUsed);

        var ex = await Assert.ThrowsAsync<ConflictException>(() =>
            _guard.EnsureWithinAsync(DoctorId, new DateTime(2026, 12, 3, 9, 30, 0)));
        Assert.Contains(DoctorCapacityGuard.DailyCapacityReachedCode, ex.Message);
    }

    [Fact]
    public async Task EvaluateManyAsync_GroupsByEffectiveDoctor_AndMatchesSingleEvaluation()
    {
        const long reassignedDoctorId = 902;
        _db.DoctorCapacitySettings.Add(new DoctorCapacitySetting
        {
            HospitalId = 1,
            DoctorId = reassignedDoctorId,
            DailyLimit = 5,
            ShiftLimit = 2,
            Version = 1,
            EffectiveFrom = LocalNow.AddDays(-1),
            EffectiveTo = null,
        });
        _db.ExaminationSlots.AddRange(
            new ExaminationSlot
            {
                Id = 101,
                ServiceId = 1,
                DoctorId = DoctorId,
                RoomId = 1,
                StartsAt = new DateTime(2026, 12, 3, 9, 0, 0),
                EndsAt = new DateTime(2026, 12, 3, 9, 30, 0),
                Capacity = 5,
                Status = "OPEN",
            },
            new ExaminationSlot
            {
                Id = 102,
                ServiceId = 1,
                DoctorId = reassignedDoctorId,
                RoomId = 1,
                StartsAt = new DateTime(2026, 12, 3, 14, 0, 0),
                EndsAt = new DateTime(2026, 12, 3, 14, 30, 0),
                Capacity = 5,
                Status = "OPEN",
            });
        _db.Appointments.AddRange(
            new Appointment
            {
                Id = 101,
                PatientId = 1,
                SlotId = 101,
                Status = "CHECKED_IN",
                BookingChannel = "ONLINE",
                BookedAt = LocalNow.AddDays(-1),
            },
            new Appointment
            {
                Id = 102,
                PatientId = 2,
                SlotId = 102,
                Status = "BOOKED",
                BookingChannel = "ONLINE",
                BookedAt = LocalNow.AddDays(-1),
            });
        _db.Visits.Add(new Visit
        {
            Id = 101,
            AppointmentId = 101,
            AssignedDoctorId = reassignedDoctorId,
            Status = "CHECKED_IN",
            CheckedInAt = new DateTime(2026, 12, 3, 8, 55, 0),
        });
        await _db.SaveChangesAsync();

        var usages = await _guard.EvaluateManyAsync(
            [DoctorId, reassignedDoctorId],
            new DateTime(2026, 12, 3, 10, 0, 0));

        Assert.Equal(2, usages.Count);
        Assert.Equal(0, usages[DoctorId].DailyUsed);
        Assert.Equal(2, usages[reassignedDoctorId].DailyUsed);
        Assert.Equal(1, usages[reassignedDoctorId].ShiftUsed);
        Assert.Equal(5, usages[reassignedDoctorId].DailyLimit);
        Assert.Equal(2, usages[reassignedDoctorId].ShiftLimit);

        var single = await _guard.EvaluateAsync(
            reassignedDoctorId,
            new DateTime(2026, 12, 3, 10, 0, 0));
        Assert.Equal(single, usages[reassignedDoctorId]);
    }

    private void AddSetting(int? dailyLimit, int? shiftLimit)
    {
        _db.DoctorCapacitySettings.Add(new DoctorCapacitySetting
        {
            HospitalId = 1,
            DoctorId = DoctorId,
            DailyLimit = dailyLimit,
            ShiftLimit = shiftLimit,
            Version = 1,
            EffectiveFrom = LocalNow.AddDays(-1),
            EffectiveTo = null,
        });
        _db.SaveChanges();
    }

    private void AddAppointment(long id, DateTime startsAt, string status)
    {
        _db.ExaminationSlots.Add(new ExaminationSlot
        {
            Id = id,
            ServiceId = 1,
            DoctorId = DoctorId,
            RoomId = 1,
            StartsAt = startsAt,
            EndsAt = startsAt.AddMinutes(30),
            Capacity = 5,
            Status = "OPEN",
        });
        _db.Appointments.Add(new Appointment
        {
            Id = id,
            PatientId = 1,
            SlotId = id,
            Status = status,
            BookingChannel = "ONLINE",
            BookedAt = LocalNow.AddDays(-1),
        });
        _db.SaveChanges();
    }

    private sealed class FixedTimeProvider : TimeProvider
    {
        private readonly DateTimeOffset _utcNow;

        public FixedTimeProvider(DateTimeOffset utcNow) => _utcNow = utcNow;

        public override DateTimeOffset GetUtcNow() => _utcNow;
    }
}
