using System.Globalization;
using System.Text.Json;
using MedFlow.Application.Common.Persistence;
using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Realtime;
using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Appointments;
using MedFlow.Application.Services.Payments;
using MedFlow.Application.Services.Realtime;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Visits.Queueing;

/// <summary>
/// Tự đẩy lượt khám đã check-in vào hàng đợi khám ngay sau khi phí khám được thanh toán đủ.
/// Chạy post-commit; lỗi ở đây không được làm hỏng giao dịch PAID đã commit.
/// </summary>
public sealed class ExaminationQueueAutoEnroller : IExaminationQueueAutoEnroller
{
    public const string AutoEnqueuedAuditAction = "EXAM_QUEUE_ENQUEUED";

    public const string OutcomeEnqueued = "ENQUEUED";
    public const string OutcomeAlreadyEnqueued = "ALREADY_ENQUEUED";
    public const string OutcomeSkippedVisitNotAwaitingFee = "SKIPPED_VISIT_NOT_AWAITING_FEE";
    public const string OutcomeSkippedNoExaminationCharge = "SKIPPED_NO_EXAMINATION_CHARGE";
    public const string OutcomeSkippedFeeNotSettled = "SKIPPED_FEE_NOT_SETTLED";
    public const string OutcomeSkippedVisitClosed = "SKIPPED_VISIT_CLOSED";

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

    public ExaminationQueueAutoEnroller(
        IApplicationDbContext db,
        TimeProvider? timeProvider = null,
        IRealtimeNotificationPublisher? realtimePublisher = null)
    {
        _db = db;
        _timeProvider = timeProvider ?? TimeProvider.System;
        _realtimePublisher = realtimePublisher ?? NullRealtimeNotificationPublisher.Instance;
    }

