using System.Globalization;
using MedFlow.Application.DTOs.Reception;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Capacity;
using MedFlow.Application.Services.Payments;
using MedFlow.Application.Services.Pricing;
using MedFlow.Application.Services.Visits;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Reception;

/// <summary>
/// Read-only dispatch board for the doctor step of reception registration.
/// <para>
/// Doctor mode keeps the registered doctor as the default choice and returns alternatives only
/// when that doctor is full or near full. Service mode lists service-authorized doctors that
/// still have room, ordered by current load and paged. Capacity, eligibility and pricing are
/// delegated to <see cref="IDoctorCapacityGuard"/>, <see cref="DoctorServiceEligibility"/> and
/// <see cref="ExaminationPriceResolver"/>; no rule is duplicated here.
/// </para>
/// </summary>
public sealed class ReceptionDoctorDispatchService : IReceptionDoctorDispatchService
{
    public const string DoctorMode = "DOCTOR";
    public const string ServiceMode = "SERVICE";

    public const string DailyFullWarningCode = "DOCTOR_DAILY_CAPACITY_REACHED";
    public const string ShiftFullWarningCode = "DOCTOR_SHIFT_CAPACITY_REACHED";

    private const int DefaultPage = 1;
    private const int DefaultPageSize = 20;
    private const int MaxPageSize = 100;
    private const int MaxSuggestions = 10;

    // A doctor is "near full" when at most 20% of a configured limit remains.
    private const int NearCapacityPercent = 20;

    private readonly IApplicationDbContext _db;
    private readonly IDoctorCapacityGuard _capacityGuard;
    private readonly TimeProvider _timeProvider;

    public ReceptionDoctorDispatchService(
        IApplicationDbContext db,
        IDoctorCapacityGuard capacityGuard,
        TimeProvider? timeProvider = null)
    {
        _db = db;
        _capacityGuard = capacityGuard;
        _timeProvider = timeProvider ?? TimeProvider.System;
    }

    public async Task<ReceptionDoctorModeResponseDto> GetDoctorModeAsync(
        long actorUserId,
        string doctorIdOrCode,
        ReceptionDoctorDispatchQuery query,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(query);

        var actor = await RequireActorAsync(actorUserId, ct);
        var service = await ResolveServiceForDoctorModeAsync(actor.HospitalId, query, ct);
        var scheduledAt = ParseScheduledAt(query.ScheduledAt);

        var doctors = await LoadHospitalDoctorsAsync(actor.HospitalId, ct);
        var targetDoctor = FindDoctor(doctors, doctorIdOrCode)
            ?? throw new NotFoundException("Doctor", doctorIdOrCode.Trim());

        var doctorIds = doctors.Select(doctor => doctor.Id).ToList();
        var authorizedDoctorIds = await DoctorServiceEligibility.LoadActiveAuthorizedDoctorIdsAsync(
            _db,
            doctorIds,
            service.Id,
            ct);
        var usages = await _capacityGuard.EvaluateManyAsync(doctorIds, scheduledAt, ct);

        var targetAuthorized = authorizedDoctorIds?.Contains(targetDoctor.Id) ?? true;
        var targetEligibility = EvaluateEligibility(targetDoctor, targetAuthorized);
        var targetCapacity = BuildCapacityDto(usages[targetDoctor.Id]);
        var targetPrice = await ResolvePriceAsync(service.Id, targetDoctor.Id, scheduledAt, ct);
        var targetDto = BuildDoctorDto(
            targetDoctor,
            targetEligibility,
            targetAuthorized,
            targetCapacity,
            targetPrice,
            service,
            reason: null);

        var warnings = BuildWarnings(targetCapacity);
        var suggestions = new List<DispatchDoctorDto>();

        if (targetDto.Capacity.IsOverCapacity || targetDto.Capacity.IsNearCapacity)
        {
            if (query.IncludeSuggestions != false)
            {
                foreach (var doctor in doctors)
                {
                    if (doctor.Id == targetDoctor.Id)
                    {
                        continue;
                    }

                    var isAuthorized = authorizedDoctorIds?.Contains(doctor.Id) ?? true;
                    if (!isAuthorized)
                    {
                        continue;
                    }

                    var eligibility = EvaluateEligibility(doctor, isAuthorized);
                    if (!eligibility.IsEligible)
                    {
                        continue;
                    }

                    var capacity = BuildCapacityDto(usages[doctor.Id]);
                    if (capacity.IsOverCapacity)
                    {
                        continue;
                    }

                    var price = await ResolvePriceAsync(service.Id, doctor.Id, scheduledAt, ct);
                    suggestions.Add(BuildDoctorDto(
                        doctor,
                        eligibility,
                        isAuthorized,
                        capacity,
                        price,
                        service,
                        BuildAlternativeReason(capacity)));
                }
            }
        }

        var orderedSuggestions = OrderByLoad(suggestions)
            .Take(MaxSuggestions)
            .ToList();

        return new ReceptionDoctorModeResponseDto(
            Mode: DoctorMode,
            HospitalId: actor.HospitalId,
            ScheduledAt: scheduledAt,
            ShiftCode: targetCapacity.ShiftCode,
            Service: BuildServiceSummary(service),
            Doctor: targetDto,
            IsOverCapacity: targetDto.Capacity.IsOverCapacity,
            IsNearCapacity: targetDto.Capacity.IsNearCapacity,
            RequiresAlternative: targetDto.Capacity.IsOverCapacity || targetDto.Capacity.IsNearCapacity,
            Warnings: warnings,
            Suggestions: orderedSuggestions);
    }

