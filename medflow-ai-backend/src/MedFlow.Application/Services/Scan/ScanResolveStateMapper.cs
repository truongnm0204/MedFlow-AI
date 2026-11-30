using MedFlow.Application.Services.Appointments;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;

namespace MedFlow.Application.Services.Scan;

/// <summary>
/// Suy trạng thái mã quét từ bản ghi nguồn lúc quét (không lưu expires_at — ADR-0068).
/// RS: <code>
/// SCHEDULED/RESCHEDULED + visit chưa kết thúc → ACTIVE
/// ARRIVED/NO_SHOW/CANCELLED hoặc visit kết thúc → PROCESSED
/// INCOMPLETE → EXPIRED
/// </code>
/// AP: BOOKED/CONFIRMED/PENDING (kể cả lịch hẹn chưa có lượt khám) → ACTIVE; còn lại → PROCESSED.
/// VS: visit chưa kết thúc, bệnh nhân chưa rời cơ sở → ACTIVE; còn lại → PROCESSED.
/// DO: ORDERED/CONFIRMED/IN_PROGRESS/PERFORMED_AWAITING_RESULT và visit chưa kết thúc → ACTIVE; còn lại → PROCESSED.
/// AP/VS/DO không có khái niệm hết hạn riêng nên chỉ dùng ACTIVE/PROCESSED/REVOKED.
/// <c>revoked_at != null</c> → REVOKED (service xử lý trước, không trả target).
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

    private static readonly HashSet<string> ActiveVisitStatuses = new(StringComparer.OrdinalIgnoreCase)
    {
        "CHECKED_IN",
        "WAITING",
        "CALLED",
        "IN_PROGRESS",
        "IN_CONSULTATION",
        "SERVING",
        "RETURN_CONSULTATION",
        "AWAITING_DIAGNOSTIC",
        "AWAITING_RESULTS",
    };

    private static readonly HashSet<string> ActiveDiagnosticOrderStatuses = new(StringComparer.OrdinalIgnoreCase)
    {
        "ORDERED",
        "CONFIRMED",
        "IN_PROGRESS",
        "PERFORMED_AWAITING_RESULT",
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

    public static string MapAppointment(Appointment appointment, Visit? visit)
    {
        var status = AppointmentBookingRules.NormalizeStatusKey(
            AppointmentReadModel.ResolveEffectiveStatus(appointment, visit));

        // Chỉ lịch hẹn chưa check-in mới ACTIVE; CHECKED_IN/COMPLETED/CANCELLED/NO_SHOW → PROCESSED.
        return status is "BOOKED" or "CONFIRMED" or "PENDING"
            ? ScanResolveStates.Active
            : ScanResolveStates.Processed;
    }

    public static string MapVisit(Visit visit)
    {
        if (IsTerminalVisitStatus(visit.Status))
        {
            return ScanResolveStates.Processed;
        }

        var presence = visit.PresenceState?.Trim().ToUpperInvariant();
        if (presence == VisitPresenceStates.Left)
        {
            return ScanResolveStates.Processed;
        }

        var status = AppointmentBookingRules.NormalizeStatusKey(visit.Status);
        return ActiveVisitStatuses.Contains(status)
            ? ScanResolveStates.Active
            : ScanResolveStates.Processed;
    }

    public static string MapDiagnosticOrder(DiagnosticOrder order, Visit? visit)
    {
        if (visit is not null && IsTerminalVisitStatus(visit.Status))
        {
            return ScanResolveStates.Processed;
        }

        var status = AppointmentBookingRules.NormalizeStatusKey(order.Status);
        return ActiveDiagnosticOrderStatuses.Contains(status)
            ? ScanResolveStates.Active
            : ScanResolveStates.Processed;
    }

    public static bool IsTerminalVisitStatus(string? status) =>
        TerminalVisitStatuses.Contains(AppointmentBookingRules.NormalizeStatusKey(status));

    /// <summary>Hành động FE được phép gợi ý theo loại phiếu + trạng thái.</summary>
    public static IReadOnlyList<string> AllowedActions(string targetType, string state) => targetType switch
    {
        ScanCodeTargetTypes.Appointment => state switch
        {
            ScanResolveStates.Active => [ScanResolveActions.Checkin, ScanResolveActions.View],
            ScanResolveStates.Processed => [ScanResolveActions.View],
            _ => [],
        },
        ScanCodeTargetTypes.Visit => state switch
        {
            ScanResolveStates.Active or ScanResolveStates.Processed => [ScanResolveActions.View],
            _ => [],
        },
        ScanCodeTargetTypes.DiagnosticOrder => state switch
        {
            ScanResolveStates.Active or ScanResolveStates.Processed => [ScanResolveActions.View],
            _ => [],
        },
        _ => AllowedActions(state),
    };

    public static IReadOnlyList<string> AllowedActions(string state) => state switch
    {
        ScanResolveStates.Active => [ScanResolveActions.Arrive, ScanResolveActions.View],
        ScanResolveStates.Processed or ScanResolveStates.Expired => [ScanResolveActions.View],
        _ => [],
    };
}