    public async Task<ExaminationQueueAutoEnrollmentResultDto?> ProcessPostPaymentAsync(
        long paymentId,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        if (paymentId <= 0)
        {
            return null;
        }

        var payment = await _db.Payments.AsNoTracking()
            .FirstOrDefaultAsync(p => p.Id == paymentId, ct);
        if (payment is null ||
            !string.Equals(payment.Status?.Trim(), PaymentStatuses.Paid, StringComparison.OrdinalIgnoreCase) ||
            payment.VisitId is not long visitId ||
            visitId <= 0)
        {
            return null;
        }

        var chargeIds = await _db.PaymentAllocations.AsNoTracking()
            .Where(a => a.PaymentId == paymentId)
            .Select(a => a.VisitChargeId)
            .ToListAsync(ct);
        if (payment.VisitChargeId is long directChargeId && !chargeIds.Contains(directChargeId))
        {
            chargeIds.Add(directChargeId);
        }

        if (chargeIds.Count == 0)
        {
            return null;
        }

        var hasExaminationCharge = await _db.VisitCharges.AsNoTracking()
            .AnyAsync(c =>
                chargeIds.Contains(c.Id) &&
                c.VisitId == visitId &&
                c.ChargeType != null &&
                c.ChargeType.ToUpper() == VisitChargeTypes.Examination,
                ct);
        if (!hasExaminationCharge)
        {
            return new ExaminationQueueAutoEnrollmentResultDto(
                false,
                OutcomeSkippedNoExaminationCharge,
                null,
                null,
                null);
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
            return null;
        }

        var hospitalId = hospitalIds.First();
        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var nowLocal = HospitalClock.GetNow(_timeProvider);
        var todayLocal = DateOnly.FromDateTime(nowLocal);

        var preRoomIds = await _db.HospitalRooms.AsNoTracking()
            .Where(r => r.HospitalId == hospitalId)
            .Select(r => r.Id)
            .OrderBy(id => id)
            .ToArrayAsync(ct);
        var preSpIds = await _db.QueueServicePoints.AsNoTracking()
            .Where(sp => sp.HospitalId == hospitalId)
            .Select(sp => sp.Id)
            .OrderBy(id => id)
            .ToArrayAsync(ct);
        var preQeIds = await _db.QueueEntries.AsNoTracking()
            .Where(q => q.VisitId == visitId)
            .Select(q => q.Id)
            .OrderBy(id => id)
            .ToArrayAsync(ct);

        ExaminationQueueAutoEnrollmentResultDto? result = null;
        long? notifyPointId = null;
        long? notifyRoomId = null;
        long? notifyAppointmentId = null;

        await using (var tx = await _db.BeginTransactionAsync(ct))
        {
            try
            {
                // ADR-0061 lock order: 02 patients -> 06 hospital_rooms -> 09 visits
                // -> 10 queue_service_points -> 11 queue_entries.
                if (preVisit.PatientId is long patientId && patientId > 0)
                {
                    await _db.TryLockPatientForUpdateAsync(patientId, ct);
                }

                if (preRoomIds.Length > 0)
                {
                    await _db.TryLockRoomsForUpdateAsync(preRoomIds, ct);
                }

                await _db.TryLockVisitForUpdateAsync(visitId, ct);

                if (preSpIds.Length > 0)
                {
                    await _db.TryLockServicePointsForUpdateAsync(preSpIds, ct);
                }

                if (preQeIds.Length > 0)
                {
                    await _db.TryLockQueueEntriesForUpdateAsync(preQeIds, ct);
                }

                if (_db is DbContext trackerCtx)
                {
                    trackerCtx.ChangeTracker.Clear();
                }

                var visit = await _db.Visits.FirstOrDefaultAsync(v => v.Id == visitId, ct)
                    ?? throw new InvalidOperationException("Visit disappeared during examination queue auto-enrollment.");

                var visitStatus = AppointmentBookingRules.NormalizeStatusKey(visit.Status);
                if (visitStatus is "CANCELLED" or "NO_SHOW" or "COMPLETED" or "DONE")
                {
                    await tx.CommitAsync(ct);
                    return new ExaminationQueueAutoEnrollmentResultDto(
                        false,
                        OutcomeSkippedVisitClosed,
                        null,
                        null,
                        null);
                }

                var idempotencyKey = $"auto-exam:{visitId.ToString(CultureInfo.InvariantCulture)}:{todayLocal:yyyy-MM-dd}";
                var existingByKey = await _db.QueueEntries.AsNoTracking()
                    .FirstOrDefaultAsync(q => q.IdempotencyKey == idempotencyKey, ct);
                if (existingByKey is not null)
                {
                    await tx.CommitAsync(ct);
                    return new ExaminationQueueAutoEnrollmentResultDto(
                        false,
                        OutcomeAlreadyEnqueued,
                        existingByKey.Id,
                        existingByKey.QueueNumber,
                        existingByKey.QueueNumber.HasValue ? $"A{existingByKey.QueueNumber.Value:D3}" : null);
                }

                if (visitStatus != "CHECKED_IN")
                {
                    await tx.CommitAsync(ct);
                    return new ExaminationQueueAutoEnrollmentResultDto(
                        false,
                        OutcomeSkippedVisitNotAwaitingFee,
                        null,
                        null,
                        null);
                }

                var settlement = await ExaminationFeeSettlementRules.LoadAsync(_db, visitId, nowLocal, ct);
                if (!settlement.IsSettled)
                {
                    await tx.CommitAsync(ct);
                    return new ExaminationQueueAutoEnrollmentResultDto(
                        false,
                        OutcomeSkippedFeeNotSettled,
                        null,
                        null,
                        null);
                }

                var activeEntry = await FindActiveExaminationEntryAsync(visitId, todayLocal, ct);
                if (activeEntry is not null)
                {
                    await tx.CommitAsync(ct);
                    return new ExaminationQueueAutoEnrollmentResultDto(
                        false,
                        OutcomeAlreadyEnqueued,
                        activeEntry.Id,
                        activeEntry.QueueNumber,
                        activeEntry.QueueNumber.HasValue ? $"A{activeEntry.QueueNumber.Value:D3}" : null);
                }

                var reservedEntry = await FindReservedExaminationEntryAsync(visit, ct);
                var servicePointId = reservedEntry?.CurrentServicePointId
                    ?? reservedEntry?.ServicePointId
                    ?? await ResolveExaminationServicePointIdAsync(visit, hospitalId, ct);

                var scheduledAt = await ResolveScheduledAtAsync(visit, nowLocal, ct);
                var policySet = await QueueOrderingPolicyLoader.LoadAsync(_db, hospitalId, nowUtc, ct);
                var graceMinutes = policySet.ForServicePoint(servicePointId).GraceMinutes;
                var arrivalClass = QueueArrivalClassifier.Classify(
                    visit.AppointmentId.HasValue,
                    scheduledAt,
                    visit.CheckedInAt ?? nowLocal,
                    graceMinutes,
                    "ON_TIME_OR_GRACE");
                var manualPriority = ClinicalQueueRules.NormalizeStoredPriority(reservedEntry?.ManualPriority);

                QueueEntry queueEntry;
                if (reservedEntry is not null)
                {
                    await _db.TryLockQueueEntryForUpdateAsync(reservedEntry.Id, ct);
                    queueEntry = await _db.QueueEntries.FirstOrDefaultAsync(q => q.Id == reservedEntry.Id, ct)
                        ?? reservedEntry;

                    queueEntry.VisitId = visit.Id;
                    queueEntry.AppointmentId ??= visit.AppointmentId;
                    queueEntry.QueueType = ClinicalQueueRules.QueueTypeExamination;
                    queueEntry.ServicePointId ??= servicePointId;
                    queueEntry.CurrentServicePointId = servicePointId ?? queueEntry.CurrentServicePointId;
                    queueEntry.QueueDate ??= todayLocal;
                    queueEntry.QueueNumber ??= await AllocateNextQueueNumberAsync(servicePointId, todayLocal, ct);
                    queueEntry.Status = "WAITING";
                    queueEntry.PresenceStatus = "PRESENT";
                    queueEntry.ArrivedAt = visit.CheckedInAt ?? nowLocal;
                    queueEntry.ReadyAt = nowLocal;
                    queueEntry.ArrivalClass = arrivalClass;
                    queueEntry.ManualPriority = manualPriority;
                    queueEntry.BlockedReason = null;
                    queueEntry.IdempotencyKey ??= idempotencyKey;
                    queueEntry.StateVersion = (queueEntry.StateVersion is > 0 ? queueEntry.StateVersion.Value : 1) + 1;
                }
                else
                {
                    queueEntry = new QueueEntry
                    {
                        VisitId = visit.Id,
                        AppointmentId = visit.AppointmentId,
                        ServicePointId = servicePointId,
                        CurrentServicePointId = servicePointId,
                        QueueDate = todayLocal,
                        QueueNumber = await AllocateNextQueueNumberAsync(servicePointId, todayLocal, ct),
                        QueueType = ClinicalQueueRules.QueueTypeExamination,
                        Status = "WAITING",
                        ScheduledAt = scheduledAt,
                        PresenceStatus = "PRESENT",
                        ArrivedAt = visit.CheckedInAt ?? nowLocal,
                        ReadyAt = nowLocal,
                        ArrivalClass = arrivalClass,
                        ManualPriority = manualPriority,
                        IdempotencyKey = idempotencyKey,
                        StateVersion = 1,
                    };
                    _db.QueueEntries.Add(queueEntry);
                }

                if (visit.AssignedDoctorId.HasValue && visit.ExaminationRoomId.HasValue)
                {
                    visit.Status = "WAITING";
                }

                await _db.SaveChangesAsync(ct);

                _db.AuditLogs.Add(new AuditLog
                {
                    ActorUserId = null,
                    HospitalId = hospitalId,
                    Action = AutoEnqueuedAuditAction,
                    EntityType = "QUEUE_ENTRY",
                    EntityId = queueEntry.Id.ToString(CultureInfo.InvariantCulture),
                    Reason = "Tự cấp STT khám sau khi thanh toán đủ phí khám.",
                    ChangeData = JsonSerializer.Serialize(new
                    {
                        paymentId,
                        visitId = visit.Id,
                        visitCode = visit.VisitCode,
                        appointmentId = visit.AppointmentId,
                        queueEntryId = queueEntry.Id,
                        servicePointId = queueEntry.ServicePointId,
                        queueNumber = queueEntry.QueueNumber,
                        ticketNo = queueEntry.QueueNumber.HasValue ? $"A{queueEntry.QueueNumber.Value:D3}" : null,
                        queueDate = todayLocal.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
                        examinationFeeChargeId = settlement.ChargeId,
                        examinationFeeStatus = settlement.Status,
                        idempotencyKey,
                    }, AuditJsonOptions),
                    IpAddress = QueueEntryRequestParsing.ParseIpAddress(ipAddress),
                    OccurredAt = nowUtc,
                });

                await _db.SaveChangesAsync(ct);
                await tx.CommitAsync(ct);

                notifyPointId = queueEntry.ServicePointId;
                notifyRoomId = visit.ExaminationRoomId;
                notifyAppointmentId = visit.AppointmentId;
                result = new ExaminationQueueAutoEnrollmentResultDto(
                    true,
                    OutcomeEnqueued,
                    queueEntry.Id,
                    queueEntry.QueueNumber,
                    queueEntry.QueueNumber.HasValue ? $"A{queueEntry.QueueNumber.Value:D3}" : null);
            }
            catch (DbUpdateException ex) when (PostgresConcurrencyException.IsUniqueViolation(ex))
            {
                await SafeRollbackAsync(tx, ct);
                if (_db is DbContext dbCtx)
                {
                    dbCtx.ChangeTracker.Clear();
                }

                var raced = await FindActiveExaminationEntryAsync(visitId, todayLocal, ct);
                return raced is null
                    ? null
                    : new ExaminationQueueAutoEnrollmentResultDto(
                        false,
                        OutcomeAlreadyEnqueued,
                        raced.Id,
                        raced.QueueNumber,
                        raced.QueueNumber.HasValue ? $"A{raced.QueueNumber.Value:D3}" : null);
            }
            catch
            {
                await SafeRollbackAsync(tx, ct);
                throw;
            }
        }

        if (result is { Enqueued: true })
        {
            await _realtimePublisher.TryPublishQueueChangedSafeAsync(
                new QueueChangedNotification(
                    HospitalId: hospitalId,
                    ServicePointId: notifyPointId,
                    RoomId: notifyRoomId,
                    AppointmentId: notifyAppointmentId),
                ct);
        }

        return result;
    }

