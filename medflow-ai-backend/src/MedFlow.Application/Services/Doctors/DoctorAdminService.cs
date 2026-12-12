using System.Globalization;
using System.Net;
using System.Text.Json;
using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Doctors;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Services.Appointments;
using MedFlow.Application.Services.ExaminationSlots;
using MedFlow.Application.Services.Notifications;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Enums;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Doctors;

public sealed class DoctorAdminService : IDoctorAdminService
{
    private const string DoctorUpdatedAction = "DOCTOR_UPDATED";

    private static readonly string[] ActiveClinicalVisitStatuses =
    [
        "CHECKED_IN",
        "WAITING",
        "CALLED",
        "IN_PROGRESS",
        "IN_CONSULTATION",
        "AWAITING_DIAGNOSTIC",
        "AWAITING_RESULTS",
        "RETURN_CONSULTATION",
    ];

    private static readonly string[] ActiveQueueEntryStatuses =
    [
        "WAITING",
        "READY",
        "CALLED",
        "IN_PROGRESS",
    ];

    private readonly IApplicationDbContext _db;
    private readonly TimeProvider _timeProvider;

    public DoctorAdminService(IApplicationDbContext db, TimeProvider? timeProvider = null)
    {
        _db = db;
        _timeProvider = timeProvider ?? TimeProvider.System;
    }
    public async Task<DoctorAdminListResponseDto> GetDoctorListAsync(
        long actorUserId,
        GetDoctorListAdminRequest request,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(request);

        var nowUtc = HospitalClock.GetUtcNow(_timeProvider);
        var (isSystemAdmin, actorHospitalId) = await EnsureAdminAccessAsync(actorUserId, nowUtc, ct);

        int page = request.Page < 1 ? 1 : request.Page;
        int pageSize = request.PageSize < 1 ? 10 : (request.PageSize > 100 ? 100 : request.PageSize);

        var query = _db.Doctors
            .Include(d => d.Staff)
                .ThenInclude(s => s!.Department)
            .Include(d => d.Staff)
                .ThenInclude(s => s!.User)
            .Include(d => d.Specialty)
            .AsNoTracking();

        if (!isSystemAdmin && actorHospitalId.HasValue)
        {
            var scopedHospitalId = actorHospitalId.Value;
            query = query.Where(d =>
                d.HospitalId == scopedHospitalId ||
                (d.HospitalId == null && d.Staff != null && d.Staff.HospitalId == scopedHospitalId));
        }

        // 1. Lọc theo từ khóa tìm kiếm (Mã BS, Họ tên, CCHN, Chuyên khoa, Mã NV)
        if (!string.IsNullOrWhiteSpace(request.Keyword))
        {
            var keyword = request.Keyword.Trim().ToLower();
            query = query.Where(d =>
                d.DoctorCode.ToLower().Contains(keyword) ||
                (d.Staff != null && d.Staff.FullName.ToLower().Contains(keyword)) ||
                (d.Staff != null && d.Staff.StaffCode.ToLower().Contains(keyword)) ||
                (d.LicenseNumber != null && d.LicenseNumber.ToLower().Contains(keyword)) ||
                (d.Specialty != null && d.Specialty.Name.ToLower().Contains(keyword)));
        }

        // 2. Lọc theo Khoa phòng
        if (request.DepartmentId.HasValue)
        {
            query = query.Where(d => d.Staff != null && d.Staff.DepartmentId == request.DepartmentId.Value);
        }

        // 3. Lọc theo Chuyên khoa
        if (request.SpecialtyId.HasValue)
        {
            query = query.Where(d => d.SpecialtyId == request.SpecialtyId.Value);
        }

        // 4. Lọc theo Trạng thái hoạt động
        if (request.IsActive.HasValue)
        {
            query = query.Where(d => d.IsActive == request.IsActive.Value);
        }

        // 5. Đếm tổng số lượng và phân trang
        int total = await query.CountAsync(ct);
        int totalPages = total == 0 ? 0 : (int)Math.Ceiling(total / (double)pageSize);

        var doctors = await query
            .OrderBy(d => d.DoctorCode)
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .ToListAsync(ct);

        // 6. Tính số lượng lịch hẹn chờ khám và tải buồng khám mặc định cho các bác sĩ trong trang hiện tại
        Dictionary<long, int> pendingCounts = new();
        Dictionary<long, HospitalRoom> defaultRoomLookup = new();
        if (doctors.Count > 0)
        {
            try
            {
                var docIds = doctors.Select(d => d.Id).ToList();
                var nowLocal = HospitalClock.GetNow(_timeProvider);
                pendingCounts = await _db.Appointments.AsNoTracking()
                    .Where(a => a.Slot != null && a.Slot.DoctorId.HasValue && docIds.Contains(a.Slot.DoctorId.Value) &&
                                (a.Slot.EndsAt >= nowLocal || (a.Slot.StartsAt != null && a.Slot.StartsAt >= nowLocal)) &&
                                (a.Status == null || (a.Status != "CANCELLED" && a.Status != "NO_SHOW" && a.Status != "COMPLETED")))
                    .GroupBy(a => a.Slot!.DoctorId!.Value)
                    .Select(g => new { DoctorId = g.Key, Count = g.Count() })
                    .ToDictionaryAsync(x => x.DoctorId, x => x.Count, ct);
            }
            catch (NotSupportedException)
            {
                // In-memory test context without Appointments DbSet configured
            }

            defaultRoomLookup = await LoadDefaultRoomLookupAsync(
                doctors.Where(d => d.DefaultRoomId.HasValue).Select(d => d.DefaultRoomId!.Value),
                ct);
        }

        // 7. Ánh xạ sang DTO trả về
        var items = doctors.Select(d =>
        {
            var count = pendingCounts.GetValueOrDefault(d.Id, 0);
            var defaultRoom = d.DefaultRoomId.HasValue
                ? defaultRoomLookup.GetValueOrDefault(d.DefaultRoomId.Value)
                : null;
            return MapToDto(d, count > 0, count, defaultRoom);
        }).ToList();

        return new DoctorAdminListResponseDto(
            Data: items,
            Total: total,
            Page: page,
            PageSize: pageSize,
            TotalPages: totalPages
        );
    }

    public async Task<IReadOnlyList<DoctorSpecialtyOptionDto>> GetSpecialtyOptionsAsync(
        long actorUserId,
        CancellationToken ct = default)
    {
        var nowUtc = HospitalClock.GetUtcNow(_timeProvider);
        await EnsureAdminAccessAsync(actorUserId, nowUtc, ct);

        return await _db.Specialties
            .AsNoTracking()
            .Where(s => s.IsActive != false)
            .OrderBy(s => s.Name)
            .Select(s => new DoctorSpecialtyOptionDto(s.Id, s.SpecialtyCode, s.Name))
            .ToListAsync(ct);
    }

    public async Task<DoctorServiceAuthorizationsResponseDto> GetDoctorServiceAuthorizationsAsync(
        long actorUserId,
        string idOrCode,
        CancellationToken ct = default)
    {
        var nowUtc = HospitalClock.GetUtcNow(_timeProvider);
        var (doctor, doctorHospitalId) = await LoadAuthorizedDoctorForServiceAuthorizationsAsync(
            actorUserId,
            idOrCode,
            nowUtc,
            ct);

        return await BuildDoctorServiceAuthorizationsResponseAsync(doctor, doctorHospitalId, ct);
    }

    public async Task<DoctorServiceAuthorizationsResponseDto> UpdateDoctorServiceAuthorizationsAsync(
        long actorUserId,
        string idOrCode,
        UpdateDoctorServiceAuthorizationsRequest? request,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        var nowUtc = HospitalClock.GetUtcNow(_timeProvider);
        var (doctor, doctorHospitalId) = await LoadAuthorizedDoctorForServiceAuthorizationsAsync(
            actorUserId,
            idOrCode,
            nowUtc,
            ct);

        var rawIds = request?.ServiceIds ?? Array.Empty<long>();
        if (rawIds.Any(id => id <= 0))
        {
            throw new ValidationException("ID dịch vụ phải lớn hơn 0.");
        }

        var requestedIds = rawIds.Distinct().OrderBy(id => id).ToList();

        var existingRows = await _db.DoctorServiceAuthorizations
            .Where(a => a.DoctorId == doctor.Id)
            .ToListAsync(ct);

        var existingActiveIds = existingRows
            .Where(a => a.IsActive == true)
            .Select(a => a.ServiceId)
            .OrderBy(id => id)
            .ToList();

        if (requestedIds.Count > 0)
        {
            var requestedServices = await _db.Services
                .AsNoTracking()
                .Where(s => requestedIds.Contains(s.Id))
                .ToListAsync(ct);

            var foundMap = requestedServices.ToDictionary(s => s.Id);
            foreach (var serviceId in requestedIds)
            {
                if (!foundMap.TryGetValue(serviceId, out var svc))
                {
                    throw new NotFoundException("Service", serviceId);
                }

                if (svc.HospitalId.HasValue && svc.HospitalId.Value != doctorHospitalId)
                {
                    throw new ValidationException(
                        $"Dịch vụ '{svc.ServiceCode}' không thuộc cùng cơ sở y tế với bác sĩ.");
                }

                if (!string.Equals(svc.ServiceType, "EXAMINATION", StringComparison.OrdinalIgnoreCase))
                {
                    throw new ValidationException(
                        $"Dịch vụ '{svc.ServiceCode}' không phải dịch vụ khám bệnh (EXAMINATION).");
                }

                var alreadyActive = existingActiveIds.Contains(serviceId);
                if (!alreadyActive && svc.IsActive == false)
                {
                    throw new ValidationException(
                        $"Dịch vụ '{svc.ServiceCode}' hiện không ở trạng thái hoạt động.");
                }
            }
        }

        var requestedSet = requestedIds.ToHashSet();
        var existingByServiceId = existingRows.ToDictionary(a => a.ServiceId);

        foreach (var existing in existingRows)
        {
            existing.IsActive = requestedSet.Contains(existing.ServiceId);
        }

        foreach (var serviceId in requestedIds)
        {
            if (!existingByServiceId.ContainsKey(serviceId))
            {
                _db.DoctorServiceAuthorizations.Add(new DoctorServiceAuthorization
                {
                    DoctorId = doctor.Id,
                    ServiceId = serviceId,
                    IsActive = true
                });
            }
        }

        TryAddDoctorAuditLog(
            actorUserId,
            doctorHospitalId,
            "DOCTOR_SERVICE_AUTHORIZATIONS_UPDATED",
            doctor.Id.ToString(CultureInfo.InvariantCulture),
            null,
            new
            {
                previousServiceIds = existingActiveIds,
                currentServiceIds = requestedIds
            },
            ipAddress,
            nowUtc);

        await _db.SaveChangesAsync(ct);

        return await BuildDoctorServiceAuthorizationsResponseAsync(doctor, doctorHospitalId, ct);
    }