    public async Task<ReceptionServiceDoctorsResponseDto> GetServiceModeAsync(
        long actorUserId,
        string serviceIdOrCode,
        ReceptionServiceDoctorDispatchQuery query,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(query);

        var actor = await RequireActorAsync(actorUserId, ct);
        var service = await ResolveServiceByIdentifierAsync(actor.HospitalId, serviceIdOrCode, ct);
        var scheduledAt = ParseScheduledAt(query.ScheduledAt);
        var (page, pageSize) = ValidatePaging(query.Page, query.PageSize);

        var doctors = await LoadHospitalDoctorsAsync(actor.HospitalId, ct);
        var doctorIds = doctors.Select(doctor => doctor.Id).ToList();
        var authorizedDoctorIds = await DoctorServiceEligibility.LoadActiveAuthorizedDoctorIdsAsync(
            _db,
            doctorIds,
            service.Id,
            ct);
        var usages = await _capacityGuard.EvaluateManyAsync(doctorIds, scheduledAt, ct);

        var eligible = new List<DispatchDoctorDto>();
        var excluded = new List<DispatchDoctorDto>();

        foreach (var doctor in doctors)
        {
            var isAuthorized = authorizedDoctorIds?.Contains(doctor.Id) ?? true;
            if (!isAuthorized)
            {
                continue;
            }

            var eligibility = EvaluateEligibility(doctor, isAuthorized);
            var capacity = BuildCapacityDto(usages[doctor.Id]);
            var dto = BuildDoctorDto(
                doctor,
                eligibility,
                isAuthorized,
                capacity,
                price: null,
                service,
                reason: null);

            if (dto.IsEligible)
            {
                eligible.Add(dto);
            }
            else
            {
                excluded.Add(dto);
            }
        }

        var orderedEligible = OrderByLoad(eligible).ToList();
        var orderedExcluded = OrderByLoad(excluded).ToList();

        var total = orderedEligible.Count;
        var totalPages = total == 0 ? 0 : (int)((total + (long)pageSize - 1) / pageSize);
        var skip = (long)(page - 1) * pageSize;
        var pageItems = skip >= total
            ? new List<DispatchDoctorDto>()
            : orderedEligible.Skip((int)skip).Take(pageSize).ToList();

        for (var index = 0; index < pageItems.Count; index++)
        {
            var price = await ResolvePriceAsync(service.Id, pageItems[index].DoctorId, scheduledAt, ct);
            pageItems[index] = pageItems[index] with { EstimatedPrice = price };
        }

        for (var index = 0; index < orderedExcluded.Count; index++)
        {
            var price = await ResolvePriceAsync(service.Id, orderedExcluded[index].DoctorId, scheduledAt, ct);
            orderedExcluded[index] = orderedExcluded[index] with { EstimatedPrice = price };
        }

        return new ReceptionServiceDoctorsResponseDto(
            Mode: ServiceMode,
            HospitalId: actor.HospitalId,
            ScheduledAt: scheduledAt,
            ShiftCode: usages.Count > 0 ? usages.Values.First().ShiftCode : string.Empty,
            Service: BuildServiceSummary(service),
            Page: page,
            PageSize: pageSize,
            Total: total,
            TotalPages: totalPages,
            Items: pageItems,
            ExcludedDoctors: orderedExcluded);
    }

