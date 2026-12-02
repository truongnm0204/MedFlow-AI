using System.Globalization;
using System.Net;
using System.Text.Json;
using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Services;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Services.Appointments;
using MedFlow.Application.Services.Pricing;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Enums;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Services;

/// <summary>
/// Hospital-Admin-only configuration of the examination price frame (per service) and
/// doctor-specific examination prices. No doctor-proposal/approval workflow exists by owner decision.
/// </summary>
public sealed class ExaminationPricingAdminService : IExaminationPricingAdminService
{
    public const string RangeUpdatedAction = "EXAMINATION_PRICE_RANGE_UPDATED";
    public const string DoctorPriceUpdatedAction = "DOCTOR_SERVICE_PRICE_UPDATED";

    private const string ServiceEntityType = "SERVICE";
    private const string DoctorEntityType = "DOCTOR";
    private const decimal MaxAllowedPrice = 1_000_000_000m;

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true,
    };

    private readonly IApplicationDbContext _db;
    private readonly TimeProvider _timeProvider;

    public ExaminationPricingAdminService(IApplicationDbContext db, TimeProvider? timeProvider = null)
    {
        _db = db;
        _timeProvider = timeProvider ?? TimeProvider.System;
    }

    public async Task<ExaminationPriceRangeDto> GetServicePriceRangeAsync(
        long actorUserId,
        string serviceIdOrCode,
        long? hospitalId = null,
        CancellationToken ct = default)
    {
        var (_, actorHospitalId, _) = await EnsureAdminAccessAsync(actorUserId, HospitalClock.GetUtcNow(_timeProvider), ct);
        var service = await ResolveServiceAsync(serviceIdOrCode, hospitalId, actorHospitalId, ct);
        var nowLocal = HospitalClock.GetNow(_timeProvider);

        List<ExaminationPriceRange> ranges = [];
        try
        {
            ranges = await _db.ExaminationPriceRanges
                .AsNoTracking()
                .Where(r => r.ServiceId == service.Id)
                .OrderByDescending(r => r.EffectiveFrom)
                .ThenByDescending(r => r.Id)
                .ToListAsync(ct);
        }
        catch (NotSupportedException)
        {
        }

        return MapRange(service, ranges, nowLocal);
    }

    public async Task<ExaminationPriceRangeDto> SetServicePriceRangeAsync(
        long actorUserId,
        string serviceIdOrCode,
        SetExaminationPriceRangeRequest request,
        long? hospitalId = null,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(request);
        var minPrice = RequirePrice(request.MinPrice, "Giá tối thiểu");
        var maxPrice = RequirePrice(request.MaxPrice, "Giá tối đa");
        if (minPrice <= 0m || maxPrice <= 0m)
        {
            throw new ValidationException("Khung giá phải lớn hơn 0.");
        }

        if (minPrice > maxPrice)
        {
            throw new ValidationException("Giá tối thiểu không được lớn hơn giá tối đa.");
        }

        var reason = NormalizeReason(request.Reason, "Cập nhật khung giá dịch vụ khám");
        var (_, actorHospitalId, actorName) = await EnsureAdminAccessAsync(actorUserId, HospitalClock.GetUtcNow(_timeProvider), ct);
        var initialService = await ResolveServiceAsync(serviceIdOrCode, hospitalId, actorHospitalId, ct);
        if (!string.Equals(initialService.ServiceType, "EXAMINATION", StringComparison.OrdinalIgnoreCase))
        {
            throw new ValidationException("Khung giá chỉ áp dụng cho dịch vụ khám (EXAMINATION).");
        }

        var preNowLocal = HospitalClock.GetNow(_timeProvider);
        var preToday = HospitalClock.GetToday(_timeProvider);
        var (_, preStartDate) = ParseEffectiveFrom(request.ValidFrom ?? request.EffectiveFrom, preNowLocal, preToday);
        _ = ParseEffectiveTo(request.ValidTo, preStartDate, preNowLocal);

        await using var tx = await _db.BeginTransactionAsync(ct);
        try
        {
            await _db.TryLockServiceForUpdateAsync(initialService.Id, ct);

            if (_db is DbContext efDb)
            {
                efDb.ChangeTracker.Clear();
            }

            var service = await _db.Services
                .Include(s => s.Department)
                .FirstOrDefaultAsync(s => s.Id == initialService.Id, ct)
                ?? throw new NotFoundException("Service", initialService.Id);

            var nowLocal = HospitalClock.GetNow(_timeProvider);
            var today = HospitalClock.GetToday(_timeProvider);
            var (effectiveFrom, startDate) = ParseEffectiveFrom(request.ValidFrom ?? request.EffectiveFrom, nowLocal, today);
            var effectiveTo = ParseEffectiveTo(request.ValidTo, startDate, effectiveFrom);

            var ranges = await _db.ExaminationPriceRanges
                .Where(r => r.ServiceId == service.Id)
                .OrderBy(r => r.EffectiveFrom)
                .ThenBy(r => r.Id)
                .ToListAsync(ct);

            var overlapping = ranges
                .Where(r => IntervalsOverlap(r.EffectiveFrom, r.EffectiveTo, effectiveFrom, effectiveTo))
                .ToList();

            var resumed = new List<ExaminationPriceRange>();
            foreach (var existing in overlapping)
            {
                // Same-instant correction: replace the row that was just created rather than
                // attempting a zero-length close (which violates effective_to > effective_from).
                if (existing.EffectiveFrom == effectiveFrom && existing.EffectiveTo is null)
                {
                    _db.ExaminationPriceRanges.Remove(existing);
                    continue;
                }

                if (existing.EffectiveFrom >= effectiveFrom ||
                    (existing.EffectiveFrom > nowLocal && existing.EffectiveTo.HasValue))
                {
                    throw new ConflictException(
                        "Khoảng thời hiệu lực của khung giá bị chồng lấn với lịch đã thiết lập trước đó. Vui lòng chọn khoảng hiệu lực khác.");
                }

                if (effectiveTo.HasValue)
                {
                    if (existing.EffectiveTo.HasValue && existing.EffectiveTo.Value < effectiveTo.Value)
                    {
                        throw new ConflictException(
                            "Khoảng hiệu lực của khung giá vượt quá mốc kết thúc của khung giá hiện hành.");
                    }

                    var originalEnd = existing.EffectiveTo;
                    existing.EffectiveTo = effectiveFrom;

                    if (!originalEnd.HasValue || originalEnd.Value > effectiveTo.Value)
                    {
                        resumed.Add(new ExaminationPriceRange
                        {
                            ServiceId = service.Id,
                            MinPrice = existing.MinPrice,
                            MaxPrice = existing.MaxPrice,
                            EffectiveFrom = effectiveTo.Value,
                            EffectiveTo = originalEnd,
                            Reason = existing.Reason,
                            CreatedAt = nowLocal,
                            CreatedByUserId = actorUserId,
                        });
                    }
                }
                else
                {
                    existing.EffectiveTo = effectiveFrom;
                }
            }

            await ValidateRangeAgainstPricesAsync(
                service,
                minPrice,
                maxPrice,
                effectiveFrom,
                ct);

            var newRange = new ExaminationPriceRange
            {
                ServiceId = service.Id,
                MinPrice = minPrice,
                MaxPrice = maxPrice,
                EffectiveFrom = effectiveFrom,
                EffectiveTo = effectiveTo,
                CreatedByUserId = actorUserId,
                Reason = reason,
                CreatedAt = nowLocal,
            };

            _db.ExaminationPriceRanges.Add(newRange);
            if (resumed.Count > 0)
            {
                _db.ExaminationPriceRanges.AddRange(resumed);
            }

            _db.AuditLogs.Add(new AuditLog
            {
                ActorUserId = actorUserId,
                HospitalId = service.HospitalId,
                Action = RangeUpdatedAction,
                EntityType = ServiceEntityType,
                EntityId = service.Id.ToString(CultureInfo.InvariantCulture),
                Reason = reason,
                ChangeData = JsonSerializer.Serialize(new
                {
                    serviceId = service.Id,
                    serviceCode = service.ServiceCode,
                    previousRanges = overlapping.Select(r => new
                    {
                        id = r.Id,
                        minPrice = r.MinPrice,
                        maxPrice = r.MaxPrice,
                        effectiveFrom = r.EffectiveFrom,
                        effectiveTo = r.EffectiveTo,
                    }),
                    newRange = new
                    {
                        minPrice,
                        maxPrice,
                        effectiveFrom,
                        effectiveTo,
                    },
                    updatedBy = actorName,
                }, JsonOptions),
                IpAddress = ParseIp(ipAddress),
                OccurredAt = HospitalClock.GetUtcNow(_timeProvider),
            });

            await _db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);

            var history = await _db.ExaminationPriceRanges
                .AsNoTracking()
                .Where(r => r.ServiceId == service.Id)
                .OrderByDescending(r => r.EffectiveFrom)
                .ThenByDescending(r => r.Id)
                .ToListAsync(ct);

            return MapRange(service, history, nowLocal);
        }
        catch
        {
            await AppointmentBookingService.RollbackAndClearTrackerAsync(_db, tx, ct);
            throw;
        }
    }

    public async Task<DoctorServicePriceListDto> GetDoctorServicePricesAsync(
        long actorUserId,
        string serviceIdOrCode,
        long? hospitalId = null,
        CancellationToken ct = default)
    {
        var (_, actorHospitalId, _) = await EnsureAdminAccessAsync(actorUserId, HospitalClock.GetUtcNow(_timeProvider), ct);
        var service = await ResolveServiceAsync(serviceIdOrCode, hospitalId, actorHospitalId, ct);
        var nowLocal = HospitalClock.GetNow(_timeProvider);

        var doctors = await LoadAuthorizedDoctorsAsync(service, actorHospitalId, ct);
        var prices = await LoadDoctorPricesAsync(service.Id, ct);
        var range = await ExaminationPriceResolver.TryGetActiveRangeAsync(_db, service.Id, nowLocal, ct);

        var items = doctors
            .Select(d => MapDoctorPrice(d, prices.GetValueOrDefault(d.Id, []), nowLocal))
            .ToList();

        return new DoctorServicePriceListDto(
            service.Id,
            service.ServiceCode,
            service.Name,
            range?.MinPrice,
            range?.MaxPrice,
            items);
    }

    public async Task<DoctorServicePriceItemDto> SetDoctorServicePriceAsync(
        long actorUserId,
        string serviceIdOrCode,
        string doctorIdOrCode,
        SetDoctorServicePriceRequest request,
        long? hospitalId = null,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(request);
        var priceAmount = RequirePrice(request.PriceAmount ?? request.Price, "Giá khám theo bác sĩ");
        if (priceAmount <= 0m)
        {
            throw new ValidationException("Giá khám theo bác sĩ phải lớn hơn 0.");
        }

        var reason = NormalizeReason(request.Reason, "Cập nhật giá khám theo bác sĩ");
        var (_, actorHospitalId, actorName) = await EnsureAdminAccessAsync(actorUserId, HospitalClock.GetUtcNow(_timeProvider), ct);
        var initialService = await ResolveServiceAsync(serviceIdOrCode, hospitalId, actorHospitalId, ct);
        if (!string.Equals(initialService.ServiceType, "EXAMINATION", StringComparison.OrdinalIgnoreCase))
        {
            throw new ValidationException("Giá riêng chỉ áp dụng cho dịch vụ khám (EXAMINATION).");
        }

        var doctor = await ResolveDoctorAsync(doctorIdOrCode, initialService.HospitalId, actorHospitalId, ct);
        await EnsureDoctorAuthorizedAsync(doctor.Id, initialService.Id, ct);

        var preNowLocal = HospitalClock.GetNow(_timeProvider);
        var preToday = HospitalClock.GetToday(_timeProvider);
        var (_, preStartDate) = ParseEffectiveFrom(request.ValidFrom ?? request.EffectiveFrom, preNowLocal, preToday);
        _ = ParseEffectiveTo(request.ValidTo, preStartDate, preNowLocal);

        await using var tx = await _db.BeginTransactionAsync(ct);
        try
        {
            await _db.TryLockServiceForUpdateAsync(initialService.Id, ct);

            if (_db is DbContext efDb)
            {
                efDb.ChangeTracker.Clear();
            }

            var service = await _db.Services
                .AsNoTracking()
                .FirstOrDefaultAsync(s => s.Id == initialService.Id, ct)
                ?? throw new NotFoundException("Service", initialService.Id);

            var nowLocal = HospitalClock.GetNow(_timeProvider);
            var today = HospitalClock.GetToday(_timeProvider);
            var (effectiveFrom, startDate) = ParseEffectiveFrom(request.ValidFrom ?? request.EffectiveFrom, nowLocal, today);
            var effectiveTo = ParseEffectiveTo(request.ValidTo, startDate, effectiveFrom);

            var range = await ExaminationPriceResolver.TryGetActiveRangeAsync(_db, service.Id, effectiveFrom, ct)
                ?? throw new ValidationException(
                    "Dịch vụ khám chưa được cấu hình khung giá hiệu lực. Vui lòng cấu hình khung giá trước khi đặt giá theo bác sĩ.");
            ExaminationPriceResolver.EnsureWithinRange(priceAmount, range, ExaminationPriceResolver.DoctorPriceOutsideRangeMessage);

            var existingPrices = await _db.DoctorServicePrices
                .Where(p => p.DoctorId == doctor.Id && p.ServiceId == service.Id)
                .OrderBy(p => p.EffectiveFrom)
                .ThenBy(p => p.Id)
                .ToListAsync(ct);

            var overlapping = existingPrices
                .Where(p => IntervalsOverlap(p.EffectiveFrom, p.EffectiveTo, effectiveFrom, effectiveTo))
                .ToList();

            var resumed = new List<DoctorServicePrice>();
            foreach (var existing in overlapping)
            {
                // Same-instant correction: replace the row that was just created.
                if (existing.EffectiveFrom == effectiveFrom && existing.EffectiveTo is null)
                {
                    _db.DoctorServicePrices.Remove(existing);
                    continue;
                }

                if (existing.EffectiveFrom >= effectiveFrom ||
                    (existing.EffectiveFrom > nowLocal && existing.EffectiveTo.HasValue))
                {
                    throw new ConflictException(
                        "Khoảng thời hiệu lực của giá bác sĩ bị chồng lấn với lịch đã thiết lập trước đó. Vui lòng chọn khoảng hiệu lực khác.");
                }

                if (effectiveTo.HasValue)
                {
                    if (existing.EffectiveTo.HasValue && existing.EffectiveTo.Value < effectiveTo.Value)
                    {
                        throw new ConflictException(
                            "Khoảng hiệu lực của giá bác sĩ vượt quá mốc kết thúc của giá hiện hành.");
                    }

                    var originalEnd = existing.EffectiveTo;
                    existing.EffectiveTo = effectiveFrom;
                    if (!originalEnd.HasValue || originalEnd.Value > effectiveTo.Value)
                    {
                        resumed.Add(new DoctorServicePrice
                        {
                            DoctorId = doctor.Id,
                            ServiceId = service.Id,
                            PriceAmount = existing.PriceAmount,
                            EffectiveFrom = effectiveTo.Value,
                            EffectiveTo = originalEnd,
                            SetByUserId = actorUserId,
                            Reason = existing.Reason,
                            CreatedAt = nowLocal,
                        });
                    }
                }
                else
                {
                    existing.EffectiveTo = effectiveFrom;
                }
            }

            var newPrice = new DoctorServicePrice
            {
                DoctorId = doctor.Id,
                ServiceId = service.Id,
                PriceAmount = priceAmount,
                EffectiveFrom = effectiveFrom,
                EffectiveTo = effectiveTo,
                SetByUserId = actorUserId,
                Reason = reason,
                CreatedAt = nowLocal,
            };

            _db.DoctorServicePrices.Add(newPrice);
            if (resumed.Count > 0)
            {
                _db.DoctorServicePrices.AddRange(resumed);
            }

            var previousAmount = existingPrices
                .FirstOrDefault(p => p.EffectiveFrom <= nowLocal && (!p.EffectiveTo.HasValue || p.EffectiveTo.Value > nowLocal))
                ?.PriceAmount;

            _db.AuditLogs.Add(new AuditLog
            {
                ActorUserId = actorUserId,
                HospitalId = service.HospitalId,
                Action = DoctorPriceUpdatedAction,
                EntityType = DoctorEntityType,
                EntityId = doctor.Id.ToString(CultureInfo.InvariantCulture),
                Reason = reason,
                ChangeData = JsonSerializer.Serialize(new
                {
                    doctorId = doctor.Id,
                    doctorCode = doctor.DoctorCode,
                    serviceId = service.Id,
                    serviceCode = service.ServiceCode,
                    previousPriceAmount = previousAmount,
                    priceAmount,
                    effectiveFrom,
                    effectiveTo,
                    rangeMinPrice = range.MinPrice,
                    rangeMaxPrice = range.MaxPrice,
                    updatedBy = actorName,
                }, JsonOptions),
                IpAddress = ParseIp(ipAddress),
                OccurredAt = HospitalClock.GetUtcNow(_timeProvider),
            });

            await _db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);

            var doctorWithStaff = await _db.Doctors
                .AsNoTracking()
                .Include(d => d.Staff)
                .FirstAsync(d => d.Id == doctor.Id, ct);
            var allPrices = await LoadDoctorPricesAsync(service.Id, ct);

            return MapDoctorPrice(doctorWithStaff, allPrices.GetValueOrDefault(doctor.Id, []), nowLocal);
        }
        catch
        {
            await AppointmentBookingService.RollbackAndClearTrackerAsync(_db, tx, ct);
            throw;
        }
    }

    public async Task<DoctorServicePriceByDoctorDto> GetDoctorServicePricesByDoctorAsync(
        long actorUserId,
        string doctorIdOrCode,
        long? hospitalId = null,
        CancellationToken ct = default)
    {
        var (_, actorHospitalId, _) = await EnsureAdminAccessAsync(actorUserId, HospitalClock.GetUtcNow(_timeProvider), ct);
        var doctor = await ResolveDoctorAsync(doctorIdOrCode, null, actorHospitalId, ct);
        var nowLocal = HospitalClock.GetNow(_timeProvider);

        var authorizedServiceIds = await _db.DoctorServiceAuthorizations
            .AsNoTracking()
            .Where(a => a.DoctorId == doctor.Id && a.IsActive == true)
            .Select(a => a.ServiceId)
            .Distinct()
            .ToListAsync(ct);

        var services = await _db.Services
            .AsNoTracking()
            .Where(s =>
                authorizedServiceIds.Contains(s.Id) &&
                s.ServiceType != null &&
                s.ServiceType.ToUpper() == "EXAMINATION" &&
                s.IsActive != false)
            .OrderBy(s => s.ServiceCode)
            .ThenBy(s => s.Id)
            .ToListAsync(ct);

        var entries = new List<DoctorServicePriceEntryDto>(services.Count);
        foreach (var service in services)
        {
            var range = await ExaminationPriceResolver.TryGetActiveRangeAsync(_db, service.Id, nowLocal, ct);
            var doctorPrice = await ExaminationPriceResolver.TryGetActiveDoctorPriceAsync(_db, doctor.Id, service.Id, nowLocal, ct);
            var servicePrice = await ExaminationPriceResolver.TryGetActiveServicePriceAsync(_db, service.Id, nowLocal, ct);

            entries.Add(new DoctorServicePriceEntryDto(
                doctor.Id,
                service.Id,
                service.ServiceCode,
                service.Name,
                doctorPrice?.PriceAmount ?? servicePrice?.PriceAmount,
                doctorPrice?.EffectiveFrom ?? servicePrice?.EffectiveFrom,
                doctorPrice?.EffectiveTo ?? servicePrice?.EffectiveTo,
                doctorPrice is not null
                    ? ExaminationPriceSources.DoctorService
                    : servicePrice is not null ? ExaminationPriceSources.ServiceDefault : null,
                range?.MinPrice,
                range?.MaxPrice));
        }

        return new DoctorServicePriceByDoctorDto(
            doctor.Id,
            doctor.DoctorCode,
            string.IsNullOrWhiteSpace(doctor.Staff?.FullName) ? doctor.DoctorCode : doctor.Staff!.FullName,
            doctor.ProfessionalTitle,
            entries);
    }

    public async Task<DoctorServicePriceEntryDto> SetDoctorServicePriceForDoctorAsync(
        long actorUserId,
        string doctorIdOrCode,
        SetDoctorServicePriceByDoctorRequest request,
        long? hospitalId = null,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(request);

        var serviceIdentifier = !string.IsNullOrWhiteSpace(request.ServiceId)
            ? request.ServiceId.Trim()
            : request.ServiceCode?.Trim();

        if (string.IsNullOrWhiteSpace(serviceIdentifier))
        {
            throw new ValidationException("Vui lòng chỉ định dịch vụ khám cần đặt giá (serviceId hoặc serviceCode).");
        }

        var item = await SetDoctorServicePriceAsync(
            actorUserId,
            serviceIdentifier,
            doctorIdOrCode,
            new SetDoctorServicePriceRequest(
                PriceAmount: request.PriceAmount,
                Price: request.Price,
                ValidFrom: request.ValidFrom,
                EffectiveFrom: request.EffectiveFrom,
                ValidTo: request.ValidTo,
                Reason: request.Reason),
            hospitalId,
            ipAddress,
            ct);

        var (_, actorHospitalId, _) = await EnsureAdminAccessAsync(actorUserId, HospitalClock.GetUtcNow(_timeProvider), ct);
        var service = await ResolveServiceAsync(serviceIdentifier, hospitalId, actorHospitalId, ct);
        var nowLocal = HospitalClock.GetNow(_timeProvider);
        var range = await ExaminationPriceResolver.TryGetActiveRangeAsync(_db, service.Id, nowLocal, ct);

        return new DoctorServicePriceEntryDto(
            item.DoctorId,
            service.Id,
            service.ServiceCode,
            service.Name,
            item.CurrentPriceAmount,
            item.EffectiveFrom,
            item.EffectiveTo,
            item.CurrentSource ?? ExaminationPriceSources.DoctorService,
            range?.MinPrice,
            range?.MaxPrice);
    }

    private async Task ValidateRangeAgainstPricesAsync(
        Service service,
        decimal minPrice,
        decimal maxPrice,
        DateTime at,
        CancellationToken ct)
    {
        var servicePrice = await ExaminationPriceResolver.TryGetActiveServicePriceAsync(_db, service.Id, at, ct);
        if (servicePrice?.PriceAmount is decimal defaultPrice &&
            (defaultPrice < minPrice || defaultPrice > maxPrice))
        {
            throw new ValidationException(
                $"Giá mặc định hiện hành của dịch vụ ({defaultPrice:N0} đ) nằm ngoài khung mới ({minPrice:N0} - {maxPrice:N0} đ). " +
                "Vui lòng cập nhật giá dịch vụ trước khi đổi khung.");
        }

        var activeDoctorPrices = await _db.DoctorServicePrices
            .AsNoTracking()
            .Where(p =>
                p.ServiceId == service.Id &&
                p.EffectiveFrom <= at &&
                (!p.EffectiveTo.HasValue || p.EffectiveTo.Value > at))
            .ToListAsync(ct);

        var affected = activeDoctorPrices
            .Where(p => p.PriceAmount < minPrice || p.PriceAmount > maxPrice)
            .Select(p => p.DoctorId)
            .Distinct()
            .ToList();

        if (affected.Count == 0)
        {
            return;
        }

        var doctors = await _db.Doctors
            .AsNoTracking()
            .Include(d => d.Staff)
            .Where(d => affected.Contains(d.Id))
            .OrderBy(d => d.DoctorCode)
            .ToListAsync(ct);

        var listing = doctors.Count == 0
            ? string.Join(", ", affected.Select(id => $"#{id}"))
            : string.Join(", ", doctors.Select(d =>
                $"{d.DoctorCode} ({(string.IsNullOrWhiteSpace(d.Staff?.FullName) ? d.DoctorCode : d.Staff!.FullName)})"));

        throw new ValidationException(
            $"Không thể lưu khung giá: {affected.Count} bác sĩ đang có giá ngoài khung mới ({minPrice:N0} - {maxPrice:N0} đ). " +
            $"Vui lòng điều chỉnh giá các bác sĩ sau trước: {listing}.");
    }

    private async Task<List<Doctor>> LoadAuthorizedDoctorsAsync(
        Service service,
        long? actorHospitalId,
        CancellationToken ct)
    {
        var query = _db.Doctors
            .AsNoTracking()
            .Include(d => d.Staff)
            .Where(d =>
                d.IsActive &&
                d.Staff != null &&
                d.Staff.Status == "ACTIVE" &&
                d.ServiceAuthorizations.Any(a => a.ServiceId == service.Id && a.IsActive == true));

        if (service.HospitalId.HasValue)
        {
            query = query.Where(d => d.HospitalId == service.HospitalId || (d.HospitalId == null && d.Staff!.HospitalId == service.HospitalId));
        }
        else if (actorHospitalId.HasValue)
        {
            query = query.Where(d => d.HospitalId == actorHospitalId || d.Staff!.HospitalId == actorHospitalId);
        }

        return await query.OrderBy(d => d.DoctorCode).ToListAsync(ct);
    }

    private async Task<Dictionary<long, List<DoctorServicePrice>>> LoadDoctorPricesAsync(
        long serviceId,
        CancellationToken ct)
    {
        var rows = await _db.DoctorServicePrices
            .AsNoTracking()
            .Where(p => p.ServiceId == serviceId)
            .OrderByDescending(p => p.EffectiveFrom)
            .ThenByDescending(p => p.Id)
            .ToListAsync(ct);

        return rows.GroupBy(p => p.DoctorId).ToDictionary(g => g.Key, g => g.ToList());
    }

    private async Task EnsureDoctorAuthorizedAsync(long doctorId, long serviceId, CancellationToken ct)
    {
        var authorized = await _db.DoctorServiceAuthorizations
            .AsNoTracking()
            .AnyAsync(a => a.DoctorId == doctorId && a.ServiceId == serviceId && a.IsActive == true, ct);

        if (!authorized)
        {
            throw new ValidationException("Bác sĩ chưa được phân quyền thực hiện dịch vụ khám này.");
        }
    }

    private async Task<(bool IsSystemAdmin, long? ActorHospitalId, string ActorDisplayName)> EnsureAdminAccessAsync(
        long actorUserId,
        DateTime nowUtc,
        CancellationToken ct)
    {
        if (actorUserId <= 0)
        {
            throw new UnauthorizedAccessException("Thông tin định danh người dùng không hợp lệ.");
        }

        var actorUser = await _db.Users
            .AsNoTracking()
            .FirstOrDefaultAsync(u => u.Id == actorUserId, ct)
            ?? throw new NotFoundException("User", actorUserId);

        if (actorUser.AccountStatus != AccountStatus.ACTIVE)
        {
            throw new ForbiddenException("Tài khoản quản trị không ở trạng thái hoạt động.");
        }

        var actorRoleIds = await _db.UserRoles
            .AsNoTracking()
            .Where(ur => ur.UserId == actorUserId)
            .Select(ur => ur.RoleId)
            .ToListAsync(ct);

        var actorRoleCodes = actorRoleIds.Count == 0
            ? []
            : await _db.Roles
                .AsNoTracking()
                .Where(r => actorRoleIds.Contains(r.Id))
                .Select(r => r.Code)
                .ToListAsync(ct);

        var isSystemAdmin = actorRoleCodes.Any(c => string.Equals(c, RoleNames.SystemAdmin, StringComparison.OrdinalIgnoreCase));
        var isHospitalAdmin = actorRoleCodes.Any(c => string.Equals(c, RoleNames.HospitalAdmin, StringComparison.OrdinalIgnoreCase));
        if (!isSystemAdmin && !isHospitalAdmin)
        {
            throw new ForbiddenException("Chỉ quản trị viên bệnh viện được cấu hình giá khám.");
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
            .FirstOrDefaultAsync(s => s.UserId == actorUserId, ct);

        var displayName = !string.IsNullOrWhiteSpace(actorStaff?.FullName) ? actorStaff.FullName.Trim() : actorUser.Email;

        if (!isSystemAdmin)
        {
            if (actorStaff is null || !actorStaff.HospitalId.HasValue)
            {
                throw new ForbiddenException("Tài khoản quản trị bệnh viện chưa được gán cơ sở y tế.");
            }

            return (false, actorStaff.HospitalId.Value, displayName);
        }

        return (true, actorStaff?.HospitalId, displayName);
    }

    private async Task<Service> ResolveServiceAsync(
        string idOrCode,
        long? requestedHospitalId,
        long? actorHospitalId,
        CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(idOrCode))
        {
            throw new ValidationException("Mã hoặc định danh dịch vụ không được để trống.");
        }

        var trimmed = idOrCode.Trim();
        var query = _db.Services
            .AsNoTracking()
            .Include(s => s.Department)
            .Include(s => s.Specialty)
            .AsQueryable();

        Service? service;
        if (long.TryParse(trimmed, NumberStyles.Integer, CultureInfo.InvariantCulture, out var id) && id > 0)
        {
            service = await query.FirstOrDefaultAsync(s => s.Id == id, ct);
        }
        else
        {
            var upper = trimmed.ToUpperInvariant();
            service = await query.FirstOrDefaultAsync(s => s.ServiceCode.ToUpper() == upper, ct);
        }

        if (service is null)
        {
            throw new NotFoundException("Service", trimmed);
        }

        var scopedHospitalId = actorHospitalId ?? requestedHospitalId;
        if (actorHospitalId.HasValue &&
            (!service.HospitalId.HasValue || service.HospitalId.Value != actorHospitalId.Value))
        {
            throw new ForbiddenException("Bạn không có quyền thao tác trên dịch vụ thuộc cơ sở y tế khác.");
        }

        if (!actorHospitalId.HasValue && requestedHospitalId.HasValue && service.HospitalId != requestedHospitalId.Value)
        {
            throw new NotFoundException("Service", trimmed);
        }

        _ = scopedHospitalId;
        return service;
    }

    private async Task<Doctor> ResolveDoctorAsync(
        string idOrCode,
        long? serviceHospitalId,
        long? actorHospitalId,
        CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(idOrCode))
        {
            throw new ValidationException("Mã hoặc định danh bác sĩ không được để trống.");
        }

        var trimmed = idOrCode.Trim();
        var upper = trimmed.ToUpperInvariant();
        var query = _db.Doctors
            .AsNoTracking()
            .Include(d => d.Staff)
            .Include(d => d.Specialty)
            .AsQueryable();

        Doctor? doctor;
        if (long.TryParse(trimmed, NumberStyles.Integer, CultureInfo.InvariantCulture, out var id) && id > 0)
        {
            doctor = await query.FirstOrDefaultAsync(d => d.Id == id, ct);
        }
        else
        {
            doctor = await query.FirstOrDefaultAsync(
                d => d.DoctorCode.ToUpper() == upper ||
                     (d.Staff != null && d.Staff.StaffCode.ToUpper() == upper),
                ct);
        }

        if (doctor is null)
        {
            throw new NotFoundException("Doctor", trimmed);
        }

        if (!doctor.IsActive)
        {
            throw new ConflictException("Bác sĩ hiện đang tạm ngưng hoạt động.");
        }

        var doctorHospitalId = doctor.HospitalId ?? doctor.Staff?.HospitalId;
        if (actorHospitalId.HasValue && doctorHospitalId.HasValue && doctorHospitalId.Value != actorHospitalId.Value)
        {
            throw new ForbiddenException("Bạn không có quyền thao tác trên bác sĩ thuộc cơ sở y tế khác.");
        }

        if (serviceHospitalId.HasValue && doctorHospitalId.HasValue && doctorHospitalId.Value != serviceHospitalId.Value)
        {
            throw new ValidationException("Bác sĩ không thuộc cùng cơ sở y tế với dịch vụ khám.");
        }

        return doctor;
    }

    private static ExaminationPriceRangeDto MapRange(
        Service service,
        IReadOnlyList<ExaminationPriceRange> ranges,
        DateTime nowLocal)
    {
        var active = ranges.FirstOrDefault(r =>
            r.EffectiveFrom <= nowLocal &&
            (!r.EffectiveTo.HasValue || r.EffectiveTo.Value > nowLocal));

        var history = ranges.Select(r =>
        {
            var status = active is not null && active.Id == r.Id
                ? "ACTIVE"
                : r.EffectiveFrom > nowLocal ? "SCHEDULED" : "EXPIRED";
            return new ExaminationPriceRangeHistoryDto(
                r.Id,
                r.MinPrice,
                r.MaxPrice,
                r.EffectiveFrom,
                r.EffectiveTo,
                status,
                r.Reason,
                r.CreatedAt);
        }).ToList();

        return new ExaminationPriceRangeDto(
            service.Id,
            service.ServiceCode,
            service.Name,
            active?.MinPrice,
            active?.MaxPrice,
            active?.EffectiveFrom,
            active?.EffectiveTo,
            active is not null,
            active?.Reason,
            history);
    }

    private static DoctorServicePriceItemDto MapDoctorPrice(
        Doctor doctor,
        IReadOnlyList<DoctorServicePrice> prices,
        DateTime nowLocal)
    {
        var active = prices.FirstOrDefault(p =>
            p.EffectiveFrom <= nowLocal &&
            (!p.EffectiveTo.HasValue || p.EffectiveTo.Value > nowLocal));

        var history = prices.Select(p =>
        {
            var status = active is not null && active.Id == p.Id
                ? "ACTIVE"
                : p.EffectiveFrom > nowLocal ? "SCHEDULED" : "EXPIRED";
            return new DoctorServicePriceHistoryDto(
                p.Id,
                p.PriceAmount,
                p.EffectiveFrom,
                p.EffectiveTo,
                status,
                p.Reason,
                p.SetByUserId,
                p.CreatedAt);
        }).ToList();

        return new DoctorServicePriceItemDto(
            doctor.Id,
            doctor.DoctorCode,
            string.IsNullOrWhiteSpace(doctor.Staff?.FullName) ? doctor.DoctorCode : doctor.Staff!.FullName,
            doctor.ProfessionalTitle,
            true,
            active?.PriceAmount,
            active is null ? null : ExaminationPriceSources.DoctorService,
            active?.EffectiveFrom,
            active?.EffectiveTo,
            history);
    }

    private static decimal RequirePrice(decimal? raw, string label)
    {
        if (!raw.HasValue)
        {
            throw new ValidationException($"{label} là bắt buộc.");
        }

        var value = raw.Value;
        if (value < 0m)
        {
            throw new ValidationException($"{label} không được là số âm.");
        }

        if (value > MaxAllowedPrice)
        {
            throw new ValidationException($"{label} không được vượt quá 1.000.000.000 đ.");
        }

        if (decimal.Round(value, 2) != value)
        {
            throw new ValidationException($"{label} tối đa 2 chữ số thập phân.");
        }

        return value;
    }

    private static string NormalizeReason(string? raw, string defaultReason)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            return defaultReason;
        }

        if (raw.Trim().Length < 3)
        {
            throw new ValidationException("Lý do cấu hình giá phải có ít nhất 3 ký tự.");
        }

        var trimmed = raw.Trim();
        if (trimmed.Length > 500)
        {
            throw new ValidationException("Lý do cấu hình giá không được vượt quá 500 ký tự.");
        }

        return trimmed;
    }

    private static (DateTime EffectiveFrom, DateOnly? StartDateOnly) ParseEffectiveFrom(
        string? raw,
        DateTime nowLocal,
        DateOnly todayLocal)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            return (nowLocal, todayLocal);
        }

        var trimmed = raw.Trim();
        if (DateOnly.TryParseExact(trimmed, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var dateOnly))
        {
            if (dateOnly == todayLocal)
            {
                return (nowLocal, dateOnly);
            }

            return (dateOnly.ToDateTime(TimeOnly.MinValue, DateTimeKind.Unspecified), dateOnly);
        }

        if (DateTime.TryParse(trimmed, CultureInfo.InvariantCulture, DateTimeStyles.None, out var parsed))
        {
            return (DateTime.SpecifyKind(parsed, DateTimeKind.Unspecified), DateOnly.FromDateTime(parsed));
        }

        throw new ValidationException("Ngày bắt đầu hiệu lực không hợp lệ. Vui lòng dùng định dạng YYYY-MM-DD.");
    }

    private static DateTime? ParseEffectiveTo(
        string? raw,
        DateOnly? startDateOnly,
        DateTime effectiveFrom)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            return null;
        }

        var trimmed = raw.Trim();
        DateTime effectiveTo;
        if (DateOnly.TryParseExact(trimmed, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var endDate))
        {
            if (startDateOnly.HasValue && endDate < startDateOnly.Value)
            {
                throw new ValidationException("Ngày bắt đầu hiệu lực phải nhỏ hơn hoặc bằng ngày kết thúc hiệu lực.");
            }

            effectiveTo = endDate.AddDays(1).ToDateTime(TimeOnly.MinValue, DateTimeKind.Unspecified);
        }
        else if (DateTime.TryParse(trimmed, CultureInfo.InvariantCulture, DateTimeStyles.None, out var parsed))
        {
            effectiveTo = DateTime.SpecifyKind(parsed, DateTimeKind.Unspecified);
        }
        else
        {
            throw new ValidationException("Ngày kết thúc hiệu lực không hợp lệ. Vui lòng dùng định dạng YYYY-MM-DD.");
        }

        if (effectiveFrom >= effectiveTo)
        {
            throw new ValidationException("Thời điểm bắt đầu hiệu lực phải nhỏ hơn thời điểm kết thúc hiệu lực.");
        }

        return effectiveTo;
    }

    private static bool IntervalsOverlap(DateTime startA, DateTime? endA, DateTime startB, DateTime? endB)
    {
        var aBeforeBEnd = !endB.HasValue || startA < endB.Value;
        var bBeforeAEnd = !endA.HasValue || startB < endA.Value;
        return aBeforeBEnd && bBeforeAEnd;
    }

    private static IPAddress? ParseIp(string? ipAddress)
        => !string.IsNullOrWhiteSpace(ipAddress) && IPAddress.TryParse(ipAddress, out var ip) ? ip : null;
}
