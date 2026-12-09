using System.Globalization;
using MedFlow.Application.DTOs.Reception;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Appointments;
using MedFlow.Application.Services.Capacity;
using MedFlow.Application.Services.ExaminationSlots;
using MedFlow.Application.Services.Visits;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Reception;

/// <summary>
/// Lễ tân đổi bác sĩ/khung giờ cho lịch hẹn trước check-in (UC24 mở rộng).
/// Chỉ trong CÙNG NGÀY hẹn, cùng dịch vụ, khung giờ OPEN còn chỗ, bác sĩ active và
/// được phân quyền dịch vụ, khác bác sĩ hiện tại.
/// Lõi dời lịch dùng chung <see cref="AppointmentReassignCore"/> với bulk reschedule của admin.
/// </summary>
public sealed class ReceptionAppointmentReassignService : IReceptionAppointmentReassignService
{
    public const string ReassignedAtReceptionAuditAction = "APPOINTMENT_REASSIGNED_AT_RECEPTION";

    private const int MaxAlternativeSlots = 10;
    private const int MinReasonLength = 1;
    private const int MaxReasonLength = 500;

    private const string AppointmentNotFoundMessage =
        "[APPOINTMENT_NOT_FOUND] " + ReceptionAccessGuard.AppointmentNotFoundMessage;

    private readonly IApplicationDbContext _db;
    private readonly TimeProvider _timeProvider;
    private readonly IDoctorCapacityGuard? _capacityGuard;

    public ReceptionAppointmentReassignService(
        IApplicationDbContext db,
        TimeProvider? timeProvider = null,
        IDoctorCapacityGuard? capacityGuard = null)
    {
        _db = db;
        _timeProvider = timeProvider ?? TimeProvider.System;
        _capacityGuard = capacityGuard;
    }

