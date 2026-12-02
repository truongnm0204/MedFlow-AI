using System.Text.Json;
using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Diagnostic;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Exceptions;
using MedFlow.Domain.Enums;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Diagnostic;

public sealed class DiagnosticStaffAssignmentService : IDiagnosticStaffAssignmentService
{
    public const string AssignmentEntityType = "DIAGNOSTIC_STAFF_ASSIGNMENT";
    public const string AssignmentCreatedAction = "DIAGNOSTIC_STAFF_ASSIGNMENT_CREATED";
    public const string AssignmentUpdatedAction = "DIAGNOSTIC_STAFF_ASSIGNMENT_UPDATED";
    public const string AssignmentDeactivatedAction = "DIAGNOSTIC_STAFF_ASSIGNMENT_DEACTIVATED";

    private static readonly JsonSerializerOptions AuditJsonOptions = new(JsonSerializerDefaults.Web);

    private readonly IApplicationDbContext _db;
    private readonly TimeProvider _timeProvider;

    public DiagnosticStaffAssignmentService(
        IApplicationDbContext db,
        TimeProvider? timeProvider = null)
    {
        _db = db;
        _timeProvider = timeProvider ?? TimeProvider.System;
    }

    public async Task<DiagnosticMeAssignmentDto> GetMyAssignmentAsync(
        long actorUserId,
        CancellationToken ct = default)
    {
        var today = DateOnly.FromDateTime(HospitalClock.GetNow(_timeProvider));
        var staff = await _db.Staff.AsNoTracking()
            .FirstOrDefaultAsync(s => s.UserId == actorUserId, ct);
        if (staff is null)
        {
            return EmptyMeAssignment();
        }

        var rows = await (
                from row in _db.DiagnosticStaffAssignments.AsNoTracking()
                join servicePoint in _db.QueueServicePoints.AsNoTracking() on row.ServicePointId equals servicePoint.Id
                join room in _db.HospitalRooms.AsNoTracking() on servicePoint.RoomId equals (long?)room.Id into rooms
                from room in rooms.DefaultIfEmpty()
                where row.StaffId == staff.Id &&
                      row.IsActive &&
                      row.EffectiveFrom <= today &&
                      (row.EffectiveTo == null || row.EffectiveTo >= today)
                orderby row.EffectiveFrom ascending, row.Id ascending
                select new
                {
                    row.Id,
                    row.ServicePointId,
                    ServicePointName = servicePoint.Name,
                    ServicePointRoomId = servicePoint.RoomId,
                    RoomId = room != null ? room.Id : (long?)null,
                    RoomCode = room != null ? room.RoomCode : null,
                    RoomName = room != null ? room.Name : null,
                    RoomLocation = room != null ? room.Location : null,
                    row.EffectiveFrom,
                    row.EffectiveTo,
                })
            .ToListAsync(ct);

        if (rows.Count == 0)
        {
            return EmptyMeAssignment();
        }

        var assignments = rows
            .Select(row => new DiagnosticMeAssignmentItemDto(
                AssignmentId: row.Id,
                ServicePointId: row.ServicePointId,
                ServicePointCode: FormatServicePointCode(row.ServicePointId),
                ServicePointName: row.ServicePointName,
                RoomId: row.RoomId ?? row.ServicePointRoomId,
                RoomCode: row.RoomCode,
                RoomName: row.RoomName,
                RoomLocation: row.RoomLocation,
                EffectiveFrom: row.EffectiveFrom,
                EffectiveTo: row.EffectiveTo,
                IsActive: true))
            .ToList();

        var defaultAssignment = assignments[0];
        return new DiagnosticMeAssignmentDto(
            AssignmentId: defaultAssignment.AssignmentId,
            IsAssigned: true,
            ServicePointId: defaultAssignment.ServicePointId,
            ServicePointCode: defaultAssignment.ServicePointCode,
            ServicePointName: defaultAssignment.ServicePointName,
            RoomId: defaultAssignment.RoomId,
            RoomCode: defaultAssignment.RoomCode,
            RoomName: defaultAssignment.RoomName,
            RoomLocation: defaultAssignment.RoomLocation,
            EffectiveFrom: defaultAssignment.EffectiveFrom,
            EffectiveTo: defaultAssignment.EffectiveTo,
            Assignments: assignments,
            DefaultServicePointId: defaultAssignment.ServicePointId);
    }

