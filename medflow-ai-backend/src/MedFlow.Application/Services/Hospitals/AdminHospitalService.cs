using System.Globalization;
using System.Net;
using System.Text.Json;
using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Hospitals;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Enums;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Hospitals;

/// <summary>
/// Quản lý danh mục cơ sở y tế (Bệnh viện / Chi nhánh) dành riêng cho SYSTEM_ADMIN.
/// Bảo đảm phân quyền 2 lớp ở cả Controller và Service.
/// </summary>
public sealed class AdminHospitalService : IAdminHospitalService
{
    private readonly IApplicationDbContext _db;
    private readonly TimeProvider _timeProvider;

    public AdminHospitalService(
        IApplicationDbContext db,
        TimeProvider? timeProvider = null)
    {
        _db = db;
        _timeProvider = timeProvider ?? TimeProvider.System;
    }

    public async Task<AdminHospitalListResponseDto> GetHospitalsAsync(
        long actorUserId,
        GetAdminHospitalsRequest request,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(request);

        if (request.Page < 1)
            throw new ValidationException("Trang yêu cầu phải lớn hơn hoặc bằng 1.");

        if (request.PageSize is < 1 or > 100)
            throw new ValidationException("Kích thước trang phải từ 1 đến 100.");

        var normalizedStatus = string.IsNullOrWhiteSpace(request.Status)
            ? "ALL"
            : request.Status.Trim().ToUpperInvariant();
        if (normalizedStatus is not ("ALL" or "ACTIVE" or "INACTIVE"))
            throw new ValidationException("Bộ lọc trạng thái phải là ALL, ACTIVE hoặc INACTIVE.");

        var nowUtc = HospitalClock.GetUtcNow(_timeProvider);
        await RequireSystemAdminAsync(actorUserId, nowUtc, ct);

        var hospitals = await _db.Hospitals
            .AsNoTracking()
            .OrderByDescending(h => h.IsActive ?? true)
            .ThenBy(h => h.Id)
            .ToListAsync(ct);

        var departments = await _db.Departments
            .AsNoTracking()
            .Select(d => new { d.HospitalId, IsActive = d.IsActive ?? true })
            .ToListAsync(ct);

        var rooms = await _db.HospitalRooms
            .AsNoTracking()
            .Select(r => new { r.HospitalId, r.Status })
            .ToListAsync(ct);

        var staff = await _db.Staff
            .AsNoTracking()
            .Select(s => new { s.HospitalId, s.Status })
            .ToListAsync(ct);

        var metrics = new AdminHospitalMetricsDto(
            TotalHospitals: hospitals.Count,
            ActiveHospitals: hospitals.Count(h => h.IsActive ?? true),
            InactiveHospitals: hospitals.Count(h => h.IsActive == false),
            TotalDepartments: departments.Count,
            TotalRooms: rooms.Count);

        IEnumerable<Hospital> filtered = hospitals;

        if (!string.IsNullOrWhiteSpace(request.Keyword))
        {
            var kw = request.Keyword.Trim();
            filtered = filtered.Where(h =>
                (!string.IsNullOrEmpty(h.HospitalCode) && h.HospitalCode.Contains(kw, StringComparison.OrdinalIgnoreCase)) ||
                (!string.IsNullOrEmpty(h.Name) && h.Name.Contains(kw, StringComparison.OrdinalIgnoreCase)) ||
                (!string.IsNullOrEmpty(h.Address) && h.Address.Contains(kw, StringComparison.OrdinalIgnoreCase)));
        }

        if (normalizedStatus == "ACTIVE")
        {
            filtered = filtered.Where(h => h.IsActive ?? true);
        }
        else if (normalizedStatus == "INACTIVE")
        {
            filtered = filtered.Where(h => h.IsActive == false);
        }

        var deptByHospital = departments
            .Where(d => d.HospitalId.HasValue)
            .GroupBy(d => d.HospitalId!.Value)
            .ToDictionary(g => g.Key, g => g.ToList());

        var roomByHospital = rooms
            .Where(r => r.HospitalId.HasValue)
            .GroupBy(r => r.HospitalId!.Value)
            .ToDictionary(g => g.Key, g => g.ToList());

        var staffByHospital = staff
            .Where(s => s.HospitalId.HasValue)
            .GroupBy(s => s.HospitalId!.Value)
            .ToDictionary(g => g.Key, g => g.ToList());

        var filteredList = filtered.ToList();
        var total = filteredList.Count;
        var totalPages = Math.Max(1, (int)Math.Ceiling((double)total / request.PageSize));

        var pagedItems = filteredList
            .Skip((request.Page - 1) * request.PageSize)
            .Take(request.PageSize)
            .Select(h =>
            {
                deptByHospital.TryGetValue(h.Id, out var hDepts);
                roomByHospital.TryGetValue(h.Id, out var hRooms);
                staffByHospital.TryGetValue(h.Id, out var hStaff);

                return new AdminHospitalItemDto(
                    Id: h.Id,
                    HospitalCode: h.HospitalCode ?? string.Empty,
                    Name: h.Name ?? string.Empty,
                    Address: h.Address,
                    IsActive: h.IsActive ?? true,
                    DepartmentsCount: hDepts?.Count ?? 0,
                    ActiveDepartmentsCount: hDepts?.Count(d => d.IsActive) ?? 0,
                    ActiveRoomsCount: hRooms?.Count(r => !string.Equals(r.Status, "INACTIVE", StringComparison.OrdinalIgnoreCase)) ?? 0,
                    ActiveStaffCount: hStaff?.Count(s =>
                        !string.Equals(s.Status, "INACTIVE", StringComparison.OrdinalIgnoreCase) &&
                        !string.Equals(s.Status, "TERMINATED", StringComparison.OrdinalIgnoreCase)) ?? 0);
            })
            .ToList();

        return new AdminHospitalListResponseDto(
            Data: pagedItems,
            Total: total,
            Page: request.Page,
            PageSize: request.PageSize,
            TotalPages: totalPages,
            Metrics: metrics);
    }