    public async Task<IReadOnlyList<ReceptionAlternativeSlotDto>> GetAlternativeSlotsAsync(
        long actorUserId,
        string idOrCode,
        CancellationToken ct = default)
    {
        var actor = await ReceptionAccessGuard.RequireAsync(
            _db,
            actorUserId,
            _timeProvider,
            "Người dùng không có quyền đổi bác sĩ cho lịch hẹn tại quầy tiếp đón.",
            ct);

        var appointment = await LoadAppointmentAsync(idOrCode, tracker: false, ct);
        EnsureSameHospital(appointment, actor.HospitalId);

        var sourceSlot = appointment.Slot!;
        var sourceStatus = AppointmentBookingRules.NormalizeStatusKey(appointment.Status);
        if (!IsModifiableAppointmentStatus(sourceStatus))
        {
            throw new ConflictException(
                "[REASSIGN_SOURCE_NOT_MODIFIABLE] Lịch hẹn đã check-in/hủy hoặc không còn ở trạng thái có thể đổi bác sĩ.");
        }

        if (!sourceSlot.ServiceId.HasValue || sourceSlot.StartsAt is null)
        {
            throw new ConflictException("[REASSIGN_SOURCE_INVALID] Lịch hẹn chưa gắn khung giờ/dịch vụ khám hợp lệ để đổi bác sĩ.");
        }

        var nowLocal = AppointmentBookingRules.GetVietnamNow(_timeProvider);
        var sourceDate = DateOnly.FromDateTime(sourceSlot.StartsAt.Value);
        var dayStart = sourceDate.ToDateTime(TimeOnly.MinValue, DateTimeKind.Unspecified);
        var dayEnd = dayStart.AddDays(1);
        var serviceId = sourceSlot.ServiceId.Value;
        var sourceDoctorId = sourceSlot.DoctorId;

        var candidates = await _db.ExaminationSlots
            .AsNoTracking()
            .Include(s => s.Doctor).ThenInclude(d => d!.Staff)
            .Include(s => s.Service)
            .Include(s => s.Room).ThenInclude(r => r!.Department)
            .Where(s =>
                s.ServiceId == serviceId &&
                s.Status != null &&
                s.Status.ToUpper() == "OPEN" &&
                s.DoctorId != null &&
                (sourceDoctorId == null || s.DoctorId != sourceDoctorId) &&
                s.StartsAt != null &&
                s.StartsAt.Value >= nowLocal &&
                s.StartsAt.Value >= dayStart &&
                s.StartsAt.Value < dayEnd)
            .ToListAsync(ct);

        if (candidates.Count == 0)
        {
            return [];
        }

        var candidateDoctorIds = candidates
            .Select(s => s.DoctorId!.Value)
            .Distinct()
            .ToList();
        var authorizedSet = await DoctorServiceEligibility.LoadActiveAuthorizedDoctorIdsAsync(
            _db,
            candidateDoctorIds,
            serviceId,
            ct) ?? [];

        var slotIds = candidates.Select(s => s.Id).ToList();
        var activeCounts = await _db.Appointments
            .AsNoTracking()
            .Where(a => a.SlotId != null &&
                        slotIds.Contains(a.SlotId.Value) &&
                        (a.Status == null ||
                         (a.Status.ToUpper() != AppointmentBookingRules.CancelledStatus &&
                          a.Status.ToUpper() != AppointmentBookingRules.NoShowStatus)))
            .GroupBy(a => a.SlotId!.Value)
            .Select(g => new { SlotId = g.Key, Count = g.Count() })
            .ToDictionaryAsync(x => x.SlotId, x => x.Count, ct);

        var sourceStart = sourceSlot.StartsAt.Value;
        return candidates
            .Where(candidate => ExaminationSlotAdminService.ResolveSlotHospitalId(candidate) == actor.HospitalId)
            .Where(candidate => ExaminationSlotAdminService.IsSlotOperationallyActive(candidate))
            .Where(candidate => authorizedSet.Contains(candidate.DoctorId!.Value))
            .Select(candidate =>
            {
                var capacity = candidate.Capacity ?? 0;
                var occupied = activeCounts.GetValueOrDefault(candidate.Id);
                int? remaining = capacity > 0 ? Math.Max(0, capacity - occupied) : null;
                return new { Candidate = candidate, Remaining = remaining };
            })
            .Where(x => x.Remaining is null or > 0)
            .OrderBy(x => Math.Abs((x.Candidate.StartsAt!.Value - sourceStart).TotalSeconds))
            .ThenBy(x => x.Candidate.StartsAt)
            .ThenBy(x => x.Candidate.Id)
            .Take(MaxAlternativeSlots)
            .Select(x => MapAlternativeSlot(x.Candidate, x.Remaining))
            .ToList();
    }