    private async Task<DispatchActor> RequireActorAsync(long actorUserId, CancellationToken ct)
    {
        await VisitPaymentAccess.RequireActiveUserAsync(_db, actorUserId, _timeProvider, ct);

        var (roleIds, roleCodes) = await VisitPaymentAccess.LoadActorRolesAsync(_db, actorUserId, ct);
        var isReception = roleCodes.Contains(RoleNames.Reception);
        var isHospitalAdmin = roleCodes.Contains(RoleNames.HospitalAdmin);

        if (!isReception && !isHospitalAdmin)
        {
            throw new ForbiddenException("Chỉ lễ tân hoặc quản trị viên bệnh viện được xem bảng điều phối bác sĩ.");
        }

        var permissionCodes = await VisitPaymentAccess.LoadRolePermissionCodesAsync(_db, roleIds, ct);
        if (!permissionCodes.Contains(PermissionCodes.VisitAssign))
        {
            throw new ForbiddenException("Vai trò hiện tại chưa được cấp quyền điều phối bác sĩ.");
        }

        var staff = await _db.Staff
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

        var hospital = await _db.Hospitals
            .AsNoTracking()
            .FirstOrDefaultAsync(h => h.Id == staff.HospitalId.Value, ct)
            ?? throw new ForbiddenException("Không tìm thấy cơ sở y tế của nhân sự.");

        if (hospital.IsActive == false)
        {
            throw new ForbiddenException("Cơ sở y tế của nhân sự hiện đang ngừng hoạt động.");
        }

        return new DispatchActor(staff.HospitalId.Value);
    }

    private async Task<Service> ResolveServiceForDoctorModeAsync(
        long hospitalId,
        ReceptionDoctorDispatchQuery query,
        CancellationToken ct)
    {
        var serviceId = ParseOptionalPositiveLong(query.ServiceId, "ID dịch vụ khám");

        string? normalizedCode = null;
        if (query.ServiceCode is not null)
        {
            normalizedCode = NormalizeCodeOrThrow(query.ServiceCode, "Mã dịch vụ khám không hợp lệ.");
        }

        if (serviceId is null && normalizedCode is null)
        {
            throw new ValidationException("Vui lòng chọn dịch vụ khám (serviceId hoặc serviceCode).");
        }

        Service? serviceById = null;
        if (serviceId is long id)
        {
            serviceById = await ServicesQuery(hospitalId)
                .FirstOrDefaultAsync(s => s.Id == id, ct);
        }

        Service? serviceByCode = null;
        if (normalizedCode is not null)
        {
            serviceByCode = await ServicesQuery(hospitalId)
                .FirstOrDefaultAsync(s => s.ServiceCode.ToUpper() == normalizedCode, ct);
        }

        if (serviceById is not null && serviceByCode is not null && serviceById.Id != serviceByCode.Id)
        {
            throw new ValidationException("serviceId và serviceCode không khớp nhau.");
        }

        var service = serviceById ?? serviceByCode;
        if (service is null)
        {
            throw new NotFoundException(
                "Service",
                serviceId?.ToString(CultureInfo.InvariantCulture) ?? query.ServiceCode!.Trim());
        }

        EnsureExaminationService(service);
        return service;
    }