    private async Task<(Doctor Doctor, long DoctorHospitalId)> LoadAuthorizedDoctorForServiceAuthorizationsAsync(
        long actorUserId,
        string idOrCode,
        DateTime nowUtc,
        CancellationToken ct)
    {
        var (isSystemAdmin, actorHospitalId) = await EnsureAdminAccessAsync(actorUserId, nowUtc, ct);
        var (parsedId, parsedCode) = ParseDoctorIdentifier(idOrCode);

        var doctor = await _db.Doctors
            .AsNoTracking()
            .Include(d => d.Staff)
                .ThenInclude(s => s!.Department)
            .FirstOrDefaultAsync(
                d => parsedId.HasValue ? d.Id == parsedId.Value : d.DoctorCode == parsedCode,
                ct)
            ?? throw new NotFoundException("Doctor", idOrCode);

        var doctorHospitalId = await ResolveAndAuthorizeTargetDoctorHospitalIdAsync(
            doctor,
            isSystemAdmin,
            actorHospitalId,
            "Bạn không có quyền thao tác phân quyền dịch vụ cho bác sĩ của cơ sở y tế khác.",
            ct);

        return (doctor, doctorHospitalId);
    }

    private async Task<DoctorServiceAuthorizationsResponseDto> BuildDoctorServiceAuthorizationsResponseAsync(
        Doctor doctor,
        long doctorHospitalId,
        CancellationToken ct)
    {
        HashSet<long> authorizedIds;
        try
        {
            authorizedIds = (await _db.DoctorServiceAuthorizations
                .AsNoTracking()
                .Where(a => a.DoctorId == doctor.Id && a.IsActive == true)
                .Select(a => a.ServiceId)
                .ToListAsync(ct))
                .ToHashSet();
        }
        catch (NotSupportedException)
        {
            authorizedIds = [];
        }

        var candidateServices = await _db.Services
            .AsNoTracking()
            .Include(s => s.Department)
            .Where(s =>
                (!s.HospitalId.HasValue || s.HospitalId.Value == doctorHospitalId) &&
                s.ServiceType == "EXAMINATION" &&
                (s.IsActive != false || authorizedIds.Contains(s.Id)))
            .ToListAsync(ct);

        var doctorDepartmentId = doctor.Staff?.DepartmentId;
        var options = candidateServices
            .OrderByDescending(s => authorizedIds.Contains(s.Id))
            .ThenBy(s => doctorDepartmentId.HasValue && s.DepartmentId == doctorDepartmentId.Value ? 0 : 1)
            .ThenBy(s => s.Department?.Name ?? string.Empty)
            .ThenBy(s => s.Name)
            .Select(s => new DoctorServiceAuthorizationOptionDto(
                ServiceId: s.Id,
                ServiceCode: s.ServiceCode,
                Name: s.Name,
                DepartmentId: s.DepartmentId,
                DepartmentName: s.Department?.Name,
                IsAuthorized: authorizedIds.Contains(s.Id)))
            .ToList();

        return new DoctorServiceAuthorizationsResponseDto(
            DoctorId: doctor.Id,
            DoctorCode: doctor.DoctorCode,
            DoctorName: doctor.Staff?.FullName ?? doctor.DoctorCode,
            HospitalId: doctorHospitalId,
            DepartmentId: doctorDepartmentId,
            DepartmentName: doctor.Staff?.Department?.Name,
            Services: options);
    }

    public Task<DoctorAdminListItemDto> UpdateDoctorAsync(
        long actorUserId,
        long id,
        UpdateDoctorAdminRequest request,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        if (id <= 0)
        {
            throw new ValidationException("ID bác sĩ phải lớn hơn 0.");
        }

        return UpdateDoctorAsync(
            actorUserId,
            id.ToString(CultureInfo.InvariantCulture),
            request,
            ipAddress,
            ct);
    }

