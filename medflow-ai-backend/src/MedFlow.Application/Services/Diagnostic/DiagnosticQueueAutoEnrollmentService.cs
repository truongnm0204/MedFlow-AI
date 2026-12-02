using System.Globalization;
using System.Text.Json;
using MedFlow.Application.Common.Persistence;
using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Diagnostic;
using MedFlow.Application.DTOs.Realtime;
using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Appointments;
using MedFlow.Application.Services.Diagnostic;
using MedFlow.Application.Services.Payments;
using MedFlow.Application.Services.Policies;
using MedFlow.Application.Services.Realtime;
using MedFlow.Application.Services.Visits;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Diagnostic;

/// <summary>
/// Tự cấp STT DIAGNOSTIC riêng cho từng chỉ định cận lâm sàng đã settle (PAID/WAIVED).
/// Chạy post-commit; không làm hỏng giao dịch thanh toán đã commit. Gọi lặp an toàn nhờ
/// <c>auto-cls:{orderId}:{yyyy-MM-dd}</c> + unique index (visit_id, diagnostic_order_id).
/// </summary>
public sealed class DiagnosticQueueAutoEnrollmentService : IDiagnosticQueueAutoEnrollmentService
{
    public const string AutoEnqueuedAuditAction = "AUTO_CLS_ENQUEUED";
    public const string AutoSkippedAuditAction = "AUTO_CLS_ENROLL_SKIPPED";

    public const string OutcomeEnqueued = "ENQUEUED";
    public const string OutcomeAlreadyEnqueued = "ALREADY_ENQUEUED";
    public const string OutcomeSkippedNoServicePoint = "SKIPPED_NO_ACTIVE_COMPATIBLE_DIAGNOSTIC_POINT";
    public const string OutcomeSkippedVisitClosed = "SKIPPED_VISIT_CLOSED";
    public const string OutcomeSkippedPatientNotPresent = "SKIPPED_PATIENT_NOT_PRESENT";
    public const string OutcomeSkippedClinicalSessionOpen = "SKIPPED_CLINICAL_SESSION_OPEN";
    public const string OutcomeSkippedOrderNotEligible = "SKIPPED_ORDER_NOT_ELIGIBLE";
    public const string OutcomeSkippedQueueConflict = "SKIPPED_QUEUE_CONFLICT";

    private const string EntityTypeQueueEntry = "QUEUE_ENTRY";
    private const string EntityTypeDiagnosticOrder = "DIAGNOSTIC_ORDER";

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
    private readonly IVisitChargeSettlementReader _settlementReader;
    private readonly IRealtimeNotificationPublisher _realtimePublisher;

    public DiagnosticQueueAutoEnrollmentService(
        IApplicationDbContext db,
        TimeProvider? timeProvider = null,
        IVisitChargeSettlementReader? settlementReader = null,
        IRealtimeNotificationPublisher? realtimePublisher = null)
    {
        _db = db;
        _timeProvider = timeProvider ?? TimeProvider.System;
        _settlementReader = settlementReader ?? new VisitChargeSettlementReader(db, _timeProvider);
        _realtimePublisher = realtimePublisher ?? NullRealtimeNotificationPublisher.Instance;
    }

    public async Task<DiagnosticAutoEnrollmentResultDto?> ProcessPostPaymentAsync(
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
            !string.Equals(payment.Status?.Trim(), PaymentStatuses.Paid, StringComparison.OrdinalIgnoreCase))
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

        var charges = await _db.VisitCharges.AsNoTracking()
            .Where(c => chargeIds.Contains(c.Id) && c.DiagnosticOrderId != null)
            .Select(c => new { c.DiagnosticOrderId, c.VisitId })
            .ToListAsync(ct);
        var orderIds = charges
            .Where(c => c.DiagnosticOrderId is > 0)
            .Select(c => c.DiagnosticOrderId!.Value)
            .Distinct()
            .OrderBy(id => id)
            .ToList();
        if (orderIds.Count == 0)
        {
            return null;
        }

