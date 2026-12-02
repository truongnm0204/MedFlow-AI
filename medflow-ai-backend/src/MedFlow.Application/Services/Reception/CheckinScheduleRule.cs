using System.Globalization;
using MedFlow.Application.Common.Time;
using MedFlow.Domain.Exceptions;

namespace MedFlow.Application.Services.Reception;

/// <summary>
/// Single source of truth for scheduled check-in admission. Every reception check-in path must call
/// <see cref="EnsureAllowed"/> so the same-day and early-window rules cannot drift between routes.
/// The appointment-detail payload uses <see cref="ResolveOpensAt"/> for the same threshold.
/// </summary>
/// <remarks>
/// Order matters: the slot-day check runs first, so an early window can never cross midnight and
/// admit a next-day appointment. <c>nowLocal</c> must come from the business <c>TimeProvider</c>
/// (demo-clock aware), never from <c>TimeProvider.System</c> directly.
/// </remarks>
public static class CheckinScheduleRule
{
    public const string TooEarlyErrorCode = "CHECKIN_TOO_EARLY";

    public const string PastDayMessage = "Lịch hẹn đã quá ngày khám, không thể thực hiện check-in.";
    public const string FutureDayMessage = "Chưa đến ngày hẹn khám, chỉ có thể check-in trong ngày diễn ra lịch hẹn.";

    /// <summary>Earliest hospital-local instant the reception desk may check this slot in.</summary>
    public static DateTime ResolveOpensAt(DateTime slotStartsAt, int earlyMinutes)
        => HospitalClock.EnsureHospitalLocal(slotStartsAt).AddMinutes(-Math.Max(0, earlyMinutes));

    /// <summary>
    /// Enforces (1) the slot's hospital-local date equals the server's business today, then
    /// (2) <c>nowLocal &gt;= slot start - earlyMinutes</c>. Throws <see cref="ConflictException"/>.
    /// </summary>
    public static void EnsureAllowed(DateTime slotStartsAt, DateTime nowLocal, int earlyMinutes)
    {
        var slotStartsAtLocal = HospitalClock.EnsureHospitalLocal(slotStartsAt);
        var today = DateOnly.FromDateTime(nowLocal);
        var slotDate = DateOnly.FromDateTime(slotStartsAtLocal);

        if (slotDate < today)
        {
            throw new ConflictException(PastDayMessage);
        }

        if (slotDate > today)
        {
            throw new ConflictException(FutureDayMessage);
        }

        var opensAt = slotStartsAtLocal.AddMinutes(-Math.Max(0, earlyMinutes));
        if (nowLocal < opensAt)
        {
            var opensAtLabel = opensAt.ToString("HH:mm", CultureInfo.InvariantCulture);
            throw new ConflictException(
                $"[{TooEarlyErrorCode}] Chưa đến giờ check-in. Sớm nhất từ {opensAtLabel}.");
        }
    }
}