    private async Task<QueueEntry?> FindActiveExaminationEntryAsync(
        long visitId,
        DateOnly todayLocal,
        CancellationToken ct)
    {
        var entries = await _db.QueueEntries.AsNoTracking()
            .Where(q =>
                q.VisitId == visitId &&
                q.QueueDate == todayLocal &&
                q.QueueType != null &&
                q.QueueType.ToUpper() == ClinicalQueueRules.QueueTypeExamination &&
                q.Status != null &&
                ActiveQueueStatuses.Contains(q.Status.ToUpper()))
            .OrderByDescending(q => q.Id)
            .ToListAsync(ct);
        return entries.FirstOrDefault();
    }

    private async Task<QueueEntry?> FindReservedExaminationEntryAsync(Visit visit, CancellationToken ct)
    {
        var entries = await _db.QueueEntries
            .Where(q =>
                ((visit.AppointmentId.HasValue && q.AppointmentId == visit.AppointmentId.Value) ||
                 q.VisitId == visit.Id) &&
                (q.QueueType == null ||
                 q.QueueType.ToUpper() == ClinicalQueueRules.QueueTypeExamination ||
                 q.QueueType.ToUpper() == "RETURN_CONSULTATION") &&
                (q.Status == null || q.Status.ToUpper() == "RESERVED"))
            .OrderByDescending(q => q.Id)
            .ToListAsync(ct);

        return entries.FirstOrDefault(q => q.AppointmentId == visit.AppointmentId)
            ?? entries.FirstOrDefault();
    }