    public async Task<ReceptionReassignSlotResponseDto> ReassignSlotAsync(
        long actorUserId,
        string idOrCode,
        ReceptionReassignSlotRequest request,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(request);

        var reason = request.Reason?.Trim();
        if (string.IsNullOrEmpty(reason) || reason.Length < MinReasonLength)
        {
            throw new ValidationException("[REASSIGN_REASON_REQUIRED] Vui lòng nhập lý do đổi bác sĩ.");
        }

        if (reason.Length > MaxReasonLength)
        {
            throw new ValidationException("[REASSIGN_REASON_TOO_LONG] Lý do đổi bác sĩ không được vượt quá 500 ký tự.");
        }

        var targetSlotId = request.TargetSlotId ?? 0;
        if (targetSlotId <= 0)
        {
            throw new ValidationException("[REASSIGN_INVALID_TARGET] Vui lòng chọn khung giờ đích hợp lệ.");
        }

        var actor = await ReceptionAccessGuard.RequireAsync(
            _db,
            actorUserId,
            _timeProvider,
            "Người dùng không có quyền đổi bác sĩ cho lịch hẹn tại quầy tiếp đón.",
            ct);

        var appointment = await LoadAppointmentAsync(idOrCode, tracker: true, ct);
        EnsureSameHospital(appointment, actor.HospitalId);

        var sourceSlot = appointment.Slot!;
        var normalizedStatus = AppointmentBookingRules.NormalizeStatusKey(appointment.Status);
        if (!IsModifiableAppointmentStatus(normalizedStatus))
        {
            throw new ConflictException(
                "[REASSIGN_SOURCE_NOT_MODIFIABLE] Chỉ có thể đổi bác sĩ cho lịch hẹn BOOKED/CONFIRMED/PENDING chưa check-in.");
        }

        if (!sourceSlot.ServiceId.HasValue || sourceSlot.StartsAt is null)
        {
            throw new ConflictException("[REASSIGN_SOURCE_INVALID] Lịch hẹn chưa gắn khung giờ/dịch vụ khám hợp lệ để đổi bác sĩ.");
        }

        var hasVisit = await _db.Visits
            .AsNoTracking()
            .AnyAsync(v => v.AppointmentId == appointment.Id, ct);
        if (hasVisit)
        {
            throw new ConflictException("[REASSIGN_ALREADY_CHECKED_IN] Lịch hẹn đã có lượt khám, không thể đổi bác sĩ tại quầy.");
        }

        var target = await _db.ExaminationSlots
            .Include(s => s.Doctor).ThenInclude(d => d!.Staff)
            .Include(s => s.Service)
            .Include(s => s.Room).ThenInclude(r => r!.Department)
            .FirstOrDefaultAsync(s => s.Id == targetSlotId, ct)
            ?? throw new NotFoundException($"[REASSIGN_TARGET_NOT_FOUND] Không tìm thấy khung giờ đích SLT-{targetSlotId:D3}.");

        var nowLocal = AppointmentBookingRules.GetVietnamNow(_timeProvider);
        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var serviceId = sourceSlot.ServiceId.Value;

        var targetHospitalId = ExaminationSlotAdminService.ResolveSlotHospitalId(target);
        if (!targetHospitalId.HasValue || targetHospitalId.Value != actor.HospitalId)
        {
            throw new ValidationException("[REASSIGN_TARGET_WRONG_HOSPITAL] Khung giờ đích không thuộc cơ sở y tế của bạn.");
        }

        if (target.ServiceId != serviceId)
        {
            throw new ValidationException("[REASSIGN_DIFFERENT_SERVICE] Khung giờ đích phải cùng dịch vụ với lịch hẹn hiện tại.");
        }

        if (DateOnly.FromDateTime(target.StartsAt!.Value) != DateOnly.FromDateTime(sourceSlot.StartsAt.Value))
        {
            throw new ValidationException("[REASSIGN_DIFFERENT_DAY] Chỉ được đổi sang khung giờ trong cùng ngày hẹn.");
        }

        var targetStatus = AppointmentBookingRules.NormalizeStatusKey(target.Status);
        if (!string.Equals(targetStatus, "OPEN", StringComparison.OrdinalIgnoreCase))
        {
            throw new ConflictException($"[REASSIGN_SLOT_CLOSED] Khung giờ SLT-{target.Id:D3} đã đóng, không thể đổi lịch hẹn sang.");
        }

        if (target.EndsAt is null || target.StartsAt.Value <= nowLocal)
        {
            throw new ValidationException($"[REASSIGN_SLOT_STARTED] Khung giờ SLT-{target.Id:D3} đã bắt đầu hoặc không hợp lệ để đổi lịch.");
        }

        if (target.DoctorId is null ||
            (sourceSlot.DoctorId.HasValue && target.DoctorId.Value == sourceSlot.DoctorId.Value))
        {
            throw new ValidationException("[REASSIGN_SAME_DOCTOR] Khung giờ đích phải do bác sĩ khác phụ trách.");
        }

        if (!ExaminationSlotAdminService.IsSlotOperationallyActive(target))
        {
            throw new ConflictException(
                $"[REASSIGN_SLOT_UNAVAILABLE] Khung giờ SLT-{target.Id:D3} không còn khả dụng (bác sĩ/phòng/dịch vụ không hoạt động).");
        }

        var isDoctorAuthorized = await DoctorServiceEligibility.HasActiveAuthorizationAsync(
            _db,
            target.DoctorId.Value,
            serviceId,
            ct);
        if (!isDoctorAuthorized)
        {
            throw new ValidationException("[REASSIGN_DOCTOR_UNAUTHORIZED] Bác sĩ của khung giờ đích chưa được phân quyền dịch vụ khám này.");
        }

        // Cùng service_id nên đơn giá khám không đổi; schema hiện không có giá riêng theo bác sĩ.
        var hospitalId = targetHospitalId.Value;

        await using var tx = await AppointmentBookingService.BeginTransactionSafeAsync(_db, ct);
        try
        {
            // ADR-0059 canonical order: doctors (05) before examination_slots (07).
            // Lock the target doctor row FIRST so the doctor-level capacity check
            // (EnsureWithinAsync below) serializes with other writers of the same doctor
            // (walk-in, online booking, doctor-dispatch). Without this lock two concurrent
            // reassigns targeting the same doctor can both read usage below the limit and both
            // insert, overbooking the doctor past freshly-freed NO_SHOW capacity.
            await _db.TryLockDoctorsForUpdateAsync([target.DoctorId!.Value], ct);
            var slotIdsToLock = new[] { sourceSlot.Id, target.Id }.Distinct().OrderBy(id => id).ToList();
            await _db.TryLockSlotsForUpdateAsync(slotIdsToLock, ct);
            await _db.TryLockAppointmentForUpdateAsync(appointment.Id, ct);

            if (_db is DbContext efDb && AppointmentBookingService.IsRelationalDatabase(_db))
            {
                efDb.ChangeTracker.Clear();
            }

            var lockedSource = await _db.Appointments
                .Include(a => a.Slot).ThenInclude(s => s!.Service)
                .Include(a => a.Slot).ThenInclude(s => s!.Doctor)
                .Include(a => a.Slot).ThenInclude(s => s!.Room)
                .FirstOrDefaultAsync(a => a.Id == appointment.Id, ct)
                ?? throw new NotFoundException($"[REASSIGN_SOURCE_CHANGED] Không tìm thấy lịch hẹn {idOrCode.Trim()} sau khi khoá.");

            var lockedStatus = AppointmentBookingRules.NormalizeStatusKey(lockedSource.Status);
            if (!IsModifiableAppointmentStatus(lockedStatus) || lockedSource.SlotId != sourceSlot.Id)
            {
                throw new ConflictException(
                    "[REASSIGN_SOURCE_CHANGED] Lịch hẹn vừa được cập nhật bởi thao tác khác. Vui lòng tải lại và thử lại.");
            }

            var lockedTarget = await _db.ExaminationSlots
                .Include(s => s.Doctor).ThenInclude(d => d!.Staff)
                .Include(s => s.Service)
                .Include(s => s.Room)
                .FirstOrDefaultAsync(s => s.Id == target.Id, ct)
                ?? throw new NotFoundException($"[REASSIGN_TARGET_NOT_FOUND] Không tìm thấy khung giờ đích SLT-{target.Id:D3}.");

            if (!string.Equals(
                    AppointmentBookingRules.NormalizeStatusKey(lockedTarget.Status),
                    "OPEN",
                    StringComparison.OrdinalIgnoreCase))
            {
                throw new ConflictException($"[REASSIGN_SLOT_CLOSED] Khung giờ SLT-{lockedTarget.Id:D3} vừa đóng. Vui lòng chọn khung giờ khác.");
            }

            if (lockedTarget.DoctorId != target.DoctorId)
            {
                // The doctor row we hold the FOR UPDATE lock on (pre-lock read) no longer matches
                // the slot's doctor — bail out so the caller retries against fresh state. Matches
                // the post-lock doctor-consistency guard used in online booking.
                throw new ConflictException(
                    "[REASSIGN_TARGET_CHANGED] Khung giờ đích vừa được cập nhật bởi thao tác khác. Vui lòng tải lại và thử lại.");
            }

            var capacity = lockedTarget.Capacity ?? 0;
            if (capacity > 0)
            {
                var occupied = await _db.Appointments
                    .AsNoTracking()
                    .CountAsync(a => a.SlotId == lockedTarget.Id &&
                                     (a.Status == null ||
                                      (a.Status.ToUpper() != AppointmentBookingRules.CancelledStatus &&
                                       a.Status.ToUpper() != AppointmentBookingRules.NoShowStatus)), ct);
                if (occupied + 1 > capacity)
                {
                    throw new ConflictException(
                        $"[REASSIGN_SLOT_FULL] Khung giờ SLT-{lockedTarget.Id:D3} đã đủ chỗ ({occupied}/{capacity}). Vui lòng chọn khung giờ khác.");
                }
            }

            if (_capacityGuard is not null &&
                lockedTarget.DoctorId is long capacityDoctorId &&
                lockedTarget.StartsAt is DateTime capacityStartsAt)
            {
                await _capacityGuard.EnsureWithinAsync(
                    capacityDoctorId,
                    capacityStartsAt,
                    excludeAppointmentId: lockedSource.Id,
                    ct: ct);
            }

            var replacement = await AppointmentReassignCore.PrepareMoveToSlotAsync(
                _db,
                lockedSource,
                lockedTarget,
                actorUserId,
                nowLocal,
                nowUtc,
                hospitalId,
                reason,
                "Hủy gửi nhắc lịch do lễ tân đổi bác sĩ tại quầy.",
                $"Hủy lượt xếp hàng đặt trước do lễ tân đổi bác sĩ tại quầy: {reason}",
                "[REASSIGN_SOURCE_CHANGED] Lịch hẹn vừa được cập nhật bởi thao tác khác. Vui lòng tải lại và thử lại.",
                clearSourceRescheduleMarker: true,
                ipAddress,
                ct);

            await _db.SaveChangesAsync(ct);

            await AppointmentReassignCore.FinalizeMoveToSlotAsync(
                _db,
                lockedSource,
                replacement,
                lockedTarget,
                actorUserId,
                hospitalId,
                nowLocal,
                nowUtc,
                reason,
                ReassignedAtReceptionAuditAction,
                notifyPatients: true,
                ipAddress,
                ct);

            await _db.SaveChangesAsync(ct);
            if (tx is not null)
            {
                await tx.CommitAsync(ct);
            }

            var doctorName = FormatDoctorName(lockedTarget.Doctor);
            return new ReceptionReassignSlotResponseDto(
                AppointmentId: lockedSource.Id,
                AppointmentCode: DescribeAppointment(lockedSource),
                NewAppointmentId: replacement.Id,
                NewAppointmentCode: replacement.AppointmentCode!,
                NewSlotId: lockedTarget.Id,
                DoctorId: lockedTarget.DoctorId!.Value,
                DoctorName: doctorName,
                RoomCode: lockedTarget.Room?.RoomCode ?? string.Empty,
                RoomName: lockedTarget.Room?.Name ?? string.Empty,
                StartsAt: lockedTarget.StartsAt!.Value,
                TimeRange: VisitTicketService.FormatScheduledTimeRange(lockedTarget) ?? string.Empty,
                Status: replacement.Status ?? AppointmentBookingRules.BookedStatus);
        }
        catch (Exception ex) when (AppointmentBookingService.IsConcurrencyOrLockConflict(ex))
        {
            await AppointmentBookingService.RollbackAndClearTrackerAsync(_db, tx, ct);
            throw new ConflictException("[REASSIGN_CONCURRENT] Lịch hẹn hoặc khung giờ khám đang được thao tác đồng thời. Vui lòng tải lại và thử lại.");
        }
    }

