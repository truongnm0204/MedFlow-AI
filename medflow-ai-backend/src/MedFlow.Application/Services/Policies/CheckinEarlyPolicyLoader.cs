using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Domain.Entities;

namespace MedFlow.Application.Services.Policies;

/// <summary>
/// Reads the hospital's appointment check-in early window (<c>APPOINTMENT/checkin_early_minutes</c>).
/// The value is stored under <c>hospital_policies</c> like every other appointment policy, so the
/// hospital-admin policy screen edits it through <see cref="AppointmentPolicyService"/>; seed default
/// is 120 minutes (Migration 052).
/// </summary>
public static class CheckinEarlyPolicyLoader
{
    public static async Task<int> LoadMinutesAsync(
        IApplicationDbContext db,
        long hospitalId,
        DateTime nowUtc,
        CancellationToken ct = default)
    {
        List<HospitalPolicy> rows;
        try
        {
            rows = await HospitalPolicyStore.LoadRowsAsync(
                db, hospitalId, AppointmentPolicyKeys.PolicyType, tracking: false, ct);
        }
        catch (NotSupportedException)
        {
            return AppointmentPolicyKeys.DefaultCheckinEarlyMinutes;
        }

        var current = HospitalPolicyStore.SelectCurrent(rows, nowUtc);
        current.TryGetValue(AppointmentPolicyKeys.CheckinEarlyMinutes, out var row);

        var minutes = HospitalPolicyStore.ReadInt(
            row,
            AppointmentPolicyKeys.PropMinutes,
            AppointmentPolicyKeys.DefaultCheckinEarlyMinutes);

        return Math.Clamp(minutes, 0, AppointmentPolicyKeys.MaxCheckinEarlyMinutes);
    }
}
