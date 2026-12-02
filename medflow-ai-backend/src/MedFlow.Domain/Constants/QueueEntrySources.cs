namespace MedFlow.Domain.Constants;

/// <summary>
/// Canonical <c>queue_entries.source</c> values (migration 061). Distinguishes manually issued
/// tickets from tickets minted by post-commit auto-enrollers.
/// </summary>
public static class QueueEntrySources
{
    public const string Manual = "MANUAL";
    public const string AutoReturn = "AUTO_RETURN";
    public const string AutoCls = "AUTO_CLS";
    public const string AutoPharmacy = "AUTO_PHARMACY";

    public static bool IsAuto(string? source) =>
        string.Equals(source, AutoReturn, StringComparison.OrdinalIgnoreCase) ||
        string.Equals(source, AutoCls, StringComparison.OrdinalIgnoreCase) ||
        string.Equals(source, AutoPharmacy, StringComparison.OrdinalIgnoreCase);

    public static string Normalize(string? source)
    {
        var normalized = source?.Trim().ToUpperInvariant();
        return normalized is AutoReturn or AutoCls or AutoPharmacy or Manual
            ? normalized
            : Manual;
    }
}