    public async Task<DoctorAdminListItemDto> UpdateDoctorAsync(
        long actorUserId,
        string idOrCode,
        UpdateDoctorAdminRequest request,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(request);

        var (parsedId, parsedCode) = ParseDoctorIdentifier(idOrCode);

        if (request.SpecialtyId is null &&
            request.Specialty is null &&
            request.DepartmentId is null &&
            request.Department is null &&
            request.ProfessionalTitle is null &&
            request.Degree is null &&
            request.IsActive is null &&
            request.Status is null &&
            request.FullName is null &&
            request.Name is null &&
            request.LicenseNumber is null &&
            request.License is null &&
            request.YearsOfExperience is null &&
            request.ProfileImageUrl is null &&
            request.ProfessionalBio is null &&
            request.Biography is null &&
            request.QualificationsSummary is null &&
            request.DefaultRoomId is null &&
            request.Room is null &&
            request.Phone is null)
        {
            throw new ValidationException("Vui lòng cung cấp ít nhất một thông tin cần cập nhật cho bác sĩ.");
        }

        if (request.SpecialtyId.HasValue && request.SpecialtyId.Value <= 0)
        {
            throw new ValidationException("ID chuyên khoa phải lớn hơn 0.");
        }

        if (request.Specialty is not null && string.IsNullOrWhiteSpace(request.Specialty))
        {
            throw new ValidationException("Chuyên khoa không được để trống.");
        }

        if (request.DepartmentId.HasValue && request.DepartmentId.Value <= 0)
        {
            throw new ValidationException("ID khoa phòng phải lớn hơn 0.");
        }

        if (request.Department is not null && string.IsNullOrWhiteSpace(request.Department))
        {
            throw new ValidationException("Khoa phòng không được để trống.");
        }

        var rawTitle = request.ProfessionalTitle ?? request.Degree;
        string? normalizedTitle = null;
        if (rawTitle is not null)
        {
            if (string.IsNullOrWhiteSpace(rawTitle))
            {
                throw new ValidationException("Học hàm / học vị không được để trống.");
            }

            normalizedTitle = rawTitle.Trim();
            if (normalizedTitle.Length > 120)
            {
                throw new ValidationException("Học hàm / học vị không được vượt quá 120 ký tự.");
            }
        }

        bool? targetIsActive = request.IsActive;
        if (request.Status is not null)
        {
            if (string.IsNullOrWhiteSpace(request.Status))
            {
                throw new ValidationException("Trạng thái hoạt động của bác sĩ không hợp lệ. Chỉ chấp nhận ACTIVE, INACTIVE hoặc SUSPENDED.");
            }

            var normalizedStatus = request.Status.Trim().ToUpperInvariant();
            if (normalizedStatus is not ("ACTIVE" or "INACTIVE" or "SUSPENDED"))
            {
                throw new ValidationException("Trạng thái hoạt động của bác sĩ không hợp lệ. Chỉ chấp nhận ACTIVE, INACTIVE hoặc SUSPENDED.");
            }

            var statusActive = normalizedStatus == "ACTIVE";
            if (request.IsActive.HasValue && request.IsActive.Value != statusActive)
            {
                throw new ValidationException("Trạng thái hoạt động (isActive và status) không đồng nhất.");
            }

            targetIsActive = statusActive;
        }

        var rawFullName = request.FullName ?? request.Name;
        string? normalizedFullName = null;
        if (rawFullName is not null)
        {
            if (string.IsNullOrWhiteSpace(rawFullName))
            {
                throw new ValidationException("Họ và tên bác sĩ không được để trống.");
            }

            normalizedFullName = rawFullName.Trim();
            if (normalizedFullName.Length is < 2 or > 200)
            {
                throw new ValidationException("Họ và tên bác sĩ phải từ 2 đến 200 ký tự.");
            }
        }

        var rawLicense = request.LicenseNumber ?? request.License;
        string? normalizedLicense = null;
        if (rawLicense is not null)
        {
            if (string.IsNullOrWhiteSpace(rawLicense))
            {
                throw new ValidationException("Số chứng chỉ hành nghề không được để trống.");
            }

            normalizedLicense = rawLicense.Trim();
            if (normalizedLicense.Length is < 3 or > 100)
            {
                throw new ValidationException("Số chứng chỉ hành nghề phải từ 3 đến 100 ký tự.");
            }
        }

        if (request.YearsOfExperience.HasValue &&
            (request.YearsOfExperience.Value < 0 || request.YearsOfExperience.Value > 70))
        {
            throw new ValidationException("Số năm kinh nghiệm phải nằm trong khoảng từ 0 đến 70 năm.");
        }

        var rawBio = request.ProfessionalBio ?? request.Biography;
        if (rawBio is not null && rawBio.Trim().Length > 1000)
        {
            throw new ValidationException("Tóm tắt tiểu sử chuyên môn không được vượt quá 1000 ký tự.");
        }

        if (request.QualificationsSummary is not null &&
            request.QualificationsSummary.Trim().Length > 500)
        {
            throw new ValidationException("Tóm tắt bằng cấp chuyên môn không được vượt quá 500 ký tự.");
        }

        if (request.ProfileImageUrl is not null)
        {
            var trimmedImage = request.ProfileImageUrl.Trim();
            var maxImageLen = trimmedImage.StartsWith("data:image/", StringComparison.OrdinalIgnoreCase)
                ? 2_800_000
                : 500;
            if (trimmedImage.Length > maxImageLen)
            {
                throw new ValidationException("Đường dẫn ảnh đại diện vượt quá giới hạn cho phép.");
            }
        }

        if (request.Phone is not null && request.Phone.Trim().Length > 30)
        {
            throw new ValidationException("Số điện thoại công vụ không được vượt quá 30 ký tự.");
        }

        string? trimmedReason = null;
        if (request.Reason is not null)
        {
            var candidateReason = request.Reason.Trim();
            if (candidateReason.Length > 250)
            {
                throw new ValidationException("Lý do cập nhật không được vượt quá 250 ký tự.");
            }

            trimmedReason = string.IsNullOrWhiteSpace(candidateReason) ? null : candidateReason;
        }

        var nowUtc = HospitalClock.GetUtcNow(_timeProvider);
        var (isSystemAdmin, actorHospitalId) = await EnsureAdminAccessAsync(actorUserId, nowUtc, ct);

        var doctorQuery = _db.Doctors
            .Include(d => d.Staff)
                .ThenInclude(s => s!.Department)
            .Include(d => d.Staff)
                .ThenInclude(s => s!.User)
            .Include(d => d.Specialty);

        var doctor = parsedId.HasValue
            ? await doctorQuery.FirstOrDefaultAsync(d => d.Id == parsedId.Value, ct)
            : await doctorQuery.FirstOrDefaultAsync(d => d.DoctorCode.ToUpper() == parsedCode, ct);

        if (doctor is null)
        {
            throw new NotFoundException("Doctor", idOrCode.Trim());
        }

        var doctorHospitalId = await ResolveAndAuthorizeTargetDoctorHospitalIdAsync(
            doctor,
            isSystemAdmin,
            actorHospitalId,
            "Bạn không có quyền cập nhật hồ sơ bác sĩ thuộc cơ sở y tế khác.",
            ct);

        Specialty? resolvedSpecialty = null;
        if (request.SpecialtyId.HasValue)
        {
            resolvedSpecialty = await _db.Specialties
                .FirstOrDefaultAsync(s => s.Id == request.SpecialtyId.Value, ct)
                ?? throw new NotFoundException("Specialty", request.SpecialtyId.Value);
        }
        else if (request.Specialty is not null)
        {
            var specToken = request.Specialty.Trim().ToUpperInvariant();
            resolvedSpecialty = await _db.Specialties
                .FirstOrDefaultAsync(
                    s => s.SpecialtyCode.ToUpper() == specToken || s.Name.ToUpper() == specToken,
                    ct)
                ?? throw new NotFoundException("Specialty", request.Specialty.Trim());
        }

        if (resolvedSpecialty is not null && resolvedSpecialty.IsActive == false)
        {
            throw new ValidationException("Chuyên khoa được chọn đang tạm ngưng hoạt động.");
        }

        Department? resolvedDepartment = null;
        if (request.DepartmentId.HasValue || request.Department is not null)
        {
            if (doctor.Staff is null)
            {
                throw new ConflictException("Hồ sơ bác sĩ chưa được liên kết với nhân sự để gán khoa phòng.");
            }

            if (request.DepartmentId.HasValue)
            {
                resolvedDepartment = await _db.Departments
                    .FirstOrDefaultAsync(d => d.Id == request.DepartmentId.Value, ct)
                    ?? throw new NotFoundException("Department", request.DepartmentId.Value);
            }
            else
            {
                var deptToken = request.Department!.Trim().ToUpperInvariant();
                resolvedDepartment = await _db.Departments
                    .FirstOrDefaultAsync(
                        d => (d.HospitalId == null || d.HospitalId == doctorHospitalId) &&
                             (d.DepartmentCode.ToUpper() == deptToken || d.Name.ToUpper() == deptToken),
                        ct)
                    ?? throw new NotFoundException("Department", request.Department.Trim());
            }

            if (resolvedDepartment.HospitalId.HasValue &&
                resolvedDepartment.HospitalId.Value != doctorHospitalId)
            {
                throw new ValidationException("Khoa phòng không thuộc cùng cơ sở y tế với bác sĩ.");
            }

            if (resolvedDepartment.IsActive == false)
            {
                throw new ValidationException("Khoa phòng được chọn đang tạm ngưng hoạt động.");
            }
        }

        var updateDefaultRoom = request.DefaultRoomId.HasValue || request.Room is not null;
        HospitalRoom? resolvedDefaultRoom = null;
        if (updateDefaultRoom)
        {
            resolvedDefaultRoom = await ResolveDefaultRoomForDoctorAsync(
                doctorHospitalId,
                request.DefaultRoomId,
                request.Room,
                ct);
        }

        if (normalizedFullName is not null && doctor.Staff is null)
        {
            throw new ConflictException("Hồ sơ bác sĩ chưa được liên kết với nhân sự để cập nhật họ tên.");
        }

        if (normalizedLicense is not null)
        {
            var licenseUpper = normalizedLicense.ToUpperInvariant();
            var duplicateLicense = await _db.Doctors
                .AsNoTracking()
                .AnyAsync(
                    d => d.Id != doctor.Id &&
                         d.LicenseNumber != null &&
                         d.LicenseNumber.ToUpper() == licenseUpper,
                    ct);

            if (duplicateLicense)
            {
                throw new ConflictException($"Số chứng chỉ hành nghề '{normalizedLicense}' đã được cấp cho bác sĩ khác.");
            }
        }

        var isDeactivatingViaUpdate = targetIsActive.HasValue && !targetIsActive.Value && doctor.IsActive;
        if (targetIsActive == true &&
            doctor.Staff is not null &&
            !string.Equals(doctor.Staff.Status, "ACTIVE", StringComparison.OrdinalIgnoreCase))
        {
            throw new ConflictException("Không thể kích hoạt bác sĩ khi hồ sơ nhân sự gốc đang ngừng hoạt động.");
        }

        await using var tx = isDeactivatingViaUpdate
            ? await AppointmentBookingService.BeginTransactionSafeAsync(_db, ct)
            : null;

        try
        {
            if (isDeactivatingViaUpdate)
            {
                var nowLocal = HospitalClock.GetNow(_timeProvider);
                var todayLocal = HospitalClock.GetToday(_timeProvider);

                var (_, activeBookingsCount, _) = await LockAndGuardDoctorDeactivationAsync(
                    doctor.Id,
                    nowLocal,
                    todayLocal,
                    allowClosingBookedSlotsWithConfirmation: false,
                    confirmUnderstood: false,
                    ct);
                _ = activeBookingsCount;
            }

            var previousSnapshot = new
            {
                specialtyId = doctor.SpecialtyId,
                specialtyName = doctor.Specialty?.Name,
                departmentId = doctor.Staff?.DepartmentId,
                departmentName = doctor.Staff?.Department?.Name,
                professionalTitle = doctor.ProfessionalTitle,
                isActive = doctor.IsActive,
                fullName = doctor.Staff?.FullName,
                licenseNumber = doctor.LicenseNumber,
                yearsOfExperience = doctor.YearsOfExperience,
                profileImageUrl = doctor.ProfileImageUrl,
                professionalBio = doctor.ProfessionalBio,
                qualificationsSummary = doctor.QualificationsSummary,
                defaultRoomId = doctor.DefaultRoomId,
                workPhone = doctor.WorkPhone,
            };

            if (resolvedSpecialty is not null)
            {
                doctor.SpecialtyId = resolvedSpecialty.Id;
                doctor.Specialty = resolvedSpecialty;
            }

            if (resolvedDepartment is not null)
            {
                doctor.Staff!.DepartmentId = resolvedDepartment.Id;
                doctor.Staff.Department = resolvedDepartment;
            }

            if (normalizedTitle is not null)
            {
                doctor.ProfessionalTitle = normalizedTitle;
            }

            if (targetIsActive.HasValue)
            {
                doctor.IsActive = targetIsActive.Value;
            }

            if (normalizedFullName is not null)
            {
                doctor.Staff!.FullName = normalizedFullName;
            }

            if (normalizedLicense is not null)
            {
                doctor.LicenseNumber = normalizedLicense;
            }

            if (request.YearsOfExperience.HasValue)
            {
                doctor.YearsOfExperience = request.YearsOfExperience.Value;
            }

            if (request.ProfileImageUrl is not null)
            {
                doctor.ProfileImageUrl = string.IsNullOrWhiteSpace(request.ProfileImageUrl)
                    ? null
                    : request.ProfileImageUrl.Trim();
            }

            if (rawBio is not null)
            {
                doctor.ProfessionalBio = string.IsNullOrWhiteSpace(rawBio)
                    ? null
                    : rawBio.Trim();
            }

            if (request.QualificationsSummary is not null)
            {
                doctor.QualificationsSummary = string.IsNullOrWhiteSpace(request.QualificationsSummary)
                    ? null
                    : request.QualificationsSummary.Trim();
            }

            if (updateDefaultRoom)
            {
                doctor.DefaultRoomId = resolvedDefaultRoom?.Id;
            }

            if (request.Phone is not null)
            {
                doctor.WorkPhone = string.IsNullOrWhiteSpace(request.Phone)
                    ? null
                    : request.Phone.Trim();
            }

            var updatedSnapshot = new
            {
                specialtyId = doctor.SpecialtyId,
                specialtyName = doctor.Specialty?.Name,
                departmentId = doctor.Staff?.DepartmentId,
                departmentName = doctor.Staff?.Department?.Name,
                professionalTitle = doctor.ProfessionalTitle,
                isActive = doctor.IsActive,
                fullName = doctor.Staff?.FullName,
                licenseNumber = doctor.LicenseNumber,
                yearsOfExperience = doctor.YearsOfExperience,
                profileImageUrl = doctor.ProfileImageUrl,
                professionalBio = doctor.ProfessionalBio,
                qualificationsSummary = doctor.QualificationsSummary,
                defaultRoomId = doctor.DefaultRoomId,
                workPhone = doctor.WorkPhone,
            };

            var changeData = JsonSerializer.Serialize(new
            {
                doctorCode = doctor.DoctorCode,
                previous = previousSnapshot,
                updated = updatedSnapshot,
                reason = trimmedReason,
            });

            _db.AuditLogs.Add(new AuditLog
            {
                ActorUserId = actorUserId,
                HospitalId = doctorHospitalId,
                Action = DoctorUpdatedAction,
                EntityType = "Doctor",
                EntityId = doctor.Id.ToString(CultureInfo.InvariantCulture),
                Reason = trimmedReason,
                ChangeData = changeData,
                IpAddress = !string.IsNullOrWhiteSpace(ipAddress) && IPAddress.TryParse(ipAddress, out var parsedIp)
                    ? parsedIp
                    : null,
                OccurredAt = nowUtc,
            });

            await _db.SaveChangesAsync(ct);
            if (tx is not null)
            {
                await tx.CommitAsync(ct);
            }
        }
        catch (Exception ex) when (AppointmentBookingService.IsConcurrencyOrLockConflict(ex))
        {
            await AppointmentBookingService.RollbackAndClearTrackerAsync(_db, tx, ct);
            throw new ConflictException("Hồ sơ bác sĩ đang được thao tác đồng thời. Vui lòng tải lại và thử lại.");
        }

        var currentDefaultRoom = updateDefaultRoom
            ? resolvedDefaultRoom
            : (doctor.DefaultRoomId.HasValue
                ? (await LoadDefaultRoomLookupAsync([doctor.DefaultRoomId.Value], ct))
                    .GetValueOrDefault(doctor.DefaultRoomId.Value)
                : null);

        return MapToDto(doctor, defaultRoom: currentDefaultRoom);
    }