    public async Task<DiagnosticStaffAssignmentListResponseDto> GetAssignmentsAsync(
        long actorUserId,
        long? servicePointId,
        long? staffId,
        DateOnly? date,
        CancellationToken ct = default)
    {
        var (_, hospitalId) = await EnsureAdminAccessAsync(actorUserId, ct);

        if (servicePointId is <= 0)
        {
            throw new ValidationException("ID điểm phục vụ lọc không hợp lệ.");
        }

        if (staffId is <= 0)
        {
            throw new ValidationException("ID nhân viên lọc không hợp lệ.");
        }

        var query =
            from assignment in _db.DiagnosticStaffAssignments.AsNoTracking()
            join staff in _db.Staff.AsNoTracking() on assignment.StaffId equals staff.Id
            join servicePoint in _db.QueueServicePoints.AsNoTracking() on assignment.ServicePointId equals servicePoint.Id
            join room in _db.HospitalRooms.AsNoTracking() on servicePoint.RoomId equals (long?)room.Id into rooms
            from room in rooms.DefaultIfEmpty()
            select new { assignment, staff, servicePoint, room };

        if (hospitalId.HasValue)
        {
            query = query.Where(x => x.assignment.HospitalId == hospitalId.Value);
        }

        if (servicePointId.HasValue)
        {
            query = query.Where(x => x.assignment.ServicePointId == servicePointId.Value);
        }

        if (staffId.HasValue)
        {
            query = query.Where(x => x.assignment.StaffId == staffId.Value);
        }

        if (date.HasValue)
        {
            query = query.Where(x =>
                x.assignment.EffectiveFrom <= date.Value &&
                (x.assignment.EffectiveTo == null || x.assignment.EffectiveTo >= date.Value));
        }

        var items = await query
            .OrderByDescending(x => x.assignment.IsActive)
            .ThenByDescending(x => x.assignment.EffectiveFrom)
            .ThenBy(x => x.staff.StaffCode)
            .ThenBy(x => x.assignment.Id)
            .Select(x => new DiagnosticStaffAssignmentItemDto(
                x.assignment.Id,
                x.assignment.StaffId,
                x.staff.StaffCode,
                x.staff.FullName,
                x.assignment.ServicePointId,
                "SP-" + x.assignment.ServicePointId.ToString("D4"),
                x.servicePoint.Name,
                x.room != null ? x.room.RoomCode : null,
                x.room != null ? x.room.Name : null,
                x.assignment.EffectiveFrom,
                x.assignment.EffectiveTo,
                x.assignment.Reason,
                x.assignment.IsActive))
            .ToListAsync(ct);

        return new DiagnosticStaffAssignmentListResponseDto(items, items.Count);
    }

    public async Task<DiagnosticStaffAssignmentOptionsDto> GetOptionsAsync(
        long actorUserId,
        CancellationToken ct = default)
    {
        var (_, hospitalId) = await EnsureAdminAccessAsync(actorUserId, ct);

        var staff = await (
                from member in _db.Staff.AsNoTracking()
                join user in _db.Users.AsNoTracking() on member.UserId equals (long?)user.Id
                join department in _db.Departments.AsNoTracking() on member.DepartmentId equals (long?)department.Id into departments
                from department in departments.DefaultIfEmpty()
                where member.HospitalId == hospitalId &&
                      member.Status != null && member.Status.ToUpper() == "ACTIVE" &&
                      user.AccountStatus == AccountStatus.ACTIVE &&
                      (!user.LockedUntil.HasValue || user.LockedUntil <= _timeProvider.GetUtcNow().UtcDateTime) &&
                      _db.UserRoles.Any(userRole => userRole.UserId == user.Id &&
                          _db.Roles.Any(role => role.Id == userRole.RoleId && role.Code == RoleNames.DiagnosticStaff))
                orderby member.StaffCode
                select new DiagnosticAssignmentStaffOptionDto(
                    member.Id,
                    member.StaffCode,
                    member.FullName,
                    department != null ? department.Name : null))
            .ToListAsync(ct);

        var servicePoints = await (
                from point in _db.QueueServicePoints.AsNoTracking()
                join room in _db.HospitalRooms.AsNoTracking() on point.RoomId equals (long?)room.Id into rooms
                from room in rooms.DefaultIfEmpty()
                where point.HospitalId == hospitalId &&
                      point.PointType != null && point.PointType.ToUpper() == "DIAGNOSTIC" &&
                      point.IsActive != false
                orderby point.Name, point.Id
                select new DiagnosticAssignmentServicePointOptionDto(
                    point.Id,
                    point.Name,
                    room != null ? room.RoomCode : null,
                    room != null ? room.Name : null))
            .ToListAsync(ct);

        return new DiagnosticStaffAssignmentOptionsDto(staff, servicePoints);
    }

