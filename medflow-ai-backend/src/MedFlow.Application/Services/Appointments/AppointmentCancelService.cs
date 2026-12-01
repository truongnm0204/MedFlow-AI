using System.Globalization;
using MedFlow.Application.DTOs.Appointments;
using MedFlow.Application.DTOs.Reception;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Notifications;
using MedFlow.Application.Services.Policies;
using MedFlow.Application.Services.Reception;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Appointments;

public sealed class AppointmentCancelService : IAppointmentCancelService
{
    private const int MinReasonLength = 10;
    private const int MaxReasonLength = 250;
    private const int ReceptionMinReasonLength = 1;
    private const int ReceptionMaxReasonLength = 500;
    private const string AuditAction = "APPOINTMENT_CANCEL";

    public const string CancelledAtReceptionAuditAction = "APPOINTMENT_CANCELLED_AT_RECEPTION";

    private readonly IApplicationDbContext _db;
    private readonly IAppointmentPolicyService _policyService;
    private readonly IAppointmentBookingLock _bookingLock;
    private readonly IAuditLogger _audit;
    private readonly IAppointmentDetailService _detailService;
    private readonly TimeProvider _timeProvider;
    private readonly IRealtimeNotificationPublisher _realtimePublisher;
    private readonly IRealtimeAccessRevoker _accessRevoker;

    public AppointmentCancelService(
        IApplicationDbContext db,
        IAppointmentPolicyService policyService,
        IAppointmentBookingLock bookingLock,
        IAuditLogger audit,
        IAppointmentDetailService detailService,
        TimeProvider timeProvider,
        IRealtimeNotificationPublisher? realtimePublisher = null,
        IRealtimeAccessRevoker? accessRevoker = null)
    {
        _db = db;
        _policyService = policyService;
        _bookingLock = bookingLock;
        _audit = audit;
        _detailService = detailService;
        _timeProvider = timeProvider;
        _realtimePublisher = realtimePublisher ?? MedFlow.Application.Services.Realtime.NullRealtimeNotificationPublisher.Instance;
        _accessRevoker = accessRevoker ?? MedFlow.Application.Services.Realtime.NullRealtimeAccessRevoker.Instance;
    }

