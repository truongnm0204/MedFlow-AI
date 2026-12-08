using System.Globalization;
using System.Text.Json;
using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Kpi;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Exceptions;

namespace MedFlow.Application.Services.Kpi;

internal sealed record KpiResolvedRange(
    DateOnly FromDate,
    DateOnly ToDate,
    string Period,
    DateTime StartLocal,
    DateTime EndLocalExclusive)
{
    public DateTime StartUtc => HospitalClock.ConvertHospitalLocalToUtc(StartLocal);
    public DateTime EndUtcExclusive => HospitalClock.ConvertHospitalLocalToUtc(EndLocalExclusive);
}

internal static class KpiMetrics
{
    public const string DayPeriod = "DAY";
    public const string WeekPeriod = "WEEK";
    public const string EarlyArrivalBackfillAction = "QUEUE_EARLY_ARRIVAL_BACKFILL";
    private const string SafeBackfillMode = "SAFE_BACKFILL";

    public static KpiResolvedRange ResolveRange(string? period, DateOnly? date, DateOnly today)
    {
        var normalized = string.IsNullOrWhiteSpace(period)
            ? DayPeriod
            : period.Trim().ToUpperInvariant();

        if (normalized is not (DayPeriod or WeekPeriod))
        {
            throw new ValidationException("Chu kỳ KPI không hợp lệ (chỉ chấp nhận DAY hoặc WEEK).");
        }

        var anchor = date ?? today;
        DateOnly from;
        DateOnly to;

        if (normalized == WeekPeriod)
        {
            var offset = ((int)anchor.DayOfWeek + 6) % 7;
            from = anchor.AddDays(-offset);
            to = from.AddDays(6);
        }
        else
        {
            from = anchor;
            to = anchor;
        }

        var start = from.ToDateTime(TimeOnly.MinValue, DateTimeKind.Unspecified);

        return new KpiResolvedRange(
            FromDate: from,
            ToDate: to,
            Period: normalized,
            StartLocal: start,
            EndLocalExclusive: start.AddDays(to.DayNumber - from.DayNumber + 1));
    }

    public static KpiRangeDto BuildRangeDto(KpiResolvedRange range, DateTime nowUtc, DateTime nowLocal)
        => new(
            FromDate: range.FromDate,
            ToDate: range.ToDate,
            Period: range.Period,
            GeneratedAtUtc: nowUtc,
            GeneratedAtLocal: nowLocal);

    public static double? Average(IReadOnlyCollection<double> values)
    {
        if (values.Count == 0)
        {
            return null;
        }

        return Math.Round(values.Average(), 1, MidpointRounding.AwayFromZero);
    }

    public static double Percent(int numerator, int denominator)
    {
        if (denominator <= 0)
        {
            return 0.0;
        }

        return Math.Round(numerator * 100.0 / denominator, 1, MidpointRounding.AwayFromZero);
    }

    public static double Ratio(int numerator, int denominator)
        => denominator <= 0
            ? 0.0
            : Math.Round(numerator / (double)denominator, 1, MidpointRounding.AwayFromZero);

    public static IReadOnlyList<KpiHourlyPointDto> BuildHourlyPoints(IEnumerable<int> hours)
    {
        var counts = hours
            .Where(hour => hour is >= 0 and <= 23)
            .GroupBy(hour => hour)
            .ToDictionary(group => group.Key, group => group.Count());

        return Enumerable.Range(0, 24)
            .Select(hour => new KpiHourlyPointDto(
                Hour: hour,
                Label: hour.ToString("D2", CultureInfo.InvariantCulture) + ":00",
                Count: counts.TryGetValue(hour, out var count) ? count : 0))
            .ToList();
    }

    public static string NormalizeStatus(string? status)
        => string.IsNullOrWhiteSpace(status)
            ? string.Empty
            : status.Trim().ToUpperInvariant().Replace(' ', '_').Replace('-', '_');

    public static bool IsValidVisit(Visit visit)
        => NormalizeStatus(visit.Status) is not ("CANCELLED" or "NO_SHOW");

    public static bool IsCompletedVisit(Visit visit)
        => NormalizeStatus(visit.Status) is "COMPLETED" or "DONE";

    public static bool IsCancelledAppointment(Appointment appointment)
        => NormalizeStatus(appointment.Status) == "CANCELLED";

    /// <summary>
    /// Capacity-occupancy rule for intake/utilization metrics (ADR 0079): CANCELLED and
    /// NO_SHOW do not occupy slot capacity. This is independent of the no-show KPI, which
    /// keeps counting NO_SHOW events via <see cref="IsNoShowAppointment"/>.
    /// </summary>
    public static bool AppointmentConsumesCapacity(Appointment appointment)
        => NormalizeStatus(appointment.Status) is not ("CANCELLED" or "NO_SHOW");

    public static bool IsNoShowAppointment(Appointment appointment)
        => NormalizeStatus(appointment.Status) == "NO_SHOW";

    public static bool IsExamQueueEntry(QueueEntry entry)
    {
        var type = NormalizeStatus(entry.QueueType);
        return string.IsNullOrEmpty(type) || type is "EXAMINATION" or "RETURN_CONSULTATION";
    }

    public static bool IsInLocalRange(DateTime? timestamp, KpiResolvedRange range)
    {
        if (!timestamp.HasValue)
        {
            return false;
        }

        var local = HospitalClock.EnsureHospitalLocal(timestamp.Value);
        return local >= range.StartLocal && local < range.EndLocalExclusive;
    }

    public static DateTime? EnsureLocal(DateTime? timestamp)
        => timestamp.HasValue ? HospitalClock.EnsureHospitalLocal(timestamp.Value) : null;

    public static int CountEarlyBackfills(IEnumerable<AuditLog> auditLogs)
    {
        var distinctEntries = new HashSet<string>(StringComparer.Ordinal);

        foreach (var log in auditLogs)
        {
            if (!string.Equals(log.Action, EarlyArrivalBackfillAction, StringComparison.OrdinalIgnoreCase) ||
                string.IsNullOrWhiteSpace(log.EntityId) ||
                !HasSafeBackfillMode(log.ChangeData))
            {
                continue;
            }

            distinctEntries.Add(log.EntityId.Trim());
        }

        return distinctEntries.Count;
    }

    private static bool HasSafeBackfillMode(string? changeData)
    {
        if (string.IsNullOrWhiteSpace(changeData))
        {
            return false;
        }

        try
        {
            using var document = JsonDocument.Parse(changeData);
            if (document.RootElement.ValueKind != JsonValueKind.Object)
            {
                return false;
            }

            foreach (var property in document.RootElement.EnumerateObject())
            {
                if (!string.Equals(property.Name, "actionMode", StringComparison.OrdinalIgnoreCase) ||
                    property.Value.ValueKind != JsonValueKind.String)
                {
                    continue;
                }

                return string.Equals(
                    property.Value.GetString(),
                    SafeBackfillMode,
                    StringComparison.OrdinalIgnoreCase);
            }
        }
        catch (JsonException)
        {
            return false;
        }

        return false;
    }
}
