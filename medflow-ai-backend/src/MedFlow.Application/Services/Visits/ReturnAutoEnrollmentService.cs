using System.Text.Json;
using MedFlow.Application.Common.Persistence;
using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Realtime;
using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Appointments;
using MedFlow.Application.Services.Diagnostic;
using MedFlow.Application.Services.Payments;
using MedFlow.Application.Services.Realtime;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;

namespace MedFlow.Application.Services.Visits;

/// <summary>
/// P2 mục A: tự cấp lượt RETURN_CONSULTATION khi kết quả CLS bắt buộc đã được chốt cuối.
/// Chạy post-commit; mọi lỗi ở đây không được làm hỏng giao dịch chốt kết quả.
/// Lượt AUTO_RETURN có <c>presence_confirmed_at = NULL</c> cho tới khi lễ tân/điều dưỡng
/// xác nhận bệnh nhân đã có mặt tại phòng.
/// </summary>
public sealed class ReturnAutoEnrollmentService : IReturnAutoEnrollmentService
{
    public const string AutoEnqueuedAuditAction = "RETURN_AUTO_ENQUEUED";
    public const string AutoSkippedMissingContextAuditAction = "RETURN_AUTO_SKIPPED_MISSING_CONTEXT";

    public const string OutcomeCreated = "ENQUEUED";
    public const string OutcomeAlreadyEnqueued = "ALREADY_ENQUEUED";
    public const string OutcomeSkippedNotReady = "SKIPPED_NOT_READY";
    public const string OutcomeSkippedMissingContext = "SKIPPED_MISSING_CONTEXT";
    public const string OutcomeSkippedVisitClosed = "SKIPPED_VISIT_CLOSED";
    public const string OutcomeSkippedHospitalUnresolved = "SKIPPED_HOSPITAL_UNRESOLVED";
    public const string OutcomeSkippedQueueConflict = "SKIPPED_QUEUE_CONFLICT";

    private const int MaxAttempts = 3;

    private static readonly HashSet<string> TerminalVisitStatuses = new(StringComparer.OrdinalIgnoreCase)
    {
        "COMPLETED",
        "DONE",
        "CANCELLED",
        "NO_SHOW",
    };

    private static readonly HashSet<string> ActiveQueueStatuses = new(StringComparer.OrdinalIgnoreCase)
    {
        "WAITING",
        "READY",
        "CALLED",
        "IN_PROGRESS",
        "IN_CONSULTATION",
        "SERVING",
    };