    private async Task<long?> ResolveExaminationServicePointIdAsync(
        Visit visit,
        long hospitalId,
        CancellationToken ct)
    {
        if (!visit.ExaminationRoomId.HasValue && !visit.AssignedDoctorId.HasValue)
        {
            return null;
        }

        var candidates = await _db.QueueServicePoints.AsNoTracking()
            .Where(sp =>
                sp.IsActive != false &&
                (sp.HospitalId == null || sp.HospitalId == hospitalId) &&
                ((visit.ExaminationRoomId.HasValue && sp.RoomId == visit.ExaminationRoomId.Value) ||
                 (visit.AssignedDoctorId.HasValue && sp.DoctorId == visit.AssignedDoctorId.Value)))
            .ToListAsync(ct);

        if (visit.ExaminationRoomId.HasValue && visit.AssignedDoctorId.HasValue)
        {
            var exact = candidates.FirstOrDefault(sp =>
                sp.RoomId == visit.ExaminationRoomId.Value &&
                sp.DoctorId == visit.AssignedDoctorId.Value);
            if (exact is not null)
            {
                return exact.Id;
            }
        }

        return (visit.ExaminationRoomId.HasValue
                ? candidates.FirstOrDefault(sp => sp.RoomId == visit.ExaminationRoomId.Value)?.Id
                : null)
            ?? (visit.AssignedDoctorId.HasValue
                ? candidates.FirstOrDefault(sp => sp.DoctorId == visit.AssignedDoctorId.Value)?.Id
                : null);
    }

