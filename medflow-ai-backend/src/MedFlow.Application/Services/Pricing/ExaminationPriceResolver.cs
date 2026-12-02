using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Pricing;

/// <summary>
/// Single source of truth for examination pricing.
/// <para>
/// (a) <see cref="TryResolveCurrentAsync"/> resolves a quote from the CURRENT price schedule
/// (doctor price → service default) for catalogue/booking screens.
/// </para>
/// <para>
/// (b) Snapshot fields on <see cref="Appointment"/>, <see cref="Visit"/> and <see cref="VisitCharge"/>
/// are the CONFIRMED price. Post-booking flows (check-in, walk-in charge, payment, doctor change)
/// must read those fields and must never re-resolve the current schedule.
/// </para>
/// </summary>
public sealed record ExaminationPriceQuote(
    decimal Amount,
    string Source,
    string Version,
    DateTime ResolvedAt,
    long? DoctorId,
    long? ServicePriceId,
    long? DoctorServicePriceId);

public static class ExaminationPriceResolver
{
    public const string DoctorPriceOutsideRangeMessage =
        "Giá khám của bác sĩ phải nằm trong khung giá của dịch vụ. Vui lòng kiểm tra lại cấu hình khung giá.";
    public const string ServicePriceOutsideRangeMessage =
        "Giá mặc định của dịch vụ khám phải nằm trong khung giá đã cấu hình.";
    public const string UnpricedServiceMessage =
        "Dịch vụ khám chưa được cấu hình bảng giá hiệu lực. Vui lòng liên hệ quản trị viên bệnh viện.";

    public static string BuildVersion(string source, long? servicePriceId, long? doctorPriceId)
        => string.Equals(source, ExaminationPriceSources.DoctorService, StringComparison.OrdinalIgnoreCase)
            ? $"DOC:{doctorPriceId}"
            : $"SVC:{servicePriceId}";

    /// <summary>Active min/max frame for a service at <paramref name="at"/>; null when none configured.</summary>
    public static async Task<ExaminationPriceRange?> TryGetActiveRangeAsync(
        IApplicationDbContext db,
        long serviceId,
        DateTime at,
        CancellationToken ct = default)
    {
        try
        {
            var rows = await db.ExaminationPriceRanges
                .AsNoTracking()
                .Where(r =>
                    r.ServiceId == serviceId &&
                    r.EffectiveFrom <= at &&
                    (!r.EffectiveTo.HasValue || r.EffectiveTo.Value > at))
                .OrderByDescending(r => r.EffectiveFrom)
                .ThenByDescending(r => r.Id)
                .ToListAsync(ct);

            if (rows.Count > 1)
            {
                throw new ConflictException(
                    "Dịch vụ khám đang có nhiều khung giá chồng lấn hiệu lực. Vui lòng liên hệ quản trị viên bệnh viện.");
            }

            return rows.FirstOrDefault();
        }
        catch (NotSupportedException)
        {
            return null;
        }
    }

    /// <summary>Active default price row for a service at <paramref name="at"/>.</summary>
    public static async Task<ServicePrice?> TryGetActiveServicePriceAsync(
        IApplicationDbContext db,
        long serviceId,
        DateTime at,
        CancellationToken ct = default)
    {
        List<ServicePrice> rows;
        try
        {
            rows = await db.ServicePrices
                .AsNoTracking()
                .Where(p =>
                    p.ServiceId == serviceId &&
                    p.PriceAmount.HasValue &&
                    (!p.EffectiveFrom.HasValue || p.EffectiveFrom.Value <= at) &&
                    (!p.EffectiveTo.HasValue || p.EffectiveTo.Value > at))
                .OrderByDescending(p => p.EffectiveFrom ?? DateTime.MinValue)
                .ThenByDescending(p => p.Id)
                .ToListAsync(ct);
        }
        catch (NotSupportedException)
        {
            return null;
        }

        if (rows.Count > 1)
        {
            throw new ConflictException(
                "Dịch vụ khám đang có nhiều mức giá chồng lấn hiệu lực chưa rõ ràng.");
        }

        if (rows.Count == 1 && rows[0].PriceAmount is < 0m)
        {
            throw new ConflictException("Bảng giá dịch vụ khám có đơn giá âm không hợp lệ.");
        }

        return rows.FirstOrDefault();
    }