    public async Task<AdminHospitalItemDto> GetHospitalByIdAsync(
        long actorUserId,
        long id,
        CancellationToken ct = default)
    {
        if (id <= 0)
            throw new ValidationException("Mã ID cơ sở y tế không hợp lệ.");

        var nowUtc = HospitalClock.GetUtcNow(_timeProvider);
        await RequireSystemAdminAsync(actorUserId, nowUtc, ct);

        var hospital = await _db.Hospitals
            .AsNoTracking()
            .FirstOrDefaultAsync(h => h.Id == id, ct)
            ?? throw new NotFoundException("Hospital", id);

        return await MapSingleHospitalAsync(hospital, ct);
    }

    public async Task<AdminHospitalItemDto> CreateHospitalAsync(
        long actorUserId,
        CreateHospitalRequest request,
        CancellationToken ct = default,
        string? ipAddress = null)
    {
        ArgumentNullException.ThrowIfNull(request);

        var code = NormalizeAndValidateHospitalCode(request.HospitalCode);
        var name = NormalizeAndValidateHospitalName(request.Name);
        var address = NormalizeOptionalAddress(request.Address);

        var nowUtc = HospitalClock.GetUtcNow(_timeProvider);
        await RequireSystemAdminAsync(actorUserId, nowUtc, ct);

        var isDuplicateCode = await _db.Hospitals
            .AsNoTracking()
            .AnyAsync(h => h.HospitalCode != null && h.HospitalCode.ToUpper() == code, ct);
        if (isDuplicateCode)
        {
            throw new ConflictException($"Mã cơ sở '{code}' đã tồn tại trong hệ thống.");
        }

        var entity = new Hospital
        {
            HospitalCode = code,
            Name = name,
            Address = address,
            IsActive = request.IsActive,
        };

        _db.Hospitals.Add(entity);
        await _db.SaveChangesAsync(ct);

        await WriteAuditAsync(
            actorUserId,
            entity.Id,
            "HOSPITAL_CREATED",
            new { entity.HospitalCode, entity.Name, entity.Address, IsActive = entity.IsActive ?? true },
            ipAddress,
            nowUtc,
            ct);

        return await MapSingleHospitalAsync(entity, ct);
    }