    private static (long? Id, string? Code) ParseDoctorIdentifier(string idOrCode)
    {
        if (string.IsNullOrWhiteSpace(idOrCode))
        {
            throw new ValidationException("Mã định danh bác sĩ không được để trống.");
        }

        var trimmed = idOrCode.Trim();
        if (long.TryParse(trimmed, NumberStyles.Integer, CultureInfo.InvariantCulture, out var numericId))
        {
            if (numericId <= 0)
            {
                throw new ValidationException("ID bác sĩ phải lớn hơn 0.");
            }

            return (numericId, null);
        }

        if (trimmed.Length > 40 || !trimmed.All(ch => char.IsLetterOrDigit(ch) || ch == '-' || ch == '_'))
        {
            throw new ValidationException("Mã định danh bác sĩ không hợp lệ.");
        }

        return (null, trimmed.ToUpperInvariant());
    }

    private async Task<long> ResolveAndAuthorizeTargetDoctorHospitalIdAsync(
        Doctor doctor,
        bool isSystemAdmin,
        long? actorHospitalId,
        string forbiddenMessage,
        CancellationToken ct)
    {
        var resolvedHospitalId = doctor.HospitalId ?? doctor.Staff?.HospitalId;
        if (!isSystemAdmin)
        {
            if (!actorHospitalId.HasValue)
            {
                throw new ForbiddenException("Tài khoản quản trị bệnh viện chưa được gán cơ sở y tế.");
            }

            if (!resolvedHospitalId.HasValue || resolvedHospitalId.Value != actorHospitalId.Value)
            {
                throw new ForbiddenException(forbiddenMessage);
            }
        }
        else if (!resolvedHospitalId.HasValue)
        {
            throw new ValidationException("Hồ sơ bác sĩ chưa được gán cơ sở y tế.");
        }

        var hospitalId = resolvedHospitalId.Value;
        var hospitalExists = await _db.Hospitals
            .AsNoTracking()
            .AnyAsync(h => h.Id == hospitalId, ct);
        if (!hospitalExists)
        {
            throw new NotFoundException("Hospital", hospitalId);
        }

        return hospitalId;
    }

    private async Task<(bool IsSystemAdmin, long? ActorHospitalId)> EnsureAdminAccessAsync(
        long? actorUserId,
        DateTime nowUtc,
        CancellationToken ct)
    {
        if (!actorUserId.HasValue || actorUserId.Value <= 0)
        {
            throw new UnauthorizedAccessException("Thông tin định danh người dùng không hợp lệ.");
        }

        var actorUser = await _db.Users
            .AsNoTracking()
            .FirstOrDefaultAsync(u => u.Id == actorUserId.Value, ct)
            ?? throw new NotFoundException("User", actorUserId.Value);

        if (actorUser.AccountStatus != AccountStatus.ACTIVE)
        {
            throw new ForbiddenException("Tài khoản quản trị không ở trạng thái hoạt động.");
        }

        if (actorUser.LockedUntil.HasValue && actorUser.LockedUntil.Value > nowUtc)
        {
            throw new ForbiddenException("Tài khoản quản trị đang bị tạm khóa.");
        }

        var actorRoleIds = await _db.UserRoles
            .AsNoTracking()
            .Where(ur => ur.UserId == actorUserId.Value)
            .Select(ur => ur.RoleId)
            .ToListAsync(ct);

        var actorRoleCodes = actorRoleIds.Count == 0
            ? []
            : await _db.Roles
                .AsNoTracking()
                .Where(r => actorRoleIds.Contains(r.Id))
                .Select(r => r.Code)
                .ToListAsync(ct);

        var isSystemAdmin = actorRoleCodes.Any(c =>
            string.Equals(c, RoleNames.SystemAdmin, StringComparison.OrdinalIgnoreCase));
        var isHospitalAdmin = actorRoleCodes.Any(c =>
            string.Equals(c, RoleNames.HospitalAdmin, StringComparison.OrdinalIgnoreCase));

        if (!isSystemAdmin && !isHospitalAdmin)
        {
            throw new ForbiddenException("Người dùng không có quyền quản trị bác sĩ.");
        }

        var hasHospitalConfigPerm = actorRoleIds.Count > 0 && await (
            from rp in _db.RolePermissions.AsNoTracking()
            join p in _db.Permissions.AsNoTracking() on rp.PermissionId equals p.Id
            where actorRoleIds.Contains(rp.RoleId) && p.Code.ToUpper() == PermissionCodes.HospitalConfig
            select rp.PermissionId).AnyAsync(ct);

        if (!hasHospitalConfigPerm)
        {
            throw new ForbiddenException("Tài khoản quản trị chưa được cấp quyền cấu hình danh mục bệnh viện.");
        }

        var actorStaff = await _db.Staff
            .AsNoTracking()
            .FirstOrDefaultAsync(s => s.UserId == actorUserId.Value, ct);

        if (actorStaff is not null &&
            !string.Equals(actorStaff.Status, "ACTIVE", StringComparison.OrdinalIgnoreCase))
        {
            throw new ForbiddenException("Hồ sơ nhân sự của quản trị viên không ở trạng thái hoạt động.");
        }

        if (!isSystemAdmin)
        {
            if (actorStaff is null || !actorStaff.HospitalId.HasValue)
            {
                throw new ForbiddenException("Tài khoản quản trị bệnh viện chưa được gán cơ sở y tế.");
            }

            var hospital = await _db.Hospitals
                .AsNoTracking()
                .FirstOrDefaultAsync(h => h.Id == actorStaff.HospitalId.Value, ct)
                ?? throw new NotFoundException("Hospital", actorStaff.HospitalId.Value);

            if (hospital.IsActive == false)
            {
                throw new ForbiddenException("Cơ sở y tế của quản trị viên đang ngừng hoạt động.");
            }
        }

        return (isSystemAdmin, actorStaff?.HospitalId);
    }

    private async Task<Dictionary<long, HospitalRoom>> LoadDefaultRoomLookupAsync(
        IEnumerable<long> roomIds,
        CancellationToken ct)
    {
        var ids = roomIds.Distinct().ToList();
        if (ids.Count == 0)
        {
            return new Dictionary<long, HospitalRoom>();
        }

        try
        {
            return await _db.HospitalRooms
                .AsNoTracking()
                .Where(r => ids.Contains(r.Id))
                .ToDictionaryAsync(r => r.Id, ct);
        }
        catch (NotSupportedException)
        {
            return new Dictionary<long, HospitalRoom>();
        }
    }