    private async Task<Service> ResolveServiceByIdentifierAsync(
        long hospitalId,
        string serviceIdOrCode,
        CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(serviceIdOrCode))
        {
            throw new ValidationException("Mã dịch vụ khám không được để trống.");
        }

        var identifier = serviceIdOrCode.Trim();
        Service? service;

        if (long.TryParse(identifier, NumberStyles.Integer, CultureInfo.InvariantCulture, out var parsedId))
        {
            if (parsedId <= 0)
            {
                throw new ValidationException("ID dịch vụ khám phải lớn hơn 0.");
            }

            service = await ServicesQuery(hospitalId)
                .FirstOrDefaultAsync(s => s.Id == parsedId, ct);
        }
        else
        {
            var normalizedCode = NormalizeCodeOrThrow(identifier, "Mã dịch vụ khám không hợp lệ.");
            service = await ServicesQuery(hospitalId)
                .FirstOrDefaultAsync(s => s.ServiceCode.ToUpper() == normalizedCode, ct);
        }

        if (service is null)
        {
            throw new NotFoundException("Service", identifier);
        }

        EnsureExaminationService(service);
        return service;
    }

    private IQueryable<Service> ServicesQuery(long hospitalId)
        => _db.Services
            .AsNoTracking()
            .Include(s => s.Department)
            .Where(s => s.HospitalId == hospitalId);

    private static void EnsureExaminationService(Service service)
    {
        if (!string.Equals(service.ServiceType?.Trim(), "EXAMINATION", StringComparison.OrdinalIgnoreCase))
        {
            throw new ValidationException(
                $"Dịch vụ '{service.Name}' không phải dịch vụ khám (EXAMINATION).");
        }

        if (service.IsActive == false)
        {
            throw new ValidationException($"Dịch vụ khám '{service.Name}' hiện đang ngừng hoạt động.");
        }
    }

    private async Task<List<Doctor>> LoadHospitalDoctorsAsync(long hospitalId, CancellationToken ct)
        => await _db.Doctors
            .AsNoTracking()
            .Include(d => d.Staff)
                .ThenInclude(s => s!.Department)
            .Include(d => d.Specialty)
            .Where(d =>
                d.HospitalId == hospitalId ||
                (d.HospitalId == null && d.Staff != null && d.Staff.HospitalId == hospitalId))
            .OrderBy(d => d.DoctorCode)
            .ThenBy(d => d.Id)
            .ToListAsync(ct);

    private static Doctor? FindDoctor(IReadOnlyList<Doctor> doctors, string doctorIdOrCode)
    {
        if (string.IsNullOrWhiteSpace(doctorIdOrCode))
        {
            throw new ValidationException("Mã bác sĩ không được để trống.");
        }

        var identifier = doctorIdOrCode.Trim();
        if (long.TryParse(identifier, NumberStyles.Integer, CultureInfo.InvariantCulture, out var doctorId))
        {
            if (doctorId <= 0)
            {
                throw new ValidationException("ID bác sĩ phải lớn hơn 0.");
            }

            return doctors.FirstOrDefault(doctor => doctor.Id == doctorId);
        }

        var normalizedCode = NormalizeCodeOrThrow(identifier, "Mã bác sĩ không hợp lệ.");
        return doctors.FirstOrDefault(doctor =>
            string.Equals(doctor.DoctorCode, normalizedCode, StringComparison.OrdinalIgnoreCase));
    }

    private static DoctorServiceEligibilityResult EvaluateEligibility(
        Doctor doctor,
        bool isServiceAuthorized)
        => DoctorServiceEligibility.Evaluate(
            doctor,
            department: doctor.Staff?.Department,
            isServiceAuthorized: isServiceAuthorized);

    private static DispatchDoctorDto BuildDoctorDto(
        Doctor doctor,
        DoctorServiceEligibilityResult eligibility,
        bool isServiceAuthorized,
        DispatchCapacityDto capacity,
        DispatchPriceDto? price,
        Service service,
        string? reason)
    {
        var staff = doctor.Staff;
        var department = staff?.Department;
        var isActive = eligibility.IsDoctorAndStaffActive && eligibility.IsDepartmentActive;
        var isEligible = eligibility.IsEligible && !capacity.IsOverCapacity;
        var exclusionReason = BuildExclusionReason(eligibility, capacity, doctor, service);

        return new DispatchDoctorDto(
            DoctorId: doctor.Id,
            DoctorCode: doctor.DoctorCode,
            DoctorName: string.IsNullOrWhiteSpace(staff?.FullName)
                ? doctor.DoctorCode
                : staff!.FullName.Trim(),
            ProfessionalTitle: doctor.ProfessionalTitle,
            SpecialtyId: doctor.SpecialtyId,
            SpecialtyCode: doctor.Specialty?.SpecialtyCode,
            SpecialtyName: doctor.Specialty?.Name,
            DepartmentId: staff?.DepartmentId ?? department?.Id,
            DepartmentCode: department?.DepartmentCode,
            DepartmentName: department?.Name,
            IsActive: isActive,
            IsServiceAuthorized: isServiceAuthorized,
            IsEligible: isEligible,
            EligibilityStatus: eligibility.Status.ToString().ToUpperInvariant(),
            ExclusionReason: exclusionReason,
            Capacity: capacity,
            EstimatedPrice: price,
            Reason: reason);
    }

    private static string? BuildExclusionReason(
        DoctorServiceEligibilityResult eligibility,
        DispatchCapacityDto capacity,
        Doctor doctor,
        Service service)
    {
        switch (eligibility.Status)
        {
            case DoctorServiceEligibilityStatus.DoctorInactive:
            case DoctorServiceEligibilityStatus.StaffInactive:
                return "Bác sĩ hiện đang tạm ngưng hoạt động.";
            case DoctorServiceEligibilityStatus.DepartmentInactive:
                return $"Khoa phòng '{doctor.Staff?.Department?.Name ?? "của bác sĩ"}' đang tạm ngưng hoạt động.";
            case DoctorServiceEligibilityStatus.ServiceNotAuthorized:
                return $"Bác sĩ chưa được phân quyền thực hiện dịch vụ '{service.Name}'.";
            case DoctorServiceEligibilityStatus.RoomInactive:
                return "Buồng khám của bác sĩ hiện đang tạm ngưng hoạt động.";
        }

        return capacity.IsOverCapacity
            ? BuildOverCapacityReason(capacity)
            : null;
    }

    private static DispatchCapacityDto BuildCapacityDto(DoctorCapacityUsage usage)
    {
        var dailyFull = usage.DailyLimit is int dailyLimit && usage.DailyUsed >= dailyLimit;
        var shiftFull = usage.ShiftLimit is int shiftLimit && usage.ShiftUsed >= shiftLimit;
        var dailyRemaining = usage.DailyLimit is int dailyCap
            ? Math.Max(0, dailyCap - usage.DailyUsed)
            : (int?)null;
        var shiftRemaining = usage.ShiftLimit is int shiftCap
            ? Math.Max(0, shiftCap - usage.ShiftUsed)
            : (int?)null;

        var nearDaily = !dailyFull &&
                        usage.DailyLimit is int dailyNearLimit &&
                        IsNearLimit(dailyNearLimit, usage.DailyUsed, dailyRemaining);
        var nearShift = !shiftFull &&
                        usage.ShiftLimit is int shiftNearLimit &&
                        IsNearLimit(shiftNearLimit, usage.ShiftUsed, shiftRemaining);

        return new DispatchCapacityDto(
            Date: usage.Date,
            ShiftCode: usage.ShiftCode,
            DailyUsed: usage.DailyUsed,
            DailyLimit: usage.DailyLimit,
            DailyRemaining: dailyRemaining,
            ShiftUsed: usage.ShiftUsed,
            ShiftLimit: usage.ShiftLimit,
            ShiftRemaining: shiftRemaining,
            IsDailyFull: dailyFull,
            IsShiftFull: shiftFull,
            IsOverCapacity: dailyFull || shiftFull,
            IsNearCapacity: !dailyFull && !shiftFull && (nearDaily || nearShift));
    }

    private static bool IsNearLimit(int limit, int used, int? remaining)
        => limit > 0 &&
           used > 0 &&
           remaining is int left &&
           left > 0 &&
           left * 100 <= limit * NearCapacityPercent;

    private static IReadOnlyList<string> BuildWarnings(DispatchCapacityDto capacity)
    {
        var warnings = new List<string>();
        var shiftLabel = ShiftLabel(capacity.ShiftCode);

        if (capacity.IsDailyFull && capacity.DailyLimit is int dailyLimit)
        {
            warnings.Add(
                $"[{DailyFullWarningCode}] Đã đặt {capacity.DailyUsed}/{dailyLimit} bệnh nhân trong ngày, không còn chỗ.");
        }
        else if (capacity.DailyLimit is int dailyNearLimit &&
                 IsNearLimit(dailyNearLimit, capacity.DailyUsed, capacity.DailyRemaining))
        {
            warnings.Add(
                $"Đã đặt {capacity.DailyUsed}/{dailyNearLimit} bệnh nhân trong ngày, chỉ còn {capacity.DailyRemaining} chỗ.");
        }

        if (capacity.IsShiftFull && capacity.ShiftLimit is int shiftLimit)
        {
            warnings.Add(
                $"[{ShiftFullWarningCode}] Đã đặt {capacity.ShiftUsed}/{shiftLimit} bệnh nhân {shiftLabel}, không còn chỗ.");
        }
        else if (capacity.ShiftLimit is int shiftNearLimit &&
                 IsNearLimit(shiftNearLimit, capacity.ShiftUsed, capacity.ShiftRemaining))
        {
            warnings.Add(
                $"Đã đặt {capacity.ShiftUsed}/{shiftNearLimit} bệnh nhân {shiftLabel}, chỉ còn {capacity.ShiftRemaining} chỗ.");
        }

        return warnings;
    }

    private static string BuildOverCapacityReason(DispatchCapacityDto capacity)
    {
        var shiftLabel = ShiftLabel(capacity.ShiftCode);

        if (capacity.IsShiftFull && capacity.ShiftLimit is int shiftLimit)
        {
            return $"Đã đặt {capacity.ShiftUsed}/{shiftLimit} bệnh nhân {shiftLabel}, không còn chỗ.";
        }

        if (capacity.IsDailyFull && capacity.DailyLimit is int dailyLimit)
        {
            return $"Đã đặt {capacity.DailyUsed}/{dailyLimit} bệnh nhân trong ngày, không còn chỗ.";
        }

        return $"Đã đặt {capacity.DailyUsed} bệnh nhân trong ngày, không còn công suất.";
    }

    private static string BuildAlternativeReason(DispatchCapacityDto capacity)
    {
        var shiftLabel = ShiftLabel(capacity.ShiftCode);

        if (capacity.ShiftLimit is int shiftLimit && capacity.ShiftRemaining is int shiftRemaining)
        {
            return $"Đã đặt {capacity.ShiftUsed}/{shiftLimit} bệnh nhân {shiftLabel}, còn {shiftRemaining} chỗ.";
        }

        if (capacity.DailyLimit is int dailyLimit && capacity.DailyRemaining is int dailyRemaining)
        {
            return $"Đã đặt {capacity.DailyUsed}/{dailyLimit} bệnh nhân trong ngày, còn {dailyRemaining} chỗ.";
        }

        return $"Chưa cấu hình giới hạn công suất; đã đặt {capacity.DailyUsed} bệnh nhân trong ngày.";
    }

    private static string ShiftLabel(string? shiftCode)
        => string.Equals(shiftCode, "MORNING", StringComparison.OrdinalIgnoreCase)
            ? "ca sáng"
            : "ca chiều";

    private static IOrderedEnumerable<DispatchDoctorDto> OrderByLoad(IEnumerable<DispatchDoctorDto> doctors)
        => doctors
            .OrderBy(doctor => doctor.Capacity.ShiftUsed)
            .ThenBy(doctor => doctor.Capacity.DailyUsed)
            .ThenBy(doctor => doctor.DoctorCode, StringComparer.OrdinalIgnoreCase)
            .ThenBy(doctor => doctor.DoctorId);

    private async Task<DispatchPriceDto?> ResolvePriceAsync(
        long serviceId,
        long doctorId,
        DateTime scheduledAt,
        CancellationToken ct)
    {
        var quote = await ExaminationPriceResolver.TryResolveCurrentAsync(
            _db,
            serviceId,
            doctorId,
            scheduledAt,
            ct);

        return quote is null
            ? null
            : new DispatchPriceDto(quote.Amount, quote.Source, quote.Version);
    }

    private static DispatchServiceSummaryDto BuildServiceSummary(Service service)
        => new(
            ServiceId: service.Id,
            ServiceCode: service.ServiceCode,
            ServiceName: service.Name,
            DepartmentId: service.DepartmentId ?? service.Department?.Id,
            DepartmentName: service.Department?.Name);

    private static DateTime ParseScheduledAt(string? value)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            throw new ValidationException("Vui lòng chọn thời điểm khám (scheduledAt).");
        }

        string[] formats =
        [
            "yyyy-MM-dd'T'HH:mm:ss",
            "yyyy-MM-dd'T'HH:mm",
            "yyyy-MM-dd HH:mm:ss",
            "yyyy-MM-dd HH:mm",
        ];

        if (!DateTime.TryParseExact(
                value.Trim(),
                formats,
                CultureInfo.InvariantCulture,
                DateTimeStyles.None,
                out var parsed))
        {
            throw new ValidationException(
                "Thời điểm khám không hợp lệ. Định dạng hợp lệ: yyyy-MM-ddTHH:mm:ss.");
        }

        return DateTime.SpecifyKind(parsed, DateTimeKind.Unspecified);
    }

    private static (int Page, int PageSize) ValidatePaging(int? requestedPage, int? requestedPageSize)
    {
        var page = requestedPage ?? DefaultPage;
        var pageSize = requestedPageSize ?? DefaultPageSize;

        if (page <= 0)
        {
            throw new ValidationException("Số trang phải lớn hơn 0.");
        }

        if (pageSize <= 0 || pageSize > MaxPageSize)
        {
            throw new ValidationException($"Kích thước trang phải nằm trong khoảng 1..{MaxPageSize}.");
        }

        return (page, pageSize);
    }

    private static long? ParseOptionalPositiveLong(string? value, string fieldName)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return null;
        }

        if (!long.TryParse(value.Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var parsed) ||
            parsed <= 0)
        {
            throw new ValidationException($"{fieldName} phải là số nguyên dương.");
        }

        return parsed;
    }

    private static string NormalizeCodeOrThrow(string value, string message)
    {
        var trimmed = value.Trim();
        if (trimmed.Length == 0 || trimmed.Length > 64)
        {
            throw new ValidationException(message);
        }

        return trimmed.ToUpperInvariant();
    }

    private sealed record DispatchActor(long HospitalId);
}