    public async Task<DiagnosticStaffAssignmentItemDto> CreateAsync(
        long actorUserId,
        CreateDiagnosticStaffAssignmentRequest? request,
        string? ipAddress,
        CancellationToken ct = default)
    {
        if (request is null)
        {
            throw new ValidationException("Dữ liệu phân công phòng CLS không được để trống.");
        }

        ValidateReason(request.Reason);
        ValidateDateRange(request.EffectiveFrom, request.EffectiveTo);
        if (request.StaffId <= 0 || request.ServicePointId <= 0)
        {
            throw new ValidationException("Nhân viên và điểm phục vụ CLS phải được chọn.");
        }

        var (_, adminHospitalId) = await EnsureAdminAccessAsync(actorUserId, ct);
        var (staff, servicePoint) = await ResolveTargetAsync(request.StaffId, request.ServicePointId, ct);
        EnsureAdminCanManageHospital(adminHospitalId, staff.HospitalId!.Value);

        await EnsureNoOverlapAsync(
            staff.Id,
            request.EffectiveFrom,
            request.EffectiveTo,
            excludedAssignmentId: null,
            ct);

        var assignment = new DiagnosticStaffAssignment
        {
            StaffId = staff.Id,
            ServicePointId = servicePoint.Id,
            HospitalId = staff.HospitalId!.Value,
            EffectiveFrom = request.EffectiveFrom,
            EffectiveTo = request.EffectiveTo,
            IsActive = true,
            Reason = NormalizeReason(request.Reason),
            CreatedAt = HospitalClock.GetNow(_timeProvider),
            CreatedByUserId = actorUserId,
        };
        _db.DiagnosticStaffAssignments.Add(assignment);
        await _db.SaveChangesAsync(ct);

        AddAudit(actorUserId, assignment.HospitalId, AssignmentCreatedAction, assignment.Id, new
        {
            assignment.StaffId,
            assignment.ServicePointId,
            assignment.HospitalId,
            assignment.EffectiveFrom,
            assignment.EffectiveTo,
            assignment.Reason,
        }, ipAddress);
        await _db.SaveChangesAsync(ct);

        return await BuildItemAsync(assignment.Id, ct);
    }