    private async Task<HospitalRoom?> ResolveDefaultRoomForDoctorAsync(
        long hospitalId,
        long? defaultRoomId,
        string? roomToken,
        CancellationToken ct)
    {
        if (defaultRoomId.HasValue)
        {
            if (defaultRoomId.Value <= 0)
            {
                throw new ValidationException("ID buồng khám mặc định phải lớn hơn 0.");
            }

            var roomById = await _db.HospitalRooms
                .AsNoTracking()
                .FirstOrDefaultAsync(r => r.Id == defaultRoomId.Value, ct)
                ?? throw new NotFoundException("HospitalRoom", defaultRoomId.Value);

            if (roomById.HospitalId.HasValue && roomById.HospitalId.Value != hospitalId)
            {
                throw new ValidationException("Buồng khám mặc định không thuộc cùng cơ sở y tế với bác sĩ.");
            }

            if (!string.Equals(roomById.Status, "ACTIVE", StringComparison.OrdinalIgnoreCase))
            {
                throw new ValidationException($"Buồng khám '{roomById.RoomCode}' hiện không ở trạng thái hoạt động.");
            }

            if (!IsAllowedExaminationRoomType(roomById.RoomType))
            {
                throw new ValidationException($"Phòng '{roomById.RoomCode}' không phải là buồng khám bệnh (EXAMINATION).");
            }

            return roomById;
        }

        if (string.IsNullOrWhiteSpace(roomToken) ||
            string.Equals(roomToken.Trim(), "Chưa phân buồng", StringComparison.OrdinalIgnoreCase))
        {
            return null;
        }

        var trimmed = roomToken.Trim();
        var parenIndex = trimmed.IndexOf(" (", StringComparison.Ordinal);
        var codeCandidate = (parenIndex > 0 ? trimmed[..parenIndex] : trimmed).Trim().ToUpperInvariant();
        var fullUpper = trimmed.ToUpperInvariant();

        var roomByToken = await _db.HospitalRooms
            .AsNoTracking()
            .FirstOrDefaultAsync(
                r => (!r.HospitalId.HasValue || r.HospitalId.Value == hospitalId) &&
                     (r.RoomCode.ToUpper() == codeCandidate || r.Name.ToUpper() == fullUpper),
                ct)
            ?? throw new NotFoundException("HospitalRoom", trimmed);

        if (!string.Equals(roomByToken.Status, "ACTIVE", StringComparison.OrdinalIgnoreCase))
        {
            throw new ValidationException($"Buồng khám '{roomByToken.RoomCode}' hiện không ở trạng thái hoạt động.");
        }

        if (!IsAllowedExaminationRoomType(roomByToken.RoomType))
        {
            throw new ValidationException($"Phòng '{roomByToken.RoomCode}' không phải là buồng khám bệnh (EXAMINATION).");
        }

        return roomByToken;
    }

    private static bool IsAllowedExaminationRoomType(string? roomType) =>
        string.Equals(roomType, "EXAMINATION", StringComparison.OrdinalIgnoreCase);

    private static DoctorAdminListItemDto MapToDto(
        Doctor d,
        bool hasPending = false,
        int pendingCount = 0,
        HospitalRoom? defaultRoom = null) =>
        new(
            Id: d.Id,
            DoctorCode: d.DoctorCode,
            StaffId: d.StaffId,
            StaffCode: d.Staff?.StaffCode,
            FullName: d.Staff?.FullName ?? string.Empty,
            Email: d.Staff?.User?.Email,
            Phone: d.WorkPhone,
            Degree: d.ProfessionalTitle,
            SpecialtyId: d.SpecialtyId,
            SpecialtyName: d.Specialty?.Name,
            DepartmentId: d.Staff?.DepartmentId,
            DepartmentName: d.Staff?.Department?.Name,
            LicenseNumber: d.LicenseNumber,
            YearsOfExperience: d.YearsOfExperience,
            IsActive: d.IsActive,
            ProfileImageUrl: d.ProfileImageUrl,
            ProfessionalBio: d.ProfessionalBio,
            QualificationsSummary: d.QualificationsSummary,
            HasPendingAppointments: hasPending,
            PendingAppointmentsCount: pendingCount,
            DefaultRoomId: d.DefaultRoomId,
            DefaultRoomCode: defaultRoom?.RoomCode,
            DefaultRoomName: defaultRoom?.Name,
            Room: defaultRoom is null ? null : $"{defaultRoom.RoomCode} ({defaultRoom.Name})",
            HospitalId: d.HospitalId ?? d.Staff?.HospitalId
        );

    public async Task<DeactivateDoctorResponseDto> DeactivateDoctorAsync(
        long? actorUserId,
        string idOrCode,
        DeactivateDoctorRequest request,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(request);

        if (string.IsNullOrWhiteSpace(idOrCode))
        {
            throw new ValidationException("Mã định danh bác sĩ không được để trống.");
        }

        var (parsedId, parsedCode) = ParseDoctorIdentifier(idOrCode);
        var nowUtc = HospitalClock.GetUtcNow(_timeProvider);
        var (isSystemAdmin, actorHospitalId) = await EnsureAdminAccessAsync(actorUserId, nowUtc, ct);

        var doctorQuery = _db.Doctors
            .Include(d => d.Staff)
                .ThenInclude(s => s!.Department)
            .Include(d => d.Staff)
                .ThenInclude(s => s!.User)
            .Include(d => d.Specialty);

        var doctor = parsedId.HasValue
            ? await doctorQuery.FirstOrDefaultAsync(d => d.Id == parsedId.Value, ct)
            : await doctorQuery.FirstOrDefaultAsync(d => d.DoctorCode.ToUpper() == parsedCode, ct);

        if (doctor is null)
        {
            throw new NotFoundException("Doctor", idOrCode.Trim());
        }

        var doctorHospitalId = await ResolveAndAuthorizeTargetDoctorHospitalIdAsync(
            doctor,
            isSystemAdmin,
            actorHospitalId,
            "Bạn không có quyền thao tác trên hồ sơ bác sĩ thuộc cơ sở y tế khác.",
            ct);

        if (!doctor.IsActive)
        {
            throw new ConflictException("Bác sĩ đã ở trạng thái ngừng hoạt động từ trước.");
        }

        await using var tx = await AppointmentBookingService.BeginTransactionSafeAsync(_db, ct);

        int activeSlotsCount;
        int activeBookingsCount;
        bool hasActiveBookings;
        IReadOnlyList<ExaminationSlot> closedSlots;

        try
        {
            var nowLocal = HospitalClock.GetNow(_timeProvider);
            var todayLocal = HospitalClock.GetToday(_timeProvider);

            (activeSlotsCount, activeBookingsCount, closedSlots) = await LockAndGuardDoctorDeactivationAsync(
                doctor.Id,
                nowLocal,
                todayLocal,
                allowClosingBookedSlotsWithConfirmation: true,
                confirmUnderstood: request.ConfirmUnderstood,
                ct);

            hasActiveBookings = activeBookingsCount > 0;

            var reloadedDoctor = await _db.Doctors.FirstOrDefaultAsync(d => d.Id == doctor.Id, ct)
                ?? throw new NotFoundException("Doctor", doctor.Id);
            if (!reloadedDoctor.IsActive)
            {
                throw new ConflictException("Bác sĩ đã ở trạng thái ngừng hoạt động từ trước.");
            }

            reloadedDoctor.IsActive = false;
            doctor.IsActive = false;

            await TryEnqueueDoctorLeaveNotificationsAsync(
                closedSlots,
                doctor,
                request.Reason ?? "Bác sĩ ngừng hoạt động",
                nowLocal,
                ct);

            TryAddDoctorAuditLog(
                actorUserId,
                doctorHospitalId,
                "DOCTOR_DEACTIVATED",
                doctor.Id.ToString(CultureInfo.InvariantCulture),
                request.Reason ?? "Ngừng hoạt động bác sĩ",
                new
                {
                    doctorId = doctor.Id,
                    doctorCode = doctor.DoctorCode,
                    doctorName = doctor.Staff?.FullName,
                    closedSlotsCount = activeSlotsCount,
                    activeBookingsCount = activeBookingsCount,
                    confirmUnderstood = request.ConfirmUnderstood,
                    reason = request.Reason
                },
                ipAddress,
                nowUtc
            );

            await _db.SaveChangesAsync(ct);
            if (tx is not null)
            {
                await tx.CommitAsync(ct);
            }
        }
        catch (Exception ex) when (AppointmentBookingService.IsConcurrencyOrLockConflict(ex))
        {
            await AppointmentBookingService.RollbackAndClearTrackerAsync(_db, tx, ct);
            throw new ConflictException("Hồ sơ bác sĩ đang được thao tác đồng thời. Vui lòng tải lại và thử lại.");
        }

        return new DeactivateDoctorResponseDto(
            DoctorId: doctor.Id,
            DoctorCode: doctor.DoctorCode,
            FullName: doctor.Staff?.FullName ?? string.Empty,
            IsActive: false,
            Status: "SUSPENDED",
            Message: $"Đã chuyển trạng thái bác sĩ {doctor.Staff?.FullName ?? doctor.DoctorCode} sang Ngừng hoạt động.",
            HasActiveBookings: hasActiveBookings,
            ActiveBookingsCount: activeBookingsCount,
            ActiveSlotsCount: activeSlotsCount,
            OccurredAtUtc: nowUtc
        );
    }

