namespace MedFlow.Application.Common.Time;

/// <summary>
/// Development-only <see cref="TimeProvider"/> that shifts business wall-clock time by a fixed offset
/// while real time keeps flowing. Auth/security/audit services intentionally resolve the keyed
/// <see cref="TimeProviderKeys.System"/> provider instead, so demo date shifts never log users out
/// or invalidate refresh tokens/OTP windows.
/// </summary>
/// <remarks>
/// Registered only when <c>DemoClock:Enabled=true</c> in the Development environment. Offset is a
/// signed tick count read/written through <see cref="Interlocked"/>, so concurrent HTTP requests can
/// read the clock while a demo operator changes it.
/// </remarks>
public sealed class DemoTimeProvider : TimeProvider
{
    /// <summary>Config/API format for Vietnam wall-clock demo times.</summary>
    public const string VietnamLocalDateTimeFormat = "yyyy-MM-ddTHH:mm";

    private long _offsetTicks;

    /// <summary>Current offset added to <see cref="TimeProvider.System"/>. May be negative.</summary>
    public TimeSpan Offset => TimeSpan.FromTicks(Interlocked.Read(ref _offsetTicks));

    /// <summary>True once a non-zero offset has been applied.</summary>
    public bool IsShifted => Interlocked.Read(ref _offsetTicks) != 0;

    public override DateTimeOffset GetUtcNow()
        => TimeProvider.System.GetUtcNow() + Offset;

    /// <summary>Sets the offset directly (positive = future, negative = past).</summary>
    public void SetOffset(TimeSpan offset)
        => Interlocked.Exchange(ref _offsetTicks, offset.Ticks);

    /// <summary>
    /// Points the demo clock at a Vietnam hospital wall-clock time (<c>Asia/Ho_Chi_Minh</c>).
    /// The offset is derived from the real system clock at call time and rounded to whole seconds
    /// so <c>offsetSeconds</c> in the clock API exactly matches the applied shift.
    /// </summary>
    public void SetVietnamLocalTime(DateTime hospitalLocalTime)
    {
        var local = DateTime.SpecifyKind(hospitalLocalTime, DateTimeKind.Unspecified);
        var targetUtc = TimeZoneInfo.ConvertTimeToUtc(local, HospitalClock.TimeZone);
        var delta = targetUtc - TimeProvider.System.GetUtcNow().UtcDateTime;
        SetOffset(TimeSpan.FromSeconds(Math.Round(delta.TotalSeconds, MidpointRounding.AwayFromZero)));
    }

    /// <summary>Restores real system time.</summary>
    public void Reset() => SetOffset(TimeSpan.Zero);
}
