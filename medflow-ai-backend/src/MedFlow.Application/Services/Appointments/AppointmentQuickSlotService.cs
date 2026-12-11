using System.Globalization;
using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Appointments;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Services.Doctors;
using MedFlow.Application.Services.Services;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Appointments;

/// <summary>
/// Tra cứu nhanh khung giờ khám còn chỗ (POST /api/v1/appointments/quick-slots).
/// Dùng lại graph resource + bộ lọc active của AppointmentBookingService và cách tính
/// availableSeats (capacity - số appointment chưa huỷ) của AppointmentSlotService.
/// </summary>
public sealed class AppointmentQuickSlotService : IAppointmentQuickSlotService
{
    public const int MaxResults = 20;
    public const string AllDoctorsFilter = "all";

    private static readonly string[] AllowedDateOptions = ["today", "tomorrow", "weekend"];

    private readonly IApplicationDbContext _db;
    private readonly TimeProvider _timeProvider;

    public AppointmentQuickSlotService(IApplicationDbContext db, TimeProvider? timeProvider = null)
    {
        ArgumentNullException.ThrowIfNull(db);

        _db = db;
        _timeProvider = timeProvider ?? TimeProvider.System;
    }

    public async Task<IReadOnlyList<QuickSlotItemDto>> SearchQuickSlotsAsync(
        long userId,
        QuickSlotSearchRequest request,
        CancellationToken ct = default)
    {
        if (userId <= 0)
            throw new UnauthorizedAccessException("Thông tin định danh người dùng không hợp lệ.");

        ArgumentNullException.ThrowIfNull(request);

        var nowLocal = HospitalClock.GetNow(_timeProvider);
        var today = DateOnly.FromDateTime(nowLocal);
        var dateOption = string.IsNullOrWhiteSpace(request.DateOption)
            ? "today"
            : request.DateOption.Trim().ToLowerInvariant();

        if (!AllowedDateOptions.Contains(dateOption))
            throw new ValidationException("Ngày khám không hợp lệ (today, tomorrow, weekend).");

        var dates = ResolveDates(dateOption, today);
        var windowStart = dates.Min().ToDateTime(TimeOnly.MinValue, DateTimeKind.Unspecified);
        var windowEnd = dates.Max().AddDays(1).ToDateTime(TimeOnly.MinValue, DateTimeKind.Unspecified);

        var specialtyId = ParseOptionalId(request.SpecialtyId);
        var doctorId = ParseOptionalId(request.DoctorId);

        var query = _db.ExaminationSlots
            .AsNoTracking()
            .Where(s =>
                s.Status != null &&
                (s.Status.ToUpper() == "OPEN" || s.Status.ToUpper() == "FULL") &&
                s.StartsAt != null &&
                s.EndsAt != null &&
                s.StartsAt >= windowStart &&
                s.StartsAt < windowEnd &&
                s.StartsAt > nowLocal);

        if (specialtyId.HasValue)
        {
            var specialty = specialtyId.Value;
            query = query.Where(s =>
                (s.Doctor != null && s.Doctor.SpecialtyId == specialty) ||
                (s.Service != null && s.Service.SpecialtyId == specialty));
        }

        if (doctorId.HasValue)
        {
            var doctor = doctorId.Value;
            query = query.Where(s => s.DoctorId == doctor);
        }

        var rawSlots = await AppointmentBookingService.IncludeResourceGraph(query)
            .Include(s => s.Service)
                .ThenInclude(svc => svc!.Specialty)
            .Include(s => s.Service)
                .ThenInclude(svc => svc!.ServicePrices)
            .Include(s => s.Doctor)
                .ThenInclude(d => d!.Specialty)
            .Include(s => s.Doctor)
                .ThenInclude(d => d!.ServicePrices)
            .OrderBy(s => s.StartsAt)
            .ThenBy(s => s.Id)
            .ToListAsync(ct);

        var activeSlots = await AppointmentBookingService.FilterSlotsByActiveResourcesAsync(
            _db,
            rawSlots,
            requireDoctorAuthorization: false,
            ct);

        if (activeSlots.Count == 0)
            return [];

        var slotIds = activeSlots.Select(s => s.Id).ToList();
        var bookedCounts = await _db.Appointments
            .AsNoTracking()
            .Where(a =>
                a.SlotId != null &&
                slotIds.Contains(a.SlotId.Value) &&
                (a.Status == null || (a.Status.ToUpper() != AppointmentBookingRules.CancelledStatus && a.Status.ToUpper() != AppointmentBookingRules.NoShowStatus)))
            .GroupBy(a => a.SlotId!.Value)
            .Select(g => new { SlotId = g.Key, Count = g.Count() })
            .ToDictionaryAsync(x => x.SlotId, x => x.Count, ct);

        var items = new List<QuickSlotItemDto>(activeSlots.Count);
        foreach (var slot in activeSlots)
        {
            if (items.Count == MaxResults)
                break;

            var startsAt = slot.StartsAt!.Value;
            var endsAt = slot.EndsAt!.Value;
            var booked = bookedCounts.GetValueOrDefault(slot.Id, 0);
            var availableSeats = Math.Max(0, (slot.Capacity ?? 0) - booked);
            if (availableSeats == 0)
                continue;

            var service = slot.Service;
            var doctor = slot.Doctor;

            var doctorPrice = doctor?.ServicePrices?
                .Where(p =>
                    p.ServiceId == service?.Id &&
                    p.PriceAmount > 0m &&
                    p.EffectiveFrom <= startsAt &&
                    (!p.EffectiveTo.HasValue || p.EffectiveTo.Value > startsAt))
                .OrderByDescending(p => p.EffectiveFrom)
                .ThenByDescending(p => p.Id)
                .Select(p => (decimal?)p.PriceAmount)
                .FirstOrDefault();

            var activePrice = doctorPrice ?? service?.ServicePrices?
                .Where(p =>
                    (!p.EffectiveFrom.HasValue || p.EffectiveFrom.Value <= startsAt) &&
                    (!p.EffectiveTo.HasValue || p.EffectiveTo.Value > startsAt))
                .OrderByDescending(p => p.EffectiveFrom ?? DateTime.MinValue)
                .ThenByDescending(p => p.Id)
                .Select(p => p.PriceAmount)
                .FirstOrDefault();

            var doctorTitle = string.IsNullOrWhiteSpace(doctor?.ProfessionalTitle)
                ? "BS"
                : doctor!.ProfessionalTitle!.Trim();

            items.Add(new QuickSlotItemDto(
                Id: slot.Id.ToString(CultureInfo.InvariantCulture),
                TimeRange: $"{startsAt.ToString("HH:mm", CultureInfo.InvariantCulture)} - {endsAt.ToString("HH:mm", CultureInfo.InvariantCulture)}",
                DoctorName: DoctorCatalogService.FormatDisplayName(doctor?.Staff?.FullName, doctorTitle),
                SpecialtyName: service?.Specialty?.Name ?? doctor?.Specialty?.Name ?? string.Empty,
                RoomName: slot.Room?.Name ?? string.Empty,
                FeeLabel: activePrice.HasValue
                    ? ExaminationServiceCatalogService.FormatVndPrice(activePrice.Value)
                    : string.Empty,
                AvailableSeats: availableSeats));
        }

        return items;
    }

    /// <summary>
    /// Chỉ lọc khi id là số dương. Chuỗi rỗng/"all"/slug (ví dụ "gastro", "doc1") được coi là
    /// không lọc — FE hiện gửi placeholder slug ở form quick booking.
    /// </summary>
    internal static long? ParseOptionalId(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw))
            return null;

        var trimmed = raw.Trim();
        if (string.Equals(trimmed, AllDoctorsFilter, StringComparison.OrdinalIgnoreCase))
            return null;

        return long.TryParse(trimmed, NumberStyles.None, CultureInfo.InvariantCulture, out var id) && id > 0
            ? id
            : null;
    }

    internal static IReadOnlyList<DateOnly> ResolveDates(string dateOption, DateOnly today) => dateOption switch
    {
        "today" => [today],
        "tomorrow" => [today.AddDays(1)],
        _ => ResolveWeekendDates(today),
    };

    private static DateOnly[] ResolveWeekendDates(DateOnly today)
    {
        if (today.DayOfWeek == DayOfWeek.Sunday)
            return [today];

        var saturday = today.DayOfWeek == DayOfWeek.Saturday
            ? today
            : today.AddDays(6 - (int)today.DayOfWeek);

        return [saturday, saturday.AddDays(1)];
    }
}
