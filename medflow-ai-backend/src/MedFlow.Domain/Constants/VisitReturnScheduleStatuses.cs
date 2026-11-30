using MedFlow.Domain.Exceptions;

namespace MedFlow.Domain.Constants;

/// <summary>
/// Trạng thái phiếu hẹn trả kết quả CLS (#873).
/// <para>
/// SCHEDULED/RESCHEDULED → ARRIVED | NO_SHOW | INCOMPLETE (job, quá 7 ngày từ scheduled_return_at).
/// ARRIVED/NO_SHOW/INCOMPLETE/CANCELLED là trạng thái kết thúc; bệnh nhân muốn hẹn lại phải lập phiếu mới.
/// </para>
/// </summary>
public static class VisitReturnScheduleStatuses
{
    public const string Scheduled = "SCHEDULED";
    public const string Rescheduled = "RESCHEDULED";
    public const string Arrived = "ARRIVED";
    public const string NoShow = "NO_SHOW";
    public const string Incomplete = "INCOMPLETE";
    public const string Cancelled = "CANCELLED";

    public static readonly IReadOnlySet<string> Active = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
    {
        Scheduled,
        Rescheduled,
    };

    public static readonly IReadOnlySet<string> All = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
    {
        Scheduled,
        Rescheduled,
        Arrived,
        NoShow,
        Incomplete,
        Cancelled,
    };

    private static readonly IReadOnlyDictionary<string, string> Labels =
        new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
        {
            [Scheduled] = "Đã lập phiếu hẹn",
            [Rescheduled] = "Đã đổi lịch hẹn",
            [Arrived] = "Đã quay lại",
            [NoShow] = "Không quay lại (No-show)",
            [Incomplete] = "Lượt khám chưa hoàn tất",
            [Cancelled] = "Đã hủy",
        };

    public static bool IsActive(string? status) =>
        !string.IsNullOrWhiteSpace(status) && Active.Contains(status.Trim());

    public static string Normalize(string? status) =>
        string.IsNullOrWhiteSpace(status)
            ? string.Empty
            : status.Trim().ToUpperInvariant().Replace('-', '_').Replace(' ', '_');

    public static string GetLabel(string? status)
    {
        var normalized = Normalize(status);
        return Labels.TryGetValue(normalized, out var label) ? label : normalized;
    }
}

public static class VisitReturnScheduleRules
{
    private static readonly IReadOnlyDictionary<string, string[]> AllowedTransitions =
        new Dictionary<string, string[]>(StringComparer.OrdinalIgnoreCase)
        {
            [VisitReturnScheduleStatuses.Scheduled] =
            [
                VisitReturnScheduleStatuses.Rescheduled,
                VisitReturnScheduleStatuses.Arrived,
                VisitReturnScheduleStatuses.NoShow,
                VisitReturnScheduleStatuses.Incomplete,
                VisitReturnScheduleStatuses.Cancelled,
            ],
            [VisitReturnScheduleStatuses.Rescheduled] =
            [
                VisitReturnScheduleStatuses.Rescheduled,
                VisitReturnScheduleStatuses.Arrived,
                VisitReturnScheduleStatuses.NoShow,
                VisitReturnScheduleStatuses.Incomplete,
                VisitReturnScheduleStatuses.Cancelled,
            ],
            [VisitReturnScheduleStatuses.Arrived] = [],
            [VisitReturnScheduleStatuses.NoShow] = [],
            [VisitReturnScheduleStatuses.Incomplete] = [],
            [VisitReturnScheduleStatuses.Cancelled] = [],
        };

    public static bool CanTransition(string? from, string? to)
    {
        var fromKey = VisitReturnScheduleStatuses.Normalize(from);
        var toKey = VisitReturnScheduleStatuses.Normalize(to);
        if (fromKey.Length == 0 || toKey.Length == 0)
        {
            return false;
        }

        return AllowedTransitions.TryGetValue(fromKey, out var targets) &&
               targets.Contains(toKey, StringComparer.OrdinalIgnoreCase);
    }

    public static void EnsureCanTransition(string? from, string? to)
    {
        if (!CanTransition(from, to))
        {
            var fromLabel = VisitReturnScheduleStatuses.Normalize(from);
            throw new ConflictException(
                $"Phiếu hẹn trả kết quả đang ở trạng thái {fromLabel}, không thể chuyển sang {VisitReturnScheduleStatuses.Normalize(to)}.");
        }
    }

    /// <summary>
    /// Mốc Incomplete Visit = <paramref name="scheduledReturnAt"/> + <paramref name="windowDays"/> ngày
    /// (mặc định 7, lấy từ hospital VISIT policy <c>return_consultation_window_days</c>).
    /// </summary>
    public static DateTime GetIncompleteDeadline(DateTime scheduledReturnAt, int windowDays)
        => scheduledReturnAt.AddDays(Math.Max(1, windowDays));

    /// <summary>
    /// "Quá 7 ngày" là STRICTLY sau mốc; đúng mốc chưa đánh dấu.
    /// </summary>
    public static bool IsIncompleteDue(DateTime scheduledReturnAt, DateTime nowLocal, int windowDays)
        => nowLocal > GetIncompleteDeadline(scheduledReturnAt, windowDays);
}