    private async Task<(int ClosedSlotsCount, int ActiveBookingsCount, IReadOnlyList<ExaminationSlot> ClosedSlots)> LockAndGuardDoctorDeactivationAsync(
        long doctorId,
        DateTime nowLocal,
        DateOnly todayLocal,
        bool allowClosingBookedSlotsWithConfirmation,
        bool confirmUnderstood,
        CancellationToken ct)
    {
        // ADR-0059 lock order: doctors (05) -> examination_slots (07, ASC) -> queue_service_points (10, ASC)
        await _db.TryLockDoctorsForUpdateAsync([doctorId], ct);

        List<ExaminationSlot> futureSlots = [];
        try
        {
            var openSlotIds = await _db.ExaminationSlots
                .AsNoTracking()
                .Where(s =>
                    s.DoctorId == doctorId &&
                    (s.EndsAt > nowLocal || (s.StartsAt != null && s.StartsAt > nowLocal)) &&
                    (s.Status == null || (s.Status.ToUpper() != "CLOSED" && s.Status.ToUpper() != "CANCELLED")))
                .OrderBy(s => s.Id)
                .Select(s => s.Id)
                .ToListAsync(ct);

            if (openSlotIds.Count > 0)
            {
                await _db.TryLockSlotsForUpdateAsync(openSlotIds, ct);
            }

            futureSlots = await _db.ExaminationSlots
                .Where(s =>
                    s.DoctorId == doctorId &&
                    (s.EndsAt > nowLocal || (s.StartsAt != null && s.StartsAt > nowLocal)) &&
                    (s.Status == null || (s.Status.ToUpper() != "CLOSED" && s.Status.ToUpper() != "CANCELLED")))
                .OrderBy(s => s.Id)
                .ToListAsync(ct);
        }
        catch (NotSupportedException)
        {
            futureSlots = [];
        }

        List<QueueServicePoint> linkedServicePoints = [];
        try
        {
            var spIds = await _db.QueueServicePoints
                .AsNoTracking()
                .Where(sp => sp.DoctorId == doctorId)
                .OrderBy(sp => sp.Id)
                .Select(sp => sp.Id)
                .ToListAsync(ct);

            if (spIds.Count > 0)
            {
                await _db.TryLockServicePointsForUpdateAsync(spIds, ct);
            }

            linkedServicePoints = await _db.QueueServicePoints
                .Where(sp => sp.DoctorId == doctorId)
                .OrderBy(sp => sp.Id)
                .ToListAsync(ct);
        }
        catch (NotSupportedException)
        {
            linkedServicePoints = [];
        }

        // 1. Active clinical Visit guard across all 8 active visit states.
        try
        {
            var hasActiveVisits = await _db.Visits
                .AsNoTracking()
                .AnyAsync(
                    v => v.AssignedDoctorId == doctorId &&
                         v.Status != null &&
                         ActiveClinicalVisitStatuses.Contains(v.Status.ToUpper()),
                    ct);

            if (hasActiveVisits)
            {
                throw new ConflictException(
                    "Không thể tạm ngưng hoạt động bác sĩ đang có ca khám chưa hoàn thành. Vui lòng chuyển giao hoặc hoàn tất người bệnh trước.");
            }
        }
        catch (NotSupportedException)
        {
            // Minimal test contexts without Visits configured.
        }

        // 2. Active today QueueEntry guard on doctor service points / assigned visits / doctor slots.
        try
        {
            var spIdList = linkedServicePoints.Select(sp => sp.Id).ToList();
            var hasActiveTodayQueue = await _db.QueueEntries
                .AsNoTracking()
                .AnyAsync(
                    q => (q.QueueDate == null || q.QueueDate == todayLocal) &&
                         q.Status != null &&
                         ActiveQueueEntryStatuses.Contains(q.Status.ToUpper()) &&
                         ((q.CurrentServicePointId != null && spIdList.Contains(q.CurrentServicePointId.Value)) ||
                          (q.CurrentServicePointId == null && q.ServicePointId != null && spIdList.Contains(q.ServicePointId.Value))),
                    ct);

            if (hasActiveTodayQueue)
            {
                throw new ConflictException(
                    "Không thể tạm ngưng hoạt động bác sĩ khi còn bệnh nhân đang chờ hoặc đang khám trong hàng đợi hôm nay. Vui lòng chuyển giao hoặc hoàn tất ca khám chưa hoàn thành trước.");
            }
        }
        catch (NotSupportedException)
        {
            // Minimal test contexts without QueueEntries configured.
        }

        // 3. Future booked/confirmed appointments & slot closure guard.
        var activeBookingsCount = 0;
        if (futureSlots.Count > 0)
        {
            try
            {
                var futureSlotIds = futureSlots.Select(s => s.Id).ToList();
                activeBookingsCount = await _db.Appointments
                    .AsNoTracking()
                    .Where(a =>
                        a.SlotId != null &&
                        futureSlotIds.Contains(a.SlotId.Value) &&
                        (a.Status == null ||
                         (a.Status.ToUpper() != "CANCELLED" &&
                          a.Status.ToUpper() != "NO_SHOW" &&
                          a.Status.ToUpper() != "COMPLETED")))
                    .CountAsync(ct);
            }
            catch (NotSupportedException)
            {
                activeBookingsCount = 0;
            }
        }

        if (activeBookingsCount > 0)
        {
            if (!allowClosingBookedSlotsWithConfirmation)
            {
                throw new ConflictException("Không thể tạm ngưng hoạt động bác sĩ đang có lịch hẹn sắp tới chưa xử lý.");
            }

            if (!confirmUnderstood)
            {
                throw new ConflictException(
                    $"Không thể ngừng hoạt động khi còn {activeBookingsCount} lượt khám đang xử lý hoặc lịch tương lai chưa được giải quyết.");
            }
        }

        foreach (var slot in futureSlots)
        {
            slot.Status = "CLOSED";
        }

        foreach (var sp in linkedServicePoints.Where(sp => sp.IsActive != false))
        {
            sp.IsActive = false;
        }

        return (futureSlots.Count, activeBookingsCount, futureSlots);
    }

    private async Task TryEnqueueDoctorLeaveNotificationsAsync(
        IReadOnlyList<ExaminationSlot> closedSlots,
        Doctor doctor,
        string reason,
        DateTime nowLocal,
        CancellationToken ct)
    {
        if (closedSlots.Count == 0)
        {
            return;
        }

        var slotIds = closedSlots.Select(s => s.Id).ToList();
        try
        {
            var appointments = await _db.Appointments
                .Where(a =>
                    a.SlotId != null &&
                    slotIds.Contains(a.SlotId.Value) &&
                    (a.Status == null ||
                     (a.Status.ToUpper() != AppointmentBookingRules.CancelledStatus &&
                      a.Status.ToUpper() != AppointmentBookingRules.NoShowStatus)))
                .OrderBy(a => a.Id)
                .ToListAsync(ct);

            if (appointments.Count == 0)
            {
                return;
            }

            var slotsById = closedSlots.ToDictionary(s => s.Id);
            var serviceIds = closedSlots
                .Where(s => s.ServiceId.HasValue)
                .Select(s => s.ServiceId!.Value)
                .Distinct()
                .ToList();
            var serviceNames = serviceIds.Count == 0
                ? new Dictionary<long, string>()
                : await _db.Services
                    .AsNoTracking()
                    .Where(s => serviceIds.Contains(s.Id))
                    .ToDictionaryAsync(s => s.Id, s => s.Name, ct);
            var doctorDisplayName = AppointmentNotificationComposer.FormatDoctorDisplayName(
                doctor.Staff?.FullName,
                doctor.ProfessionalTitle);

            foreach (var appointment in appointments)
            {
                if (!appointment.PatientId.HasValue ||
                    !appointment.SlotId.HasValue ||
                    !slotsById.TryGetValue(appointment.SlotId.Value, out var slot) ||
                    !slot.StartsAt.HasValue)
                {
                    continue;
                }

                var authorizedEmail = await AppointmentNotificationComposer.ResolveAuthorizedRecipientEmailAsync(
                    _db,
                    appointment.PatientId.Value,
                    appointment.BookedByUserId,
                    nowLocal,
                    ct);
                _db.Notifications.Add(AppointmentNotificationComposer.CreateSlotClosedNotification(
                    patientId: appointment.PatientId.Value,
                    appointmentId: appointment.Id,
                    slotId: slot.Id,
                    appointmentCode: string.IsNullOrWhiteSpace(appointment.AppointmentCode)
                        ? $"APT-{appointment.Id:D4}"
                        : appointment.AppointmentCode,
                    serviceName: slot.ServiceId.HasValue &&
                                 serviceNames.TryGetValue(slot.ServiceId.Value, out var serviceName) &&
                                 !string.IsNullOrWhiteSpace(serviceName)
                        ? serviceName
                        : "Khám ngoại trú",
                    doctorDisplayName: doctorDisplayName,
                    startsAt: slot.StartsAt.Value,
                    closeReason: reason,
                    affectedBookingsAction: ExaminationSlotAdminService.ActionRescheduleRequired,
                    authorizedEmail: authorizedEmail,
                    nowLocal: nowLocal));
            }
        }
        catch (NotSupportedException)
        {
            // Minimal unit-test contexts do not configure notifications/patients.
        }
    }