    public async Task<DiagnosticStaffAssignmentItemDto> UpdateAsync(
        long actorUserId,
        long assignmentId,
        UpdateDiagnosticStaffAssignmentRequest? request,
        string? ipAddress,
        CancellationToken ct = default)
    {
        if (assignmentId <= 0)
        {
            throw new ValidationException("ID phân công phòng CLS không hợp lệ.");
        }

        if (request is null)
        {
            throw new ValidationException("Dữ liệu phân công phòng CLS không được để trống.");
        }

        ValidateReason(request.Reason);
        var (_, adminHospitalId) = await EnsureAdminAccessAsync(actorUserId, ct);
        var assignment = await _db.DiagnosticStaffAssignments
            .FirstOrDefaultAsync(a => a.Id == assignmentId, ct)
            ?? throw new NotFoundException("DiagnosticStaffAssignment", assignmentId);
        EnsureAdminCanManageHospital(adminHospitalId, assignment.HospitalId);

        var targetStaffId = request.StaffId ?? assignment.StaffId;
        var targetServicePointId = request.ServicePointId ?? assignment.ServicePointId;
        var (staff, servicePoint) = await ResolveTargetAsync(targetStaffId, targetServicePointId, ct);
        EnsureAdminCanManageHospital(adminHospitalId, staff.HospitalId!.Value);

        var effectiveFrom = request.EffectiveFrom ?? assignment.EffectiveFrom;
        var effectiveTo = request.EffectiveTo ?? assignment.EffectiveTo;
        ValidateDateRange(effectiveFrom, effectiveTo);

        var isActive = request.IsActive ?? assignment.IsActive;
        if (isActive)
        {
            await EnsureNoOverlapAsync(
                staff.Id,
                effectiveFrom,
                effectiveTo,
                excludedAssignmentId: assignment.Id,
                ct);
        }

        assignment.StaffId = staff.Id;
        assignment.ServicePointId = servicePoint.Id;
        assignment.HospitalId = staff.HospitalId!.Value;
        assignment.EffectiveFrom = effectiveFrom;
        assignment.EffectiveTo = effectiveTo;
        assignment.IsActive = isActive;
        if (request.Reason is not null)
        {
            assignment.Reason = NormalizeReason(request.Reason);
        }

        await _db.SaveChangesAsync(ct);
        AddAudit(actorUserId, assignment.HospitalId, AssignmentUpdatedAction, assignment.Id, new
        {
            assignment.StaffId,
            assignment.ServicePointId,
            assignment.HospitalId,
            assignment.EffectiveFrom,
            assignment.EffectiveTo,
            assignment.IsActive,
            assignment.Reason,
        }, ipAddress);
        await _db.SaveChangesAsync(ct);

        return await BuildItemAsync(assignment.Id, ct);
    }

    public async Task<DiagnosticStaffAssignmentItemDto> DeactivateAsync(
        long actorUserId,
        long assignmentId,
        string? ipAddress,
        CancellationToken ct = default)
    {
        if (assignmentId <= 0)
        {
            throw new ValidationException("ID phân công phòng CLS không hợp lệ.");
        }

        var (_, adminHospitalId) = await EnsureAdminAccessAsync(actorUserId, ct);
        var assignment = await _db.DiagnosticStaffAssignments
            .FirstOrDefaultAsync(a => a.Id == assignmentId, ct)
            ?? throw new NotFoundException("DiagnosticStaffAssignment", assignmentId);
        EnsureAdminCanManageHospital(adminHospitalId, assignment.HospitalId);

        assignment.IsActive = false;
        await _db.SaveChangesAsync(ct);
        AddAudit(actorUserId, assignment.HospitalId, AssignmentDeactivatedAction, assignment.Id, new { assignment.StaffId, assignment.ServicePointId, assignment.HospitalId }, ipAddress);
        await _db.SaveChangesAsync(ct);

        return await BuildItemAsync(assignment.Id, ct);
    }

    private async Task<(Staff Staff, QueueServicePoint ServicePoint)> ResolveTargetAsync(
        long staffId,
        long servicePointId,
        CancellationToken ct)
    {
        var staff = await _db.Staff.AsNoTracking()
            .FirstOrDefaultAsync(s => s.Id == staffId, ct)
            ?? throw new NotFoundException("Staff", staffId);
        if (!staff.HospitalId.HasValue ||
            !string.Equals(staff.Status?.Trim(), "ACTIVE", StringComparison.OrdinalIgnoreCase))
        {
            throw new ValidationException("Nhân viên phải đang hoạt động và đã được gán cơ sở y tế.");
        }

        var isDiagnosticStaff = await (
                from userRole in _db.UserRoles.AsNoTracking()
                join role in _db.Roles.AsNoTracking() on userRole.RoleId equals role.Id
                where staff.UserId.HasValue &&
                      userRole.UserId == staff.UserId.Value &&
                      role.Code == RoleNames.DiagnosticStaff
                select role.Id)
            .AnyAsync(ct);
        if (!isDiagnosticStaff)
        {
            throw new ValidationException("Tài khoản được phân công phải có vai trò nhân viên cận lâm sàng.");
        }

        var servicePoint = await _db.QueueServicePoints.AsNoTracking()
            .FirstOrDefaultAsync(sp => sp.Id == servicePointId, ct)
            ?? throw new NotFoundException("QueueServicePoint", servicePointId);
        if (!string.Equals(servicePoint.PointType?.Trim(), "DIAGNOSTIC", StringComparison.OrdinalIgnoreCase) ||
            servicePoint.IsActive == false ||
            servicePoint.HospitalId != staff.HospitalId)
        {
            throw new ValidationException("Điểm phục vụ phải là điểm CLS đang hoạt động thuộc cùng cơ sở y tế.");
        }

        return (staff, servicePoint);
    }