    public async Task<AppointmentDetailDto> CancelMyAppointmentAsync(
        long userId,
        string? idOrCode,
        CancelAppointmentRequest? request,
        string? ipAddress,
        CancellationToken ct = default)
    {
        if (userId <= 0)
            throw new UnauthorizedAccessException("Thông tin định danh người dùng không hợp lệ.");

        var (trimmedIdentifier, appointmentId, appointmentCode) = AppointmentReadModel.ParseIdentifier(idOrCode);

        var reason = request?.CancellationReason?.Trim();
        if (string.IsNullOrEmpty(reason) || reason.Length < MinReasonLength)
            throw new ValidationException("Vui lòng nhập lý do hủy lịch tối thiểu 10 ký tự.");

        if (reason.Length > MaxReasonLength)
            throw new ValidationException("Lý do hủy lịch không được vượt quá 250 ký tự.");

        var nowLocal = AppointmentBookingRules.GetVietnamNow(_timeProvider);
        var today = DateOnly.FromDateTime(nowLocal);

        var owned = await AppointmentBookingRules.LoadOwnedPatientsAsync(_db, userId, nowLocal, ct);
        var scope = AppointmentReadModel.BuildScopeMembers(owned.Self, owned.FamilyLinks, today);

        var query = _db.Appointments
            .AsNoTracking()
            .Include(a => a.Slot)
                .ThenInclude(s => s!.Service)
            .Include(a => a.Slot)
                .ThenInclude(s => s!.Doctor)
            .Include(a => a.Slot)
                .ThenInclude(s => s!.Room);

        var appointment = appointmentId.HasValue
            ? await query.FirstOrDefaultAsync(a => a.Id == appointmentId.Value, ct)
            : await query.FirstOrDefaultAsync(
                a => a.AppointmentCode != null && a.AppointmentCode.ToUpper() == appointmentCode,
                ct);

        if (appointment is null)
            throw new NotFoundException("Appointment", trimmedIdentifier);

        if (!appointment.PatientId.HasValue || !scope.Any(m => m.Patient.Id == appointment.PatientId.Value))
            throw new ForbiddenException("Bạn không có quyền hủy lịch hẹn này.");

        if (appointment.Slot is null || appointment.SlotId is null || appointment.Slot.StartsAt is null || appointment.Slot.EndsAt is null)
            throw new NotFoundException("Appointment", trimmedIdentifier);

        var initialSlot = appointment.Slot;
        var patientId = appointment.PatientId.Value;
        var hospitalId = initialSlot.Service?.HospitalId
            ?? initialSlot.Room?.HospitalId
            ?? initialSlot.Doctor?.HospitalId
            ?? 0L;
        var policy = await _policyService.GetEffectiveAsync(hospitalId, ct);
        var (preLockRootId, _) = await AppointmentRescheduleService.ResolveLineageRescheduleStateAsync(_db, appointment, ct);

        var outcome = await ExecuteCancellationCoreAsync(
            actorUserId: userId,
            appointment: appointment,
            initialSlot: initialSlot,
            patientId: patientId,
            reason: reason,
            nowLocal: nowLocal,
            nowUtc: _timeProvider.GetUtcNow().UtcDateTime,
            preLockRootId: preLockRootId,
            hospitalId: hospitalId,
            auditAction: AuditAction,
            reminderCancellationMessage: "Hủy gửi nhắc lịch do bệnh nhân đã hủy lịch hẹn.",
            queueCancellationReason: $"Hủy lượt xếp hàng đặt trước do bệnh nhân hủy lịch hẹn: {reason}",
            enforceCancelWindow: true,
            cancelMinimumHours: policy.CancelMinimumHours,
            receptionStaffFlow: false,
            ipAddress: ipAddress,
            ct: ct);

        await MedFlow.Application.Services.Realtime.RealtimePublishSafeExtensions.TryPublishQueueChangedSafeAsync(
            _realtimePublisher,
            new MedFlow.Application.DTOs.Realtime.QueueChangedNotification(
                HospitalId: outcome.HospitalId,
                RoomId: outcome.RoomId,
                AppointmentId: outcome.AppointmentId),
            ct);
        await MedFlow.Application.Services.Realtime.RealtimeRevokeSafeExtensions.TryRevokeAppointmentTrackingSafeAsync(
            _accessRevoker,
            outcome.AppointmentId,
            ct);

        return await _detailService.GetMyAppointmentDetailAsync(userId, outcome.AppointmentId.ToString(CultureInfo.InvariantCulture), ct);
    }