    public async Task<DeactivateDoctorResponseDto> ReactivateDoctorAsync(
        long? actorUserId,
        string idOrCode,
        ReactivateDoctorRequest? request = null,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(idOrCode))
        {
            throw new ValidationException("Mã định danh bác sĩ không được để trống.");
        }

        var (parsedId, parsedCode) = ParseDoctorIdentifier(idOrCode);
        var nowUtc = HospitalClock.GetUtcNow(_timeProvider);
        var (isSystemAdmin, actorHospitalId) = await EnsureAdminAccessAsync(actorUserId, nowUtc, ct);

        var doctorQuery = _db.Doctors
            .Include(d => d.Staff)
                .ThenInclude(s => s!.Department)
            .Include(d => d.Staff)
                .ThenInclude(s => s!.User)
            .Include(d => d.Specialty);

        var doctor = parsedId.HasValue
            ? await doctorQuery.FirstOrDefaultAsync(d => d.Id == parsedId.Value, ct)
            : await doctorQuery.FirstOrDefaultAsync(d => d.DoctorCode.ToUpper() == parsedCode, ct);

        if (doctor is null)
        {
            throw new NotFoundException("Doctor", idOrCode.Trim());
        }

        var doctorHospitalId = await ResolveAndAuthorizeTargetDoctorHospitalIdAsync(
            doctor,
            isSystemAdmin,
            actorHospitalId,
            "Bạn không có quyền thao tác trên hồ sơ bác sĩ thuộc cơ sở y tế khác.",
            ct);

        if (doctor.IsActive)
        {
            throw new ConflictException("Bác sĩ đang ở trạng thái hoạt động.");
        }

        if (doctor.Staff is not null &&
            !string.Equals(doctor.Staff.Status, "ACTIVE", StringComparison.OrdinalIgnoreCase))
        {
            throw new ConflictException("Không thể kích hoạt bác sĩ khi hồ sơ nhân sự gốc đang ngừng hoạt động.");
        }

        doctor.IsActive = true;

        TryAddDoctorAuditLog(
            actorUserId,
            doctorHospitalId,
            "DOCTOR_REACTIVATED",
            doctor.Id.ToString(CultureInfo.InvariantCulture),
            request?.Reason ?? "Kích hoạt lại bác sĩ",
            new
            {
                doctorId = doctor.Id,
                doctorCode = doctor.DoctorCode,
                doctorName = doctor.Staff?.FullName,
                reason = request?.Reason
            },
            ipAddress,
            nowUtc
        );

        await _db.SaveChangesAsync(ct);

