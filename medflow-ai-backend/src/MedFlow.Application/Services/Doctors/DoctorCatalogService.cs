using System.Globalization;
using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Doctors;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Services.Appointments;
using MedFlow.Application.Services.Policies;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Doctors;

public sealed class DoctorCatalogService : IDoctorCatalogService
{
    public const string UnpricedDisplayLabel = "Chưa cập nhật";

    private static readonly IReadOnlyDictionary<string, string> SpecialtyCodeToFrontendSlug =
        new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
        {
            ["GI"] = "tieu-hoa",
            ["CARD"] = "tim-mach",
            ["PED"] = "nhi-khoa",
            ["ENT"] = "tai-mui-hong",
            ["ENDO"] = "noi-tiet",
            ["NEU"] = "noi-than-kinh",
            ["MSK"] = "co-xuong-khop",
        };

    private static readonly HashSet<string> ValidDegrees = new(StringComparer.OrdinalIgnoreCase)
    {
        "GS",
        "PGS",
        "TS",
        "ThS",
        "BSCKII",
        "BSCKI",
    };

    private static readonly IReadOnlyDictionary<DayOfWeek, string> VietnameseDayNames =
        new Dictionary<DayOfWeek, string>
        {
            [DayOfWeek.Monday] = "Thứ Hai",
            [DayOfWeek.Tuesday] = "Thứ Ba",
            [DayOfWeek.Wednesday] = "Thứ Tư",
            [DayOfWeek.Thursday] = "Thứ Năm",
            [DayOfWeek.Friday] = "Thứ Sáu",
            [DayOfWeek.Saturday] = "Thứ Bảy",
            [DayOfWeek.Sunday] = "Chủ Nhật",
        };

    private static readonly IReadOnlyDictionary<string, string> LegacySlugToDoctorCode =
        new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
        {
            ["doc-01"] = "DOC-001",
            ["doc-02"] = "DOC-002",
        };

    private readonly IApplicationDbContext _db;
    private readonly TimeProvider _timeProvider;
    private readonly IAppointmentPolicyService? _policyService;

    public DoctorCatalogService(
        IApplicationDbContext db,
        TimeProvider timeProvider,
        IAppointmentPolicyService? policyService = null)
    {
        _db = db;
        _timeProvider = timeProvider;
        _policyService = policyService;
    }

