using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Domain.Entities;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Policies;

/// <summary>
/// Resolved position-hold policy for DIAGNOSTIC and RETURN_CONSULTATION queues (migration 068).
/// When disabled, both queues behave exactly as before the feature (instant missed-turn skip).
/// </summary>
public readonly record struct QueueHoldPolicy(bool Enabled, int GraceMinutes)
{
    public static readonly QueueHoldPolicy Default = new(
        QueuePolicyKeys.DefaultHoldEnabled,
        QueuePolicyKeys.DefaultHoldGraceMinutes);
}

/// <summary>
/// Reads the shared <c>cls_return_hold</c> QUEUE policy ({"enabled": bool, "minutes": int}).
/// Follows the same row-selection pattern as <see cref="QueuePolicyReader"/>:
/// effective rows only, service-point-specific rows win over hospital-wide rows, latest version wins.
/// </summary>
internal static class QueueHoldPolicyReader
{
    public static async Task<QueueHoldPolicy> LoadAsync(
        IApplicationDbContext db,
        long? hospitalId,
        long? servicePointId,
        DateTime nowUtc,
        CancellationToken ct)
    {
        if (hospitalId is null)
        {
            return QueueHoldPolicy.Default;
        }

        List<HospitalPolicy> rows;
        try
        {
            rows = await db.HospitalPolicies
                .AsNoTracking()
                .Where(p => p.HospitalId == hospitalId.Value
                    && p.PolicyType == QueuePolicyKeys.PolicyType
                    && p.PolicyKey == QueuePolicyKeys.ClsReturnHold
                    && (p.QueueServicePointId == null || p.QueueServicePointId == servicePointId))
                .ToListAsync(ct);
        }
        catch (NotSupportedException)
        {
            // In-memory unit-test providers cannot evaluate some of the LINQ shapes above.
            return QueueHoldPolicy.Default;
        }

        var selected = rows
            .Where(r => HospitalPolicyStore.IsEffective(r, nowUtc))
            .OrderByDescending(r => r.QueueServicePointId.HasValue && servicePointId.HasValue && r.QueueServicePointId == servicePointId ? 1 : 0)
            .ThenByDescending(r => r.PolicyVersion ?? 0)
            .ThenByDescending(r => r.Id)
            .FirstOrDefault();

        if (selected is null)
        {
            return QueueHoldPolicy.Default;
        }

        var enabled = HospitalPolicyStore.ReadBool(selected, QueuePolicyKeys.PropEnabled, QueuePolicyKeys.DefaultHoldEnabled);
        var minutes = HospitalPolicyStore.ReadInt(selected, QueuePolicyKeys.PropMinutes, QueuePolicyKeys.DefaultHoldGraceMinutes);
        if (minutes < 0)
        {
            minutes = QueuePolicyKeys.DefaultHoldGraceMinutes;
        }

        return new QueueHoldPolicy(enabled, minutes);
    }
}
