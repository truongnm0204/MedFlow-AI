using MedFlow.Application.Services.Appointments;
using MedFlow.Domain.Entities;

namespace MedFlow.UnitTests.Appointments;

public sealed class AppointmentReadModelTests
{
    [Fact]
    public void ResolveSlotTimeline_NoSlot_ReturnsAllNull()
    {
        var (scheduledAt, lateAfter, slotEndsAt) = AppointmentReadModel.ResolveSlotTimeline(null, 15);

        Assert.Null(scheduledAt);
        Assert.Null(lateAfter);
        Assert.Null(slotEndsAt);
    }

    [Fact]
    public void ResolveSlotTimeline_SlotWithoutStart_ReturnsAllNull()
    {
        var slot = new ExaminationSlot
        {
            Id = 1,
            StartsAt = null,
            EndsAt = new DateTime(2026, 11, 3, 9, 30, 0),
        };

        var (scheduledAt, lateAfter, slotEndsAt) = AppointmentReadModel.ResolveSlotTimeline(slot, 15);

        Assert.Null(scheduledAt);
        Assert.Null(lateAfter);
        Assert.Null(slotEndsAt);
    }

    [Fact]
    public void ResolveSlotTimeline_SlotWithStartButNoGrace_KeepsTimesAndNullLateAfter()
    {
        var slot = new ExaminationSlot
        {
            Id = 1,
            StartsAt = new DateTime(2026, 11, 3, 9, 0, 0),
            EndsAt = new DateTime(2026, 11, 3, 9, 30, 0),
        };

        var (scheduledAt, lateAfter, slotEndsAt) = AppointmentReadModel.ResolveSlotTimeline(slot, null);

        Assert.Equal(new DateTime(2026, 11, 3, 9, 0, 0), scheduledAt);
        Assert.Null(lateAfter);
        Assert.Equal(new DateTime(2026, 11, 3, 9, 30, 0), slotEndsAt);
    }

    [Fact]
    public void ResolveSlotTimeline_WithGrace_AddsGraceToStart()
    {
        var slot = new ExaminationSlot
        {
            Id = 1,
            StartsAt = new DateTime(2026, 11, 3, 9, 0, 0),
            EndsAt = new DateTime(2026, 11, 3, 9, 30, 0),
        };

        var (scheduledAt, lateAfter, slotEndsAt) = AppointmentReadModel.ResolveSlotTimeline(slot, 7);

        Assert.Equal(new DateTime(2026, 11, 3, 9, 0, 0), scheduledAt);
        Assert.Equal(new DateTime(2026, 11, 3, 9, 7, 0), lateAfter);
        Assert.Equal(new DateTime(2026, 11, 3, 9, 30, 0), slotEndsAt);
    }
}