    public async Task<ReceptionCancelAppointmentResponseDto> CancelAppointmentAtReceptionAsync(
        long actorUserId,
        string? idOrCode,
        ReceptionCancelAppointmentRequest? request,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        if (actorUserId <= 0)
            throw new UnauthorizedAccessException("Thông tin định danh người dùng không hợp lệ.");

        var (trimmedIdentifier, parsedId, parsedCode) = AppointmentReadModel.ParseIdentifier(idOrCode);

        var reason = request?.Reason?.Trim();
        if (string.IsNullOrEmpty(reason) || reason.Length < ReceptionMinReasonLength)
            throw new ValidationException("[CANCEL_REASON_REQUIRED] Vui lòng nhập lý do hủy lịch.");

        if (reason.Length > ReceptionMaxReasonLength)
            throw new ValidationException("[CANCEL_REASON_TOO_LONG] Lý do hủy lịch không được vượt quá 500 ký tự.");

        var actor = await ReceptionAccessGuard.RequireAsync(
            _db,
            actorUserId,
            _timeProvider,
            "Người dùng không có quyền hủy lịch hẹn tại quầy tiếp đón.",
            ct);

        var query = _db.Appointments
            .AsNoTracking()
            .Include(a => a.Slot)
                .ThenInclude(s => s!.Service)
            .Include(a => a.Slot)
                .ThenInclude(s => s!.Doctor)
                    .ThenInclude(d => d!.Staff)
            .Include(a => a.Slot)
                .ThenInclude(s => s!.Room);

        var appointment = parsedId.HasValue
            ? await query.FirstOrDefaultAsync(a => a.Id == parsedId.Value, ct)
            : await query.FirstOrDefaultAsync(
                a => a.AppointmentCode != null && a.AppointmentCode.ToUpper() == parsedCode,
                ct);

        if (appointment?.Slot is null || appointment.SlotId is null || appointment.Slot.StartsAt is null)
            throw new NotFoundException("[APPOINTMENT_NOT_FOUND] " + ReceptionAccessGuard.AppointmentNotFoundMessage);

        if (!appointment.PatientId.HasValue)
            throw new NotFoundException("[APPOINTMENT_NOT_FOUND] " + ReceptionAccessGuard.AppointmentNotFoundMessage);

        var hospitalId = appointment.Slot.Service?.HospitalId
            ?? appointment.Slot.Room?.HospitalId
            ?? appointment.Slot.Doctor?.HospitalId
            ?? appointment.Slot.Doctor?.Staff?.HospitalId;

        if (!hospitalId.HasValue || hospitalId.Value != actor.HospitalId)
            throw new NotFoundException("[APPOINTMENT_NOT_FOUND] " + ReceptionAccessGuard.AppointmentNotFoundMessage);

        var normalizedStatus = AppointmentBookingRules.NormalizeStatusKey(appointment.Status);
        if (normalizedStatus == "CHECKED_IN")
            throw new ConflictException("[CANCEL_CHECKED_IN] Lịch hẹn đã check-in, không thể hủy tại quầy.");

        if (normalizedStatus is not ("BOOKED" or "CONFIRMED"))
            throw new ConflictException("[CANCEL_STATUS_INVALID] Chỉ có thể hủy lịch hẹn BOOKED/CONFIRMED chưa check-in.");

        var nowLocal = AppointmentBookingRules.GetVietnamNow(_timeProvider);
        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var (preLockRootId, _) = await AppointmentRescheduleService.ResolveLineageRescheduleStateAsync(_db, appointment, ct);

        var outcome = await ExecuteCancellationCoreAsync(
            actorUserId: actorUserId,
            appointment: appointment,
            initialSlot: appointment.Slot,
            patientId: appointment.PatientId!.Value,
            reason: reason,
            nowLocal: nowLocal,
            nowUtc: nowUtc,
            preLockRootId: preLockRootId,
            hospitalId: hospitalId.Value,
            auditAction: CancelledAtReceptionAuditAction,
            reminderCancellationMessage: "Hủy gửi nhắc lịch do lễ tân hủy lịch hẹn tại quầy.",
            queueCancellationReason: $"Hủy lượt xếp hàng đặt trước do lễ tân hủy lịch hẹn: {reason}",
            enforceCancelWindow: false,
            cancelMinimumHours: 0,
            receptionStaffFlow: true,
            ipAddress: ipAddress,
            ct: ct);

        await MedFlow.Application.Services.Realtime.RealtimePublishSafeExtensions.TryPublishQueueChangedSafeAsync(
            _realtimePublisher,
            new MedFlow.Application.DTOs.Realtime.QueueChangedNotification(
                HospitalId: outcome.HospitalId,
                RoomId: outcome.RoomId,
                AppointmentId: outcome.AppointmentId),
            ct);
        await MedFlow.Application.Services.Realtime.RealtimeRevokeSafeExtensions.TryRevokeAppointmentTrackingSafeAsync(
            _accessRevoker,
            outcome.AppointmentId,
            ct);

        return new ReceptionCancelAppointmentResponseDto(
            AppointmentId: outcome.AppointmentId,
            AppointmentCode: outcome.AppointmentCode,
            Status: AppointmentBookingRules.CancelledStatus,
            CancelledAt: outcome.CancelledAt,
            Reason: reason);
    }

    private sealed record CancellationOutcome(
        long AppointmentId,
        string AppointmentCode,
        DateTime CancelledAt,
        long? RoomId,
        long HospitalId);

