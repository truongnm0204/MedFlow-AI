using MedFlow.Domain.Constants;
using MedFlow.Domain.Exceptions;

namespace MedFlow.UnitTests.Visits;

public sealed class VisitReturnScheduleRulesTests
{
    [Theory]
    [InlineData(VisitReturnScheduleStatuses.Scheduled, VisitReturnScheduleStatuses.Rescheduled)]
    [InlineData(VisitReturnScheduleStatuses.Scheduled, VisitReturnScheduleStatuses.Arrived)]
    [InlineData(VisitReturnScheduleStatuses.Scheduled, VisitReturnScheduleStatuses.NoShow)]
    [InlineData(VisitReturnScheduleStatuses.Scheduled, VisitReturnScheduleStatuses.Incomplete)]
    [InlineData(VisitReturnScheduleStatuses.Rescheduled, VisitReturnScheduleStatuses.Rescheduled)]
    [InlineData(VisitReturnScheduleStatuses.Rescheduled, VisitReturnScheduleStatuses.Arrived)]
    [InlineData(VisitReturnScheduleStatuses.Rescheduled, VisitReturnScheduleStatuses.NoShow)]
    [InlineData(VisitReturnScheduleStatuses.Rescheduled, VisitReturnScheduleStatuses.Incomplete)]
    public void CanTransition_ActiveSchedules_AllowsDocumentedTargets(string from, string to)
    {
        Assert.True(VisitReturnScheduleRules.CanTransition(from, to));
    }

    [Theory]
    [InlineData(VisitReturnScheduleStatuses.Arrived, VisitReturnScheduleStatuses.Rescheduled)]
    [InlineData(VisitReturnScheduleStatuses.Arrived, VisitReturnScheduleStatuses.Arrived)]
    [InlineData(VisitReturnScheduleStatuses.NoShow, VisitReturnScheduleStatuses.Arrived)]
    [InlineData(VisitReturnScheduleStatuses.Incomplete, VisitReturnScheduleStatuses.Arrived)]
    [InlineData(VisitReturnScheduleStatuses.Cancelled, VisitReturnScheduleStatuses.Arrived)]
    [InlineData("BOGUS", VisitReturnScheduleStatuses.Arrived)]
    public void CanTransition_TerminalOrUnknown_Rejects(string from, string to)
    {
        Assert.False(VisitReturnScheduleRules.CanTransition(from, to));
    }

    [Fact]
    public void EnsureCanTransition_InvalidTransition_ThrowsConflictWithVietnameseMessage()
    {
        var ex = Assert.Throws<ConflictException>(() =>
            VisitReturnScheduleRules.EnsureCanTransition(
                VisitReturnScheduleStatuses.Arrived,
                VisitReturnScheduleStatuses.Rescheduled));

        Assert.Contains("Đã quay lại", ex.Message, StringComparison.Ordinal);
        Assert.Contains("Đã đổi lịch hẹn", ex.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void IncompleteDeadline_CountsFromScheduledReturnAt_NotVisitCreation()
    {
        var scheduledReturnAt = new DateTime(2026, 11, 10, 8, 30, 0, DateTimeKind.Unspecified);
        var visitCreatedAt = new DateTime(2026, 10, 1, 8, 0, 0, DateTimeKind.Unspecified);

        var deadline = VisitReturnScheduleRules.GetIncompleteDeadline(scheduledReturnAt, 7);

        Assert.Equal(new DateTime(2026, 11, 17, 8, 30, 0, DateTimeKind.Unspecified), deadline);
        Assert.NotEqual(visitCreatedAt.AddDays(7), deadline);
    }

    [Fact]
    public void IsIncompleteDue_AtExactDeadline_False_OneTickAfter_True()
    {
        var scheduledReturnAt = new DateTime(2026, 11, 10, 8, 30, 0, DateTimeKind.Unspecified);
        var deadline = VisitReturnScheduleRules.GetIncompleteDeadline(scheduledReturnAt, 7);

        Assert.False(VisitReturnScheduleRules.IsIncompleteDue(scheduledReturnAt, deadline, 7));
        Assert.True(VisitReturnScheduleRules.IsIncompleteDue(scheduledReturnAt, deadline.AddTicks(1), 7));
    }

    [Fact]
    public void IncompleteDeadline_ClampsWindowToAtLeastOneDay()
    {
        var scheduledReturnAt = new DateTime(2026, 11, 10, 8, 30, 0, DateTimeKind.Unspecified);

        Assert.Equal(
            scheduledReturnAt.AddDays(1),
            VisitReturnScheduleRules.GetIncompleteDeadline(scheduledReturnAt, 0));
    }
}