    public async Task<AdminHospitalItemDto> UpdateHospitalAsync(
        long actorUserId,
        long id,
        UpdateHospitalRequest request,
        CancellationToken ct = default,
        string? ipAddress = null)
    {
        if (id <= 0)
            throw new ValidationException("Mã ID cơ sở y tế không hợp lệ.");

        ArgumentNullException.ThrowIfNull(request);

        var code = NormalizeAndValidateHospitalCode(request.HospitalCode);
        var name = NormalizeAndValidateHospitalName(request.Name);
        var address = NormalizeOptionalAddress(request.Address);

        var nowUtc = HospitalClock.GetUtcNow(_timeProvider);
        await RequireSystemAdminAsync(actorUserId, nowUtc, ct);

        var entity = await _db.Hospitals.FirstOrDefaultAsync(h => h.Id == id, ct)
            ?? throw new NotFoundException("Hospital", id);

        var isDuplicateCode = await _db.Hospitals
            .AsNoTracking()
            .AnyAsync(h => h.Id != id && h.HospitalCode != null && h.HospitalCode.ToUpper() == code, ct);
        if (isDuplicateCode)
        {
            throw new ConflictException($"Mã cơ sở '{code}' đã tồn tại trong hệ thống.");
        }

        var wasActive = entity.IsActive ?? true;
        if (request.IsActive == false && wasActive)
        {
            var dep = await ComputeDependenciesAsync(entity, ct);
            if (!dep.CanDeactivate)
            {
                throw new ConflictException(dep.BlockingReason!);
            }
        }

        var oldState = new
        {
            entity.HospitalCode,
            entity.Name,
            entity.Address,
            IsActive = wasActive,
        };

        entity.HospitalCode = code;
        entity.Name = name;
        entity.Address = address;
        if (request.IsActive.HasValue)
        {
            entity.IsActive = request.IsActive.Value;
        }

        await _db.SaveChangesAsync(ct);

        await WriteAuditAsync(
            actorUserId,
            entity.Id,
            "HOSPITAL_UPDATED",
            new
            {
                Old = oldState,
                New = new { entity.HospitalCode, entity.Name, entity.Address, IsActive = entity.IsActive ?? true },
            },
            ipAddress,
            nowUtc,
            ct);

        return await MapSingleHospitalAsync(entity, ct);
    }

    public async Task<AdminHospitalDependencySummaryDto> CheckDependenciesAsync(
        long actorUserId,
        long id,
        CancellationToken ct = default)
    {
        if (id <= 0)
            throw new ValidationException("Mã ID cơ sở y tế không hợp lệ.");

        var nowUtc = HospitalClock.GetUtcNow(_timeProvider);
        await RequireSystemAdminAsync(actorUserId, nowUtc, ct);

        var hospital = await _db.Hospitals
            .AsNoTracking()
            .FirstOrDefaultAsync(h => h.Id == id, ct)
            ?? throw new NotFoundException("Hospital", id);

        return await ComputeDependenciesAsync(hospital, ct);
    }

    public async Task<AdminHospitalItemDto> DeactivateHospitalAsync(
        long actorUserId,
        long id,
        CancellationToken ct = default,
        string? ipAddress = null)
    {
        if (id <= 0)
            throw new ValidationException("Mã ID cơ sở y tế không hợp lệ.");

        var nowUtc = HospitalClock.GetUtcNow(_timeProvider);
        await RequireSystemAdminAsync(actorUserId, nowUtc, ct);

        var entity = await _db.Hospitals.FirstOrDefaultAsync(h => h.Id == id, ct)
            ?? throw new NotFoundException("Hospital", id);

        if (entity.IsActive == false)
        {
            return await MapSingleHospitalAsync(entity, ct);
        }

        var dep = await ComputeDependenciesAsync(entity, ct);
        if (!dep.CanDeactivate)
        {
            throw new ConflictException(dep.BlockingReason!);
        }

        entity.IsActive = false;
        await _db.SaveChangesAsync(ct);

        await WriteAuditAsync(
            actorUserId,
            entity.Id,
            "HOSPITAL_DEACTIVATED",
            new { entity.HospitalCode, entity.Name, IsActive = false },
            ipAddress,
            nowUtc,
            ct);

        return await MapSingleHospitalAsync(entity, ct);
    }

