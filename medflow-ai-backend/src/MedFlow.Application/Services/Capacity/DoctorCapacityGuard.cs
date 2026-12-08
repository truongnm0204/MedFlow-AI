using MedFlow.Application.Common.Time;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Services.Appointments;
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

    /// <summary>
    /// Evaluates the same day/shift rules for many doctors with a bounded number of queries.
    /// Used by dispatch/list screens that need capacity for every candidate before paging.
    /// </summary>
    Task<IReadOnlyDictionary<long, DoctorCapacityUsage>> EvaluateManyAsync(
        IReadOnlyCollection<long> doctorIds,
        DateTime scheduledAtLocal,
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

        var usages = await EvaluateManyInternalAsync(
            [doctorId],
            scheduledAtLocal,
            excludeAppointmentId,
            excludeVisitId,
            ct);

        return usages[doctorId];
    }

    public async Task<IReadOnlyDictionary<long, DoctorCapacityUsage>> EvaluateManyAsync(
        IReadOnlyCollection<long> doctorIds,
        DateTime scheduledAtLocal,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(doctorIds);

        if (doctorIds.Any(doctorId => doctorId <= 0))
        {
            throw new ValidationException("Danh sách bác sĩ kiểm tra công suất không hợp lệ.");
        }

        var distinctDoctorIds = doctorIds.Distinct().OrderBy(doctorId => doctorId).ToArray();
        if (distinctDoctorIds.Length == 0)
        {
            return new Dictionary<long, DoctorCapacityUsage>();
        }

        return await EvaluateManyInternalAsync(
            distinctDoctorIds,
            scheduledAtLocal,
            excludeAppointmentId: null,
            excludeVisitId: null,
            ct);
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

    private async Task<IReadOnlyDictionary<long, DoctorCapacityUsage>> EvaluateManyInternalAsync(
        IReadOnlyCollection<long> doctorIds,
        DateTime scheduledAtLocal,
        long? excludeAppointmentId,
        long? excludeVisitId,
        CancellationToken ct)
    {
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

        var settings = await LoadEffectiveSettingsAsync(doctorIds, nowLocal, ct);

        var excludeAppointment = excludeAppointmentId ?? 0L;
        var excludeVisit = excludeVisitId ?? 0L;

        // Appointment is the capacity unit for scheduled care. Its effective doctor is the
        // visit's assigned doctor once one exists (reassignment), otherwise the slot's doctor.
        var appointments = await _db.Appointments
            .AsNoTracking()
            .Where(a =>
                a.Id != excludeAppointment &&
                a.Slot != null &&
                a.Slot.StartsAt != null &&
                a.Slot.StartsAt >= dayStart &&
                a.Slot.StartsAt < dayEnd &&
                (a.Status == null || (a.Status.ToUpper() != AppointmentBookingRules.CancelledStatus && a.Status.ToUpper() != AppointmentBookingRules.NoShowStatus)) &&
                ((a.Slot.DoctorId != null && doctorIds.Contains(a.Slot.DoctorId.Value)) ||
                 _db.Visits.Any(v =>
                     v.AppointmentId == a.Id &&
                     v.Id != excludeVisit &&
                     v.AssignedDoctorId != null &&
                     doctorIds.Contains(v.AssignedDoctorId.Value))))
            .Select(a => new
            {
                AppointmentId = a.Id,
                StartsAt = a.Slot!.StartsAt!.Value,
                SlotDoctorId = a.Slot.DoctorId,
            })
            .ToListAsync(ct);

        var appointmentIds = appointments.Select(a => a.AppointmentId).ToList();
        var assignedVisits = new List<(long AppointmentId, long? AssignedDoctorId)>();
        if (appointmentIds.Count > 0)
        {
            var visitRows = await _db.Visits
                .AsNoTracking()
                .Where(v =>
                    v.AppointmentId != null &&
                    appointmentIds.Contains(v.AppointmentId.Value) &&
                    v.Id != excludeVisit)
                .Select(v => new
                {
                    AppointmentId = v.AppointmentId!.Value,
                    AssignedDoctorId = v.AssignedDoctorId,
                })
                .ToListAsync(ct);

            assignedVisits.AddRange(visitRows.Select(v => (v.AppointmentId, v.AssignedDoctorId)));
        }

        var assignmentsByAppointment = assignedVisits
            .Where(v => v.AssignedDoctorId.HasValue)
            .GroupBy(v => v.AppointmentId)
            .ToDictionary(
                group => group.Key,
                group => group.Select(v => v.AssignedDoctorId!.Value).Distinct().ToArray());

        var startsByDoctorId = doctorIds.ToDictionary(doctorId => doctorId, _ => new List<DateTime>());

        foreach (var appointment in appointments)
        {
            if (assignmentsByAppointment.TryGetValue(appointment.AppointmentId, out var assignedDoctorIds))
            {
                foreach (var assignedDoctorId in assignedDoctorIds)
                {
                    if (startsByDoctorId.TryGetValue(assignedDoctorId, out var assignedStarts))
                    {
                        assignedStarts.Add(appointment.StartsAt);
                    }
                }

                continue;
            }

            if (appointment.SlotDoctorId is long slotDoctorId &&
                startsByDoctorId.TryGetValue(slotDoctorId, out var slotStarts))
            {
                slotStarts.Add(appointment.StartsAt);
            }
        }

        // Walk-ins have no appointment; each visit is one unit, counted by arrival time.
        var walkInStarts = await _db.Visits
            .AsNoTracking()
            .Where(v =>
                v.Id != excludeVisit &&
                v.AppointmentId == null &&
                v.AssignedDoctorId != null &&
                doctorIds.Contains(v.AssignedDoctorId.Value) &&
                v.CheckedInAt != null &&
                v.CheckedInAt >= dayStart &&
                v.CheckedInAt < dayEnd &&
                (v.Status == null || (v.Status.ToUpper() != AppointmentBookingRules.CancelledStatus && v.Status.ToUpper() != AppointmentBookingRules.NoShowStatus)))
            .Select(v => new
            {
                DoctorId = v.AssignedDoctorId!.Value,
                CheckedInAt = v.CheckedInAt!.Value,
            })
            .ToListAsync(ct);

        foreach (var walkIn in walkInStarts)
        {
            startsByDoctorId[walkIn.DoctorId].Add(walkIn.CheckedInAt);
        }

        var usages = new Dictionary<long, DoctorCapacityUsage>(doctorIds.Count);
        foreach (var doctorId in doctorIds)
        {
            var starts = startsByDoctorId[doctorId];
            var setting = settings.GetValueOrDefault(doctorId);
            var dailyUsed = starts.Count;
            var shiftUsed = starts.Count(t => t >= shiftStart && t < shiftEnd);

            usages[doctorId] = new DoctorCapacityUsage(
                DoctorId: doctorId,
                Date: date,
                ShiftCode: shiftCode,
                DailyUsed: dailyUsed,
                ShiftUsed: shiftUsed,
                DailyLimit: setting?.DailyLimit,
                ShiftLimit: setting?.ShiftLimit);
        }

        return usages;
    }

    private async Task<IReadOnlyDictionary<long, DoctorCapacitySetting>> LoadEffectiveSettingsAsync(
        IReadOnlyCollection<long> doctorIds,
        DateTime nowLocal,
        CancellationToken ct)
    {
        var rows = await _db.DoctorCapacitySettings
            .AsNoTracking()
            .Where(s =>
                doctorIds.Contains(s.DoctorId) &&
                s.EffectiveFrom <= nowLocal &&
                (s.EffectiveTo == null || s.EffectiveTo > nowLocal))
            .ToListAsync(ct);

        return rows
            .GroupBy(s => s.DoctorId)
            .ToDictionary(
                group => group.Key,
                group => group
                    .OrderByDescending(s => s.EffectiveFrom)
                    .ThenByDescending(s => s.Version)
                    .ThenByDescending(s => s.Id)
                    .First());
    }
}