    private static readonly JsonSerializerOptions AuditJsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
    };

    private readonly IApplicationDbContext _db;
    private readonly TimeProvider _timeProvider;
    private readonly IRealtimeNotificationPublisher _realtimePublisher;

    public ReturnAutoEnrollmentService(
        IApplicationDbContext db,
        TimeProvider? timeProvider = null,
        IRealtimeNotificationPublisher? realtimePublisher = null)
    {
        _db = db;
        _timeProvider = timeProvider ?? TimeProvider.System;
        _realtimePublisher = realtimePublisher ?? NullRealtimeNotificationPublisher.Instance;
    }

    public async Task<ReturnAutoEnrollmentOutcomeDto?> TryAutoEnrollAsync(
        long visitId,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        if (visitId <= 0)
        {
            return null;
        }

        var preVisit = await _db.Visits.AsNoTracking()
            .FirstOrDefaultAsync(v => v.Id == visitId, ct);
        if (preVisit is null)
        {
            return null;
        }

        var hospitalIds = await VisitHospitalResolver.CollectAsync(_db, preVisit, ct);
        if (hospitalIds.Count != 1)
        {
            return Skip(visitId, OutcomeSkippedHospitalUnresolved, "Không xác định duy nhất cơ sở y tế của lượt khám.");
        }

        var hospitalId = hospitalIds.First();
        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var nowLocal = HospitalClock.GetNow(_timeProvider);
        var todayLocal = DateOnly.FromDateTime(nowLocal);

        var preStatus = AppointmentBookingRules.NormalizeStatusKey(preVisit.Status);
        if (TerminalVisitStatuses.Contains(preStatus))
        {
            return Skip(visitId, OutcomeSkippedVisitClosed, "Lượt khám đã kết thúc.");
        }

        if (!await DiagnosticOrderLifecycleHelper.EvaluateVisitReturnReadinessAsync(_db, visitId, ct: ct))
        {
            return Skip(visitId, OutcomeSkippedNotReady, "Chưa đủ kết quả cận lâm sàng bắt buộc.");
        }

        var preQueues = await LoadVisitQueuesAsync(visitId, preVisit.AppointmentId, ct);
        var preExisting = FindActiveReturnToday(preQueues, todayLocal);
        if (preExisting is not null)
        {
            return BuildAlreadyEnqueued(preVisit, preExisting, nowLocal);
        }

        if (preVisit.ExaminationRoomId is not > 0 || preVisit.AssignedDoctorId is not > 0)
        {
            await WriteSkipAuditAsync(
                hospitalId,
                preVisit,
                preVisit.ExaminationRoomId,
                preVisit.AssignedDoctorId,
                nowUtc,
                ipAddress,
                ct);
            return Skip(
                visitId,
                OutcomeSkippedMissingContext,
                "Thiếu phòng khám hoặc bác sĩ khám lần 1; lễ tân cần xử lý ngoại lệ.");
        }

        for (var attempt = 1; attempt <= MaxAttempts; attempt++)
        {
            IDbContextTransaction? tx = null;
            try
            {
                try
                {
                    tx = await _db.BeginTransactionAsync(ct);
                }
                catch (NotSupportedException)
                {
                    tx = null;
                }
                catch (InvalidOperationException)
                {
                    tx = null;
                }

                var visit = await _db.Visits.FirstOrDefaultAsync(v => v.Id == visitId, ct)
                    ?? throw new NotFoundException(VisitPaymentAccess.VisitNotFoundMessage);
                var visitStatus = AppointmentBookingRules.NormalizeStatusKey(visit.Status);
                if (TerminalVisitStatuses.Contains(visitStatus))
                {
                    if (tx is not null)
                    {
                        await tx.RollbackAsync(ct);
                    }

                    return Skip(visitId, OutcomeSkippedVisitClosed, "Lượt khám đã kết thúc.");
                }

                if (!await DiagnosticOrderLifecycleHelper.EvaluateVisitReturnReadinessAsync(_db, visitId, ct: ct))
                {
                    if (tx is not null)
                    {
                        await tx.RollbackAsync(ct);
                    }

                    return Skip(visitId, OutcomeSkippedNotReady, "Chưa đủ kết quả cận lâm sàng bắt buộc.");
                }

                if (visit.PatientId is > 0)
                {
                    await _db.TryLockPatientForUpdateAsync(visit.PatientId.Value, ct);
                }

                if (visit.AssignedDoctorId is > 0)
                {
                    await _db.TryLockDoctorsForUpdateAsync([visit.AssignedDoctorId.Value], ct);
                }

                if (visit.ExaminationRoomId is > 0)
                {
                    await _db.TryLockRoomsForUpdateAsync([visit.ExaminationRoomId.Value], ct);
                }

                await _db.TryLockVisitForUpdateAsync(visit.Id, ct);

                if (_db is DbContext trackerCtx)
                {
                    trackerCtx.ChangeTracker.Clear();
                }

                visit = await _db.Visits.FirstOrDefaultAsync(v => v.Id == visitId, ct)
                    ?? throw new NotFoundException(VisitPaymentAccess.VisitNotFoundMessage);

                var visitQueues = await _db.QueueEntries
                    .Where(q =>
                        q.VisitId == visitId ||
                        (visit.AppointmentId.HasValue && q.AppointmentId == visit.AppointmentId.Value))
                    .OrderByDescending(q => q.Id)
                    .ToListAsync(ct);
                PatientSingleActiveQueueGuard.CloseStalePriorDayQueuesOnVisit(visitQueues, todayLocal, nowLocal);
                var existing = FindActiveReturnToday(visitQueues, todayLocal);
                if (existing is not null)
                {
                    if (tx is not null)
                    {
                        await tx.RollbackAsync(ct);
                    }

                    return BuildAlreadyEnqueued(visit, existing, nowLocal);
                }

                if (visit.ExaminationRoomId is not > 0 || visit.AssignedDoctorId is not > 0)
                {
                    await WriteSkipAuditAsync(
                        hospitalId,
                        visit,
                        visit.ExaminationRoomId,
                        visit.AssignedDoctorId,
                        nowUtc,
                        ipAddress,
                        ct);
                    if (tx is not null)
                    {
                        await tx.CommitAsync(ct);
                    }

                    return Skip(
                        visitId,
                        OutcomeSkippedMissingContext,
                        "Thiếu phòng khám hoặc bác sĩ khám lần 1; lễ tân cần xử lý ngoại lệ.");
                }

                var room = await _db.HospitalRooms.AsNoTracking()
                    .FirstOrDefaultAsync(r => r.Id == visit.ExaminationRoomId!.Value, ct);
                var doctor = await _db.Doctors.AsNoTracking()
                    .FirstOrDefaultAsync(d => d.Id == visit.AssignedDoctorId!.Value, ct);
                if (room is null || doctor is null)
                {
                    await WriteSkipAuditAsync(
                        hospitalId,
                        visit,
                        visit.ExaminationRoomId,
                        visit.AssignedDoctorId,
                        nowUtc,
                        ipAddress,
                        ct);
                    if (tx is not null)
                    {
                        await tx.CommitAsync(ct);
                    }

                    return Skip(
                        visitId,
                        OutcomeSkippedMissingContext,
                        "Phòng khám hoặc bác sĩ khám lần 1 không còn tồn tại; lễ tân cần xử lý ngoại lệ.");
                }

                var servicePoint = await ResolveClinicalServicePointAsync(
                    hospitalId,
                    visit.ExaminationRoomId.Value,
                    visit.AssignedDoctorId.Value,
                    ct);
                if (servicePoint is not null)
                {
                    await _db.TryLockServicePointForUpdateAsync(servicePoint.Id, ct);
                }

                var maxToday = await _db.QueueEntries.AsNoTracking()
                    .Where(q =>
                        q.QueueDate == todayLocal &&
                        (servicePoint != null
                            ? (q.ServicePointId == servicePoint.Id || q.CurrentServicePointId == servicePoint.Id)
                            : (q.ServicePointId == null && q.CurrentServicePointId == null)))
                    .MaxAsync(q => (int?)q.QueueNumber, ct);

                var referenceClinical = visitQueues
                    .Where(q => ClinicalQueueRules.IsClinicalExaminationQueueType(q.QueueType))
                    .OrderByDescending(q => q.Id)
                    .FirstOrDefault(q => AppointmentBookingRules.NormalizeStatusKey(q.Status) != "CANCELLED");

                // Giữ chỗ hàng quay lại (migration 068): neo cửa sổ ân hạn từ giờ dự kiến được gọi.
                // Ước tính: số lượt hoạt động phía trước tại cùng điểm phục vụ × thời lượng khám dự kiến.
                var holdPolicy = await MedFlow.Application.Services.Policies.QueueHoldPolicyReader.LoadAsync(
                    _db,
                    hospitalId,
                    servicePoint?.Id,
                    nowUtc,
                    ct);
                DateTime? holdExpiresAt = null;
                if (holdPolicy.Enabled)
                {
                    var orderingPolicies = await MedFlow.Application.Services.Visits.Queueing.QueueOrderingPolicyLoader.LoadAsync(
                        _db, hospitalId, nowUtc, ct);
                    var durationMinutes = orderingPolicies.ForServicePoint(servicePoint?.Id).ExpectedDurationMinutes
                        ?? MedFlow.Application.Services.Policies.QueuePolicyKeys.DefaultExpectedDurationMinutes;

                    var aheadCount = await CountActiveAheadAtServicePointAsync(servicePoint?.Id, todayLocal, ct);
                    holdExpiresAt = nowLocal.AddMinutes((aheadCount * durationMinutes) + holdPolicy.GraceMinutes);
                }

                var ticket = new QueueEntry
                {
                    VisitId = visit.Id,
                    AppointmentId = null,
                    DiagnosticOrderId = null,
                    PrescriptionId = null,
                    ServicePointId = servicePoint?.Id,
                    CurrentServicePointId = servicePoint?.Id,
                    QueueDate = todayLocal,
                    QueueNumber = (maxToday ?? 0) + 1,
                    QueueType = ClinicalQueueRules.QueueTypeReturnConsultation,
                    CoordinationPurpose = QueueCoordinationPurposes.ResultConclusion,
                    Status = "WAITING",
                    PresenceStatus = "NOT_ARRIVED",
                    PresenceConfirmedAt = null,
                    ArrivalClass = visit.AppointmentId.HasValue ? "ON_TIME_OR_GRACE" : "WALK_IN",
                    ReadyAt = nowLocal,
                    HoldExpiresAt = holdExpiresAt,
                    ManualPriority = ClinicalQueueRules.NormalizeStoredPriority(referenceClinical?.ManualPriority),
                    Source = QueueEntrySources.AutoReturn,
                    IdempotencyKey = BuildIdempotencyKey(visit.Id, todayLocal),
                    StateVersion = 1,
                };

                _db.QueueEntries.Add(ticket);
                visit.ReadyForReturnAt ??= nowLocal;
                visit.Status = "RETURN_CONSULTATION";
                await _db.SaveChangesAsync(ct);

                await UpdateReturnReadyNotificationAsync(visit, ticket, room.Name, nowLocal, ct);

                _db.AuditLogs.Add(new AuditLog
                {
                    ActorUserId = null,
                    HospitalId = hospitalId,
                    Action = AutoEnqueuedAuditAction,
                    EntityType = "QUEUE_ENTRY",
                    EntityId = ticket.Id.ToString(System.Globalization.CultureInfo.InvariantCulture),
                    Reason = "Tự động cấp lượt quay lại bác sĩ sau khi chốt đủ kết quả cận lâm sàng bắt buộc.",
                    ChangeData = JsonSerializer.Serialize(new
                    {
                        queueEntryId = ticket.Id,
                        visitId = visit.Id,
                        visitCode = visit.VisitCode,
                        roomId = visit.ExaminationRoomId,
                        assignedDoctorId = visit.AssignedDoctorId,
                        servicePointId = servicePoint?.Id,
                        queueNumber = ticket.QueueNumber,
                        source = QueueEntrySources.AutoReturn,
                        presenceConfirmedAt = (DateTime?)null,
                    }, AuditJsonOptions),
                    IpAddress = QueueEntryRequestParsing.ParseIpAddress(ipAddress),
                    OccurredAt = nowUtc,
                });
                await _db.SaveChangesAsync(ct);

                if (tx is not null)
                {
                    await tx.CommitAsync(ct);
                }

                await _realtimePublisher.TryPublishQueueChangedSafeAsync(
                    new QueueChangedNotification(
                        HospitalId: hospitalId,
                        ServicePointId: servicePoint?.Id ?? ticket.ServicePointId,
                        RoomId: visit.ExaminationRoomId,
                        AppointmentId: visit.AppointmentId),
                    ct);

                return new ReturnAutoEnrollmentOutcomeDto(
                    VisitId: visit.Id,
                    OutcomeCode: OutcomeCreated,
                    QueueEntryId: ticket.Id,
                    TicketNo: VisitQueueEnrollmentService.FormatTicketNo(
                        QueueEnrollmentTargets.ReturnConsultation,
                        ticket.QueueNumber),
                    QueueNumber: ticket.QueueNumber,
                    ServicePointId: servicePoint?.Id,
                    Message: "Đã tự cấp lượt quay lại bác sĩ; bệnh nhân cần xác nhận có mặt tại phòng.");
            }
            catch (DbUpdateException ex) when (PostgresConcurrencyException.IsUniqueViolation(ex))
            {
                if (tx is not null)
                {
                    await SafeRollbackAsync(tx, ct);
                }

                ClearTracker();
                var raced = (await LoadVisitQueuesAsync(visitId, preVisit.AppointmentId, ct))
                    .Where(q => IsActiveReturnToday(q, todayLocal))
                    .OrderByDescending(q => q.Id)
                    .FirstOrDefault();
                if (raced is not null)
                {
                    return BuildAlreadyEnqueued(preVisit, raced, nowLocal);
                }

                return Skip(visitId, OutcomeSkippedQueueConflict, "Xung đột đồng thời khi cấp lượt quay lại; lễ tân sẽ xử lý.");
            }
            catch (Exception ex) when (
                PostgresConcurrencyException.IsDeadlockOrSerializationFailure(ex) &&
                attempt < MaxAttempts)
            {
                if (tx is not null)
                {
                    await SafeRollbackAsync(tx, ct);
                }

                ClearTracker();
            }
            finally
            {
                if (tx is not null)
                {
                    await tx.DisposeAsync();
                }
            }
        }

        return Skip(visitId, OutcomeSkippedQueueConflict, "Không thể cấp lượt quay lại do xung đột đồng thời; lễ tân sẽ xử lý.");
    }

    public async Task<ReturnQueueSweepResultDto> SweepAsync(
        long actorUserId,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        await VisitPaymentAccess.RequireActiveUserAsync(_db, actorUserId, _timeProvider, ct);
        var (_, roleCodes) = await VisitPaymentAccess.LoadActorRolesAsync(_db, actorUserId, ct);
        var isSystemAdmin = roleCodes.Contains(RoleNames.SystemAdmin);
        var isHospitalAdmin = roleCodes.Contains(RoleNames.HospitalAdmin);
        if (!isSystemAdmin && !isHospitalAdmin)
        {
            throw new ForbiddenException("Chỉ quản trị bệnh viện hoặc quản trị hệ thống được chạy bù lượt quay lại.");
        }

        long? hospitalFilter = null;
        if (!isSystemAdmin)
        {
            var staff = await _db.Staff.AsNoTracking()
                .FirstOrDefaultAsync(s => s.UserId == actorUserId, ct)
                ?? throw new ForbiddenException(VisitPaymentAccess.InactiveStaffMessage);
            if (!string.Equals(staff.Status?.Trim(), "ACTIVE", StringComparison.OrdinalIgnoreCase) ||
                !staff.HospitalId.HasValue)
            {
                throw new ForbiddenException(VisitPaymentAccess.InactiveStaffMessage);
            }

            hospitalFilter = staff.HospitalId.Value;
        }

        var candidates = await _db.Visits.AsNoTracking()
            .Where(v => v.Status != null && v.Status.ToUpper() == "AWAITING_RESULTS")
            .OrderBy(v => v.Id)
            .ToListAsync(ct);

        var hospitalMap = await VisitHospitalResolver.CollectManyAsync(_db, candidates, ct);
        var scanned = 0;
        var created = 0;
        var skipped = 0;
        foreach (var visit in candidates)
        {
            if (hospitalFilter.HasValue)
            {
                var ids = hospitalMap.TryGetValue(visit.Id, out var visitHospitals) ? visitHospitals : [];
                if (ids.Count != 1 || !ids.Contains(hospitalFilter.Value))
                {
                    continue;
                }
            }

            scanned++;
            ReturnAutoEnrollmentOutcomeDto? outcome;
            try
            {
                outcome = await TryAutoEnrollAsync(visit.Id, ipAddress, ct);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                skipped++;
                continue;
            }

            if (outcome?.OutcomeCode == OutcomeCreated)
            {
                created++;
            }
            else
            {
                skipped++;
            }
        }

        return new ReturnQueueSweepResultDto(scanned, created, skipped);
    }

    private async Task<List<QueueEntry>> LoadVisitQueuesAsync(
        long visitId,
        long? appointmentId,
        CancellationToken ct)
        => await _db.QueueEntries.AsNoTracking()
            .Where(q =>
                q.VisitId == visitId ||
                (appointmentId.HasValue && q.AppointmentId == appointmentId.Value))
            .OrderByDescending(q => q.Id)
            .ToListAsync(ct);

    private static QueueEntry? FindActiveReturnToday(IReadOnlyList<QueueEntry> entries, DateOnly todayLocal)
        => entries
            .Where(q => IsActiveReturnToday(q, todayLocal))
            .OrderByDescending(q => q.Id)
            .FirstOrDefault();

    private static bool IsActiveReturnToday(QueueEntry entry, DateOnly todayLocal)
    {
        if (entry.QueueDate != todayLocal || entry.CompletedAt.HasValue)
        {
            return false;
        }

        if (!string.Equals(
                AppointmentBookingRules.NormalizeStatusKey(entry.QueueType),
                ClinicalQueueRules.QueueTypeReturnConsultation,
                StringComparison.Ordinal))
        {
            return false;
        }

        return ActiveQueueStatuses.Contains(AppointmentBookingRules.NormalizeStatusKey(entry.Status));
    }

    /// <summary>
    /// Số lượt khám/quay lại đang hoạt động tại điểm phục vụ trong ngày — dùng ước tính
    /// giờ dự kiến được gọi cho lượt quay lại mới (migration 068).
    /// </summary>
    private async Task<int> CountActiveAheadAtServicePointAsync(
        long? servicePointId,
        DateOnly todayLocal,
        CancellationToken ct)
    {
        try
        {
            return await _db.QueueEntries
                .AsNoTracking()
                .Where(q =>
                    q.QueueDate == todayLocal &&
                    !q.CompletedAt.HasValue &&
                    (servicePointId.HasValue
                        ? (q.ServicePointId == servicePointId.Value || q.CurrentServicePointId == servicePointId.Value)
                        : (q.ServicePointId == null && q.CurrentServicePointId == null)) &&
                    q.Status != null &&
                    (q.Status.ToUpper() == "WAITING" ||
                     q.Status.ToUpper() == "READY" ||
                     q.Status.ToUpper() == "CALLED" ||
                     q.Status.ToUpper() == "IN_PROGRESS"))
                .CountAsync(ct);
        }
        catch (NotSupportedException)
        {
            return 0;
        }
    }

    private async Task<QueueServicePoint?> ResolveClinicalServicePointAsync(
        long hospitalId,
        long roomId,
        long doctorId,
        CancellationToken ct)
    {
        var points = await _db.QueueServicePoints.AsNoTracking()
            .Where(sp =>
                sp.HospitalId == hospitalId &&
                sp.IsActive != false &&
                (sp.PointType == null ||
                 sp.PointType.ToUpper() == "EXAMINATION_ROOM" ||
                 sp.PointType.ToUpper() == "EXAMINATION" ||
                 sp.PointType.ToUpper() == "DOCTOR"))
            .OrderBy(sp => sp.Id)
            .ToListAsync(ct);

        return points.FirstOrDefault(sp => sp.RoomId == roomId && sp.DoctorId == doctorId)
            ?? points.FirstOrDefault(sp => sp.RoomId == roomId)
            ?? points.FirstOrDefault(sp => sp.DoctorId == doctorId)
            ?? points.FirstOrDefault(sp => sp.RoomId == roomId);
    }

    private async Task WriteSkipAuditAsync(
        long hospitalId,
        Visit visit,
        long? roomId,
        long? doctorId,
        DateTime nowUtc,
        string? ipAddress,
        CancellationToken ct)
    {
        try
        {
            _db.AuditLogs.Add(new AuditLog
            {
                ActorUserId = null,
                HospitalId = hospitalId,
                Action = AutoSkippedMissingContextAuditAction,
                EntityType = "VISIT",
                EntityId = !string.IsNullOrWhiteSpace(visit.VisitCode)
                    ? visit.VisitCode.Trim()
                    : visit.Id.ToString(System.Globalization.CultureInfo.InvariantCulture),
                Reason = "Không tự cấp được lượt quay lại bác sĩ: thiếu phòng khám hoặc bác sĩ khám lần 1.",
                ChangeData = JsonSerializer.Serialize(new
                {
                    visitId = visit.Id,
                    visitCode = visit.VisitCode,
                    roomId,
                    assignedDoctorId = doctorId,
                    readyForReturnAt = visit.ReadyForReturnAt,
                }, AuditJsonOptions),
                IpAddress = QueueEntryRequestParsing.ParseIpAddress(ipAddress),
                OccurredAt = nowUtc,
            });
            await _db.SaveChangesAsync(ct);
        }
        catch (NotSupportedException)
        {
            // Minimal unit-test DbContext without AuditLogs.
        }
    }

    private async Task UpdateReturnReadyNotificationAsync(
        Visit visit,
        QueueEntry ticket,
        string? roomName,
        DateTime nowLocal,
        CancellationToken ct)
    {
        try
        {
            var ticketNo = VisitQueueEnrollmentService.FormatTicketNo(
                QueueEnrollmentTargets.ReturnConsultation,
                ticket.QueueNumber);
            var roomLabel = string.IsNullOrWhiteSpace(roomName)
                ? "phòng khám"
                : roomName.Trim();
            var body =
                $"Đã đủ kết quả — STT {ticketNo}, quay lại phòng {roomLabel}; quét QR khi đến phòng để được gọi.";

            var existing = await _db.Notifications
                .Where(n => n.VisitId == visit.Id && n.NotificationType == Notification.TypeVisitReturnReady)
                .OrderByDescending(n => n.Id)
                .FirstOrDefaultAsync(ct);
            if (existing is not null)
            {
                existing.Body = body;
                existing.ScheduledAt = nowLocal;
                await _db.SaveChangesAsync(ct);
                return;
            }

            _db.Notifications.Add(new Notification
            {
                PatientId = visit.PatientId,
                AppointmentId = visit.AppointmentId,
                VisitId = visit.Id,
                Channel = Notification.ChannelInApp,
                NotificationType = Notification.TypeVisitReturnReady,
                Subject = "Kết quả cận lâm sàng đã sẵn sàng để khám kết luận",
                Body = body,
                Status = Notification.StatusPending,
                RetryCount = 0,
                IdempotencyKey = $"auto-return-ready:{visit.Id}:{DateOnly.FromDateTime(nowLocal):yyyyMMdd}",
                ScheduledAt = nowLocal,
                CreatedAt = nowLocal,
            });
            await _db.SaveChangesAsync(ct);
        }
        catch (NotSupportedException)
        {
            // Minimal unit-test DbContext without Notifications DbSet.
        }
    }

    private static string BuildIdempotencyKey(long visitId, DateOnly date)
        => $"auto-return:{visitId}:{date:yyyyMMdd}";

    private static ReturnAutoEnrollmentOutcomeDto BuildAlreadyEnqueued(
        Visit visit,
        QueueEntry entry,
        DateTime nowLocal)
        => new(
            VisitId: visit.Id,
            OutcomeCode: OutcomeAlreadyEnqueued,
            QueueEntryId: entry.Id,
            TicketNo: VisitQueueEnrollmentService.FormatTicketNo(
                QueueEnrollmentTargets.ReturnConsultation,
                entry.QueueNumber),
            QueueNumber: entry.QueueNumber,
            ServicePointId: entry.CurrentServicePointId ?? entry.ServicePointId,
            Message: "Lượt quay lại bác sĩ đã tồn tại; không tạo trùng.");

    private static ReturnAutoEnrollmentOutcomeDto Skip(long visitId, string outcomeCode, string message)
        => new(visitId, outcomeCode, null, null, null, null, message);

    private static async Task SafeRollbackAsync(IDbContextTransaction tx, CancellationToken ct)
    {
        try
        {
            await tx.RollbackAsync(ct);
        }
        catch
        {
            // Best effort.
        }
    }

    private void ClearTracker()
    {
        if (_db is DbContext ctx)
        {
            ctx.ChangeTracker.Clear();
        }
    }
}