    public async Task<AdminHospitalItemDto> ReactivateHospitalAsync(
        long actorUserId,
        long id,
        CancellationToken ct = default,
        string? ipAddress = null)
    {
        if (id <= 0)
            throw new ValidationException("Mã ID cơ sở y tế không hợp lệ.");

        var nowUtc = HospitalClock.GetUtcNow(_timeProvider);
        await RequireSystemAdminAsync(actorUserId, nowUtc, ct);

        var entity = await _db.Hospitals.FirstOrDefaultAsync(h => h.Id == id, ct)
            ?? throw new NotFoundException("Hospital", id);

        if (entity.IsActive == true)
        {
            return await MapSingleHospitalAsync(entity, ct);
        }

        entity.IsActive = true;
        await _db.SaveChangesAsync(ct);

        await WriteAuditAsync(
            actorUserId,
            entity.Id,
            "HOSPITAL_REACTIVATED",
            new { entity.HospitalCode, entity.Name, IsActive = true },
            ipAddress,
            nowUtc,
            ct);

        return await MapSingleHospitalAsync(entity, ct);
    }

    public async Task<IReadOnlyList<HospitalDto>> GetScopedHospitalsAsync(
        long actorUserId,
        CancellationToken ct = default)
    {
        if (actorUserId <= 0)
            throw new UnauthorizedAccessException("Thông tin định danh người dùng không hợp lệ.");

        var nowUtc = HospitalClock.GetUtcNow(_timeProvider);
        var actorUser = await _db.Users
            .AsNoTracking()
            .FirstOrDefaultAsync(u => u.Id == actorUserId, ct)
            ?? throw new NotFoundException("User", actorUserId);

        if (actorUser.AccountStatus != AccountStatus.ACTIVE)
            throw new ForbiddenException("Tài khoản quản trị không ở trạng thái hoạt động.");

        if (actorUser.LockedUntil.HasValue && actorUser.LockedUntil.Value > nowUtc)
            throw new ForbiddenException("Tài khoản quản trị đang bị tạm khóa.");

        var roleCodes = await (
            from ur in _db.UserRoles.AsNoTracking()
            join r in _db.Roles.AsNoTracking() on ur.RoleId equals r.Id
            where ur.UserId == actorUserId
            select r.Code)
            .ToListAsync(ct);

        var isSystemAdmin = roleCodes.Any(c =>
            string.Equals(c, RoleNames.SystemAdmin, StringComparison.OrdinalIgnoreCase));
        var isHospitalAdmin = roleCodes.Any(c =>
            string.Equals(c, RoleNames.HospitalAdmin, StringComparison.OrdinalIgnoreCase));

        if (!isSystemAdmin && !isHospitalAdmin)
            throw new ForbiddenException("Người dùng không có quyền truy cập danh sách cơ sở y tế quản trị.");

        IQueryable<Hospital> query = _db.Hospitals.AsNoTracking().Where(h => h.IsActive ?? true);

        if (!isSystemAdmin)
        {
            var actorStaff = await _db.Staff
                .AsNoTracking()
                .FirstOrDefaultAsync(s => s.UserId == actorUserId, ct);

            if (actorStaff is null || !actorStaff.HospitalId.HasValue)
                throw new ForbiddenException("Tài khoản quản trị bệnh viện chưa được gán cơ sở y tế.");

            if (!string.Equals(actorStaff.Status, "ACTIVE", StringComparison.OrdinalIgnoreCase))
                throw new ForbiddenException("Hồ sơ nhân sự của quản trị viên bệnh viện đã ngừng hoạt động.");

            var scopedHospitalId = actorStaff.HospitalId.Value;
            query = query.Where(h => h.Id == scopedHospitalId);
        }

        return await query
            .OrderBy(h => h.Name)
            .ThenBy(h => h.Id)
            .Select(h => new HospitalDto(
                h.Id,
                h.HospitalCode ?? string.Empty,
                h.Name ?? string.Empty,
                h.Address,
                h.IsActive ?? true))
            .ToListAsync(ct);
    }