    private async Task EnsureNoOverlapAsync(
        long staffId,
        DateOnly effectiveFrom,
        DateOnly? effectiveTo,
        long? excludedAssignmentId,
        CancellationToken ct)
    {
        var end = effectiveTo ?? DateOnly.MaxValue;
        var overlaps = await _db.DiagnosticStaffAssignments.AsNoTracking()
            .AnyAsync(a =>
                a.StaffId == staffId &&
                a.IsActive &&
                (!excludedAssignmentId.HasValue || a.Id != excludedAssignmentId.Value) &&
                a.EffectiveFrom <= end &&
                (a.EffectiveTo == null || a.EffectiveTo >= effectiveFrom),
                ct);
        if (overlaps)
        {
            throw new ConflictException("Nhân viên đã có phân công phòng CLS trùng khoảng thời gian hiệu lực.");
        }
    }

    private async Task<DiagnosticStaffAssignmentItemDto> BuildItemAsync(long assignmentId, CancellationToken ct)
    {
        var item = await (
                from assignment in _db.DiagnosticStaffAssignments.AsNoTracking()
                join staff in _db.Staff.AsNoTracking() on assignment.StaffId equals staff.Id
                join servicePoint in _db.QueueServicePoints.AsNoTracking() on assignment.ServicePointId equals servicePoint.Id
                join room in _db.HospitalRooms.AsNoTracking() on servicePoint.RoomId equals (long?)room.Id into rooms
                from room in rooms.DefaultIfEmpty()
                where assignment.Id == assignmentId
                select new DiagnosticStaffAssignmentItemDto(
                    assignment.Id,
                    assignment.StaffId,
                    staff.StaffCode,
                    staff.FullName,
                    assignment.ServicePointId,
                    "SP-" + assignment.ServicePointId.ToString("D4"),
                    servicePoint.Name,
                    room != null ? room.RoomCode : null,
                    room != null ? room.Name : null,
                    assignment.EffectiveFrom,
                    assignment.EffectiveTo,
                    assignment.Reason,
                    assignment.IsActive))
            .FirstOrDefaultAsync(ct)
            ?? throw new NotFoundException("DiagnosticStaffAssignment", assignmentId);
        return item;
    }

    private async Task<(bool IsSystemAdmin, long? HospitalId)> EnsureAdminAccessAsync(
        long actorUserId,
        CancellationToken ct)
    {
        if (actorUserId <= 0)
        {
            throw new ForbiddenException("Thông tin định danh người dùng không hợp lệ.");
        }

        var roleCodes = await (
                from userRole in _db.UserRoles.AsNoTracking()
                join role in _db.Roles.AsNoTracking() on userRole.RoleId equals role.Id
                where userRole.UserId == actorUserId
                select role.Code)
            .ToListAsync(ct);

        var roleIds = await _db.UserRoles.AsNoTracking()
            .Where(userRole => userRole.UserId == actorUserId)
            .Select(userRole => userRole.RoleId)
            .ToListAsync(ct);
        if (!roleCodes.Any(code =>
                string.Equals(code, RoleNames.SystemAdmin, StringComparison.OrdinalIgnoreCase) ||
                string.Equals(code, RoleNames.HospitalAdmin, StringComparison.OrdinalIgnoreCase)))
        {
            throw new ForbiddenException("Chỉ quản trị bệnh viện hoặc quản trị hệ thống được phân công phòng CLS.");
        }

        var user = await _db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == actorUserId, ct);
        if (user is null || user.AccountStatus != AccountStatus.ACTIVE ||
            (user.LockedUntil.HasValue && user.LockedUntil > _timeProvider.GetUtcNow().UtcDateTime))
        {
            throw new ForbiddenException("Tài khoản quản trị chưa hoạt động hoặc đang bị khóa.");
        }