    /// <summary>Active doctor-specific price row for one (doctor, service) pair at <paramref name="at"/>.</summary>
    public static async Task<DoctorServicePrice?> TryGetActiveDoctorPriceAsync(
        IApplicationDbContext db,
        long doctorId,
        long serviceId,
        DateTime at,
        CancellationToken ct = default)
    {
        if (doctorId <= 0 || serviceId <= 0)
        {
            return null;
        }

        try
        {
            var rows = await db.DoctorServicePrices
                .AsNoTracking()
                .Where(p =>
                    p.DoctorId == doctorId &&
                    p.ServiceId == serviceId &&
                    p.EffectiveFrom <= at &&
                    (!p.EffectiveTo.HasValue || p.EffectiveTo.Value > at))
                .OrderByDescending(p => p.EffectiveFrom)
                .ThenByDescending(p => p.Id)
                .ToListAsync(ct);

            if (rows.Count > 1)
            {
                throw new ConflictException(
                    "Bác sĩ đang có nhiều mức giá chồng lấn hiệu lực cho dịch vụ này. Vui lòng liên hệ quản trị viên bệnh viện.");
            }

            if (rows.Count == 1 && rows[0].PriceAmount <= 0m)
            {
                throw new ConflictException("Giá khám theo bác sĩ phải lớn hơn 0.");
            }

            return rows.FirstOrDefault();
        }
        catch (NotSupportedException)
        {
            return null;
        }
    }

    /// <summary>
    /// (a) Resolve the CURRENT quote: doctor price (if active) else service default.
    /// Returns null when the service has no active price. Validates the configured frame.
    /// </summary>
    public static async Task<ExaminationPriceQuote?> TryResolveCurrentAsync(
        IApplicationDbContext db,
        long serviceId,
        long? doctorId,
        DateTime at,
        CancellationToken ct = default)
    {
        if (serviceId <= 0)
        {
            return null;
        }

        var range = await TryGetActiveRangeAsync(db, serviceId, at, ct);
        var servicePrice = await TryGetActiveServicePriceAsync(db, serviceId, at, ct);

        if (servicePrice is not null)
        {
            EnsureWithinRange(servicePrice.PriceAmount!.Value, range, ServicePriceOutsideRangeMessage);
        }

        if (doctorId is > 0)
        {
            var doctorPrice = await TryGetActiveDoctorPriceAsync(db, doctorId.Value, serviceId, at, ct);
            if (doctorPrice is not null)
            {
                EnsureWithinRange(doctorPrice.PriceAmount, range, DoctorPriceOutsideRangeMessage);
                return new ExaminationPriceQuote(
                    doctorPrice.PriceAmount,
                    ExaminationPriceSources.DoctorService,
                    BuildVersion(ExaminationPriceSources.DoctorService, servicePrice?.Id, doctorPrice.Id),
                    at,
                    doctorId,
                    servicePrice?.Id,
                    doctorPrice.Id);
            }
        }

        if (servicePrice?.PriceAmount is null)
        {
            return null;
        }

        return new ExaminationPriceQuote(
            servicePrice.PriceAmount.Value,
            ExaminationPriceSources.ServiceDefault,
            BuildVersion(ExaminationPriceSources.ServiceDefault, servicePrice.Id, null),
            at,
            null,
            servicePrice.Id,
            null);
    }

    public static async Task<ExaminationPriceQuote> ResolveCurrentOrThrowAsync(
        IApplicationDbContext db,
        long serviceId,
        long? doctorId,
        DateTime at,
        CancellationToken ct = default)
    {
        var quote = await TryResolveCurrentAsync(db, serviceId, doctorId, at, ct);
        return quote ?? throw new ConflictException(UnpricedServiceMessage);
    }

    /// <summary>Throws a clear 400-style validation error when <paramref name="amount"/> is outside the frame.</summary>
    public static void EnsureWithinRange(
        decimal amount,
        ExaminationPriceRange? range,
        string message)
    {
        if (range is null)
        {
            return;
        }

        if (amount < range.MinPrice || amount > range.MaxPrice)
        {
            throw new ValidationException(
                $"{message} Khung hiện hành: {range.MinPrice:N0} - {range.MaxPrice:N0} đ; giá đang cấu hình: {amount:N0} đ.");
        }
    }

    /// <summary>
    /// (b) Read the confirmed price from a visit. Falls back to the appointment snapshot for legacy
    /// visits created before B3. Returns null when neither snapshot exists.
    /// </summary>
    public static async Task<decimal?> TryReadConfirmedVisitPriceAsync(
        IApplicationDbContext db,
        Visit visit,
        CancellationToken ct = default)
    {
        if (visit.ConfirmedPriceAmount.HasValue)
        {
            return visit.ConfirmedPriceAmount;
        }

        if (visit.AppointmentId is not long appointmentId)
        {
            return null;
        }

        try
        {
            return await db.Appointments
                .AsNoTracking()
                .Where(a => a.Id == appointmentId)
                .Select(a => a.QuotedPriceAmount)
                .FirstOrDefaultAsync(ct);
        }
        catch (NotSupportedException)
        {
            return null;
        }
    }
}
