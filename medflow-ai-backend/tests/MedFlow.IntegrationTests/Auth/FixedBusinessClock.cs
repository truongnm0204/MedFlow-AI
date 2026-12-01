using MedFlow.Application.Common.Time;

namespace MedFlow.IntegrationTests.Auth;

/// <summary>
/// Fixed Vietnam wall-clock provider for suites whose behavior depends on reception working hours.
/// Tests that only need "inside working hours" use <see cref="TodayAt"/> so the pinned day still
/// matches data created from <c>DateTime.UtcNow</c> in the same run.
/// </summary>
public sealed class FixedBusinessClock : TimeProvider
{
    private readonly DateTimeOffset _utcNow;

    public FixedBusinessClock(DateTime vietnamLocalTime)
    {
        var unspecified = DateTime.SpecifyKind(vietnamLocalTime, DateTimeKind.Unspecified);
        _utcNow = new DateTimeOffset(unspecified, HospitalClock.TimeZone.BaseUtcOffset).ToUniversalTime();
    }

    public static DateTime TodayAt(int hour, int minute = 0)
        => DateTime.SpecifyKind(DateTime.UtcNow.AddHours(7), DateTimeKind.Unspecified)
            .Date
            .AddHours(hour)
            .AddMinutes(minute);

    public override DateTimeOffset GetUtcNow() => _utcNow;
}