    public async Task<DoctorSearchResponseDto> SearchAsync(
        SearchDoctorsRequest request,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(request);

        var keyword = request.Keyword?.Trim();
        if (!string.IsNullOrEmpty(keyword) && keyword.Length > 100)
            throw new ValidationException("Từ khóa tìm kiếm không được vượt quá 100 ký tự.");

        if (request.Page < 1)
            throw new ValidationException("Số trang phải lớn hơn hoặc bằng 1.");

        if (request.PageSize < 1 || request.PageSize > 50)
            throw new ValidationException("Kích thước trang phải từ 1 đến 50.");

        if (request.HospitalId is <= 0)
            throw new ValidationException("Mã cơ sở y tế không hợp lệ.");

        var hospitalIdFilter = request.HospitalId;

        string? specialtyFilter = null;
        if (!string.IsNullOrWhiteSpace(request.Specialty) &&
            !string.Equals(request.Specialty.Trim(), "ALL", StringComparison.OrdinalIgnoreCase))
        {
            specialtyFilter = request.Specialty.Trim();
            if (specialtyFilter.Length > 50 ||
                !specialtyFilter.All(ch => char.IsLetterOrDigit(ch) || ch == '-' || ch == '_'))
            {
                throw new ValidationException("Chuyên khoa không hợp lệ.");
            }
        }

        string? degreeFilter = null;
        if (!string.IsNullOrWhiteSpace(request.Degree) &&
            !string.Equals(request.Degree.Trim(), "ALL", StringComparison.OrdinalIgnoreCase))
        {
            degreeFilter = request.Degree.Trim();
            if (!ValidDegrees.Contains(degreeFilter))
                throw new ValidationException("Học hàm/học vị không hợp lệ.");
        }

        var nowLocal = HospitalClock.GetNow(_timeProvider);
        var today = nowLocal.Date;
        var todayDate = DateOnly.FromDateTime(today);
        var weekEnd = today.AddDays(6 - (((int)today.DayOfWeek + 6) % 7));

        // Filter + paginate on a scalar projection first, then load bookable slots & catalog graph.
        var filterRows = await ActiveDoctors()
            .Where(d => !hospitalIdFilter.HasValue ||
                d.HospitalId == hospitalIdFilter.Value ||
                (d.HospitalId == null && d.Staff != null && d.Staff.HospitalId == hospitalIdFilter.Value))
            .Where(d => d.ServiceAuthorizations.Any(a =>
                a.IsActive == true &&
                a.Service != null &&
                a.Service.IsActive == true &&
                a.Service.ServiceType == "EXAMINATION" &&
                a.Service.AllowsOnlineBooking == true &&
                (!hospitalIdFilter.HasValue || a.Service.HospitalId == hospitalIdFilter.Value)))
            .OrderBy(d => d.Id)
            .Select(d => new DoctorFilterRow
            {
                Id = d.Id,
                DoctorCode = d.DoctorCode,
                StaffFullName = d.Staff != null ? d.Staff.FullName : null,
                ProfessionalTitle = d.ProfessionalTitle,
                SpecialtyCode = d.Specialty != null ? d.Specialty.SpecialtyCode : null,
                SpecialtyName = d.Specialty != null ? d.Specialty.Name : null,
                DepartmentName = d.Staff != null && d.Staff.Department != null
                    ? d.Staff.Department.Name
                    : null,
                QualificationsSummary = d.QualificationsSummary,
            })
            .ToListAsync(ct);

        IEnumerable<DoctorFilterView> filtered = filterRows.Select(row =>
        {
            var specialtyName = ResolveSpecialtyName(row.SpecialtyName);
            var specialtyCode = row.SpecialtyCode?.Trim() ?? string.Empty;
            var rawTitle = row.ProfessionalTitle?.Trim() ?? "BS";
            return new DoctorFilterView(
                Id: row.Id,
                DoctorCode: row.DoctorCode,
                Name: FormatDisplayName(row.StaffFullName, rawTitle),
                Title: NormalizeAcademicTitle(rawTitle),
                RoleTag: ResolveRoleTag(row.QualificationsSummary),
                Specialty: ResolveDepartmentName(row.DepartmentName, specialtyName),
                SpecialtyId: ResolveSpecialtySlug(specialtyCode),
                SpecialtyCode: specialtyCode,
                SpecialtyName: specialtyName);
        });

        if (!string.IsNullOrEmpty(keyword))
        {
            filtered = filtered.Where(item =>
                item.Name.Contains(keyword, StringComparison.OrdinalIgnoreCase) ||
                item.Specialty.Contains(keyword, StringComparison.OrdinalIgnoreCase) ||
                item.SpecialtyName.Contains(keyword, StringComparison.OrdinalIgnoreCase) ||
                item.RoleTag.Contains(keyword, StringComparison.OrdinalIgnoreCase) ||
                item.Title.Contains(keyword, StringComparison.OrdinalIgnoreCase) ||
                item.DoctorCode.Contains(keyword, StringComparison.OrdinalIgnoreCase));
        }

        if (specialtyFilter is not null)
        {
            filtered = filtered.Where(item =>
                string.Equals(item.SpecialtyId, specialtyFilter, StringComparison.OrdinalIgnoreCase) ||
                string.Equals(item.SpecialtyCode, specialtyFilter, StringComparison.OrdinalIgnoreCase));
        }

        if (degreeFilter is not null)
        {
            filtered = filtered.Where(item =>
                string.Equals(item.Title, degreeFilter, StringComparison.OrdinalIgnoreCase));
        }

        var filteredList = filtered.ToList();
        Dictionary<long, List<BookableCatalogSlot>>? preloadedBookableSlots = null;

        if (request.HasScheduleToday || request.HasScheduleThisWeek)
        {
            preloadedBookableSlots = await LoadBookableSlotsByDoctorAsync(
                filteredList.Select(x => x.Id).ToArray(),
                nowLocal,
                todayDate,
                ct);

            filteredList = filteredList
                .Where(item =>
                {
                    var doctorSlots = preloadedBookableSlots.GetValueOrDefault(item.Id);
                    if (doctorSlots is null || doctorSlots.Count == 0)
                        return false;

                    if (request.HasScheduleToday &&
                        !doctorSlots.Any(s => s.StartsAt.Date == today))
                        return false;

                    if (request.HasScheduleThisWeek &&
                        !doctorSlots.Any(s => s.StartsAt.Date >= today && s.StartsAt.Date <= weekEnd))
                        return false;

                    return true;
                })
                .ToList();
        }

        var total = filteredList.Count;
        var totalPages = total == 0 ? 1 : (int)Math.Ceiling((double)total / request.PageSize);
        var pageIds = filteredList
            .Skip((request.Page - 1) * request.PageSize)
            .Take(request.PageSize)
            .Select(item => item.Id)
            .ToList();

        var pagedItems = new List<DoctorSearchItemDto>(pageIds.Count);
        if (pageIds.Count > 0)
        {
            var doctors = await LoadCatalogGraphAsync(pageIds, ct);
            var doctorsById = doctors.ToDictionary(d => d.Id);
            var bookableSlotsByDoctor = preloadedBookableSlots
                ?? await LoadBookableSlotsByDoctorAsync(pageIds, nowLocal, todayDate, ct);

            foreach (var id in pageIds)
            {
                if (!doctorsById.TryGetValue(id, out var doctor))
                    continue;

                var bookableSlots = bookableSlotsByDoctor.GetValueOrDefault(id) ?? [];

                pagedItems.Add(MapToSearchItem(
                    doctor,
                    BuildProfileCore(doctor, nowLocal),
                    bookableSlots,
                    today,
                    weekEnd));
            }
        }

        return new DoctorSearchResponseDto(
            Items: pagedItems,
            Total: total,
            Page: request.Page,
            PageSize: request.PageSize,
            TotalPages: totalPages);
    }

    public async Task<DoctorDetailDto> GetByIdOrCodeAsync(
        string idOrCode,
        CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(idOrCode))
            throw new ValidationException("Mã bác sĩ không được để trống.");

        var normalized = idOrCode.Trim();
        if (normalized.Length > 64)
            throw new ValidationException("Mã bác sĩ không được vượt quá 64 ký tự.");

        if (!normalized.All(ch => char.IsLetterOrDigit(ch) || ch == '-' || ch == '_'))
            throw new ValidationException("Mã bác sĩ chứa ký tự không hợp lệ.");

        var resolvedCode = LegacySlugToDoctorCode.TryGetValue(normalized, out var mappedCode)
            ? mappedCode
            : normalized;

        var isNumericId = long.TryParse(resolvedCode, NumberStyles.Integer, CultureInfo.InvariantCulture, out var numericId);
        var upperCode = resolvedCode.ToUpperInvariant();

