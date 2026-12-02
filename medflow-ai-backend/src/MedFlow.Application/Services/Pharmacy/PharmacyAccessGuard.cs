using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Enums;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Pharmacy;

public sealed record PharmacyAccessContext(
    User User,
    Staff Staff,
    long HospitalId,
    IReadOnlySet<string> PermissionCodes);

public interface IPharmacyAccessGuard
{
    Task<PharmacyAccessContext> RequireAsync(
        long actorUserId,
        string requiredPermissionCode,
        DateTime nowUtc,
        CancellationToken ct = default);
}

/// <summary>
/// Shared pharmacy staff guard: active user, PHARMACY_STAFF role, active staff/hospital, and a required
/// permission. Mirrors the checks each pharmacy service performs before touching a prescription.
/// </summary>
public sealed class PharmacyAccessGuard : IPharmacyAccessGuard
{
    private const string PharmacyStaffRoleCode = "PHARMACY_STAFF";

    private readonly IApplicationDbContext _db;

    public PharmacyAccessGuard(IApplicationDbContext db)
    {
        _db = db;
    }

    public async Task<PharmacyAccessContext> RequireAsync(
        long actorUserId,
        string requiredPermissionCode,
        DateTime nowUtc,
        CancellationToken ct = default)
    {
        var user = await _db.Users.AsNoTracking()
            .FirstOrDefaultAsync(u => u.Id == actorUserId, ct)
            ?? throw new NotFoundException("User", actorUserId);

        if (user.AccountStatus != AccountStatus.ACTIVE)
        {
            throw new ForbiddenException("Tài khoản nhân viên nhà thuốc không ở trạng thái hoạt động.");
        }

        if (user.LockedUntil.HasValue && user.LockedUntil.Value > nowUtc)
        {
            throw new ForbiddenException("Tài khoản nhân viên nhà thuốc đang bị tạm khóa.");
        }

        var roleIds = await _db.UserRoles.AsNoTracking()
            .Where(ur => ur.UserId == actorUserId)
            .Select(ur => ur.RoleId)
            .ToListAsync(ct);

        var hasPharmacyStaffRole = roleIds.Count > 0 && await _db.Roles.AsNoTracking()
            .AnyAsync(r => roleIds.Contains(r.Id) && r.Code.ToUpper() == PharmacyStaffRoleCode, ct);

        if (!hasPharmacyStaffRole)
        {
            throw new ForbiddenException("Người dùng không có quyền truy cập nhà thuốc.");
        }

        var permissionCodes = roleIds.Count == 0
            ? new HashSet<string>(StringComparer.OrdinalIgnoreCase)
            : (await (
                from rp in _db.RolePermissions.AsNoTracking()
                join permission in _db.Permissions.AsNoTracking() on rp.PermissionId equals permission.Id
                where roleIds.Contains(rp.RoleId)
                select permission.Code).ToListAsync(ct))
                .ToHashSet(StringComparer.OrdinalIgnoreCase);

        if (!string.IsNullOrWhiteSpace(requiredPermissionCode) &&
            !permissionCodes.Contains(requiredPermissionCode))
        {
            throw new ForbiddenException("Người dùng không có quyền thực hiện nghiệp vụ nhà thuốc.");
        }

        var staff = await _db.Staff.AsNoTracking()
            .FirstOrDefaultAsync(s => s.UserId == actorUserId, ct);

        if (staff is null || !staff.HospitalId.HasValue)
        {
            throw new ForbiddenException("Tài khoản nhân viên nhà thuốc chưa được gán cơ sở y tế.");
        }

        if (!string.Equals(staff.Status, "ACTIVE", StringComparison.OrdinalIgnoreCase))
        {
            throw new ForbiddenException("Hồ sơ nhân sự của dược sĩ đã ngừng hoạt động.");
        }

        var hospitalId = staff.HospitalId.Value;
        var hospital = await _db.Hospitals.AsNoTracking()
            .FirstOrDefaultAsync(h => h.Id == hospitalId, ct)
            ?? throw new NotFoundException("Hospital", hospitalId);

        if (hospital.IsActive != true)
        {
            throw new ForbiddenException("Cơ sở y tế được gán cho dược sĩ hiện đang ngừng hoạt động.");
        }

        return new PharmacyAccessContext(user, staff, hospitalId, permissionCodes);
    }
}