    private async Task RequireSystemAdminAsync(
        long actorUserId,
        DateTime nowUtc,
        CancellationToken ct)
    {
        if (actorUserId <= 0)
            throw new UnauthorizedAccessException("Thông tin định danh người dùng không hợp lệ.");

        var actorUser = await _db.Users
            .AsNoTracking()
            .FirstOrDefaultAsync(u => u.Id == actorUserId, ct)
            ?? throw new NotFoundException("User", actorUserId);

        if (actorUser.AccountStatus != AccountStatus.ACTIVE)
            throw new ForbiddenException("Tài khoản quản trị hệ thống không ở trạng thái hoạt động.");

        if (actorUser.LockedUntil.HasValue && actorUser.LockedUntil.Value > nowUtc)
            throw new ForbiddenException("Tài khoản quản trị hệ thống đang bị tạm khóa.");

        var roleCodes = await (
            from ur in _db.UserRoles.AsNoTracking()
            join r in _db.Roles.AsNoTracking() on ur.RoleId equals r.Id
            where ur.UserId == actorUserId
            select r.Code)
            .ToListAsync(ct);

        var isSystemAdmin = roleCodes.Any(c =>
            string.Equals(c, RoleNames.SystemAdmin, StringComparison.OrdinalIgnoreCase));
        if (!isSystemAdmin)
        {
            throw new ForbiddenException("Chỉ Quản trị hệ thống (SYSTEM_ADMIN) mới có quyền quản lý cơ sở y tế.");
        }
    }

    private async Task<AdminHospitalItemDto> MapSingleHospitalAsync(Hospital hospital, CancellationToken ct)
    {
        var totalDepts = await _db.Departments
            .AsNoTracking()
            .CountAsync(d => d.HospitalId == hospital.Id, ct);

        var activeDepts = await _db.Departments
            .AsNoTracking()
            .CountAsync(d => d.HospitalId == hospital.Id && d.IsActive != false, ct);

        var activeRooms = await _db.HospitalRooms
            .AsNoTracking()
            .CountAsync(r => r.HospitalId == hospital.Id && r.Status.ToUpper() != "INACTIVE", ct);

        var activeStaff = await _db.Staff
            .AsNoTracking()
            .CountAsync(s =>
                s.HospitalId == hospital.Id &&
                (s.Status == null || (s.Status.ToUpper() != "INACTIVE" && s.Status.ToUpper() != "TERMINATED")),
                ct);

        return new AdminHospitalItemDto(
            Id: hospital.Id,
            HospitalCode: hospital.HospitalCode ?? string.Empty,
            Name: hospital.Name ?? string.Empty,
            Address: hospital.Address,
            IsActive: hospital.IsActive ?? true,
            DepartmentsCount: totalDepts,
            ActiveDepartmentsCount: activeDepts,
            ActiveRoomsCount: activeRooms,
            ActiveStaffCount: activeStaff);
    }