    private async Task<Appointment> LoadAppointmentAsync(
        string? idOrCode,
        bool tracker,
        CancellationToken ct)
    {
        var (trimmedIdentifier, parsedId, parsedCode) =
            AppointmentBookingRules.ParseAppointmentIdentifier(idOrCode);

        IQueryable<Appointment> query = tracker ? _db.Appointments : _db.Appointments.AsNoTracking();
        var appointment = parsedId.HasValue
            ? await query
                .Include(a => a.Patient)
                .Include(a => a.Slot).ThenInclude(s => s!.Service)
                .Include(a => a.Slot).ThenInclude(s => s!.Doctor).ThenInclude(d => d!.Staff)
                .Include(a => a.Slot).ThenInclude(s => s!.Room)
                .FirstOrDefaultAsync(a => a.Id == parsedId.Value, ct)
            : await query
                .Include(a => a.Patient)
                .Include(a => a.Slot).ThenInclude(s => s!.Service)
                .Include(a => a.Slot).ThenInclude(s => s!.Doctor).ThenInclude(d => d!.Staff)
                .Include(a => a.Slot).ThenInclude(s => s!.Room)
                .FirstOrDefaultAsync(
                    a => a.AppointmentCode != null && a.AppointmentCode.ToUpper() == parsedCode,
                    ct);

        return appointment
            ?? throw new NotFoundException(AppointmentNotFoundMessage);
    }