    /// <summary>
    /// Hàm lõi huỷ dùng chung cho bệnh nhân tự huỷ và lễ tân huỷ tại quầy:
    /// khoá dòng, kiểm tra trạng thái/lượt khám/hàng đợi, nhả chỗ slot (status CANCELLED),
    /// audit, huỷ nhắc lịch/hàng đợi đặt trước và thông báo bệnh nhân.
    /// </summary>
    private async Task<CancellationOutcome> ExecuteCancellationCoreAsync(
        long actorUserId,
        Appointment appointment,
        ExaminationSlot initialSlot,
        long patientId,
        string reason,
        DateTime nowLocal,
        DateTime nowUtc,
        long preLockRootId,
        long hospitalId,
        string auditAction,
        string reminderCancellationMessage,
        string queueCancellationReason,
        bool enforceCancelWindow,
        int cancelMinimumHours,
        bool receptionStaffFlow,
        string? ipAddress,
        CancellationToken ct)
    {
        await using var tx = await AppointmentBookingService.BeginTransactionSafeAsync(_db, ct);

        string appointmentIdStr;
        long? cancelledRoomId;
        long cancelledAppointmentId;
        DateTime cancelledAt;
        string appointmentCode;

        try
        {
            var doctorIds = initialSlot.DoctorId.HasValue
                ? new[] { initialSlot.DoctorId.Value }
                : Array.Empty<long>();
            var roomIds = initialSlot.RoomId.HasValue
                ? new[] { initialSlot.RoomId.Value }
                : Array.Empty<long>();

            // ADR-0059 strict lock order: patients (02) -> services (04) -> doctors (05) -> hospital_rooms (06) -> examination_slots (07) -> appointments (08)
            await _bookingLock.AcquireBatchAsync(
                patientId,
                initialSlot.ServiceId,
                doctorIds,
                roomIds,
                [initialSlot.Id],
                ct);

            var apptIdsToLock = new[] { preLockRootId, appointment.Id }
                .Distinct()
                .OrderBy(id => id)
                .ToArray();
            await _db.TryLockAppointmentsForUpdateAsync(apptIdsToLock, ct);

            if (AppointmentBookingService.IsRelationalDatabase(_db) && _db is DbContext efDb)
            {
                efDb.ChangeTracker.Clear();
            }

            var tracked = await _db.Appointments.FirstOrDefaultAsync(a => a.Id == appointment.Id, ct)
                ?? throw new NotFoundException("Appointment", appointment.Id.ToString(CultureInfo.InvariantCulture));

            if (tracked.PatientId != patientId || tracked.SlotId != initialSlot.Id)
            {
                throw new ConflictException(WithReceptionCode(
                    receptionStaffFlow,
                    "CANCEL_CONCURRENT",
                    "Lịch hẹn đã được cập nhật bởi thao tác đồng thời. Vui lòng tải lại trước khi hủy."));
            }

            var lockedSlot = await _db.ExaminationSlots
                .AsNoTracking()
                .Include(s => s.Service)
                .Include(s => s.Room)
                .Include(s => s.Doctor)
                .FirstOrDefaultAsync(s => s.Id == initialSlot.Id, ct)
                ?? throw new NotFoundException("ExaminationSlot", initialSlot.Id);

            if (lockedSlot.StartsAt is null)
            {
                throw new ConflictException(WithReceptionCode(
                    receptionStaffFlow,
                    "CANCEL_STATUS_INVALID",
                    "Lịch hẹn ở trạng thái hiện tại không thể hủy."));
            }

            var lockedVisits = await _db.Visits
                .AsNoTracking()
                .Where(v => v.AppointmentId == tracked.Id)
                .OrderByDescending(v => v.Id)
                .ToListAsync(ct);

            var status = AppointmentReadModel.ResolveEffectiveStatus(tracked, lockedVisits.FirstOrDefault());

            if (status == "CANCELLED")
                throw new ConflictException(WithReceptionCode(
                    receptionStaffFlow,
                    "CANCEL_ALREADY_CANCELLED",
                    "Lịch hẹn đã được hủy trước đó."));

            var hasNonCancelledVisit = lockedVisits.Any(v =>
                v.Status == null || !string.Equals(v.Status.Trim(), AppointmentBookingRules.CancelledStatus, StringComparison.OrdinalIgnoreCase));

            var hasActiveQueue = await _db.QueueEntries
                .AsNoTracking()
                .AnyAsync(
                    q => q.AppointmentId == tracked.Id &&
                         (q.VisitId != null ||
                          (q.Status != null && AppointmentBookingService.ServingQueueStatuses.Contains(q.Status.ToUpper()))),
                    ct);

            if (hasNonCancelledVisit)
                throw new ConflictException(WithReceptionCode(
                    receptionStaffFlow,
                    "CANCEL_CHECKED_IN",
                    "Lịch hẹn ở trạng thái hiện tại không thể hủy."));

            if (hasActiveQueue)
                throw new ConflictException(WithReceptionCode(
                    receptionStaffFlow,
                    "CANCEL_QUEUE_ACTIVE",
                    "Lịch hẹn ở trạng thái hiện tại không thể hủy."));

            if (!AppointmentReadModel.IsModifiableStatus(status))
                throw new ConflictException(WithReceptionCode(
                    receptionStaffFlow,
                    "CANCEL_STATUS_INVALID",
                    "Lịch hẹn ở trạng thái hiện tại không thể hủy."));

            if (receptionStaffFlow && status is not ("BOOKED" or "CONFIRMED"))
                throw new ConflictException("[CANCEL_STATUS_INVALID] Chỉ có thể hủy lịch hẹn BOOKED/CONFIRMED chưa check-in.");

            if (enforceCancelWindow &&
                !AppointmentReadModel.IsWithinCancelWindow(lockedSlot.StartsAt.Value, nowLocal, cancelMinimumHours))
                throw new ValidationException($"Chỉ được hủy lịch trước giờ khám tối thiểu {cancelMinimumHours} giờ.");

            var reservedQueueIds = await _db.QueueEntries
                .AsNoTracking()
                .Where(q =>
                    q.AppointmentId == tracked.Id &&
                    q.VisitId == null &&
                    q.Status != null &&
                    q.Status.ToUpper() == "RESERVED")
                .OrderBy(q => q.Id)
                .Select(q => q.Id)
                .ToListAsync(ct);

            if (reservedQueueIds.Count > 0)
            {
                await _db.TryLockQueueEntriesForUpdateAsync(reservedQueueIds, ct);
            }

            tracked.Status = AppointmentBookingRules.CancelledStatus;
            tracked.CancellationReason = reason;
            tracked.CancelledAt = nowLocal;
            tracked.CancelledByUserId = actorUserId;

            cancelledAppointmentId = tracked.Id;
            cancelledRoomId = lockedSlot.RoomId;
            cancelledAt = nowLocal;
            appointmentCode = tracked.AppointmentCode ?? $"APT-{tracked.Id}";
            appointmentIdStr = tracked.Id.ToString(CultureInfo.InvariantCulture);

            _audit.Add(
                actorUserId,
                auditAction,
                "APPOINTMENT",
                appointmentIdStr,
                new
                {
                    tracked.AppointmentCode,
                    PatientId = tracked.PatientId,
                    SlotId = tracked.SlotId,
                    PreviousStatus = status,
                    NewStatus = AppointmentBookingRules.CancelledStatus,
                    Reason = reason,
                },
                ipAddress);

            await AppointmentNotificationComposer.InvalidatePendingRemindersAsync(
                _db,
                tracked.Id,
                reminderCancellationMessage,
                ct);

            await AppointmentNotificationComposer.CancelReservedQueueEntriesForAppointmentAsync(
                _db,
                tracked.Id,
                actorUserId,
                hospitalId,
                queueCancellationReason,
                ipAddress,
                nowUtc,
                ct);

            var authorizedEmail = await AppointmentNotificationComposer.ResolveAuthorizedRecipientEmailAsync(
                _db,
                tracked.PatientId!.Value,
                actorUserId,
                nowLocal,
                ct);
            _db.Notifications.Add(AppointmentNotificationComposer.CreateCancelledNotification(
                patientId: tracked.PatientId!.Value,
                appointmentId: tracked.Id,
                appointmentCode: tracked.AppointmentCode ?? $"APT-{tracked.Id}",
                serviceName: lockedSlot.Service?.Name ?? initialSlot.Service?.Name ?? "Khám ngoại trú",
                startsAt: lockedSlot.StartsAt.Value,
                authorizedEmail: authorizedEmail,
                nowLocal: nowLocal));

            await _db.SaveChangesAsync(ct);

            if (tx is not null)
            {
                await tx.CommitAsync(ct);
            }
        }
        catch (Exception ex) when (AppointmentBookingService.IsConcurrencyOrLockConflict(ex))
        {
            await AppointmentBookingService.RollbackAndClearTrackerAsync(_db, tx, ct);
            throw new ConflictException(WithReceptionCode(
                receptionStaffFlow,
                "CANCEL_CONCURRENT",
                "Lịch hẹn đang được thao tác đồng thời. Vui lòng tải lại và thử lại."));
        }

        return new CancellationOutcome(
            AppointmentId: cancelledAppointmentId,
            AppointmentCode: appointmentCode,
            CancelledAt: cancelledAt,
            RoomId: cancelledRoomId,
            HospitalId: hospitalId);
    }

    private static string WithReceptionCode(
        bool receptionStaffFlow,
        string code,
        string message)
        => receptionStaffFlow ? $"[{code}] {message}" : message;
}