    private async Task<AdminHospitalDependencySummaryDto> ComputeDependenciesAsync(Hospital hospital, CancellationToken ct)
    {
        var activeDepts = await _db.Departments
            .AsNoTracking()
            .CountAsync(d => d.HospitalId == hospital.Id && d.IsActive != false, ct);

        var activeRooms = await _db.HospitalRooms
            .AsNoTracking()
            .CountAsync(r => r.HospitalId == hospital.Id && r.Status.ToUpper() != "INACTIVE", ct);

        var activeStaff = await _db.Staff
            .AsNoTracking()
            .CountAsync(s =>
                s.HospitalId == hospital.Id &&
                (s.Status == null || (s.Status.ToUpper() != "INACTIVE" && s.Status.ToUpper() != "TERMINATED")),
                ct);

        var activeServices = await _db.Services
            .AsNoTracking()
            .CountAsync(srv => srv.HospitalId == hospital.Id && srv.IsActive != false, ct);

        var canDeactivate = activeDepts == 0 && activeRooms == 0 && activeStaff == 0 && activeServices == 0;
        string? blockingReason = null;
        if (!canDeactivate)
        {
            var reasons = new List<string>();
            if (activeDepts > 0) reasons.Add($"{activeDepts} khoa phòng");
            if (activeRooms > 0) reasons.Add($"{activeRooms} buồng khám");
            if (activeStaff > 0) reasons.Add($"{activeStaff} nhân sự");
            if (activeServices > 0) reasons.Add($"{activeServices} dịch vụ");
            blockingReason = $"Cơ sở đang có {string.Join(", ", reasons)} đang hoạt động. Vui lòng ngừng hoặc chuyển các đơn vị trực thuộc trước khi ngừng hoạt động cơ sở.";
        }

        return new AdminHospitalDependencySummaryDto(
            HospitalId: hospital.Id,
            HospitalCode: hospital.HospitalCode ?? string.Empty,
            Name: hospital.Name ?? string.Empty,
            ActiveDepartmentsCount: activeDepts,
            ActiveRoomsCount: activeRooms,
            ActiveStaffCount: activeStaff,
            ActiveServicesCount: activeServices,
            CanDeactivate: canDeactivate,
            BlockingReason: blockingReason);
    }

    private async Task WriteAuditAsync(
        long actorUserId,
        long hospitalId,
        string action,
        object changeData,
        string? ipAddress,
        DateTime nowUtc,
        CancellationToken ct)
    {
        var ip = !string.IsNullOrWhiteSpace(ipAddress) && IPAddress.TryParse(ipAddress, out var parsedIp)
            ? parsedIp
            : null;

        _db.AuditLogs.Add(new AuditLog
        {
            ActorUserId = actorUserId,
            HospitalId = hospitalId,
            Action = action,
            EntityType = "HOSPITAL",
            EntityId = hospitalId.ToString(CultureInfo.InvariantCulture),
            ChangeData = JsonSerializer.Serialize(changeData),
            IpAddress = ip,
            OccurredAt = nowUtc,
        });
        await _db.SaveChangesAsync(ct);
    }

    private static string NormalizeAndValidateHospitalCode(string? rawCode)
    {
        if (string.IsNullOrWhiteSpace(rawCode))
            throw new ValidationException("Mã cơ sở y tế không được để trống.");

        var normalized = rawCode.Trim().ToUpperInvariant();
        if (normalized.Length is < 2 or > 40)
            throw new ValidationException("Mã cơ sở y tế phải từ 2 đến 40 ký tự.");

        if (!normalized.All(ch => char.IsAsciiLetterOrDigit(ch) || ch == '-' || ch == '_'))
            throw new ValidationException("Mã cơ sở y tế chỉ được chứa chữ cái không dấu, số, dấu '-' hoặc '_'.");

        return normalized;
    }

    private static string NormalizeAndValidateHospitalName(string? rawName)
    {
        if (string.IsNullOrWhiteSpace(rawName))
            throw new ValidationException("Tên cơ sở y tế không được để trống.");

        var normalized = rawName.Trim();
        if (normalized.Length > 255)
            throw new ValidationException("Tên cơ sở y tế không được vượt quá 255 ký tự.");

        return normalized;
    }

    private static string? NormalizeOptionalAddress(string? rawAddress)
    {
        if (string.IsNullOrWhiteSpace(rawAddress))
            return null;

        var normalized = rawAddress.Trim();
        if (normalized.Length > 500)
            throw new ValidationException("Địa chỉ cơ sở y tế không được vượt quá 500 ký tự.");

        return normalized;
    }
}
