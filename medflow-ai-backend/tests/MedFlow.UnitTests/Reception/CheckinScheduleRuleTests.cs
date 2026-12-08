using MedFlow.Application.Services.Reception;
using MedFlow.Domain.Exceptions;

namespace MedFlow.UnitTests.Reception;

public sealed class CheckinScheduleRuleTests
{
    private static readonly DateTime NowLocal = new(2026, 10, 27, 8, 50, 0, DateTimeKind.Unspecified);

    [Fact]
    public void EnsureAllowed_SameDayInsideWindow_DoesNotThrow()
    {
        var slotStartsAt = new DateTime(2026, 10, 27, 10, 0, 0);

        CheckinScheduleRule.EnsureAllowed(slotStartsAt, NowLocal, earlyMinutes: 120);
    }

    [Fact]
    public void EnsureAllowed_ExactlyAtWindowBoundary_DoesNotThrow()
    {
        var slotStartsAt = new DateTime(2026, 10, 27, 10, 50, 0);

        CheckinScheduleRule.EnsureAllowed(slotStartsAt, NowLocal, earlyMinutes: 120);
    }

    [Fact]
    public void EnsureAllowed_TooEarly_ThrowsCheckinTooEarlyWithOpeningTime()
    {
        var slotStartsAt = new DateTime(2026, 10, 27, 11, 0, 0);

        var ex = Assert.Throws<ConflictException>(() =>
            CheckinScheduleRule.EnsureAllowed(slotStartsAt, NowLocal, earlyMinutes: 120));

        Assert.StartsWith("[CHECKIN_TOO_EARLY]", ex.Message, StringComparison.Ordinal);
        Assert.Contains("Sớm nhất từ 09:00", ex.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void EnsureAllowed_FutureDay_ThrowsFutureDayBeforeEarlyWindow()
    {
        // 00:30 ngày mai; cửa sổ 1440 phút sẽ mở từ 00:30 hôm nay, nhưng ngày phải được chặn trước.
        var slotStartsAt = new DateTime(2026, 10, 28, 0, 30, 0);

        var ex = Assert.Throws<ConflictException>(() =>
            CheckinScheduleRule.EnsureAllowed(slotStartsAt, NowLocal, earlyMinutes: 1440));

        Assert.Equal(CheckinScheduleRule.FutureDayMessage, ex.Message);
    }

    [Fact]
    public void EnsureAllowed_PastDay_ThrowsPastDay()
    {
        var slotStartsAt = new DateTime(2026, 10, 26, 9, 0, 0);

        var ex = Assert.Throws<ConflictException>(() =>
            CheckinScheduleRule.EnsureAllowed(slotStartsAt, NowLocal, earlyMinutes: 1440));

        Assert.Equal(CheckinScheduleRule.PastDayMessage, ex.Message);
    }

    [Fact]
    public void ResolveOpensAt_NormalizesUtcTaggedSlotToHospitalLocal()
    {
        // 2026-10-27T03:00:00Z == 10:00 giờ Việt Nam; 120 phút trước = 08:00 local.
        var slotStartsAtUtc = new DateTime(2026, 10, 27, 3, 0, 0, DateTimeKind.Utc);

        var opensAt = CheckinScheduleRule.ResolveOpensAt(slotStartsAtUtc, earlyMinutes: 120);

        Assert.Equal(new DateTime(2026, 10, 27, 8, 0, 0, DateTimeKind.Unspecified), opensAt);
    }

    [Fact]
    public void ResolveOpensAt_ZeroOrNegativeWindow_EqualsSlotStart()
    {
        var slotStartsAt = new DateTime(2026, 10, 27, 10, 0, 0);

        Assert.Equal(slotStartsAt, CheckinScheduleRule.ResolveOpensAt(slotStartsAt, 0));
        Assert.Equal(slotStartsAt, CheckinScheduleRule.ResolveOpensAt(slotStartsAt, -30));
    }

    [Fact]
    public void EnsureAllowed_AtExactEndsAt_ThrowsWindowClosed()
    {
        // Inclusive boundary: at exactly EndsAt the check-in window is already closed so the
        // NO_SHOW sweep (also active at EndsAt) can never conflict with an admitted check-in.
        var slotStartsAt = new DateTime(2026, 10, 27, 9, 30, 0);
        var slotEndsAt = new DateTime(2026, 10, 27, 10, 0, 0);
        var nowAtEndsAt = new DateTime(2026, 10, 27, 10, 0, 0);

        var ex = Assert.Throws<ConflictException>(() =>
            CheckinScheduleRule.EnsureAllowed(slotStartsAt, nowAtEndsAt, earlyMinutes: 120, slotEndsAt: slotEndsAt));

        Assert.StartsWith("[CHECKIN_WINDOW_CLOSED]", ex.Message, StringComparison.Ordinal);
        Assert.Contains("10:00", ex.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void EnsureAllowed_AfterEndsAt_ThrowsWindowClosed()
    {
        var slotStartsAt = new DateTime(2026, 10, 27, 9, 30, 0);
        var slotEndsAt = new DateTime(2026, 10, 27, 10, 0, 0);
        var nowAfter = new DateTime(2026, 10, 27, 10, 15, 0);

        var ex = Assert.Throws<ConflictException>(() =>
            CheckinScheduleRule.EnsureAllowed(slotStartsAt, nowAfter, earlyMinutes: 120, slotEndsAt: slotEndsAt));

        Assert.StartsWith("[CHECKIN_WINDOW_CLOSED]", ex.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void EnsureAllowed_OneMinuteBeforeEndsAt_DoesNotThrow()
    {
        var slotStartsAt = new DateTime(2026, 10, 27, 9, 30, 0);
        var slotEndsAt = new DateTime(2026, 10, 27, 10, 0, 0);
        var nowBefore = new DateTime(2026, 10, 27, 9, 59, 0);

        CheckinScheduleRule.EnsureAllowed(slotStartsAt, nowBefore, earlyMinutes: 120, slotEndsAt: slotEndsAt);
    }

    [Fact]
    public void EnsureAllowed_InsideWindowBeforeEndsAt_DoesNotThrow()
    {
        var slotStartsAt = new DateTime(2026, 10, 27, 9, 30, 0);
        var slotEndsAt = new DateTime(2026, 10, 27, 10, 0, 0);
        var nowInside = new DateTime(2026, 10, 27, 9, 45, 0);

        CheckinScheduleRule.EnsureAllowed(slotStartsAt, nowInside, earlyMinutes: 120, slotEndsAt: slotEndsAt);
    }

    [Fact]
    public void EnsureAllowed_NullEndsAt_SkipsCutoffCheck()
    {
        // Slots without EndsAt (data anomaly) must not crash the rule; the day/early checks still run.
        var slotStartsAt = new DateTime(2026, 10, 27, 9, 30, 0);

        CheckinScheduleRule.EnsureAllowed(slotStartsAt, NowLocal, earlyMinutes: 120, slotEndsAt: null);
    }

    [Fact]
    public void EnsureAllowed_TooEarly_ThrowsBeforeWindowClosedCheck()
    {
        // Order: the early-window branch must fire before the cutoff branch when both apply.
        var slotStartsAt = new DateTime(2026, 10, 27, 11, 0, 0);
        var slotEndsAt = new DateTime(2026, 10, 27, 11, 30, 0);

        var ex = Assert.Throws<ConflictException>(() =>
            CheckinScheduleRule.EnsureAllowed(slotStartsAt, NowLocal, earlyMinutes: 120, slotEndsAt: slotEndsAt));

        Assert.StartsWith("[CHECKIN_TOO_EARLY]", ex.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void EnsureAllowed_UtcTaggedEndsAt_NormalizesToHospitalLocal()
    {
        // 2026-10-27T03:00:00Z == 10:00 VN. nowLocal 09:59 must still be admitted.
        var slotStartsAt = new DateTime(2026, 10, 27, 9, 30, 0);
        var slotEndsAtUtc = new DateTime(2026, 10, 27, 3, 0, 0, DateTimeKind.Utc);
        var nowBefore = new DateTime(2026, 10, 27, 9, 59, 0);

        CheckinScheduleRule.EnsureAllowed(slotStartsAt, nowBefore, earlyMinutes: 120, slotEndsAt: slotEndsAtUtc);

        // And at 10:00 local (== EndsAt in local terms) the window is closed.
        var nowAt = new DateTime(2026, 10, 27, 10, 0, 0);
        var ex = Assert.Throws<ConflictException>(() =>
            CheckinScheduleRule.EnsureAllowed(slotStartsAt, nowAt, earlyMinutes: 120, slotEndsAt: slotEndsAtUtc));
        Assert.StartsWith("[CHECKIN_WINDOW_CLOSED]", ex.Message, StringComparison.Ordinal);
    }
}