        var staff = await _db.Staff.AsNoTracking()
            .FirstOrDefaultAsync(s => s.UserId == actorUserId, ct);
        if (staff?.HospitalId is not long hospitalId ||
            !string.Equals(staff.Status?.Trim(), "ACTIVE", StringComparison.OrdinalIgnoreCase))
        {
            throw new ForbiddenException("Tài khoản quản trị chưa có hồ sơ nhân sự đang hoạt động được gán cơ sở y tế.");
        }

        var hospital = await _db.Hospitals.AsNoTracking()
            .FirstOrDefaultAsync(item => item.Id == hospitalId, ct);
        if (hospital is null || hospital.IsActive == false)
        {
            throw new ForbiddenException("Cơ sở y tế được gán cho tài khoản quản trị không hoạt động.");
        }

        var hasHospitalConfigPermission = await (
                from rolePermission in _db.RolePermissions.AsNoTracking()
                join permission in _db.Permissions.AsNoTracking() on rolePermission.PermissionId equals permission.Id
                where roleIds.Contains(rolePermission.RoleId) && permission.Code == PermissionCodes.HospitalConfig
                select rolePermission.RoleId)
            .AnyAsync(ct);
        if (!hasHospitalConfigPermission)
        {
            throw new ForbiddenException("Tài khoản quản trị chưa được cấp quyền cấu hình cơ sở.");
        }

        return (false, hospitalId);
    }

    private static void EnsureAdminCanManageHospital(long? adminHospitalId, long targetHospitalId)
    {
        if (adminHospitalId.HasValue && adminHospitalId.Value != targetHospitalId)
        {
            throw new ForbiddenException("Không được phân công nhân viên ngoài cơ sở y tế được quản trị.");
        }
    }

    private static void ValidateDateRange(DateOnly effectiveFrom, DateOnly? effectiveTo)
    {
        if (effectiveTo.HasValue && effectiveTo.Value < effectiveFrom)
        {
            throw new ValidationException("Ngày kết thúc hiệu lực phải lớn hơn hoặc bằng ngày bắt đầu.");
        }
    }

    private static void ValidateReason(string? reason)
    {
        if (string.IsNullOrWhiteSpace(reason))
        {
            return;
        }

        var trimmed = reason.Trim();
        if (trimmed.Length > 500 || trimmed.Contains('<') || trimmed.Contains('>'))
        {
            throw new ValidationException("Lý do phân công tối đa 500 ký tự và không chứa ký tự HTML.");
        }
    }

    private static string? NormalizeReason(string? reason)
        => string.IsNullOrWhiteSpace(reason) ? null : reason.Trim();

    private void AddAudit(
        long actorUserId,
        long hospitalId,
        string action,
        long assignmentId,
        object changeData,
        string? ipAddress)
    {
        _db.AuditLogs.Add(new AuditLog
        {
            ActorUserId = actorUserId,
            HospitalId = hospitalId,
            Action = action,
            EntityType = AssignmentEntityType,
            EntityId = assignmentId.ToString(),
            ChangeData = JsonSerializer.Serialize(changeData, AuditJsonOptions),
            IpAddress = System.Net.IPAddress.TryParse(ipAddress, out var ip) ? ip : null,
            OccurredAt = _timeProvider.GetUtcNow().UtcDateTime,
        });
    }

    private static string FormatServicePointCode(long servicePointId)
        => "SP-" + servicePointId.ToString("D4");

    private static DiagnosticMeAssignmentDto EmptyMeAssignment()
        => new(null, false, null, null, null, null, null, null, null, null, null, [], null);
}