        return new DeactivateDoctorResponseDto(
            DoctorId: doctor.Id,
            DoctorCode: doctor.DoctorCode,
            FullName: doctor.Staff?.FullName ?? string.Empty,
            IsActive: true,
            Status: "ACTIVE",
            Message: $"Đã kích hoạt lại bác sĩ {doctor.Staff?.FullName ?? doctor.DoctorCode}.",
            HasActiveBookings: false,
            ActiveBookingsCount: 0,
            ActiveSlotsCount: 0,
            OccurredAtUtc: nowUtc
        );
    }

    private void TryAddDoctorAuditLog(
        long? actorUserId,
        long? hospitalId,
        string action,
        string entityId,
        string? reason,
        object? changeData,
        string? ipAddress,
        DateTime nowUtc)
    {
        try
        {
            var ip = !string.IsNullOrWhiteSpace(ipAddress) && IPAddress.TryParse(ipAddress, out var parsedIp)
                ? parsedIp
                : null;

            string? serializedChange = null;
            if (changeData is not null)
            {
                serializedChange = JsonSerializer.Serialize(changeData);
            }

            var log = new AuditLog
            {
                ActorUserId = actorUserId,
                HospitalId = hospitalId,
                Action = action,
                EntityType = "Doctor",
                EntityId = entityId,
                Reason = reason,
                ChangeData = serializedChange,
                IpAddress = ip,
                OccurredAt = DateTime.SpecifyKind(nowUtc, DateTimeKind.Utc)
            };

            _db.AuditLogs.Add(log);
        }
        catch
        {
            // Do not break main business flow if audit logging fails
        }
    }

    public async Task<DoctorAdminListItemDto> CreateDoctorAsync(
        long actorUserId,
        CreateDoctorRequest request,
        CancellationToken ct = default)
    {
        // 1. Null guard
        ArgumentNullException.ThrowIfNull(request);

        var nowUtc = HospitalClock.GetUtcNow(_timeProvider);
        var (isSystemAdmin, actorHospitalId) = await EnsureAdminAccessAsync(actorUserId, nowUtc, ct);

        // 2. Validate and normalize DoctorCode
        var rawCode = !string.IsNullOrWhiteSpace(request.DoctorCode)
            ? request.DoctorCode
            : (!string.IsNullOrWhiteSpace(request.Code) ? request.Code : request.Id);
        if (string.IsNullOrWhiteSpace(rawCode))
        {
            throw new ArgumentException("Mã bác sĩ không được để trống.", nameof(request.DoctorCode));
        }

        var doctorCode = rawCode.Trim().ToUpperInvariant();
        if (doctorCode.Length < 2)
        {
            throw new ArgumentException("Mã bác sĩ phải có ít nhất 2 ký tự.", nameof(request.DoctorCode));
        }

        if (doctorCode.Length > 40)
        {
            throw new ArgumentException("Mã bác sĩ không được vượt quá 40 ký tự.", nameof(request.DoctorCode));
        }

        // 3. Validate optional scalar fields before DB queries
        int? rawExperience = request.YearsOfExperience.HasValue ? request.YearsOfExperience.Value : request.Experience;
        if (rawExperience.HasValue && (rawExperience.Value < 0 || rawExperience.Value > 70))
        {
            throw new ArgumentException("Số năm kinh nghiệm phải từ 0 đến 70.", nameof(request.YearsOfExperience));
        }
        short? yearsOfExperience = rawExperience.HasValue ? (short)rawExperience.Value : null;

        var rawTitle = !string.IsNullOrWhiteSpace(request.ProfessionalTitle) ? request.ProfessionalTitle : request.Degree;
        string? professionalTitle = string.IsNullOrWhiteSpace(rawTitle) ? null : rawTitle.Trim();
        if (professionalTitle is not null && professionalTitle.Length > 120)
        {
            throw new ArgumentException("Học hàm / học vị không được vượt quá 120 ký tự.", nameof(request.ProfessionalTitle));
        }

        var rawLicense = !string.IsNullOrWhiteSpace(request.LicenseNumber) ? request.LicenseNumber : request.License;
        string? licenseNumber = string.IsNullOrWhiteSpace(rawLicense) ? null : rawLicense.Trim();
        if (licenseNumber is not null && licenseNumber.Length > 100)
        {
            throw new ArgumentException("Số chứng chỉ hành nghề không được vượt quá 100 ký tự.", nameof(request.LicenseNumber));
        }

        var rawBio = !string.IsNullOrWhiteSpace(request.ProfessionalBio) ? request.ProfessionalBio : request.Biography;
        string? professionalBio = string.IsNullOrWhiteSpace(rawBio) ? null : rawBio.Trim();
        if (professionalBio is not null && professionalBio.Length > 1000)
        {
            throw new ArgumentException("Tiểu sử chuyên môn không được vượt quá 1000 ký tự.", nameof(request.ProfessionalBio));
        }

        var rawQualifications = !string.IsNullOrWhiteSpace(request.QualificationsSummary) ? request.QualificationsSummary : request.Scope;
        string? qualificationsSummary = string.IsNullOrWhiteSpace(rawQualifications) ? null : rawQualifications.Trim();
        if (qualificationsSummary is not null && qualificationsSummary.Length > 2000)
        {
            throw new ArgumentException("Tóm tắt bằng cấp / phạm vi chuyên môn không được vượt quá 2000 ký tự.", nameof(request.QualificationsSummary));
        }

        var rawImage = !string.IsNullOrWhiteSpace(request.ProfileImageUrl) ? request.ProfileImageUrl : request.Portrait;
        string? profileImageUrl = string.IsNullOrWhiteSpace(rawImage) ? null : rawImage.Trim();

        string? workPhone = string.IsNullOrWhiteSpace(request.Phone) ? null : request.Phone.Trim();
        if (workPhone is not null && workPhone.Length > 30)
        {
            throw new ArgumentException("Số điện thoại công vụ không được vượt quá 30 ký tự.", nameof(request.Phone));
        }

        bool isActive;
        if (request.IsActive.HasValue)
        {
            isActive = request.IsActive.Value;
        }
        else if (request.Active.HasValue)
        {
            isActive = request.Active.Value;
        }
        else if (!string.IsNullOrWhiteSpace(request.Status))
        {
            var st = request.Status.Trim();
            if (string.Equals(st, "ACTIVE", StringComparison.OrdinalIgnoreCase))
            {
                isActive = true;
            }
            else if (string.Equals(st, "INACTIVE", StringComparison.OrdinalIgnoreCase) ||
                     string.Equals(st, "SUSPENDED", StringComparison.OrdinalIgnoreCase))
            {
                isActive = false;
            }
            else
            {
                throw new ArgumentException("Trạng thái hoạt động không hợp lệ. Chỉ chấp nhận ACTIVE, INACTIVE hoặc SUSPENDED.", nameof(request.Status));
            }
        }
        else
        {
            isActive = true;
        }

        // 4. Resolve and validate Staff (mandatory prerequisite)
        Staff? staff;
        if (request.StaffId.HasValue)
        {
            if (request.StaffId.Value <= 0)
            {
                throw new ArgumentException("Mã nhân sự không hợp lệ.", nameof(request.StaffId));
            }

            staff = await _db.Staff
                .Include(s => s.Department)
                .Include(s => s.User)
                .FirstOrDefaultAsync(s => s.Id == request.StaffId.Value, ct);

            if (staff is null)
            {
                throw new KeyNotFoundException($"Không tìm thấy nhân sự với ID {request.StaffId.Value}.");
            }
        }
        else if (!string.IsNullOrWhiteSpace(request.StaffCode))
        {
            var staffCode = request.StaffCode.Trim();
            staff = await _db.Staff
                .Include(s => s.Department)
                .Include(s => s.User)
                .FirstOrDefaultAsync(s => s.StaffCode.ToLower() == staffCode.ToLower(), ct);

            if (staff is null)
            {
                throw new KeyNotFoundException($"Không tìm thấy nhân sự với mã '{staffCode}'.");
            }
        }
        else
        {
            throw new ArgumentException("Nhân sự liên kết (StaffId hoặc StaffCode) không được để trống.", nameof(request.StaffId));
        }

        if (!string.IsNullOrWhiteSpace(staff.Status) &&
            !string.Equals(staff.Status.Trim(), "ACTIVE", StringComparison.OrdinalIgnoreCase))
        {
            throw new ArgumentException($"Nhân sự '{staff.StaffCode}' không ở trạng thái hoạt động nên không thể tạo hồ sơ bác sĩ.", nameof(request.StaffId));
        }

        // 5. Validate Hospital scoping
        if (request.HospitalId.HasValue && request.HospitalId.Value <= 0)
        {
            throw new ArgumentException("Mã cơ sở y tế không hợp lệ.", nameof(request.HospitalId));
        }

        if (!isSystemAdmin)
        {
            if (!actorHospitalId.HasValue)
            {
                throw new ForbiddenException("Tài khoản quản trị bệnh viện chưa được gán cơ sở y tế.");
            }

            if (request.HospitalId.HasValue && request.HospitalId.Value != actorHospitalId.Value)
            {
                throw new ForbiddenException("Bạn không có quyền tạo hồ sơ bác sĩ cho cơ sở y tế khác.");
            }

            if (staff.HospitalId.HasValue && staff.HospitalId.Value != actorHospitalId.Value)
            {
                throw new ForbiddenException("Nhân sự thuộc cơ sở y tế khác nên không thể tạo hồ sơ bác sĩ.");
            }
        }

        if (request.HospitalId.HasValue && staff.HospitalId.HasValue && request.HospitalId.Value != staff.HospitalId.Value)
        {
            throw new ArgumentException("Nhân sự không thuộc cơ sở y tế được chọn.", nameof(request.HospitalId));
        }

        var resolvedHospitalId = request.HospitalId ?? staff.HospitalId ?? (!isSystemAdmin ? actorHospitalId : null);
        if (!resolvedHospitalId.HasValue)
        {
            throw new ValidationException("Vui lòng cung cấp cơ sở y tế (HospitalId) khi nhân sự chưa được gán cơ sở y tế.");
        }

        long hospitalId = resolvedHospitalId.Value;
        var targetHospital = await _db.Hospitals
            .AsNoTracking()
            .FirstOrDefaultAsync(h => h.Id == hospitalId, ct)
            ?? throw new NotFoundException("Hospital", hospitalId);

        if (targetHospital.IsActive == false)
        {
            throw new ValidationException($"Cơ sở y tế '{targetHospital.Name}' đang tạm ngưng hoạt động.");
        }

        // 6. Check DoctorCode uniqueness and 1:1 Staff<->Doctor uniqueness (409 Conflict)
        bool codeExists = await _db.Doctors.AnyAsync(d => d.DoctorCode.ToLower() == doctorCode.ToLower(), ct);
        if (codeExists)
        {
            throw new InvalidOperationException($"Mã bác sĩ '{doctorCode}' đã tồn tại trong cơ sở y tế.");
        }

        bool staffAlreadyLinked = await _db.Doctors.AnyAsync(d => d.StaffId == staff.Id, ct);
        if (staffAlreadyLinked)
        {
            throw new InvalidOperationException($"Nhân sự '{staff.StaffCode}' đã được liên kết với một hồ sơ bác sĩ khác.");
        }

        // 7. Resolve and validate Department (optional override or inherited from Staff)
        Department? department = staff.Department;
        if (request.DepartmentId.HasValue)
        {
            if (request.DepartmentId.Value <= 0)
            {
                throw new ArgumentException("Mã khoa phòng không hợp lệ.", nameof(request.DepartmentId));
            }

            department = await _db.Departments.FirstOrDefaultAsync(d => d.Id == request.DepartmentId.Value, ct);
            if (department is null)
            {
                throw new KeyNotFoundException($"Không tìm thấy khoa phòng với mã {request.DepartmentId.Value}.");
            }
        }
        else if (!string.IsNullOrWhiteSpace(request.Department))
        {
            var deptQuery = request.Department.Trim().ToLower();
            department = await _db.Departments.FirstOrDefaultAsync(
                d => d.Name.ToLower() == deptQuery || d.DepartmentCode.ToLower() == deptQuery,
                ct);
            if (department is null)
            {
                throw new KeyNotFoundException($"Không tìm thấy khoa phòng: {request.Department.Trim()}.");
            }
        }

        if (department is not null)
        {
            if (department.IsActive == false)
            {
                throw new ArgumentException($"Khoa phòng '{department.Name}' đang tạm ngưng hoạt động.", nameof(request.DepartmentId));
            }

            if (department.HospitalId.HasValue && department.HospitalId.Value != hospitalId)
            {
                throw new ArgumentException("Khoa phòng không thuộc cùng cơ sở y tế với bác sĩ.", nameof(request.DepartmentId));
            }

            if (staff.DepartmentId != department.Id)
            {
                staff.DepartmentId = department.Id;
                staff.Department = department;
            }
        }

        // 8. Resolve and validate Specialty (optional)
        Specialty? specialty = null;
        if (request.SpecialtyId.HasValue)
        {
            if (request.SpecialtyId.Value <= 0)
            {
                throw new ArgumentException("Mã chuyên khoa không hợp lệ.", nameof(request.SpecialtyId));
            }

            specialty = await _db.Specialties.FirstOrDefaultAsync(s => s.Id == request.SpecialtyId.Value, ct);
            if (specialty is null)
            {
                throw new KeyNotFoundException($"Không tìm thấy chuyên khoa với mã {request.SpecialtyId.Value}.");
            }
        }
        else if (!string.IsNullOrWhiteSpace(request.Specialty))
        {
            var specQuery = request.Specialty.Trim().ToLower();
            specialty = await _db.Specialties.FirstOrDefaultAsync(
                s => s.Name.ToLower() == specQuery || s.SpecialtyCode.ToLower() == specQuery,
                ct);
            if (specialty is null)
            {
                throw new KeyNotFoundException($"Không tìm thấy chuyên khoa: {request.Specialty.Trim()}.");
            }
        }

        if (specialty is not null && specialty.IsActive == false)
        {
            throw new ArgumentException($"Chuyên khoa '{specialty.Name}' đang tạm ngưng hoạt động.", nameof(request.SpecialtyId));
        }

        HospitalRoom? defaultRoom = null;
        if (request.DefaultRoomId.HasValue || !string.IsNullOrWhiteSpace(request.Room))
        {
            defaultRoom = await ResolveDefaultRoomForDoctorAsync(
                hospitalId,
                request.DefaultRoomId,
                request.Room,
                ct);
        }

        // 9. Persist Doctor and return DoctorAdminListItemDto
        var doctor = new Doctor
        {
            StaffId = staff.Id,
            HospitalId = hospitalId,
            DoctorCode = doctorCode,
            SpecialtyId = specialty?.Id,
            ProfessionalTitle = professionalTitle,
            IsActive = isActive,
            ProfileImageUrl = profileImageUrl,
            YearsOfExperience = yearsOfExperience,
            LicenseNumber = licenseNumber,
            ProfessionalBio = professionalBio,
            QualificationsSummary = qualificationsSummary,
            DefaultRoomId = defaultRoom?.Id,
            WorkPhone = workPhone
        };

        _db.Doctors.Add(doctor);
        await _db.SaveChangesAsync(ct);

        return new DoctorAdminListItemDto(
            Id: doctor.Id,
            DoctorCode: doctor.DoctorCode,
            StaffId: staff.Id,
            StaffCode: staff.StaffCode,
            FullName: staff.FullName,
            Email: staff.User?.Email,
            Phone: doctor.WorkPhone,
            Degree: doctor.ProfessionalTitle,
            SpecialtyId: specialty?.Id,
            SpecialtyName: specialty?.Name,
            DepartmentId: department?.Id ?? staff.DepartmentId,
            DepartmentName: department?.Name,
            LicenseNumber: doctor.LicenseNumber,
            YearsOfExperience: doctor.YearsOfExperience,
            IsActive: doctor.IsActive,
            ProfileImageUrl: doctor.ProfileImageUrl,
            ProfessionalBio: doctor.ProfessionalBio,
            QualificationsSummary: doctor.QualificationsSummary,
            HasPendingAppointments: false,
            PendingAppointmentsCount: 0,
            DefaultRoomId: doctor.DefaultRoomId,
            DefaultRoomCode: defaultRoom?.RoomCode,
            DefaultRoomName: defaultRoom?.Name,
            Room: defaultRoom is null ? null : $"{defaultRoom.RoomCode} ({defaultRoom.Name})"
        );
    }
}
