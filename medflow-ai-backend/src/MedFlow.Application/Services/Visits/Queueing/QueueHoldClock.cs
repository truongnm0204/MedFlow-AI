using System.Globalization;

namespace MedFlow.Application.Services.Visits.Queueing;

/// <summary>
/// Helpers for the CLS / return-consultation position-hold feature (migration 068).
/// Entity timestamps are hospital wall-clock (<c>timestamp without time zone</c>, Asia/Ho_Chi_Minh);
/// DTO surfaces emit ISO 8601 strings with the fixed +07:00 offset so the FE can compare
/// <c>now &lt; holdExpiresAt</c> correctly regardless of client timezone.
/// </summary>
public static class QueueHoldClock
{
    private const string IsoFormat = "yyyy-MM-dd'T'HH:mm:ss'+07:00'";

    /// <summary>Formats a hospital wall-clock timestamp as ISO 8601 with the fixed Vietnam +07:00 offset.</summary>
    public static string? ToIso8601(DateTime? hospitalLocal)
        => hospitalLocal.HasValue
            ? hospitalLocal.Value.ToString(IsoFormat, CultureInfo.InvariantCulture)
            : null;

    /// <summary>True while the hold window is set and still open at <paramref name="nowLocal"/>.</summary>
    public static bool IsHoldActive(DateTime? holdExpiresAt, DateTime nowLocal)
        => holdExpiresAt.HasValue && nowLocal < holdExpiresAt.Value;

    /// <summary>True when the hold window was set but has already closed at <paramref name="nowLocal"/>.</summary>
    public static bool IsHoldExpired(DateTime? holdExpiresAt, DateTime nowLocal)
        => holdExpiresAt.HasValue && nowLocal >= holdExpiresAt.Value;
}
