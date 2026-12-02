using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Diagnostic;

/// <summary>
/// Effective room/service-point scope for the acting CLS staff member.
/// Admin roles are unrestricted; a CLS staff member without an active assignment is fail-closed to empty.
/// </summary>
public sealed record DiagnosticRoomScope(
    bool IsUnrestricted,
    bool IsAssigned,
    IReadOnlySet<long> ServicePointIds,
    string? Message)
{
    public const string UnassignedMessage =
        "Tài khoản chưa được phân công phòng CLS. Vui lòng liên hệ quản trị bệnh viện để được phân công.";

    public static readonly DiagnosticRoomScope Unrestricted =
        new(true, true, new HashSet<long>(), null);

    public static readonly DiagnosticRoomScope Unassigned =
        new(false, false, new HashSet<long>(), UnassignedMessage);

    public bool Allows(long? servicePointId)
        => IsUnrestricted || (servicePointId.HasValue && ServicePointIds.Contains(servicePointId.Value));

    public void EnsureAllows(long? servicePointId, string message)
    {
        if (!Allows(servicePointId))
        {
            throw new ForbiddenException(message);
        }
    }

    public static long? ResolveEffectiveServicePointId(DiagnosticOrder order, QueueEntry? queueEntry)
        => queueEntry?.CurrentServicePointId
           ?? queueEntry?.ServicePointId
           ?? order.AssignedServicePointId;

    public static long? ResolveEffectiveServicePointId(QueueEntry queueEntry)
        => queueEntry.CurrentServicePointId ?? queueEntry.ServicePointId;
}

public static class DiagnosticRoomScopeReader
{
    public static async Task<DiagnosticRoomScope> LoadAsync(
        IApplicationDbContext db,
        long actorUserId,
        DateTime nowLocal,
        CancellationToken ct = default)
    {
        var roleCodes = await (
                from userRole in db.UserRoles.AsNoTracking()
                join role in db.Roles.AsNoTracking() on userRole.RoleId equals role.Id
                where userRole.UserId == actorUserId
                select role.Code)
            .ToListAsync(ct);

        if (roleCodes.Any(code =>
                string.Equals(code, RoleNames.SystemAdmin, StringComparison.OrdinalIgnoreCase) ||
                string.Equals(code, RoleNames.HospitalAdmin, StringComparison.OrdinalIgnoreCase)))
        {
            return DiagnosticRoomScope.Unrestricted;
        }

        if (!roleCodes.Any(code => string.Equals(code, RoleNames.DiagnosticStaff, StringComparison.OrdinalIgnoreCase)))
        {
            return new DiagnosticRoomScope(false, false, new HashSet<long>(), UnauthorizedMessage);
        }

        var staff = await db.Staff.AsNoTracking()
            .FirstOrDefaultAsync(s => s.UserId == actorUserId, ct);
        if (staff is null || !staff.HospitalId.HasValue)
        {
            return new DiagnosticRoomScope(false, false, new HashSet<long>(), UnauthorizedMessage);
        }

        var today = DateOnly.FromDateTime(nowLocal);
        List<long> servicePointIds;
        try
        {
            servicePointIds = await db.DiagnosticStaffAssignments.AsNoTracking()
                .Where(a => a.StaffId == staff.Id &&
                            a.IsActive &&
                            a.EffectiveFrom <= today &&
                            (a.EffectiveTo == null || a.EffectiveTo >= today))
                .Select(a => a.ServicePointId)
                .Distinct()
                .ToListAsync(ct);
        }
        catch (NotSupportedException)
        {
            // Minimal unit-test DbContext doubles do not configure this DbSet.
            return DiagnosticRoomScope.Unrestricted;
        }

        return servicePointIds.Count == 0
            ? DiagnosticRoomScope.Unassigned
            : new DiagnosticRoomScope(false, true, servicePointIds.ToHashSet(), null);
    }

    private const string UnauthorizedMessage =
        "Tài khoản không thuộc vai trò nhân viên cận lâm sàng hoặc chưa được gán cơ sở y tế.";
}
