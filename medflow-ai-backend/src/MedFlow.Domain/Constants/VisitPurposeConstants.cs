using MedFlow.Domain.Exceptions;

namespace MedFlow.Domain.Constants;

/// <summary>BF-05 Visit Purpose classification.</summary>
public static class VisitPurposes
{
    public const string FirstVisit = "FIRST_VISIT";
    public const string FollowUp = "FOLLOW_UP";
    public const string HealthCheckup = "HEALTH_CHECKUP";
    public const string Consultation = "CONSULTATION";

    public static readonly IReadOnlySet<string> All = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
    {
        FirstVisit,
        FollowUp,
        HealthCheckup,
        Consultation,
    };

    public const string InvalidMessage =
        "Mục đích lượt khám không hợp lệ. Chỉ chấp nhận: FIRST_VISIT, FOLLOW_UP, HEALTH_CHECKUP, CONSULTATION.";

    public static string? NormalizeOrThrow(string? rawPurpose)
    {
        if (string.IsNullOrWhiteSpace(rawPurpose))
        {
            return null;
        }

        var normalized = rawPurpose.Trim().ToUpperInvariant();
        if (!All.Contains(normalized))
        {
            throw new Domain.Exceptions.ValidationException(InvalidMessage);
        }

        return normalized;
    }
}
