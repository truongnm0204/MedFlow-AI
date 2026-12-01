using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Services.Payments;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Reception;

internal sealed record ReceptionActor(long UserId, long StaffId, long HospitalId);

/// <summary>
/// Authz 2 lớp dùng chung cho các endpoint reception thao tác trên lịch hẹn:
/// role RECEPTION (controller) + permission PATIENT_CHECKIN + staff/hospital ACTIVE (service).
/// </summary>
internal static class ReceptionAccessGuard
{
    internal const string AppointmentNotFoundMessage =
        "Không tìm thấy lịch hẹn hoặc lịch hẹn không thuộc cơ sở y tế của bạn.";

    internal const string PermissionDeniedMessage =
        "Vai trò tiếp đón chưa được cấp quyền tiếp nhận bệnh nhân.";

    public static async Task<ReceptionActor> RequireAsync(
        IApplicationDbContext db,
        long actorUserId,
        TimeProvider timeProvider,
        string roleForbiddenMessage,
        CancellationToken ct)
    {
        await VisitPaymentAccess.RequireActiveUserAsync(db, actorUserId, timeProvider, ct);

        var (roleIds, roleCodes) = await VisitPaymentAccess.LoadActorRolesAsync(db, actorUserId, ct);
        if (!roleCodes.Contains(RoleNames.Reception))
        {
            throw new ForbiddenException(roleForbiddenMessage);
        }

        var permissionCodes = await VisitPaymentAccess.LoadRolePermissionCodesAsync(db, roleIds, ct);
        if (!permissionCodes.Contains(PermissionCodes.PatientCheckin))
        {
            throw new ForbiddenException(PermissionDeniedMessage);
        }

        var staff = await db.Staff
            .AsNoTracking()
            .FirstOrDefaultAsync(s => s.UserId == actorUserId, ct);

        if (staff is null)
        {
            throw new ForbiddenException("Tài khoản nhân viên chưa được gán hồ sơ nhân sự.");
        }

        if (!string.Equals(staff.Status, "ACTIVE", StringComparison.OrdinalIgnoreCase))
        {
            throw new ForbiddenException("Hồ sơ nhân sự của người dùng hiện không ở trạng thái hoạt động.");
        }

        if (!staff.HospitalId.HasValue || staff.HospitalId.Value <= 0)
        {
            throw new ForbiddenException("Tài khoản nhân sự chưa được gán cơ sở y tế.");
        }

        var hospital = await db.Hospitals
            .AsNoTracking()
            .FirstOrDefaultAsync(h => h.Id == staff.HospitalId.Value, ct)
            ?? throw new ForbiddenException("Không tìm thấy cơ sở y tế của nhân sự.");

        if (hospital.IsActive == false)
        {
            throw new ForbiddenException("Cơ sở y tế của nhân sự hiện đang ngừng hoạt động.");
        }

        return new ReceptionActor(actorUserId, staff.Id, staff.HospitalId.Value);
    }
}