    private async Task<DateTime?> ResolveScheduledAtAsync(
        Visit visit,
        DateTime nowLocal,
        CancellationToken ct)
    {
        if (!visit.AppointmentId.HasValue)
        {
            return null;
        }

        var startsAt = await _db.Appointments.AsNoTracking()
            .Where(a => a.Id == visit.AppointmentId.Value && a.Slot != null)
            .Select(a => a.Slot!.StartsAt)
            .FirstOrDefaultAsync(ct);
        return startsAt ?? nowLocal;
    }

    private async Task<int> AllocateNextQueueNumberAsync(
        long? servicePointId,
        DateOnly todayLocal,
        CancellationToken ct)
    {
        var max = servicePointId.HasValue
            ? await _db.QueueEntries.AsNoTracking()
                .Where(q =>
                    q.QueueDate == todayLocal &&
                    (q.QueueType == null ||
                     q.QueueType.ToUpper() == ClinicalQueueRules.QueueTypeExamination ||
                     q.QueueType.ToUpper() == "RETURN_CONSULTATION") &&
                    (q.ServicePointId == servicePointId.Value ||
                     q.CurrentServicePointId == servicePointId.Value))
                .MaxAsync(q => (int?)q.QueueNumber, ct)
            : await _db.QueueEntries.AsNoTracking()
                .Where(q =>
                    q.QueueDate == todayLocal &&
                    q.ServicePointId == null &&
                    q.CurrentServicePointId == null &&
                    (q.QueueType == null ||
                     q.QueueType.ToUpper() == ClinicalQueueRules.QueueTypeExamination ||
                     q.QueueType.ToUpper() == "RETURN_CONSULTATION"))
                .MaxAsync(q => (int?)q.QueueNumber, ct);

        return (max ?? 0) + 1;
    }

    private static async Task SafeRollbackAsync(
        Microsoft.EntityFrameworkCore.Storage.IDbContextTransaction tx,
        CancellationToken ct)
    {
        try
        {
            await tx.RollbackAsync(ct);
        }
        catch
        {
        }
    }
}