    private static void EnsureSameHospital(Appointment appointment, long actorHospitalId)
    {
        if (appointment.Slot is null)
        {
            throw new NotFoundException(AppointmentNotFoundMessage);
        }

        var hospitalId = ExaminationSlotAdminService.ResolveSlotHospitalId(appointment.Slot);
        if (!hospitalId.HasValue || hospitalId.Value != actorHospitalId)
        {
            throw new NotFoundException(AppointmentNotFoundMessage);
        }
    }

    private static bool IsModifiableAppointmentStatus(string? status)
        => string.IsNullOrWhiteSpace(status)
           || status.Trim().ToUpperInvariant() is "BOOKED" or "CONFIRMED" or "PENDING";

    private static ReceptionAlternativeSlotDto MapAlternativeSlot(
        ExaminationSlot slot,
        int? remainingSlots)
    {
        var startsAt = slot.StartsAt!.Value;
        var shift = startsAt.TimeOfDay < AppointmentBookingRules.AfternoonShiftStart
            ? "MORNING"
            : "AFTERNOON";

        return new ReceptionAlternativeSlotDto(
            SlotId: slot.Id,
            DoctorId: slot.DoctorId!.Value,
            DoctorName: FormatDoctorName(slot.Doctor),
            RoomCode: slot.Room?.RoomCode ?? string.Empty,
            RoomName: slot.Room?.Name ?? string.Empty,
            StartsAt: startsAt,
            TimeRange: VisitTicketService.FormatScheduledTimeRange(slot) ?? string.Empty,
            Shift: shift,
            RemainingSlots: remainingSlots);
    }

    private static string FormatDoctorName(Doctor? doctor)
    {
        if (!string.IsNullOrWhiteSpace(doctor?.Staff?.FullName))
        {
            return doctor.Staff.FullName.Trim();
        }

        return !string.IsNullOrWhiteSpace(doctor?.DoctorCode)
            ? $"Bác sĩ {doctor.DoctorCode}"
            : "Bác sĩ phụ trách";
    }

    private static string DescribeAppointment(Appointment appointment)
        => string.IsNullOrWhiteSpace(appointment.AppointmentCode)
            ? $"APT-{appointment.Id:D4}"
            : appointment.AppointmentCode;
}