        var visitId = payment.VisitId ?? charges.FirstOrDefault()?.VisitId;
        if (!visitId.HasValue || visitId.Value <= 0)
        {
            return null;
        }

        return await RunAsync(visitId.Value, orderIds, ipAddress, ct);
    }

    public Task<DiagnosticAutoEnrollmentResultDto?> EnsureSettledOrdersEnqueuedAsync(
        long visitId,
        string? ipAddress = null,
        CancellationToken ct = default)
        => visitId <= 0
            ? Task.FromResult<DiagnosticAutoEnrollmentResultDto?>(null)
            : RunAsync(visitId, orderIds: null, ipAddress, ct);

    private async Task<DiagnosticAutoEnrollmentResultDto?> RunAsync(
        long visitId,
        IReadOnlyCollection<long>? orderIds,
        string? ipAddress,
        CancellationToken ct)
    {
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
        var policy = await CrossDayVisitPolicyReader.LoadAsync(_db, hospitalId, nowUtc, ct);

        var orderQuery = _db.DiagnosticOrders.AsNoTracking()
            .Where(o => o.VisitId == visitId);
        if (orderIds is not null)
        {
            var filter = orderIds.Where(id => id > 0).ToList();
            if (filter.Count == 0)
            {
                return null;
            }

            orderQuery = orderQuery.Where(o => filter.Contains(o.Id));
        }

        var orders = await orderQuery.OrderBy(o => o.Id).ToListAsync(ct);
        if (orders.Count == 0)
        {
            return null;
        }

        var visitQueues = await _db.QueueEntries.AsNoTracking()
            .Where(q =>
                q.VisitId == visitId ||
                (preVisit.AppointmentId.HasValue && q.AppointmentId == preVisit.AppointmentId.Value))
            .OrderByDescending(q => q.Id)
            .ToListAsync(ct);

        var eligibleOrders = new List<DiagnosticOrder>(orders.Count);
        foreach (var order in orders)
        {
            var orderStatus = AppointmentBookingRules.NormalizeStatusKey(order.Status);
            if (orderStatus is "CANCELLED" or "COMPLETED" or "DONE" or "FINALIZED" or "VERIFIED")
            {
                continue;
            }

            if (orderStatus is not ("ORDERED" or "CONFIRMED" or "IN_PROGRESS"))
            {
                continue;
            }

            var selectionStatus = string.IsNullOrWhiteSpace(order.SelectionStatus)
                ? DiagnosticSelectionStatuses.Accepted
                : order.SelectionStatus.Trim().ToUpperInvariant();
            if (selectionStatus != DiagnosticSelectionStatuses.Accepted)
            {
                continue;
            }

            eligibleOrders.Add(order);
        }

        var settledIds = new HashSet<long>();
        if (eligibleOrders.Count > 0)
        {
            var eligibility = await _settlementReader.CheckDiagnosticOrdersEligibilityAsync(
                eligibleOrders.Select(o => o.Id).ToList(),
                ct);
            foreach (var order in eligibleOrders)
            {
                if (eligibility.TryGetValue(order.Id, out var gate) && gate.IsUnlocked)
                {
                    settledIds.Add(order.Id);
                }
            }
        }

        if (settledIds.Count == 0)
        {
            return null;
        }

        var settledOrders = eligibleOrders.Where(o => settledIds.Contains(o.Id)).ToList();
        var items = new List<DiagnosticAutoEnrollmentItemDto>(settledOrders.Count);
        var enqueued = 0;
        var alreadyEnqueued = 0;
        var skipped = 0;
        var visitedServicePointIds = new HashSet<long>();

        foreach (var order in settledOrders)
        {
            var existing = FindActiveDiagnosticEntry(visitQueues, order);
            if (existing is not null)
            {
                alreadyEnqueued++;
                items.Add(new DiagnosticAutoEnrollmentItemDto(
                    order.Id,
                    order.OrderCode,
                    existing.Id,
                    VisitQueueEnrollmentService.FormatTicketNo(
                        QueueEnrollmentTargets.Diagnostic,
                        existing.QueueNumber),
                    existing.QueueNumber,
                    existing.CurrentServicePointId ?? existing.ServicePointId,
                    OutcomeAlreadyEnqueued,
                    null));
                continue;
            }

            var outcome = await TryEnqueueOrderSafeAsync(
                visitId,
                order.Id,
                hospitalId,
                policy,
                todayLocal,
                nowLocal,
                nowUtc,
                ipAddress,
                visitedServicePointIds,
                ct);

            if (outcome.QueueEntryId.HasValue && outcome.OutcomeCode == OutcomeEnqueued)
            {
                enqueued++;
            }
            else if (outcome.OutcomeCode == OutcomeAlreadyEnqueued)
            {
                alreadyEnqueued++;
            }
            else
            {
                skipped++;
            }

            items.Add(outcome);
        }

        foreach (var pointId in visitedServicePointIds)
        {
            await _realtimePublisher.TryPublishQueueChangedSafeAsync(
                new QueueChangedNotification(HospitalId: hospitalId, ServicePointId: pointId),
                ct);
        }

        return new DiagnosticAutoEnrollmentResultDto(
            VisitId: visitId,
            SettledOrders: settledOrders.Count,
            Enqueued: enqueued,
            AlreadyEnqueued: alreadyEnqueued,
            Skipped: skipped,
            Items: items);
    }

    private async Task<DiagnosticAutoEnrollmentItemDto> TryEnqueueOrderSafeAsync(
        long visitId,
        long orderId,
        long hospitalId,
        CrossDayVisitPolicySnapshot policy,
        DateOnly todayLocal,
        DateTime nowLocal,
        DateTime nowUtc,
        string? ipAddress,
        HashSet<long> visitedServicePointIds,
        CancellationToken ct)
    {
        const int maxAttempts = 3;
        for (var attempt = 1; attempt <= maxAttempts; attempt++)
        {
            try
            {
                return await EnqueueSingleOrderAsync(
                    visitId,
                    orderId,
                    hospitalId,
                    policy,
                    todayLocal,
                    nowLocal,
                    nowUtc,
                    ipAddress,
                    visitedServicePointIds,
                    ct);
            }
            catch (DbUpdateException ex) when (PostgresConcurrencyException.IsUniqueViolation(ex))
            {
                ClearTracker();
                var existing = await _db.QueueEntries.AsNoTracking()
                    .Where(q => q.VisitId == visitId && q.DiagnosticOrderId == orderId)
                    .OrderByDescending(q => q.Id)
                    .ToListAsync(ct);
                var active = existing.FirstOrDefault(q =>
                    !q.CompletedAt.HasValue &&
                    string.Equals(q.QueueType?.Trim(), QueueEnrollmentTargets.Diagnostic, StringComparison.OrdinalIgnoreCase) &&
                    ActiveQueueStatuses.Contains(AppointmentBookingRules.NormalizeStatusKey(q.Status)));
                if (active is not null)
                {
                    return BuildItem(orderId, active, OutcomeAlreadyEnqueued, null);
                }

                if (attempt == maxAttempts)
                {
                    return new DiagnosticAutoEnrollmentItemDto(
                        orderId,
                        null,
                        null,
                        null,
                        null,
                        null,
                        OutcomeSkippedQueueConflict,
                        "Không thể cấp STT do xung đột đồng thời; lễ tân sẽ cấp lại.");
                }
            }
            catch (Exception ex) when (
                PostgresConcurrencyException.IsDeadlockOrSerializationFailure(ex) &&
                attempt < maxAttempts)
            {
                ClearTracker();
            }
        }

        return new DiagnosticAutoEnrollmentItemDto(
            orderId,
            null,
            null,
            null,
            null,
            null,
            OutcomeSkippedQueueConflict,
            "Không thể cấp STT do xung đột đồng thời; lễ tân sẽ cấp lại.");
    }

    private async Task<DiagnosticAutoEnrollmentItemDto> EnqueueSingleOrderAsync(
        long visitId,
        long orderId,
        long hospitalId,
        CrossDayVisitPolicySnapshot policy,
        DateOnly todayLocal,
        DateTime nowLocal,
        DateTime nowUtc,
        string? ipAddress,
        HashSet<long> visitedServicePointIds,
        CancellationToken ct)
    {
        var preVisit = await _db.Visits.AsNoTracking()
            .FirstOrDefaultAsync(v => v.Id == visitId, ct)
            ?? throw new NotFoundException(VisitPaymentAccess.VisitNotFoundMessage);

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

        await using var tx = await _db.BeginTransactionAsync(ct);
        try
        {
            // ADR-0061 lock order: 02 patients -> 06 hospital_rooms -> 09 visits
            // -> 10 queue_service_points -> 11 queue_entries -> 12 diagnostic_orders.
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

            await _db.TryLockDiagnosticOrdersForUpdateAsync([orderId], ct);
            ClearTracker();

            var visit = await _db.Visits.FirstOrDefaultAsync(v => v.Id == visitId, ct)
                ?? throw new NotFoundException(VisitPaymentAccess.VisitNotFoundMessage);
            var order = await _db.DiagnosticOrders.FirstOrDefaultAsync(o => o.Id == orderId && o.VisitId == visitId, ct);
            if (order is null)
            {
                await tx.CommitAsync(ct);
                return new DiagnosticAutoEnrollmentItemDto(
                    orderId, null, null, null, null, null, OutcomeSkippedOrderNotEligible,
                    "Không tìm thấy chỉ định cận lâm sàng.");
            }

            var visitStatus = AppointmentBookingRules.NormalizeStatusKey(visit.Status);
            if (visitStatus is "CANCELLED" or "NO_SHOW" or "COMPLETED" or "DONE")
            {
                await tx.CommitAsync(ct);
                return new DiagnosticAutoEnrollmentItemDto(
                    order.Id, order.OrderCode, null, null, null, null, OutcomeSkippedVisitClosed,
                    "Lượt khám đã đóng, không cấp STT cận lâm sàng.");
            }

            var trackedVisitQueues = await _db.QueueEntries
                .Where(q =>
                    q.VisitId == visitId ||
                    (visit.AppointmentId.HasValue && q.AppointmentId == visit.AppointmentId.Value))
                .OrderByDescending(q => q.Id)
                .ToListAsync(ct);

            var existing = FindActiveDiagnosticEntry(trackedVisitQueues, order);
            if (existing is not null)
            {
                await tx.CommitAsync(ct);
                return BuildItem(order.Id, existing, OutcomeAlreadyEnqueued, null);
            }

            var settlement = await _settlementReader.CheckDiagnosticOrderEligibilityAsync(order.Id, ct);
            if (!settlement.IsUnlocked)
            {
                await tx.CommitAsync(ct);
                return new DiagnosticAutoEnrollmentItemDto(
                    order.Id, order.OrderCode, null, null, null, null, OutcomeSkippedOrderNotEligible,
                    settlement.Message ?? "Chỉ định chưa hoàn tất thanh toán.");
            }

            var orderStatus = AppointmentBookingRules.NormalizeStatusKey(order.Status);
            var selectionStatus = string.IsNullOrWhiteSpace(order.SelectionStatus)
                ? DiagnosticSelectionStatuses.Accepted
                : order.SelectionStatus.Trim().ToUpperInvariant();
            if (orderStatus is not ("ORDERED" or "CONFIRMED" or "IN_PROGRESS") ||
                selectionStatus != DiagnosticSelectionStatuses.Accepted)
            {
                await tx.CommitAsync(ct);
                return new DiagnosticAutoEnrollmentItemDto(
                    order.Id, order.OrderCode, null, null, null, null, OutcomeSkippedOrderNotEligible,
                    "Phiếu chỉ định không còn ở trạng thái chờ thực hiện.");
            }

            if (CrossDayVisitPolicyReader.IsOrderExpiredForExecution(order, policy.DiagnosticOrderValidityDays, nowLocal))
            {
                await tx.CommitAsync(ct);
                return new DiagnosticAutoEnrollmentItemDto(
                    order.Id, order.OrderCode, null, null, null, null, OutcomeSkippedOrderNotEligible,
                    CrossDayVisitPolicyReader.ExpiredOrderDoctorApprovalRequiredMessage);
            }

            if (!VisitPresenceEvaluator.IsPresentToday(
                    visit,
                    trackedVisitQueues,
                    todayLocal,
                    nowLocal,
                    policy.PresenceTtlMinutes))
            {
                await tx.CommitAsync(ct);
                return new DiagnosticAutoEnrollmentItemDto(
                    order.Id, order.OrderCode, null, null, null, null, OutcomeSkippedPatientNotPresent,
                    VisitQueueEnrollmentService.PatientNotPresentMessage);
            }

            if (VisitQueueEnrollmentService.HasActiveClinicalSession(trackedVisitQueues, todayLocal))
            {
                await tx.CommitAsync(ct);
                return new DiagnosticAutoEnrollmentItemDto(
                    order.Id, order.OrderCode, null, null, null, null, OutcomeSkippedClinicalSessionOpen,
                    VisitQueueEnrollmentService.ClinicalHandoffRequiredMessage);
            }

            var roomsById = await _db.HospitalRooms.AsNoTracking()
                .Where(r => r.HospitalId == hospitalId)
                .ToDictionaryAsync(r => r.Id, ct);
            var servicePointsById = await _db.QueueServicePoints.AsNoTracking()
                .Where(sp => sp.HospitalId == hospitalId)
                .ToDictionaryAsync(sp => sp.Id, ct);
            var departmentsById = await _db.Departments.AsNoTracking()
                .Where(d => d.HospitalId == hospitalId)
                .ToDictionaryAsync(d => d.Id, ct);
            var liveService = order.ServiceId.HasValue
                ? await _db.Services.AsNoTracking().FirstOrDefaultAsync(s => s.Id == order.ServiceId.Value, ct)
                : null;
            var diagPoints = servicePointsById.Values
                .Where(sp => string.Equals(sp.PointType?.Trim(), "DIAGNOSTIC", StringComparison.OrdinalIgnoreCase))
                .OrderBy(sp => sp.Id)
                .ToList();

            long targetSpId;
            try
            {
                targetSpId = DiagnosticServicePointResolver.ResolveForExecutionOrThrow(
                    order,
                    liveService,
                    requestedSpId: null,
                    diagPoints,
                    roomsById,
                    trackedVisitQueues,
                    hospitalId,
                    departmentsById);
            }
            catch (ConflictException ex)
            {
                _db.AuditLogs.Add(new AuditLog
                {
                    HospitalId = hospitalId,
                    Action = AutoSkippedAuditAction,
                    EntityType = EntityTypeDiagnosticOrder,
                    EntityId = order.Id.ToString(CultureInfo.InvariantCulture),
                    Reason = "Không tìm được điểm cận lâm sàng hoạt động/tương thích để cấp STT; chuyển lễ tân xử lý.",
                    ChangeData = JsonSerializer.Serialize(new
                    {
                        visitId,
                        diagnosticOrderId = order.Id,
                        outcomeCode = OutcomeSkippedNoServicePoint,
                        detail = ex.Message,
                    }, AuditJsonOptions),
                    IpAddress = QueueEntryRequestParsing.ParseIpAddress(ipAddress),
                    OccurredAt = nowUtc,
                });
                await _db.SaveChangesAsync(ct);
                await tx.CommitAsync(ct);
                return new DiagnosticAutoEnrollmentItemDto(
                    order.Id, order.OrderCode, null, null, null, null, OutcomeSkippedNoServicePoint, ex.Message);
            }

            var maxQueueNumber = await _db.QueueEntries.AsNoTracking()
                .Where(q =>
                    q.QueueDate == todayLocal &&
                    (q.ServicePointId == targetSpId || q.CurrentServicePointId == targetSpId))
                .MaxAsync(q => (int?)q.QueueNumber, ct);
            var nextQueueNumber = (maxQueueNumber ?? 0) + 1;

            var referenceClinical = trackedVisitQueues
                .Where(q => ClinicalQueueRules.IsClinicalExaminationQueueType(q.QueueType) &&
                            AppointmentBookingRules.NormalizeStatusKey(q.Status) != "CANCELLED")
                .OrderByDescending(q => q.Id)
                .FirstOrDefault();

            var newEntry = new QueueEntry
            {
                VisitId = visitId,
                AppointmentId = null,
                DiagnosticOrderId = order.Id,
                PrescriptionId = null,
                ServicePointId = targetSpId,
                CurrentServicePointId = targetSpId,
                QueueDate = todayLocal,
                QueueNumber = nextQueueNumber,
                QueueType = QueueEnrollmentTargets.Diagnostic,
                Status = "WAITING",
                PresenceStatus = "PRESENT",
                ArrivedAt = nowLocal,
                ReadyAt = nowLocal,
                ArrivalClass = "WALK_IN",
                ManualPriority = ClinicalQueueRules.NormalizeStoredPriority(referenceClinical?.ManualPriority),
                IdempotencyKey = BuildIdempotencyKey(order.Id, todayLocal),
                Source = QueueEntrySources.AutoCls,
                StateVersion = 1,
            };

            _db.QueueEntries.Add(newEntry);
            await _db.SaveChangesAsync(ct);

            order.QueueEntryId = newEntry.Id;
            order.DeferredUntilDate = null;

            _db.AuditLogs.Add(new AuditLog
            {
                HospitalId = hospitalId,
                Action = AutoEnqueuedAuditAction,
                EntityType = EntityTypeQueueEntry,
                EntityId = newEntry.Id.ToString(CultureInfo.InvariantCulture),
                Reason = $"Tự động cấp STT cận lâm sàng cho chỉ định #{order.Id} sau khi khoản phí được settle.",
                ChangeData = JsonSerializer.Serialize(new
                {
                    queueEntryId = newEntry.Id,
                    visitId,
                    diagnosticOrderId = order.Id,
                    orderCode = order.OrderCode,
                    servicePointId = targetSpId,
                    queueNumber = nextQueueNumber,
                    queueDate = todayLocal,
                    settlementStatus = settlement.StatusCode,
                    idempotencyKey = newEntry.IdempotencyKey,
                }, AuditJsonOptions),
                IpAddress = QueueEntryRequestParsing.ParseIpAddress(ipAddress),
                OccurredAt = nowUtc,
            });

            await _db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);

            visitedServicePointIds.Add(targetSpId);
            return BuildItem(order.Id, newEntry, OutcomeEnqueued, null);
        }
        catch
        {
            try
            {
                await tx.RollbackAsync(ct);
            }
            catch
            {
            }

            throw;
        }
    }

    private static DiagnosticAutoEnrollmentItemDto BuildItem(
        long orderId,
        QueueEntry entry,
        string outcomeCode,
        string? message)
        => new(
            orderId,
            null,
            entry.Id,
            VisitQueueEnrollmentService.FormatTicketNo(QueueEnrollmentTargets.Diagnostic, entry.QueueNumber),
            entry.QueueNumber,
            entry.CurrentServicePointId ?? entry.ServicePointId,
            outcomeCode,
            message);

    private static QueueEntry? FindActiveDiagnosticEntry(
        IReadOnlyList<QueueEntry> visitQueues,
        DiagnosticOrder order)
        => visitQueues.FirstOrDefault(q =>
            !q.CompletedAt.HasValue &&
            string.Equals(q.QueueType?.Trim(), QueueEnrollmentTargets.Diagnostic, StringComparison.OrdinalIgnoreCase) &&
            ActiveQueueStatuses.Contains(AppointmentBookingRules.NormalizeStatusKey(q.Status)) &&
            (q.DiagnosticOrderId == order.Id ||
             (order.QueueEntryId.HasValue && q.Id == order.QueueEntryId.Value)));

    private static string BuildIdempotencyKey(long orderId, DateOnly queueDate)
        => $"auto-cls:{orderId}:{queueDate:yyyyMMdd}";

    private void ClearTracker()
    {
        if (_db is DbContext dbCtx)
        {
            dbCtx.ChangeTracker.Clear();
        }
    }
}
