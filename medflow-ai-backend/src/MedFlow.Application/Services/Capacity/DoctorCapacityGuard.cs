using MedFlow.Application.Common.Time;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Capacity;

public sealed record DoctorCapacityUsage(
    long DoctorId,
    DateOnly Date,
    string ShiftCode,
    int DailyUsed,
    int ShiftUsed,
    int? DailyLimit,
    int? ShiftLimit);

/// <summary>
/// Single capacity gate for every scheduling path: booking, patient reschedule,
/// walk-in intake, doctor assignment and reception reassignment.
/// Counts appointments by their effective doctor plus walk-in visits; queue
/// entries are never counted, so early backfill / late recovery / return
/// consultation cannot duplicate a patient.
/// </summary>
public interface IDoctorCapacityGuard
{
    Task<DoctorCapacityUsage> EvaluateAsync(
        long doctorId,
        DateTime scheduledAtLocal,
        long? excludeAppointmentId = null,
        long? excludeVisitId = null,
        CancellationToken ct = default);

    Task EnsureWithinAsync(
        long doctorId,
        DateTime scheduledAtLocal,
        long? excludeAppointmentId = null,
        long? excludeVisitId = null,
        CancellationToken ct = default);
}

public sealed class DoctorCapacityGuard : IDoctorCapacityGuard
{
    public const string DailyCapacityReachedCode = "DOCTOR_DAILY_CAPACITY_REACHED";
    public const string ShiftCapacityReachedCode = "DOCTOR_SHIFT_CAPACITY_REACHED";

    private const string CancelledStatus = "CANCELLED";

    private readonly IApplicationDbContext _db;
    private readonly TimeProvider _timeProvider;

    public DoctorCapacityGuard(IApplicationDbContext db, TimeProvider? timeProvider = null)
    {
        _db = db;
        _timeProvider = timeProvider ?? TimeProvider.System;
    }

    public async Task<DoctorCapacityUsage> EvaluateAsync(
        long doctorId,
        DateTime scheduledAtLocal,
        long? excludeAppointmentId = null,
        long? excludeVisitId = null,
        CancellationToken ct = default)
    {
        if (doctorId <= 0)
        {
            throw new ValidationException("Bác sĩ không hợp lệ để kiểm tra công suất.");
        }

        var nowLocal = HospitalClock.GetNow(_timeProvider);
        var scheduleLocal = DateTime.SpecifyKind(scheduledAtLocal, DateTimeKind.Unspecified);
        var date = DateOnly.FromDateTime(scheduleLocal);
        var dayStart = date.ToDateTime(TimeOnly.MinValue, DateTimeKind.Unspecified);
        var dayEnd = dayStart.AddDays(1);
        var shiftCode = HospitalShiftRules.ResolveShiftCode(TimeOnly.FromDateTime(scheduleLocal));
        var shiftStart = shiftCode == "MORNING"
            ? dayStart
            : dayStart.AddHours(12);
        var shiftEnd = shiftCode == "MORNING"
            ? dayStart.AddHours(12)
            : dayEnd;

        var setting = await LoadEffectiveSettingAsync(doctorId, nowLocal, ct);

        var excludeAppointment = excludeAppointmentId ?? 0L;
        var excludeVisit = excludeVisitId ?? 0L;

        // Appointment is the capacity unit for scheduled care. Its effective doctor is the
        // visit's assigned doctor once one exists (reassignment), otherwise the slot's doctor.
        var appointmentStarts = await _db.Appointments
            .AsNoTracking()
            .Where(a =>
                a.Id != excludeAppointment &&
                a.Slot != null &&
                a.Slot.StartsAt != null &&
                a.Slot.StartsAt >= dayStart &&
                a.Slot.StartsAt < dayEnd &&
                (a.Status == null || a.Status.ToUpper() != CancelledStatus) &&
                (_db.Visits.Any(v =>
                     v.AppointmentId == a.Id &&
                     v.Id != excludeVisit &&
                     v.AssignedDoctorId == doctorId) ||
                 (a.Slot.DoctorId == doctorId &&
                  !_db.Visits.Any(v =>
                      v.AppointmentId == a.Id &&
                      v.Id != excludeVisit &&
                      v.AssignedDoctorId != null))))
            .Select(a => a.Slot!.StartsAt!.Value)
            .ToListAsync(ct);

        // Walk-ins have no appointment; each visit is one unit, counted by arrival time.
        var visitStarts = await _db.Visits
            .AsNoTracking()
            .Where(v =>
                v.Id != excludeVisit &&
                v.AppointmentId == null &&
                v.AssignedDoctorId == doctorId &&
                v.CheckedInAt != null &&
                v.CheckedInAt >= dayStart &&
                v.CheckedInAt < dayEnd &&
                (v.Status == null || v.Status.ToUpper() != CancelledStatus))
            .Select(v => v.CheckedInAt!.Value)
            .ToListAsync(ct);

        var dailyUsed = appointmentStarts.Count + visitStarts.Count;
        var shiftUsed = appointmentStarts.Count(t => t >= shiftStart && t < shiftEnd)
                        + visitStarts.Count(t => t >= shiftStart && t < shiftEnd);

        return new DoctorCapacityUsage(
            DoctorId: doctorId,
            Date: date,
            ShiftCode: shiftCode,
            DailyUsed: dailyUsed,
            ShiftUsed: shiftUsed,
            DailyLimit: setting?.DailyLimit,
            ShiftLimit: setting?.ShiftLimit);
    }

    public async Task EnsureWithinAsync(
        long doctorId,
        DateTime scheduledAtLocal,
        long? excludeAppointmentId = null,
        long? excludeVisitId = null,
        CancellationToken ct = default)
    {
        var usage = await EvaluateAsync(doctorId, scheduledAtLocal, excludeAppointmentId, excludeVisitId, ct);

        if (usage.DailyLimit is int dailyLimit && usage.DailyUsed >= dailyLimit)
        {
            throw new ConflictException(
                $"[{DailyCapacityReachedCode}] Bác sĩ đã đạt giới hạn {dailyLimit} bệnh nhân/ngày " +
                $"({usage.DailyUsed}/{dailyLimit}). Vui lòng chọn ngày hoặc bác sĩ khác.");
        }

        if (usage.ShiftLimit is int shiftLimit && usage.ShiftUsed >= shiftLimit)
        {
            var shiftLabel = usage.ShiftCode == "MORNING" ? "ca sáng" : "ca chiều";
            throw new ConflictException(
                $"[{ShiftCapacityReachedCode}] Bác sĩ đã đạt giới hạn {shiftLimit} bệnh nhân/{shiftLabel} " +
                $"({usage.ShiftUsed}/{shiftLimit}). Vui lòng chọn ca hoặc bác sĩ khác.");
        }
    }

    private async Task<DoctorCapacitySetting?> LoadEffectiveSettingAsync(
        long doctorId,
        DateTime nowLocal,
        CancellationToken ct)
        => await _db.DoctorCapacitySettings
            .AsNoTracking()
            .Where(s =>
                s.DoctorId == doctorId &&
                s.EffectiveFrom <= nowLocal &&
                (s.EffectiveTo == null || s.EffectiveTo > nowLocal))
            .OrderByDescending(s => s.EffectiveFrom)
            .ThenByDescending(s => s.Version)
            .ThenByDescending(s => s.Id)
            .FirstOrDefaultAsync(ct);
}