        var doctorId = await ActiveDoctors()
            .Where(d =>
                (isNumericId && d.Id == numericId) ||
                d.DoctorCode.ToUpper() == upperCode ||
                (d.Staff != null && d.Staff.StaffCode.ToUpper() == upperCode))
            .Select(d => (long?)d.Id)
            .FirstOrDefaultAsync(ct);

        if (!doctorId.HasValue)
            throw new NotFoundException("Doctor", normalized);

        var doctor = (await LoadCatalogGraphAsync([doctorId.Value], ct)).FirstOrDefault();

        if (doctor is null)
            throw new NotFoundException("Doctor", normalized);

        var nowLocal = HospitalClock.GetNow(_timeProvider);
        return MapToDetailDto(doctor, nowLocal);
    }

    private IQueryable<Doctor> ActiveDoctors()
        => _db.Doctors
            .AsNoTracking()
            .Where(d =>
                d.IsActive == true &&
                d.Staff != null &&
                d.Staff.Status == "ACTIVE");

    /// <summary>
    /// Loads the catalog graph with one query per collection instead of a single Include graph.
    /// A single query joined slots × authorizations × service prices × rooms at once, so
    /// PostgreSQL expanded the cartesian product before returning a page of doctors.
    /// </summary>
    private async Task<List<Doctor>> LoadCatalogGraphAsync(
        IReadOnlyCollection<long> doctorIds,
        CancellationToken ct)
    {
        if (doctorIds.Count == 0)
            return [];

        var ids = doctorIds.Distinct().ToArray();

        var doctors = await ActiveDoctors()
            .Where(d => ids.Contains(d.Id))
            .OrderBy(d => d.Id)
            .ToListAsync(ct);

        if (doctors.Count == 0)
            return doctors;

        var staffIds = doctors
            .Where(d => d.StaffId.HasValue)
            .Select(d => d.StaffId!.Value)
            .Distinct()
            .ToArray();
        var staff = await _db.Staff
            .AsNoTracking()
            .Where(s => staffIds.Contains(s.Id))
            .Include(s => s.Department)
                .ThenInclude(dept => dept!.HospitalRooms)
            .ToListAsync(ct);
        var staffById = staff.ToDictionary(s => s.Id);

        var specialtyIds = doctors
            .Where(d => d.SpecialtyId.HasValue)
            .Select(d => d.SpecialtyId!.Value)
            .Distinct()
            .ToArray();
        var specialties = await _db.Specialties
            .AsNoTracking()
            .Where(s => specialtyIds.Contains(s.Id))
            .ToListAsync(ct);
        var specialtiesById = specialties.ToDictionary(s => s.Id);

        var authorizations = await _db.DoctorServiceAuthorizations
            .AsNoTracking()
            .Where(a => ids.Contains(a.DoctorId))
            .Include(a => a.Service)
                .ThenInclude(svc => svc!.ServicePrices)
            .ToListAsync(ct);
        var authorizationsByDoctor = authorizations.ToLookup(a => a.DoctorId);

        var doctorPrices = await _db.Doctors
            .AsNoTracking()
            .Where(d => ids.Contains(d.Id))
            .SelectMany(d => d.ServicePrices)
            .ToListAsync(ct);
        var doctorPricesByDoctor = doctorPrices.ToLookup(p => p.DoctorId);

        var slots = await _db.ExaminationSlots
            .AsNoTracking()
            .Where(s => s.DoctorId.HasValue && ids.Contains(s.DoctorId.Value))
            .Include(s => s.Room)
            .ToListAsync(ct);
        var slotsByDoctor = slots.ToLookup(s => s.DoctorId!.Value);

        foreach (var doctor in doctors)
        {
            if (doctor.StaffId.HasValue)
                doctor.Staff = staffById.GetValueOrDefault(doctor.StaffId.Value);
            if (doctor.SpecialtyId.HasValue)
                doctor.Specialty = specialtiesById.GetValueOrDefault(doctor.SpecialtyId.Value);

            doctor.ServiceAuthorizations = authorizationsByDoctor[doctor.Id].ToList();
            doctor.ServicePrices = doctorPricesByDoctor[doctor.Id].ToList();
            doctor.ExaminationSlots = slotsByDoctor[doctor.Id].ToList();
        }

        return doctors;
    }

    private sealed class DoctorFilterRow
    {
        public long Id { get; init; }
        public string DoctorCode { get; init; } = string.Empty;
        public string? StaffFullName { get; init; }
        public string? ProfessionalTitle { get; init; }
        public string? SpecialtyCode { get; init; }
        public string? SpecialtyName { get; init; }
        public string? DepartmentName { get; init; }
        public string? QualificationsSummary { get; init; }
    }

    private readonly record struct DoctorFilterView(
        long Id,
        string DoctorCode,
        string Name,
        string Title,
        string RoleTag,
        string Specialty,
        string SpecialtyId,
        string SpecialtyCode,
        string SpecialtyName);

    private readonly record struct BookableCatalogSlot(
        long Id,
        DateTime StartsAt,
        DateTime EndsAt,
        int Remaining);

    private async Task<Dictionary<long, List<BookableCatalogSlot>>> LoadBookableSlotsByDoctorAsync(
        IReadOnlyCollection<long> doctorIds,
        DateTime nowLocal,
        DateOnly todayDate,
        CancellationToken ct)
    {
        if (doctorIds.Count == 0)
            return [];

        var distinctDoctorIds = doctorIds.Distinct().ToArray();

        var candidateSlots = await AppointmentBookingService.IncludeResourceGraph(_db.ExaminationSlots.AsNoTracking())
            .Where(s =>
                s.DoctorId.HasValue &&
                distinctDoctorIds.Contains(s.DoctorId.Value) &&
                (s.Status.ToUpper() == "OPEN" || s.Status.ToUpper() == "FULL") &&
                s.StartsAt != null &&
                s.EndsAt != null &&
                s.StartsAt > nowLocal)
            .OrderBy(s => s.StartsAt)
            .ThenBy(s => s.Id)
            .ToListAsync(ct);

        if (candidateSlots.Count == 0)
            return [];

        var hospitalIds = candidateSlots
            .Select(ResolveSlotHospitalId)
            .Distinct()
            .ToArray();
        var policiesByHospital = await LoadPoliciesByHospitalAsync(hospitalIds, ct);

        var windowFilteredSlots = candidateSlots
            .Where(s =>
            {
                var hospitalId = ResolveSlotHospitalId(s);
                var policy = policiesByHospital[hospitalId];
                var minStartTime = nowLocal.AddHours(policy.BookingLeadHours);
                var maxDate = todayDate.AddDays(Math.Clamp(policy.BookingWindowDays, 1, 365));
                var startsAt = s.StartsAt!.Value;
                return startsAt >= minStartTime && DateOnly.FromDateTime(startsAt) <= maxDate;
            })
            .ToList();

        if (windowFilteredSlots.Count == 0)
            return [];

        var activeSlots = await AppointmentBookingService.FilterSlotsByActiveResourcesAsync(
            _db,
            windowFilteredSlots,
            requireDoctorAuthorization: true,
            ct);

        if (activeSlots.Count == 0)
            return [];

        var slotIds = activeSlots.Select(s => s.Id).ToArray();
        var bookedCounts = await LoadSlotBookedCountsAsync(slotIds, ct);

        return activeSlots
            .Select(s => new
            {
                DoctorId = s.DoctorId!.Value,
                Slot = new BookableCatalogSlot(
                    s.Id,
                    s.StartsAt!.Value,
                    s.EndsAt!.Value,
                    Math.Max(0, (s.Capacity ?? 0) - bookedCounts.GetValueOrDefault(s.Id, 0))),
            })
            .Where(x => x.Slot.Remaining > 0)
            .GroupBy(x => x.DoctorId)
            .ToDictionary(
                g => g.Key,
                g => g.Select(x => x.Slot).OrderBy(s => s.StartsAt).ThenBy(s => s.Id).ToList());
    }

    private readonly record struct BookingWindowPolicy(
        int BookingWindowDays,
        int BookingLeadHours);

    private static long ResolveSlotHospitalId(ExaminationSlot slot)
        => slot.Doctor?.HospitalId ?? slot.Service?.HospitalId ?? slot.Room?.HospitalId ?? 0;

    private async Task<Dictionary<long, BookingWindowPolicy>> LoadPoliciesByHospitalAsync(
        IReadOnlyCollection<long> hospitalIds,
        CancellationToken ct)
    {
        var result = new Dictionary<long, BookingWindowPolicy>(hospitalIds.Count);
        var defaultPolicy = new BookingWindowPolicy(
            AppointmentPolicyKeys.DefaultBookingWindowDays,
            AppointmentPolicyKeys.DefaultBookingLeadHours);

        foreach (var hospitalId in hospitalIds)
        {
            if (hospitalId <= 0)
            {
                result[hospitalId] = defaultPolicy;
                continue;
            }

            if (_policyService is not null)
            {
                var dto = await _policyService.GetEffectiveAsync(hospitalId, ct);
                result[hospitalId] = new BookingWindowPolicy(dto.BookingWindowDays, dto.BookingLeadHours);
                continue;
            }

            try
            {
                var fallbackService = new AppointmentPolicyService(
                    _db,
                    new MedFlow.Application.Services.Auth.AuditLogger(_db),
                    _timeProvider);
                var dto = await fallbackService.GetEffectiveAsync(hospitalId, ct);
                result[hospitalId] = new BookingWindowPolicy(dto.BookingWindowDays, dto.BookingLeadHours);
            }
            catch (NotSupportedException)
            {
                result[hospitalId] = defaultPolicy;
            }
        }

        return result;
    }

    private async Task<Dictionary<long, int>> LoadSlotBookedCountsAsync(
        IReadOnlyCollection<long> slotIds,
        CancellationToken ct)
    {
        if (slotIds.Count == 0)
            return [];

        try
        {
            return await _db.Appointments
                .AsNoTracking()
                .Where(a =>
                    a.SlotId != null &&
                    slotIds.Contains((long)a.SlotId) &&
                    (a.Status == null ||
                     (a.Status.ToUpper() != AppointmentBookingRules.CancelledStatus &&
                      a.Status.ToUpper() != AppointmentBookingRules.NoShowStatus)))
                .GroupBy(a => a.SlotId!.Value)
                .Select(g => new { SlotId = g.Key, Count = g.Count() })
                .ToDictionaryAsync(x => x.SlotId, x => x.Count, ct);
        }
        catch (NotSupportedException)
        {
            // Minimal test DbContexts that ignore Appointments treat capacity as unbooked.
            return [];
        }
    }

    private readonly record struct DoctorProfileCore(
        string SpecialtyCode,
        string SpecialtyName,
        string DepartmentName,
        string Title,
        string DisplayName,
        string QualificationsSummary,
        string Room,
        decimal? Price,
        string? PriceSource,
        string PriceFormatted,
        int YearsOfExperience,
        string AvatarUrl);

    private static DoctorProfileCore BuildProfileCore(Doctor doctor, DateTime nowLocal)
    {
        var specialtyCode = doctor.Specialty?.SpecialtyCode?.Trim() ?? string.Empty;
        var specialtyName = ResolveSpecialtyName(doctor.Specialty?.Name);

        var departmentName = ResolveDepartmentName(doctor.Staff?.Department?.Name, specialtyName);

        var rawTitle = doctor.ProfessionalTitle?.Trim() ?? "BS";
        var normalizedTitle = NormalizeAcademicTitle(rawTitle);
        var displayName = FormatDisplayName(doctor.Staff?.FullName, rawTitle);

        var qualificationsSummary = ResolveRoleTag(doctor.QualificationsSummary);

        var room = ResolveDoctorRoom(doctor);
        var price = ResolveConsultationPrice(doctor, nowLocal, out var priceSource);
        var priceFormatted = FormatConsultationPrice(price);
        var yearsOfExperience = Math.Max(0, (int)(doctor.YearsOfExperience ?? 0));
        var avatarUrl = !string.IsNullOrWhiteSpace(doctor.ProfileImageUrl)
            ? doctor.ProfileImageUrl!.Trim()
            : ResolveDefaultAvatarUrl(doctor.Id, specialtyCode);

        return new DoctorProfileCore(
            SpecialtyCode: specialtyCode,
            SpecialtyName: specialtyName,
            DepartmentName: departmentName,
            Title: normalizedTitle,
            DisplayName: displayName,
            QualificationsSummary: qualificationsSummary,
            Room: room,
            Price: price,
            PriceSource: priceSource,
            PriceFormatted: priceFormatted,
            YearsOfExperience: yearsOfExperience,
            AvatarUrl: avatarUrl);
    }

    private static DoctorSearchItemDto MapToSearchItem(
        Doctor doctor,
        DoctorProfileCore core,
        IReadOnlyList<BookableCatalogSlot> bookableSlots,
        DateTime today,
        DateTime weekEnd)
    {
        var specialtyId = ResolveSpecialtySlug(core.SpecialtyCode);

        var first = bookableSlots.FirstOrDefault();
        var hasSlots = bookableSlots.Count > 0;
        var hasScheduleToday = bookableSlots.Any(s => s.StartsAt.Date == today);
        var hasScheduleThisWeek = bookableSlots.Any(s =>
            s.StartsAt.Date >= today && s.StartsAt.Date <= weekEnd);
        string nearestSchedule;
        if (!hasSlots)
        {
            nearestSchedule = "Chưa có lịch trống";
        }
        else
        {
            var start = first.StartsAt;
            var end = first.EndsAt;
            var window = $"{start.ToString("HH:mm", CultureInfo.InvariantCulture)} - {end.ToString("HH:mm", CultureInfo.InvariantCulture)}";
            var slotDate = start.Date;

            if (slotDate == today)
                nearestSchedule = $"Hôm nay: {window}";
            else if (slotDate == today.AddDays(1))
                nearestSchedule = $"Ngày mai: {window}";
            else if (slotDate <= weekEnd)
                nearestSchedule = $"{VietnameseDayNames[slotDate.DayOfWeek]}: {window}";
            else
                nearestSchedule = $"{start.ToString("dd/MM/yyyy", CultureInfo.InvariantCulture)}: {window}";
        }

        string scheduleStatus;
        string scheduleStatusText;
        if (!hasSlots)
        {
            scheduleStatus = "ADVANCE_24H";
            scheduleStatusText = "Chưa mở lịch khám";
        }
        else if (first.StartsAt.Date == today)
        {
            scheduleStatus = "AVAILABLE";
            scheduleStatusText = "Đang nhận lịch";
        }
        else if (first.StartsAt.DayOfWeek is DayOfWeek.Saturday or DayOfWeek.Sunday)
        {
            scheduleStatus = "WEEKEND";
            scheduleStatusText = "Lịch khám cuối tuần";
        }
        else
        {
            var totalRemaining = bookableSlots.Sum(s => s.Remaining);
            if (totalRemaining is >= 1 and <= 2)
            {
                scheduleStatus = "ALMOST_FULL";
                scheduleStatusText = "Sắp kín chỗ";
            }
            else if (totalRemaining is >= 3 and <= 5)
            {
                scheduleStatus = "FEW_SLOTS";
                scheduleStatusText = $"Còn {totalRemaining} lượt";
            }
            else
            {
                scheduleStatus = "AVAILABLE";
                scheduleStatusText = "Đang nhận lịch";
            }
        }

        return new DoctorSearchItemDto(
            Id: doctor.Id.ToString(CultureInfo.InvariantCulture),
            Name: core.DisplayName,
            Title: core.Title,
            RoleTag: core.QualificationsSummary,
            Specialty: core.DepartmentName,
            SpecialtyId: specialtyId,
            YearsOfExperience: core.YearsOfExperience,
            Room: core.Room,
            NearestSchedule: nearestSchedule,
            ScheduleStatus: scheduleStatus,
            ScheduleStatusText: scheduleStatusText,
            Price: core.Price,
            AvatarUrl: core.AvatarUrl,
            HasScheduleToday: hasScheduleToday,
            HasScheduleThisWeek: hasScheduleThisWeek,
            PriceFormatted: core.PriceFormatted);
    }

    private static string ResolveSpecialtyName(string? specialtyName)
        => !string.IsNullOrWhiteSpace(specialtyName)
            ? specialtyName.Trim()
            : "Nội tổng quát";

    private static string ResolveDepartmentName(string? departmentName, string specialtyName)
        => !string.IsNullOrWhiteSpace(departmentName)
            ? departmentName.Trim()
            : $"Khoa {specialtyName}";

    private static string ResolveRoleTag(string? qualificationsSummary)
        => !string.IsNullOrWhiteSpace(qualificationsSummary)
            ? qualificationsSummary.Trim()
            : "Bác sĩ chuyên khoa";

    private static string ResolveSpecialtySlug(string specialtyCode)
    {
        if (string.IsNullOrWhiteSpace(specialtyCode))
            return string.Empty;

        return SpecialtyCodeToFrontendSlug.TryGetValue(specialtyCode, out var slug)
            ? slug
            : specialtyCode.ToLowerInvariant();
    }

    private static DoctorDetailDto MapToDetailDto(Doctor doctor, DateTime now)
    {
        var core = BuildProfileCore(doctor, now);
        var roleTitle = $"{core.QualificationsSummary} - {core.DepartmentName}";

        var hasOpenSlotOrOnlineService =
            (doctor.ExaminationSlots?.Any(s =>
                string.Equals(s.Status, "OPEN", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(s.Status, "FULL", StringComparison.OrdinalIgnoreCase)) ?? false) ||
            (doctor.ServiceAuthorizations?.Any(a =>
                a.IsActive == true &&
                a.Service != null &&
                a.Service.IsActive == true &&
                string.Equals(a.Service.ServiceType, "EXAMINATION", StringComparison.OrdinalIgnoreCase)) ?? false);

        var statusText = hasOpenSlotOrOnlineService
            ? "Đang tiếp nhận lịch khám ngoại trú"
            : "Lịch khám theo phân công chuyên khoa";

        var education = BuildEducationItems(doctor, core.YearsOfExperience);

        var biography = BuildBiography(
            doctor.ProfessionalBio,
            core.YearsOfExperience,
            core.SpecialtyCode,
            core.SpecialtyName,
            core.DepartmentName);

        var hashtags = BuildHashtags(core.SpecialtyCode, core.SpecialtyName);
        var weeklySchedule = BuildWeeklySchedule(doctor, now.Date);

        return new DoctorDetailDto(
            Id: doctor.Id.ToString(CultureInfo.InvariantCulture),
            DoctorCode: doctor.DoctorCode,
            StaffCode: doctor.Staff?.StaffCode ?? string.Empty,
            Name: core.DisplayName,
            Title: core.Title,
            RoleTitle: roleTitle,
            Specialty: core.DepartmentName,
            SpecialtyCode: core.SpecialtyCode,
            DepartmentName: core.DepartmentName,
            Room: core.Room,
            StatusText: statusText,
            Price: core.Price,
            AvatarUrl: core.AvatarUrl,
            YearsOfExperience: core.YearsOfExperience,
            LicenseNumber: doctor.LicenseNumber,
            Education: education,
            Biography: biography,
            Hashtags: hashtags,
            WeeklySchedule: weeklySchedule,
            PriceFormatted: core.PriceFormatted,
            PriceSource: core.PriceSource);
    }

    private static string NormalizeAcademicTitle(string rawTitle)
    {
        var upper = rawTitle.Replace(" ", string.Empty).ToUpperInvariant();
        return upper switch
        {
            "BS.CKI" or "BSCKI" => "BSCKI",
            "BS.CKII" or "BSCKII" => "BSCKII",
            "THS.BS" or "THS" => "ThS",
            "TS.BS" or "TS" => "TS",
            "PGS.TS.BS" or "PGS.TS" or "PGS" => "PGS",
            "GS.TS.BS" or "GS.TS" or "GS" => "GS",
            _ => rawTitle,
        };
    }

    internal static string FormatDisplayName(string? fullName, string professionalTitle)
    {
        var cleanName = string.IsNullOrWhiteSpace(fullName) ? "Bác sĩ Chuyên khoa" : fullName.Trim();
        if (string.IsNullOrWhiteSpace(professionalTitle))
            return cleanName;

        if (cleanName.StartsWith(professionalTitle, StringComparison.OrdinalIgnoreCase))
            return cleanName;

        if (cleanName.StartsWith("BS ", StringComparison.OrdinalIgnoreCase))
            return $"{professionalTitle} {cleanName[3..].TrimStart()}";

        return $"{professionalTitle} {cleanName}";
    }

    private static string ResolveDoctorRoom(Doctor doctor)
    {
        var slotRoom = doctor.ExaminationSlots?
            .Where(s =>
                s.Room is not null &&
                string.Equals(s.Room.Status, "ACTIVE", StringComparison.OrdinalIgnoreCase))
            .OrderBy(s => string.Equals(s.Status, "OPEN", StringComparison.OrdinalIgnoreCase) ||
                              string.Equals(s.Status, "FULL", StringComparison.OrdinalIgnoreCase) ? 0 : 1)
            .ThenByDescending(s => s.StartsAt)
            .ThenBy(s => s.Id)
            .Select(s => s.Room!)
            .FirstOrDefault();

        if (slotRoom is not null)
            return FormatHospitalRoom(slotRoom);

        var deptRoom = doctor.Staff?.Department?.HospitalRooms?
            .Where(r =>
                string.Equals(r.RoomType, "EXAMINATION", StringComparison.OrdinalIgnoreCase) &&
                string.Equals(r.Status, "ACTIVE", StringComparison.OrdinalIgnoreCase))
            .OrderBy(r => r.Id)
            .FirstOrDefault();

        if (deptRoom is not null)
            return FormatHospitalRoom(deptRoom);

        return UnpricedDisplayLabel;
    }

    internal static string FormatHospitalRoom(HospitalRoom room)
    {
        var roomLabel = ExtractRoomLabel(room);
        var baseName = !string.IsNullOrWhiteSpace(roomLabel)
            ? $"Phòng {roomLabel}"
            : (!string.IsNullOrWhiteSpace(room.Name) ? room.Name.Trim() : UnpricedDisplayLabel);

        if (string.IsNullOrWhiteSpace(room.Location))
            return baseName;

        return $"{baseName} - {room.Location.Trim()}";
    }

    internal static string ExtractRoomLabel(HospitalRoom room)
    {
        if (!string.IsNullOrWhiteSpace(room.Name))
        {
            var parts = room.Name.Trim().Split(' ', StringSplitOptions.RemoveEmptyEntries);
            var lastToken = parts[^1];
            if (lastToken.All(char.IsDigit))
                return lastToken;
        }

        return room.RoomCode?.Trim() ?? string.Empty;
    }

    private static decimal? ResolveConsultationPrice(Doctor doctor, DateTime now, out string? priceSource)
    {
        priceSource = null;
        var authorizedExamServices = doctor.ServiceAuthorizations?
            .Where(a =>
                a.IsActive == true &&
                a.Service is not null &&
                a.Service.IsActive == true &&
                string.Equals(a.Service.ServiceType, "EXAMINATION", StringComparison.OrdinalIgnoreCase))
            .Select(a => a.Service!)
            .OrderBy(s => s.ServiceCode.EndsWith("-01", StringComparison.OrdinalIgnoreCase) ? 0 : 1)
            .ThenBy(s => s.Id)
            .ToList();

        if (authorizedExamServices is null || authorizedExamServices.Count == 0)
            return null;

        foreach (var service in authorizedExamServices)
        {
            // Doctor+service price wins; otherwise the service default.
            var doctorPrice = doctor.ServicePrices?
                .Where(p =>
                    p.ServiceId == service.Id &&
                    p.PriceAmount > 0m &&
                    p.EffectiveFrom <= now &&
                    (!p.EffectiveTo.HasValue || p.EffectiveTo.Value > now))
                .OrderByDescending(p => p.EffectiveFrom)
                .ThenByDescending(p => p.Id)
                .FirstOrDefault();

            if (doctorPrice is not null)
            {
                priceSource = Domain.Constants.ExaminationPriceSources.DoctorService;
                return doctorPrice.PriceAmount;
            }

            var activePrice = service.ServicePrices?
                .Where(p =>
                    p.PriceAmount.HasValue &&
                    p.PriceAmount.Value >= 0m &&
                    (!p.EffectiveFrom.HasValue || p.EffectiveFrom.Value <= now) &&
                    (!p.EffectiveTo.HasValue || p.EffectiveTo.Value >= now))
                .OrderByDescending(p => p.EffectiveFrom ?? DateTime.MinValue)
                .ThenByDescending(p => p.Id)
                .FirstOrDefault();

            if (activePrice?.PriceAmount is >= 0m)
            {
                priceSource = Domain.Constants.ExaminationPriceSources.ServiceDefault;
                return activePrice.PriceAmount.Value;
            }
        }

        return null;
    }

    private static string FormatConsultationPrice(decimal? price)
    {
        if (!price.HasValue)
            return UnpricedDisplayLabel;

        var rounded = Math.Round(price.Value, 0, MidpointRounding.AwayFromZero);
        return $"{rounded.ToString("#,##0", CultureInfo.InvariantCulture).Replace(',', '.')} VNĐ";
    }

    private static string ResolveDefaultAvatarUrl(long doctorId, string specialtyCode)
    {
        if (string.Equals(specialtyCode, "CARD", StringComparison.OrdinalIgnoreCase) || doctorId % 2 == 0)
            return "/assets/admin-doctors/list-02.png";

        return "/assets/admin-doctors/list-01.png";
    }

    private static IReadOnlyList<DoctorEducationItemDto> BuildEducationItems(
        Doctor doctor,
        int yearsOfExperience)
    {
        var items = new List<DoctorEducationItemDto>(2);

        var rawQualification = !string.IsNullOrWhiteSpace(doctor.QualificationsSummary)
            ? doctor.QualificationsSummary.Trim()
            : (!string.IsNullOrWhiteSpace(doctor.ProfessionalTitle)
                ? doctor.ProfessionalTitle.Trim()
                : null);

        if (!string.IsNullOrWhiteSpace(rawQualification))
        {
            var experienceBadge = yearsOfExperience > 0
                ? $"{yearsOfExperience} năm kinh nghiệm"
                : null;

            items.Add(new DoctorEducationItemDto(
                Id: $"edu-{doctor.Id}-{items.Count + 1}",
                Title: rawQualification,
                Institution: string.Empty,
                Badge: experienceBadge,
                Type: "specialist"));
        }

        if (!string.IsNullOrWhiteSpace(doctor.LicenseNumber))
        {
            items.Add(new DoctorEducationItemDto(
                Id: $"edu-{doctor.Id}-{items.Count + 1}",
                Title: "Chứng chỉ hành nghề khám bệnh, chữa bệnh",
                Institution: string.Empty,
                Badge: $"CCHN: {doctor.LicenseNumber.Trim()}",
                Type: "certificate"));
        }

        return items;
    }

    private static string BuildBiography(
        string? professionalBio,
        int yearsOfExperience,
        string specialtyCode,
        string specialtyName,
        string departmentName)
    {
        var baseBio = !string.IsNullOrWhiteSpace(professionalBio)
            ? professionalBio.Trim()
            : $"Bác sĩ chuyên khoa công tác tại {departmentName}.";

        var experiencePrefix = yearsOfExperience > 0
            ? $"Hơn {yearsOfExperience} năm kinh nghiệm lâm sàng chuyên sâu trong lĩnh vực {specialtyName}. "
            : string.Empty;

        if (string.Equals(specialtyCode, "GI", StringComparison.OrdinalIgnoreCase))
        {
            return $"{experiencePrefix}{baseBio} Chuyên thăm khám, tư vấn và điều trị các bệnh lý đường tiêu hóa: trào ngược dạ dày thực quản (GERD), viêm loét dạ dày - tá tràng, nhiễm H. pylori và bệnh lý gan mật.";
        }

        if (string.Equals(specialtyCode, "CARD", StringComparison.OrdinalIgnoreCase))
        {
            return $"{experiencePrefix}{baseBio} Chuyên thăm khám, tầm soát và điều trị các bệnh lý tim mạch: tăng huyết áp, thiếu máu cơ tim, rối loạn nhịp tim và tư vấn dự phòng tim mạch.";
        }

        return $"{experiencePrefix}{baseBio}";
    }

    private static IReadOnlyList<string> BuildHashtags(string specialtyCode, string specialtyName)
    {
        if (string.Equals(specialtyCode, "GI", StringComparison.OrdinalIgnoreCase))
        {
            return ["#NoiSoiTieuHoa", "#Gerd", "#DaDayTaTrang", "#GanMat", "#KhamNgoaiTru"];
        }

        if (string.Equals(specialtyCode, "CARD", StringComparison.OrdinalIgnoreCase))
        {
            return ["#TimMach", "#TangHuyetAp", "#DienTamDoECG", "#TamSoatTimMach", "#KhamNgoaiTru"];
        }

        var normalizedTag = "#" + specialtyName.Replace(" ", string.Empty);
        return [normalizedTag, "#KhamNgoaiTru", "#BacSiChuyenKhoa", "#MedFlowAI"];
    }

    private static IReadOnlyList<DoctorWeeklyScheduleDayDto> BuildWeeklySchedule(
        Doctor doctor,
        DateTime todayStart)
    {
        var upcomingOpenSlots = (doctor.ExaminationSlots ?? [])
            .Where(s =>
                (string.Equals(s.Status, "OPEN", StringComparison.OrdinalIgnoreCase) ||
                 string.Equals(s.Status, "FULL", StringComparison.OrdinalIgnoreCase)) &&
                s.StartsAt.HasValue &&
                s.EndsAt.HasValue &&
                s.StartsAt.Value >= todayStart)
            .OrderBy(s => s.StartsAt!.Value)
            .ThenBy(s => s.Id)
            .ToList();

        if (upcomingOpenSlots.Count == 0)
        {
            return [];
        }

        var nextSevenDaysEnd = todayStart.AddDays(7);
        var windowSlots = upcomingOpenSlots
            .Where(s => s.StartsAt!.Value < nextSevenDaysEnd)
            .ToList();

        if (windowSlots.Count == 0)
        {
            var firstDate = upcomingOpenSlots[0].StartsAt!.Value.Date;
            var fallbackWindowEnd = firstDate.AddDays(7);
            windowSlots = upcomingOpenSlots
                .Where(s => s.StartsAt!.Value >= firstDate && s.StartsAt.Value < fallbackWindowEnd)
                .ToList();
        }

        var earliestActiveDate = windowSlots[0].StartsAt!.Value.Date;

        return windowSlots
            .GroupBy(s => s.StartsAt!.Value.Date)
            .OrderBy(g => ((int)g.Key.DayOfWeek + 6) % 7)
            .Select(group =>
            {
                var morningSlots = group
                    .Where(s => TimeOnly.FromDateTime(s.StartsAt!.Value) < HospitalShiftRules.AfternoonGroupingCutoff)
                    .ToList();

                var afternoonSlots = group
                    .Where(s => TimeOnly.FromDateTime(s.StartsAt!.Value) >= HospitalShiftRules.AfternoonGroupingCutoff)
                    .ToList();

                var morningTime = morningSlots.Count > 0
                    ? $"{morningSlots.Min(s => s.StartsAt!.Value).ToString("HH:mm", CultureInfo.InvariantCulture)} - {morningSlots.Max(s => s.EndsAt!.Value).ToString("HH:mm", CultureInfo.InvariantCulture)}"
                    : null;

                var afternoonTime = afternoonSlots.Count > 0
                    ? $"{afternoonSlots.Min(s => s.StartsAt!.Value).ToString("HH:mm", CultureInfo.InvariantCulture)} - {afternoonSlots.Max(s => s.EndsAt!.Value).ToString("HH:mm", CultureInfo.InvariantCulture)}"
                    : null;

                return new DoctorWeeklyScheduleDayDto(
                    DayOfWeek: VietnameseDayNames[group.Key.DayOfWeek],
                    HasAvailableSlot: true,
                    MorningTime: morningTime,
                    AfternoonTime: afternoonTime,
                    Note: null,
                    StatusTag: "Đang nhận bệnh",
                    IsActive: group.Key == earliestActiveDate);
            })
            .ToList();
    }
}
