using MedFlow.Application.Services.Appointments;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;

namespace MedFlow.Application.Services.Scan;

/// <summary>
/// Suy trạng thái mã quét từ bản ghi nguồn lúc quét (không lưu expires_at — ADR-0068).
/// <code>
/// SCHEDULED/RESCHEDULED + visit chưa kết thúc → ACTIVE
/// ARRIVED/NO_SHOW/CANCELLED hoặc visit kết thúc → PROCESSED
/// INCOMPLETE → EXPIRED
/// revoked_at != null → REVOKED (service xử lý trước, không trả target)
/// </code>
/// </summary>
public static class ScanResolveStateMapper
{
    private static readonly HashSet<string> TerminalVisitStatuses = new(StringComparer.OrdinalIgnoreCase)
    {
        "COMPLETED",
        "DONE",
        "CANCELLED",
        "NO_SHOW",
    };

    public static string Map(VisitReturnSchedule schedule, Visit visit)
    {
        var status = VisitReturnScheduleStatuses.Normalize(schedule.Status);

        if (status == VisitReturnScheduleStatuses.Incomplete)
        {
            return ScanResolveStates.Expired;
        }

        if (status is VisitReturnScheduleStatuses.Arrived
            or VisitReturnScheduleStatuses.NoShow
            or VisitReturnScheduleStatuses.Cancelled)
        {
            return ScanResolveStates.Processed;
        }

        if (IsTerminalVisitStatus(visit.Status))
        {
            return ScanResolveStates.Processed;
        }

        // Fail closed: chỉ SCHEDULED/RESCHEDULED mới ACTIVE; trạng thái lạ coi như đã xử lý.
        return VisitReturnScheduleStatuses.IsActive(status)
            ? ScanResolveStates.Active
            : ScanResolveStates.Processed;
    }

    public static bool IsTerminalVisitStatus(string? status) =>
        TerminalVisitStatuses.Contains(AppointmentBookingRules.NormalizeStatusKey(status));

    public static IReadOnlyList<string> AllowedActions(string state) => state switch
    {
        ScanResolveStates.Active => [ScanResolveActions.Arrive, ScanResolveActions.View],
        ScanResolveStates.Processed or ScanResolveStates.Expired => [ScanResolveActions.View],
        _ => [],
    };
}
