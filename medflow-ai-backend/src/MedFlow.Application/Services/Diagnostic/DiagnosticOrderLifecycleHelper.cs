using System.Globalization;
using System.Text.Json;
using MedFlow.Application.DTOs.Diagnostic;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Services.Appointments;
using MedFlow.Application.Services.Policies;
using MedFlow.Application.Services.Visits;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Diagnostic;

internal static class DiagnosticOrderLifecycleHelper
{
    private static readonly JsonSerializerOptions AuditJsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
    };

    public static string? ValidateInternalReportFileUrl(string? rawUrl)
    {
        if (string.IsNullOrWhiteSpace(rawUrl))
        {
            return null;
        }

        var trimmed = rawUrl.Trim();
        if (trimmed.Length > 500)
        {
            throw new ValidationException("Đường dẫn tệp báo cáo kết quả tối đa 500 ký tự.");
        }

        if (trimmed.Contains('<') ||
            trimmed.Contains('>') ||
            trimmed.Any(char.IsWhiteSpace) ||
            trimmed.Any(char.IsControl))
        {
            throw new ValidationException("Đường dẫn tệp báo cáo kết quả chứa ký tự không hợp lệ.");
        }

        if (trimmed.Contains("..", StringComparison.Ordinal) ||
            trimmed.Contains("//", StringComparison.Ordinal) ||
            trimmed.Contains('\\'))
        {
            throw new ValidationException(
                "Đường dẫn tệp báo cáo kết quả không hợp lệ (không cho phép path traversal hoặc ký tự phân tách ngoại lệ).");
        }

        if (trimmed.StartsWith("http://", StringComparison.OrdinalIgnoreCase) ||
            trimmed.StartsWith("https://", StringComparison.OrdinalIgnoreCase) ||
            trimmed.Contains("://", StringComparison.Ordinal))
        {
            throw new ValidationException(
                "Không cho phép sử dụng đường dẫn URL bên ngoài cho tệp báo cáo cận lâm sàng. Chỉ chấp nhận đường dẫn lưu trữ nội bộ của hệ thống.");
        }

        var isAllowedInternalPath =
            trimmed.StartsWith("/api/v1/diagnostic/results/", StringComparison.OrdinalIgnoreCase) ||
            trimmed.StartsWith("/api/v1/diagnostic/result-files/", StringComparison.OrdinalIgnoreCase) ||
            trimmed.StartsWith("/storage/diagnostic-reports/", StringComparison.OrdinalIgnoreCase);

        if (!isAllowedInternalPath)
        {
            throw new ValidationException(
                "Đường dẫn tệp báo cáo kết quả phải nằm trong phân vùng lưu trữ nội bộ được bảo vệ (/storage/diagnostic-reports/..., /api/v1/diagnostic/results/... hoặc /api/v1/diagnostic/result-files/...).");
        }

        return trimmed;
    }

    public static bool IsResultRowFinalized(
        DiagnosticResult? result,
        DiagnosticResultVersion? latestVersion)
    {
        if (result is null)
        {
            return false;
        }

        var rawStatus = AppointmentBookingRules.NormalizeStatusKey(result.Status);
        if (rawStatus == "CANCELLED")
        {
            return false;
        }

        return result.FinalizedAt.HasValue ||
               rawStatus is "FINALIZED" or "VERIFIED" ||
               latestVersion?.IsFinalized == true ||
               latestVersion?.VerifiedAt.HasValue == true;
    }

    /// <summary>
    /// Acquires ADR-0059 locks in strict ascending order:
    /// visits (09) -> queue_service_points (10) -> queue_entries (11) -> diagnostic_orders (12) -> visit_charges (15) -> payments (16).
    /// Must be called inside an active transaction BEFORE loading tracked entities to mutate.
    /// </summary>
    public static Task AcquireVisitAndDiagnosticLocksAsync(
        IApplicationDbContext db,
        long? visitId,
        IReadOnlyCollection<long>? extraServicePointIds,
        IReadOnlyCollection<long>? extraQueueEntryIds,
        IReadOnlyCollection<long>? extraDiagnosticOrderIds,
        bool includeChargeAndPaymentLocks,
        CancellationToken ct)
        => AcquireVisitAndDiagnosticLocksAsync(
            db,
            visitId is > 0 ? new[] { visitId.Value } : Array.Empty<long>(),
            extraServicePointIds,
            extraQueueEntryIds,
            extraDiagnosticOrderIds,
            includeChargeAndPaymentLocks,
            ct);

    public static async Task AcquireVisitAndDiagnosticLocksAsync(
        IApplicationDbContext db,
        IEnumerable<long>? visitIds,
        IEnumerable<long>? extraServicePointIds,
        IEnumerable<long>? extraQueueEntryIds,
        IEnumerable<long>? extraDiagnosticOrderIds,
        bool includeChargeAndPaymentLocks,
        CancellationToken ct,
        IEnumerable<long>? extraServiceIds = null,
        IEnumerable<long>? extraRoomIds = null,
        IEnumerable<long>? extraPatientIds = null)
    {
        var anyRelationalLockAcquired = false;

        // Level 02: patients (ADR-0061 lock order, before services 04 / rooms 06 / visits 09)
        if (extraPatientIds is not null)
        {
            var sortedPatientIds = new SortedSet<long>();
            foreach (var pid in extraPatientIds)
            {
                if (pid > 0)
                {
                    sortedPatientIds.Add(pid);
                }
            }

            if (sortedPatientIds.Count > 0 && await db.TryLockPatientsForUpdateAsync(sortedPatientIds.ToArray(), ct))
            {
                anyRelationalLockAcquired = true;
            }
        }

        // Level 04: services (ADR-0059 lock order, before visits 09)
        if (extraServiceIds is not null)
        {
            var sortedServiceIds = new SortedSet<long>();
            foreach (var sid in extraServiceIds)
            {
                if (sid > 0)
                {
                    sortedServiceIds.Add(sid);
                }
            }

            foreach (var sid in sortedServiceIds)
            {
                if (await db.TryLockServiceForUpdateAsync(sid, ct))
                {
                    anyRelationalLockAcquired = true;
                }
            }
        }

        // Level 06: hospital_rooms (ADR-0059 lock order, before visits 09)
        if (extraRoomIds is not null)
        {
            var sortedRoomIds = new SortedSet<long>();
            foreach (var rid in extraRoomIds)
            {
                if (rid > 0)
                {
                    sortedRoomIds.Add(rid);
                }
            }

            if (sortedRoomIds.Count > 0 && await db.TryLockRoomsForUpdateAsync(sortedRoomIds.ToArray(), ct))
            {
                anyRelationalLockAcquired = true;
            }
        }

        var sortedVisitIds = new SortedSet<long>();
        if (visitIds is not null)
        {
            foreach (var vid in visitIds)
            {
                if (vid > 0)
                {
                    sortedVisitIds.Add(vid);
                }
            }
        }

        foreach (var vid in sortedVisitIds)
        {
            if (await db.TryLockVisitForUpdateAsync(vid, ct))
            {
                anyRelationalLockAcquired = true;
            }
        }

        var spIds = new SortedSet<long>();
        if (extraServicePointIds is not null)
        {
            foreach (var spId in extraServicePointIds)
            {
                if (spId > 0)
                {
                    spIds.Add(spId);
                }
            }
        }

        var qeIds = new SortedSet<long>();
        if (extraQueueEntryIds is not null)
        {
            foreach (var qeId in extraQueueEntryIds)
            {
                if (qeId > 0)
                {
                    qeIds.Add(qeId);
                }
            }
        }

        var orderIds = new SortedSet<long>();
        if (extraDiagnosticOrderIds is not null)
        {
            foreach (var orderId in extraDiagnosticOrderIds)
            {
                if (orderId > 0)
                {
                    orderIds.Add(orderId);
                }
            }
        }

        foreach (var vid in sortedVisitIds)
        {
            try
            {
                var visitRow = await db.Visits.AsNoTracking()
                    .FirstOrDefaultAsync(v => v.Id == vid, ct);

                var visitQueues = await db.QueueEntries.AsNoTracking()
                    .Where(q =>
                        q.VisitId == vid ||
                        (visitRow != null && visitRow.AppointmentId.HasValue && q.AppointmentId == visitRow.AppointmentId.Value))
                    .ToListAsync(ct);

                foreach (var q in visitQueues)
                {
                    qeIds.Add(q.Id);
                    if (q.ServicePointId is > 0)
                    {
                        spIds.Add(q.ServicePointId.Value);
                    }

                    if (q.CurrentServicePointId is > 0)
                    {
                        spIds.Add(q.CurrentServicePointId.Value);
                    }
                }

                if (visitRow?.ExaminationRoomId is long examRoomId)
                {
                    try
                    {
                        var roomSpIds = await db.QueueServicePoints.AsNoTracking()
                            .Where(sp => sp.RoomId == examRoomId)
                            .Select(sp => sp.Id)
                            .ToListAsync(ct);
                        foreach (var spId in roomSpIds)
                        {
                            spIds.Add(spId);
                        }
                    }
                    catch (NotSupportedException)
                    {
                        // Minimal unit test DbContext without QueueServicePoints.
                    }
                }
            }
            catch (NotSupportedException)
            {
                // Minimal unit test DbContext.
            }

            try
            {
                var visitOrderIds = await db.DiagnosticOrders.AsNoTracking()
                    .Where(o => o.VisitId == vid)
                    .Select(o => o.Id)
                    .ToListAsync(ct);
                foreach (var oid in visitOrderIds)
                {
                    orderIds.Add(oid);
                }
            }
            catch (NotSupportedException)
            {
                // Minimal unit test DbContext without DiagnosticOrders.
            }
        }

        if (spIds.Count > 0)
        {
            if (await db.TryLockServicePointsForUpdateAsync(spIds.ToArray(), ct))
            {
                anyRelationalLockAcquired = true;
            }
        }

        if (qeIds.Count > 0)
        {
            if (await db.TryLockQueueEntriesForUpdateAsync(qeIds.ToArray(), ct))
            {
                anyRelationalLockAcquired = true;
            }
        }

        if (orderIds.Count > 0)
        {
            if (await db.TryLockDiagnosticOrdersForUpdateAsync(orderIds.ToArray(), ct))
            {
                anyRelationalLockAcquired = true;
            }
        }

        if (includeChargeAndPaymentLocks && sortedVisitIds.Count > 0)
        {
            var chargeIds = new SortedSet<long>();
            try
            {
                var ids = await db.VisitCharges.AsNoTracking()
                    .Where(c => c.VisitId.HasValue && sortedVisitIds.Contains(c.VisitId.Value))
                    .Select(c => c.Id)
                    .ToListAsync(ct);
                foreach (var cid in ids)
                {
                    chargeIds.Add(cid);
                }
            }
            catch (NotSupportedException)
            {
                // Minimal unit test DbContext without VisitCharges.
            }

            if (chargeIds.Count > 0)
            {
                if (await db.TryLockVisitChargesForUpdateAsync(chargeIds.ToArray(), ct))
                {
                    anyRelationalLockAcquired = true;
                }
            }

            var paymentIds = new SortedSet<long>();
            try
            {
                var pIds = await db.Payments.AsNoTracking()
                    .Where(p => p.VisitId.HasValue && sortedVisitIds.Contains(p.VisitId.Value))
                    .Select(p => p.Id)
                    .ToListAsync(ct);
                foreach (var pid in pIds)
                {
                    paymentIds.Add(pid);
                }
            }
            catch (NotSupportedException)
            {
                // Minimal unit test DbContext without Payments.
            }

            if (paymentIds.Count > 0)
            {
                if (await db.TryLockPaymentsForUpdateAsync(paymentIds.ToArray(), ct))
                {
                    anyRelationalLockAcquired = true;
                }
            }

            var allocationIds = new SortedSet<long>();
            try
            {
                var aIds = await db.PaymentAllocations.AsNoTracking()
                    .Where(pa => sortedVisitIds.Contains(pa.VisitId))
                    .Select(pa => pa.Id)
                    .ToListAsync(ct);
                foreach (var aid in aIds)
                {
                    allocationIds.Add(aid);
                }
            }
            catch (NotSupportedException)
            {
                // Minimal unit test DbContext without PaymentAllocations.
            }

            if (allocationIds.Count > 0)
            {
                if (await db.TryLockPaymentAllocationsForUpdateAsync(allocationIds.ToArray(), ct))
                {
                    anyRelationalLockAcquired = true;
                }
            }
        }

        if (anyRelationalLockAcquired && db is DbContext efContext)
        {
            efContext.ChangeTracker.Clear();
        }
    }

    public static async Task<DiagnosticOrderCancellationOutcome> CancelOrderStateAwareAsync(
        IApplicationDbContext db,
        long actorUserId,
        long hospitalId,
        long diagnosticOrderId,
        string? reason,
        bool technicalAbort,
        string? cancelDisposition,
        DateTime nowLocal,
        DateTime nowUtc,
        System.Net.IPAddress? ipAddress,
        CancellationToken ct,
        bool cancelledByDoctor = false,
        bool voluntarySkipAfterPaid = false,
        bool reconciliationRequired = false)
    {
        var preOrder = await db.DiagnosticOrders.AsNoTracking()
            .FirstOrDefaultAsync(o => o.Id == diagnosticOrderId, ct)
            ?? throw new NotFoundException("DiagnosticOrder", diagnosticOrderId);

        await AcquireVisitAndDiagnosticLocksAsync(
            db,
            visitId: preOrder.VisitId,
            extraServicePointIds: null,
            extraQueueEntryIds: preOrder.QueueEntryId.HasValue ? [preOrder.QueueEntryId.Value] : null,
            extraDiagnosticOrderIds: [diagnosticOrderId],
            includeChargeAndPaymentLocks: true,
            ct: ct);

        var order = await db.DiagnosticOrders
            .FirstOrDefaultAsync(o => o.Id == diagnosticOrderId, ct)
            ?? throw new NotFoundException("DiagnosticOrder", diagnosticOrderId);

        var visit = order.VisitId.HasValue
            ? await db.Visits.FirstOrDefaultAsync(v => v.Id == order.VisitId.Value, ct)
            : null;

        var diagQueue = order.QueueEntryId.HasValue
            ? await db.QueueEntries.FirstOrDefaultAsync(q => q.Id == order.QueueEntryId.Value, ct)
            : null;

        var core = await ApplyCancellationOnLockedEntitiesAsync(
            db,
            order,
            visit,
            diagQueue,
            hospitalId,
            actorUserId,
            reason,
            technicalAbort,
            cancelDisposition,
            ipAddress,
            nowUtc,
            nowLocal,
            ct,
            cancelledByDoctor,
            voluntarySkipAfterPaid,
            reconciliationRequired);

        return new DiagnosticOrderCancellationOutcome(
            Order: order,
            Visit: visit,
            DiagnosticQueueEntry: diagQueue,
            DiagnosticCharge: core.DiagnosticCharge,
            WasAlreadyPaid: core.WasAlreadyPaid,
            ExpiredPendingPaymentCount: core.ExpiredPendingPaymentsCount,
            TransitionedToReturnConsultation: core.TransitionedToReturnConsultation,
            ReturnConsultationQueueEntry: core.ReturnQueueEntry);
    }

    public static Task<DiagnosticOrderCancelOutcome> CancelOrderStateAwareAsync(
        IApplicationDbContext db,
        DiagnosticOrder order,
        Visit? visit,
        QueueEntry? diagQueue,
        long hospitalId,
        long actorUserId,
        string? reason,
        bool technicalAbort,
        string? explicitDisposition,
        string? ipAddress,
        DateTime nowUtc,
        DateTime nowLocal,
        DateOnly referenceDate,
        CancellationToken ct,
        bool cancelledByDoctor = false,
        bool voluntarySkipAfterPaid = false,
        bool reconciliationRequired = false)
        => ApplyCancellationOnLockedEntitiesAsync(
            db,
            order,
            visit,
            diagQueue,
            hospitalId,
            actorUserId,
            reason,
            technicalAbort,
            explicitDisposition,
            QueueEntryRequestParsing.ParseIpAddress(ipAddress),
            nowUtc,
            nowLocal,
            ct,
            cancelledByDoctor,
            voluntarySkipAfterPaid,
            reconciliationRequired);

    private static async Task<DiagnosticOrderCancelOutcome> ApplyCancellationOnLockedEntitiesAsync(
        IApplicationDbContext db,
        DiagnosticOrder order,
        Visit? visit,
        QueueEntry? diagQueue,
        long hospitalId,
        long actorUserId,
        string? reason,
        bool technicalAbort,
        string? cancelDisposition,
        System.Net.IPAddress? ipAddress,
        DateTime nowUtc,
        DateTime nowLocal,
        CancellationToken ct,
        bool cancelledByDoctor = false,
        bool voluntarySkipAfterPaid = false,
        bool reconciliationRequired = false)
    {
        if (visit is not null)
        {
            var visitStatus = AppointmentBookingRules.NormalizeStatusKey(visit.Status);
            if (visitStatus is "COMPLETED" or "DONE")
            {
                throw new ConflictException(
                    "Lượt khám đã hoàn tất, không thể hủy phiếu chỉ định cận lâm sàng.");
            }
        }

        var orderStatus = AppointmentBookingRules.NormalizeStatusKey(order.Status);
        var queueStatus = diagQueue is not null
            ? AppointmentBookingRules.NormalizeStatusKey(diagQueue.Status)
            : null;

        // Allow DOCTOR to clinically resolve an already technical-aborted mandatory order (REVIEW_REQUIRED -> DECLINED)
        if (orderStatus == "CANCELLED")
        {
            if (cancelledByDoctor &&
                string.Equals(order.SelectionStatus?.Trim(), DiagnosticSelectionStatuses.ReviewRequired, StringComparison.OrdinalIgnoreCase))
            {
                order.SelectionStatus = DiagnosticSelectionStatuses.Declined;
                try
                {
                    db.AuditLogs.Add(new AuditLog
                    {
                        ActorUserId = actorUserId,
                        HospitalId = hospitalId,
                        Action = "DIAGNOSTIC_ORDER_REVIEW_RESOLVED",
                        EntityType = "DIAGNOSTIC_ORDER",
                        EntityId = !string.IsNullOrWhiteSpace(order.OrderCode)
                            ? order.OrderCode.Trim()
                            : order.Id.ToString(CultureInfo.InvariantCulture),
                        Reason = string.IsNullOrWhiteSpace(reason) ? "Bác sĩ xác nhận đóng chỉ định bắt buộc sau hủy kỹ thuật." : reason.Trim(),
                        ChangeData = JsonSerializer.Serialize(new
                        {
                            diagnosticOrderId = order.Id,
                            orderCode = order.OrderCode,
                            visitId = order.VisitId,
                            selectionStatus = order.SelectionStatus,
                            reason,
                        }, AuditJsonOptions),
                        IpAddress = ipAddress,
                        OccurredAt = nowUtc,
                    });
                }
                catch (NotSupportedException)
                {
                }

                return new DiagnosticOrderCancelOutcome(
                    PreviousOrderStatus: "CANCELLED",
                    OrderStatus: "CANCELLED",
                    QueueStatus: diagQueue?.Status,
                    Disposition: cancelDisposition,
                    ChargeStatus: null,
                    DiagnosticCharge: null,
                    WasAlreadyPaid: false,
                    ExpiredPendingPaymentsCount: 0,
                    TransitionedToReturnConsultation: false,
                    ReturnQueueEntry: null);
            }

            throw new ConflictException("Phiếu chỉ định cận lâm sàng đã được hủy trước đó.");
        }

        var hasExistingResult = false;
        try
        {
            hasExistingResult = await db.DiagnosticResults.AsNoTracking()
                .AnyAsync(
                    r => r.DiagnosticOrderId == order.Id &&
                         (r.Status == null || r.Status.ToUpper() != "CANCELLED"),
                    ct);
        }
        catch (NotSupportedException)
        {
            hasExistingResult = false;
        }

        if (hasExistingResult ||
            orderStatus is "COMPLETED" or "DONE" or "FINALIZED" or "VERIFIED" ||
            diagQueue?.CompletedAt.HasValue == true ||
            queueStatus == "COMPLETED")
        {
            throw new ConflictException(
                "Không thể hủy phiếu chỉ định cận lâm sàng đã hoàn tất thực hiện/lấy mẫu hoặc đã có kết quả.");
        }

        var normalizedDisposition = string.IsNullOrWhiteSpace(cancelDisposition)
            ? null
            : cancelDisposition.Trim().ToUpperInvariant();
        var isTechnicalAbort = technicalAbort ||
            string.Equals(normalizedDisposition, QueueCancelDispositions.TechnicalError, StringComparison.OrdinalIgnoreCase);

        if (!cancelledByDoctor && order.RequiredForConclusion == true && !isTechnicalAbort)
        {
            throw new ConflictException(
                "[MANDATORY_ORDER_REVIEW_REQUIRED] Chỉ định cận lâm sàng bắt buộc cho kết luận không thể hủy trực tiếp bởi nhân viên CLS; vui lòng chuyển bác sĩ xem xét lại.");
        }

        if (orderStatus == "IN_PROGRESS" || queueStatus == "IN_PROGRESS")
        {
            if (!isTechnicalAbort || string.IsNullOrWhiteSpace(reason))
            {
                throw new ConflictException(
                    "Phiếu chỉ định đang trong quá trình thực hiện. Chỉ được phép hủy kỹ thuật kèm lý do hủy rõ ràng.");
            }
        }

        var effectiveDisposition = isTechnicalAbort
            ? QueueCancelDispositions.TechnicalError
            : normalizedDisposition;

        var previousOrderStatus = order.Status ?? "ORDERED";
        var previousQueueStatus = diagQueue?.Status;

        order.Status = "CANCELLED";

        if (diagQueue is not null && queueStatus != "CANCELLED")
        {
            var prevVersion = diagQueue.StateVersion is > 0 ? diagQueue.StateVersion.Value : 1;
            diagQueue.Status = "CANCELLED";
            diagQueue.CompletedAt ??= nowLocal;
            diagQueue.BlockedReason = null;
            diagQueue.StateVersion = prevVersion + 1;
        }

        VisitCharge? diagCharge = null;
        try
        {
            diagCharge = await db.VisitCharges
                .FirstOrDefaultAsync(c => c.DiagnosticOrderId == order.Id, ct);
        }
        catch (NotSupportedException)
        {
            diagCharge = null;
        }

        var expiredPendingPaymentCount = 0;
        var wasAlreadyPaid = false;
        string? resultingChargeStatus = null;

        if (diagCharge is not null)
        {
            List<Payment> visitPayments = [];
            try
            {
                visitPayments = order.VisitId.HasValue
                    ? await db.Payments.Where(p => p.VisitId == order.VisitId.Value).ToListAsync(ct)
                    : await db.Payments.Where(p => p.VisitChargeId == diagCharge.Id).ToListAsync(ct);
            }
            catch (NotSupportedException)
            {
                visitPayments = [];
            }

            var visitAllocations = order.VisitId.HasValue
                ? await MedFlow.Application.Services.Payments.PaymentAllocationLookup.TryLoadTrackedForVisitAsync(db, order.VisitId.Value, ct)
                : [];

            var (effectiveAllocations, _) = order.VisitId.HasValue
                ? MedFlow.Application.Services.Payments.PaymentAllocationLookup.BuildEffectiveAllocations(
                    order.VisitId.Value,
                    visitPayments,
                    visitAllocations)
                : ([], new HashSet<long>());

            wasAlreadyPaid = effectiveAllocations.Count > 0
                ? effectiveAllocations.Any(a =>
                    a.VisitChargeId == diagCharge.Id &&
                    string.Equals(a.Status, PaymentAllocationStatuses.Paid, StringComparison.OrdinalIgnoreCase))
                : visitPayments.Any(p =>
                    p.VisitChargeId == diagCharge.Id &&
                    string.Equals(p.Status?.Trim(), "PAID", StringComparison.OrdinalIgnoreCase));

            var pendingAllocsByPayment = visitAllocations
                .Where(pa => string.Equals(pa.Status, PaymentAllocationStatuses.Pending, StringComparison.OrdinalIgnoreCase))
                .GroupBy(pa => pa.PaymentId)
                .ToDictionary(g => g.Key, g => g.ToList());

            foreach (var pendingPayment in visitPayments.Where(p =>
                         string.Equals(p.Status?.Trim(), "PENDING", StringComparison.OrdinalIgnoreCase)))
            {
                var overlaps = pendingAllocsByPayment.TryGetValue(pendingPayment.Id, out var pAllocs)
                    ? pAllocs.Any(pa => pa.VisitChargeId == diagCharge.Id)
                    : pendingPayment.VisitChargeId == diagCharge.Id;

                if (!overlaps)
                    continue;

                pendingPayment.Status = "EXPIRED";
                expiredPendingPaymentCount++;

                if (pendingAllocsByPayment.TryGetValue(pendingPayment.Id, out var toExpire))
                {
                    foreach (var pa in toExpire)
                        pa.Status = PaymentAllocationStatuses.Expired;
                }
            }

            if (wasAlreadyPaid)
            {
                if (voluntarySkipAfterPaid && !reconciliationRequired && !isTechnicalAbort)
                {
                    diagCharge.Status = VisitChargeStatuses.PaidNotPerformed;
                    diagCharge.CancelledAt = nowLocal;
                    resultingChargeStatus = VisitChargeStatuses.PaidNotPerformed;
                }
                else
                {
                    diagCharge.Status = VisitChargeStatuses.CancelledRefundPending;
                    diagCharge.CancelledAt = nowLocal;
                    resultingChargeStatus = VisitChargeStatuses.CancelledRefundPending;
                }
            }
            else
            {
                diagCharge.Status = VisitChargeStatuses.Cancelled;
                diagCharge.CancelledAt = nowLocal;
                resultingChargeStatus = VisitChargeStatuses.Cancelled;
            }

            // #872: cancelling an ALREADY-PAID charge opens the financial exception instead of leaving an
            // orphaned PAID_NOT_PERFORMED / CANCELLED_REFUND_PENDING flag. Payment/allocation rows stay intact.
            if (wasAlreadyPaid &&
                resultingChargeStatus is VisitChargeStatuses.PaidNotPerformed or VisitChargeStatuses.CancelledRefundPending)
            {
                var paidAllocation = effectiveAllocations.FirstOrDefault(a =>
                    a.VisitChargeId == diagCharge.Id &&
                    string.Equals(a.Status, PaymentAllocationStatuses.Paid, StringComparison.OrdinalIgnoreCase));
                var paidPayment = paidAllocation?.Payment
                    ?? visitPayments.FirstOrDefault(p =>
                        p.VisitChargeId == diagCharge.Id &&
                        string.Equals(p.Status?.Trim(), "PAID", StringComparison.OrdinalIgnoreCase));
                var paidAmount = paidAllocation?.AllocatedAmount
                    ?? paidPayment?.Amount
                    ?? diagCharge.UnitPrice
                    ?? 0m;

                await MedFlow.Application.Services.Payments.PaymentExceptionWriter
                    .TryOpenForCancelledPaidChargeAsync(
                        db,
                        hospitalId,
                        visit?.Id ?? order.VisitId ?? 0,
                        diagCharge.Id,
                        paidAllocation?.PaymentId ?? paidPayment?.Id,
                        paidAmount,
                        resultingChargeStatus!,
                        actorUserId,
                        reason,
                        nowLocal,
                        nowUtc,
                        ct);
            }
        }

        if (!cancelledByDoctor && isTechnicalAbort && order.RequiredForConclusion != false)
        {
            // PAY-06 / BR-03 / §6.2: CLS staff TechnicalAbort sets REVIEW_REQUIRED so CompleteVisit remains gated!
            order.SelectionStatus = DiagnosticSelectionStatuses.ReviewRequired;
        }
        else if (wasAlreadyPaid && voluntarySkipAfterPaid && !reconciliationRequired && !isTechnicalAbort)
        {
            order.SelectionStatus = DiagnosticSelectionStatuses.SkippedAfterPaid;
        }
        else
        {
            order.SelectionStatus = DiagnosticSelectionStatuses.Declined;
        }

        QueueEntry? returnQueueEntry = null;
        var transitionedToReturnConsultation = false;
        if (visit is not null)
        {
            (transitionedToReturnConsultation, returnQueueEntry) =
                await TryTransitionVisitToReturnConsultationAsync(
                    db,
                    visit,
                    hospitalId,
                    nowLocal,
                    excludingCancelledOrderId: order.Id,
                    newlyFinalizedOrderId: null,
                    ct: ct,
                    mutatingCancelledOrder: order,
                    nowUtcOverride: nowUtc);
        }

        var auditAction = wasAlreadyPaid
            ? (resultingChargeStatus == VisitChargeStatuses.PaidNotPerformed
                ? "PAID_DIAGNOSTIC_ORDER_SKIPPED_BY_PATIENT"
                : "DIAGNOSTIC_ORDER_CANCELLED_REFUND_PENDING")
            : "DIAGNOSTIC_ORDER_CANCELLED";

        var auditPayload = new
        {
            diagnosticOrderId = order.Id,
            orderCode = order.OrderCode,
            visitId = order.VisitId,
            visitCode = visit?.VisitCode,
            previousOrderStatus,
            targetOrderStatus = "CANCELLED",
            previousQueueStatus,
            diagnosticQueueEntryId = diagQueue?.Id,
            technicalAbort = isTechnicalAbort,
            cancelDisposition = effectiveDisposition,
            visitChargeId = diagCharge?.Id,
            chargeStatus = resultingChargeStatus,
            wasAlreadyPaid,
            expiredPendingPaymentCount,
            transitionedToReturnConsultation,
            returnQueueEntryId = returnQueueEntry?.Id,
            reason,
        };

        try
        {
            db.AuditLogs.Add(new AuditLog
            {
                ActorUserId = actorUserId,
                HospitalId = hospitalId,
                Action = auditAction,
                EntityType = "DIAGNOSTIC_ORDER",
                EntityId = !string.IsNullOrWhiteSpace(order.OrderCode)
                    ? order.OrderCode.Trim()
                    : order.Id.ToString(CultureInfo.InvariantCulture),
                Reason = string.IsNullOrWhiteSpace(reason)
                    ? "Hủy phiếu chỉ định cận lâm sàng"
                    : reason.Trim(),
                ChangeData = JsonSerializer.Serialize(auditPayload, AuditJsonOptions),
                IpAddress = ipAddress,
                OccurredAt = nowUtc,
            });
        }
        catch (NotSupportedException)
        {
            // Minimal unit test DbContext without AuditLogs.
        }

        return new DiagnosticOrderCancelOutcome(
            PreviousOrderStatus: previousOrderStatus,
            OrderStatus: order.Status,
            QueueStatus: diagQueue?.Status,
            Disposition: effectiveDisposition,
            ChargeStatus: resultingChargeStatus,
            DiagnosticCharge: diagCharge,
            WasAlreadyPaid: wasAlreadyPaid,
            ExpiredPendingPaymentsCount: expiredPendingPaymentCount,
            TransitionedToReturnConsultation: transitionedToReturnConsultation,
            ReturnQueueEntry: returnQueueEntry);
    }

    public static Task<(bool Transitioned, QueueEntry? ReturnQueueEntry)> TryTransitionVisitToReturnConsultationAsync(
        IApplicationDbContext db,
        Visit visit,
        long hospitalId,
        long actorUserId,
        string? ipAddress,
        DateTime nowUtc,
        DateTime nowLocal,
        DateOnly referenceDate,
        CancellationToken ct)
        => TryTransitionVisitToReturnConsultationAsync(
            db,
            visit,
            hospitalId,
            nowLocal,
            excludingCancelledOrderId: null,
            newlyFinalizedOrderId: null,
            ct: ct,
            mutatingCancelledOrder: null,
            nowUtcOverride: nowUtc);

    public sealed record DiagnosticOrderCancelOutcome(
        string PreviousOrderStatus,
        string OrderStatus,
        string? QueueStatus,
        string? Disposition,
        string? ChargeStatus,
        VisitCharge? DiagnosticCharge,
        bool WasAlreadyPaid,
        int ExpiredPendingPaymentsCount,
        bool TransitionedToReturnConsultation,
        QueueEntry? ReturnQueueEntry);

    public static async Task<bool> EvaluateVisitReturnReadinessAsync(
        IApplicationDbContext db,
        long visitId,
        long? excludingCancelledOrderId = null,
        DiagnosticOrder? mutatingCancelledOrder = null,
        long? newlyFinalizedOrderId = null,
        CancellationToken ct = default)
    {
        List<DiagnosticOrder> rawOrders;
        try
        {
            rawOrders = await db.DiagnosticOrders.AsNoTracking()
                .Where(o => o.VisitId == visitId)
                .ToListAsync(ct);
        }
        catch (NotSupportedException)
        {
            return false;
        }

        var visitOrders = new List<DiagnosticOrder>(rawOrders.Count + 1);
        var replacedMutating = false;
        foreach (var existing in rawOrders)
        {
            if (mutatingCancelledOrder is not null && existing.Id == mutatingCancelledOrder.Id)
            {
                visitOrders.Add(mutatingCancelledOrder);
                replacedMutating = true;
                continue;
            }

            if (mutatingCancelledOrder is null &&
                excludingCancelledOrderId.HasValue &&
                existing.Id == excludingCancelledOrderId.Value)
            {
                continue;
            }

            visitOrders.Add(existing);
        }

        if (mutatingCancelledOrder is not null && !replacedMutating && mutatingCancelledOrder.VisitId == visitId)
        {
            visitOrders.Add(mutatingCancelledOrder);
        }

        if (visitOrders.Count == 0 && !excludingCancelledOrderId.HasValue)
        {
            return false;
        }

        // 1. Any mandatory order with REVIEW_REQUIRED (e.g. TechnicalAbort awaiting Doctor decision) blocks readiness (CD-T18).
        if (visitOrders.Any(o =>
                o.RequiredForConclusion == true &&
                string.Equals(o.SelectionStatus?.Trim(), DiagnosticSelectionStatuses.ReviewRequired, StringComparison.OrdinalIgnoreCase)))
        {
            return false;
        }

        var nonCancelledOrders = visitOrders
            .Where(o => AppointmentBookingRules.NormalizeStatusKey(o.Status) != "CANCELLED")
            .ToList();

        var idsNeedingResultCheck = nonCancelledOrders
            .Where(o => o.Id != newlyFinalizedOrderId)
            .Select(o => o.Id)
            .Distinct()
            .ToList();

        List<DiagnosticResult> results = [];
        Dictionary<long, DiagnosticResultVersion?> versionsByResultId = new();

        if (idsNeedingResultCheck.Count > 0)
        {
            try
            {
                results = await db.DiagnosticResults.AsNoTracking()
                    .Where(r => r.DiagnosticOrderId.HasValue && idsNeedingResultCheck.Contains(r.DiagnosticOrderId.Value))
                    .ToListAsync(ct);

                var resultIds = results.Select(r => r.Id).Distinct().ToList();
                if (resultIds.Count > 0)
                {
                    var versions = await db.DiagnosticResultVersions.AsNoTracking()
                        .Where(v => v.DiagnosticResultId.HasValue && resultIds.Contains(v.DiagnosticResultId.Value))
                        .ToListAsync(ct);

                    versionsByResultId = versions
                        .Where(v => v.DiagnosticResultId.HasValue)
                        .GroupBy(v => v.DiagnosticResultId!.Value)
                        .ToDictionary(
                            g => g.Key,
                            g => g.OrderByDescending(v => v.VersionNo ?? 0).ThenByDescending(v => v.Id).FirstOrDefault());
                }
            }
            catch (NotSupportedException)
            {
                return false;
            }
        }

        bool IsOrderResultFinalized(DiagnosticOrder order)
        {
            if (newlyFinalizedOrderId.HasValue && order.Id == newlyFinalizedOrderId.Value)
            {
                return true;
            }

            return results
                .Where(r => r.DiagnosticOrderId == order.Id)
                .OrderByDescending(r => r.Id)
                .Any(r =>
                {
                    versionsByResultId.TryGetValue(r.Id, out var latestVer);
                    return IsResultRowFinalized(r, latestVer);
                });
        }

        var nonCancelledMandatory = nonCancelledOrders
            .Where(o => o.RequiredForConclusion == true)
            .ToList();

        // 2. Every non-cancelled mandatory order MUST have a finalized/verified UC43 result.
        foreach (var mandatory in nonCancelledMandatory)
        {
            if (!IsOrderResultFinalized(mandatory))
            {
                return false;
            }
        }

        // 3. No non-cancelled ACCEPTED optional order may be mid-execution (IN_PROGRESS)
        //    or completed UC42 awaiting UC43 result (PERFORMED_AWAITING_RESULT / unfinalized result row).
        var nonCancelledOptional = nonCancelledOrders
            .Where(o => o.RequiredForConclusion != true)
            .ToList();

        foreach (var optional in nonCancelledOptional)
        {
            if (IsOrderResultFinalized(optional))
            {
                continue;
            }

            var selection = string.IsNullOrWhiteSpace(optional.SelectionStatus)
                ? DiagnosticSelectionStatuses.Accepted
                : optional.SelectionStatus.Trim().ToUpperInvariant();
            var orderStatus = AppointmentBookingRules.NormalizeStatusKey(optional.Status);

            if (selection == DiagnosticSelectionStatuses.Accepted)
            {
                if (orderStatus is "IN_PROGRESS" or "COMPLETED")
                {
                    return false;
                }

                var hasDraftOrPendingVerifyResult = results.Any(r =>
                    r.DiagnosticOrderId == optional.Id &&
                    AppointmentBookingRules.NormalizeStatusKey(r.Status) != "CANCELLED");
                if (hasDraftOrPendingVerifyResult)
                {
                    return false;
                }
            }
        }

        // 4. If the visit has zero non-cancelled mandatory orders, do not prematurely auto-return
        //    while a non-deferred ACCEPTED optional order is still open (ORDERED/CONFIRMED) awaiting execution.
        if (nonCancelledMandatory.Count == 0 &&
            nonCancelledOptional.Any(o =>
                (string.IsNullOrWhiteSpace(o.SelectionStatus) ||
                 string.Equals(o.SelectionStatus.Trim(), DiagnosticSelectionStatuses.Accepted, StringComparison.OrdinalIgnoreCase)) &&
                !o.DeferredUntilDate.HasValue &&
                !IsOrderResultFinalized(o)))
        {
            return false;
        }

        return true;
    }

    public static async Task<bool> HasAnyFinalizedResultForVisitAsync(
        IApplicationDbContext db,
        long visitId,
        CancellationToken ct = default)
    {
        var nonCancelledOrderIds = await db.DiagnosticOrders
            .AsNoTracking()
            .Where(o => o.VisitId == visitId &&
                        o.Status != null &&
                        o.Status.ToUpper() != "CANCELLED")
            .Select(o => o.Id)
            .ToListAsync(ct);

        if (nonCancelledOrderIds.Count == 0)
        {
            return false;
        }

        var results = await db.DiagnosticResults
            .AsNoTracking()
            .Where(r => r.DiagnosticOrderId.HasValue && nonCancelledOrderIds.Contains(r.DiagnosticOrderId.Value))
            .ToListAsync(ct);

        if (results.Count == 0)
        {
            return false;
        }

        var resultIds = results.Select(r => r.Id).ToList();
        List<DiagnosticResultVersion> versions;
        try
        {
            versions = await db.DiagnosticResultVersions
                .AsNoTracking()
                .Where(v => v.DiagnosticResultId.HasValue && resultIds.Contains(v.DiagnosticResultId.Value))
                .ToListAsync(ct);
        }
        catch (NotSupportedException)
        {
            versions = [];
        }

        var latestByResultId = versions
            .Where(v => v.DiagnosticResultId.HasValue)
            .GroupBy(v => v.DiagnosticResultId!.Value)
            .ToDictionary(
                g => g.Key,
                g => g.OrderByDescending(v => v.VersionNo ?? 0).ThenByDescending(v => v.Id).First());

        return results.Any(r =>
        {
            latestByResultId.TryGetValue(r.Id, out var latestVersion);
            return IsResultRowFinalized(r, latestVersion);
        });
    }

    public static async Task<(bool Transitioned, QueueEntry? ReturnQueueEntry)> TryTransitionVisitToReturnConsultationAsync(
        IApplicationDbContext db,
        Visit visit,
        long hospitalId,
        DateTime nowLocal,
        long? excludingCancelledOrderId,
        long? newlyFinalizedOrderId,
        CancellationToken ct,
        DiagnosticOrder? mutatingCancelledOrder = null,
        DateTime? nowUtcOverride = null)
    {
        var visitStatus = AppointmentBookingRules.NormalizeStatusKey(visit.Status);
        if (visitStatus is "COMPLETED" or "DONE" or "CANCELLED" or "NO_SHOW")
        {
            return (false, null);
        }

        var isReady = await EvaluateVisitReturnReadinessAsync(
            db,
            visit.Id,
            excludingCancelledOrderId,
            mutatingCancelledOrder,
            newlyFinalizedOrderId,
            ct);

        if (!isReady)
        {
            var policyNowUtc = nowUtcOverride ?? MedFlow.Application.Common.Time.HospitalClock.ConvertHospitalLocalToUtc(nowLocal);
            var crossDayPolicy = await CrossDayVisitPolicyReader.LoadAsync(db, hospitalId, policyNowUtc, ct);
            if (!CrossDayVisitPolicyReader.IsReturnConsultationOverdue(visit, crossDayPolicy.ReturnConsultationWindowDays, nowLocal))
            {
                visit.ReadyForReturnAt = null;
            }

            visit.OverdueReturnResultSnapshot = null;

            if (visitStatus == "RETURN_CONSULTATION")
            {
                var currentQueues = await db.QueueEntries
                    .Where(q =>
                        q.VisitId == visit.Id ||
                        (visit.AppointmentId.HasValue && q.AppointmentId == visit.AppointmentId.Value))
                    .ToListAsync(ct);

                var hasActiveInProgressConsultation = currentQueues.Any(q =>
                    ClinicalQueueRules.IsClinicalExaminationQueueType(q.QueueType) &&
                    !q.CompletedAt.HasValue &&
                    q.StartedAt.HasValue &&
                    AppointmentBookingRules.NormalizeStatusKey(q.Status) is "IN_PROGRESS" or "IN_CONSULTATION" or "SERVING");

                if (!hasActiveInProgressConsultation)
                {
                    visit.Status = "AWAITING_RESULTS";
                    foreach (var openReturn in currentQueues.Where(q =>
                                 ClinicalQueueRules.ResolveQueueType(q.QueueType, null) == ClinicalQueueRules.QueueTypeReturnConsultation &&
                                 !q.CompletedAt.HasValue &&
                                 AppointmentBookingRules.NormalizeStatusKey(q.Status) is not ("COMPLETED" or "DONE" or "CANCELLED" or "DEFERRED")))
                    {
                        openReturn.Status = "DEFERRED";
                        openReturn.PresenceStatus = "LEFT";
                        openReturn.CalledAt = null;
                        openReturn.CompletedAt = nowLocal;
                        openReturn.BlockedReason = "Thu hồi lượt khám kết luận do phát sinh thay đổi chỉ định hoặc kết quả cận lâm sàng.";
                        openReturn.StateVersion = (openReturn.StateVersion is > 0 ? openReturn.StateVersion.Value : 1) + 1;
                    }
                }
            }

            return (false, null);
        }

        if (visitStatus is not ("AWAITING_RESULTS" or "AWAITING_DIAGNOSTIC" or "RETURN_CONSULTATION"))
        {
            return (false, null);
        }

        visit.ReadyForReturnAt ??= nowLocal;

        var todayLocal = DateOnly.FromDateTime(nowLocal);
        var effectiveNowUtc = nowUtcOverride ?? DateTime.SpecifyKind(nowLocal.AddHours(-7), DateTimeKind.Utc);
        var policy = await CrossDayVisitPolicyReader.LoadAsync(db, hospitalId, effectiveNowUtc, ct);

        var visitQueueEntries = await db.QueueEntries
            .Where(q =>
                q.VisitId == visit.Id ||
                (visit.AppointmentId.HasValue && q.AppointmentId == visit.AppointmentId.Value))
            .OrderByDescending(q => q.Id)
            .ToListAsync(ct);

        var clinicalEntries = visitQueueEntries
            .Where(q => ClinicalQueueRules.IsClinicalExaminationQueueType(q.QueueType))
            .ToList();

        // Close any stale prior-day clinical queue entries (QueueDate < todayLocal) that are not IN_PROGRESS.
        foreach (var staleClinical in clinicalEntries.Where(q =>
                     q.QueueDate.HasValue &&
                     q.QueueDate.Value < todayLocal &&
                     !q.CompletedAt.HasValue &&
                     AppointmentBookingRules.NormalizeStatusKey(q.Status) is not ("IN_PROGRESS" or "IN_CONSULTATION" or "SERVING" or "COMPLETED" or "DONE" or "CANCELLED" or "DEFERRED")))
        {
            staleClinical.Status = "DEFERRED";
            staleClinical.PresenceStatus = "LEFT";
            staleClinical.CalledAt = null;
            staleClinical.CompletedAt = nowLocal;
            staleClinical.BlockedReason ??= "Chuyển sang trạng thái hoãn qua ngày.";
            staleClinical.StateVersion = (staleClinical.StateVersion is > 0 ? staleClinical.StateVersion.Value : 1) + 1;
        }

        var openPrimaryServing = clinicalEntries.FirstOrDefault(q =>
            (!q.QueueDate.HasValue || q.QueueDate.Value == todayLocal) &&
            ClinicalQueueRules.ResolveQueueType(q.QueueType, null) != ClinicalQueueRules.QueueTypeReturnConsultation &&
            !q.CompletedAt.HasValue &&
            AppointmentBookingRules.NormalizeStatusKey(q.Status) is "IN_PROGRESS" or "IN_CONSULTATION" or "SERVING" or "CALLED");

        if (openPrimaryServing is not null)
        {
            return (false, openPrimaryServing);
        }

        var isPresentToday = !policy.RequirePresenceForReturnQueue ||
                             VisitPresenceEvaluator.IsPresentToday(visit, visitQueueEntries, todayLocal);

        // ADR-0075 supersedes Stage E2 QE-10 for auto-return: inside the transaction we keep visit.Status =
        // AWAITING_RESULTS unless an open RETURN_CONSULTATION entry already exists; post-commit
        // ReturnAutoEnrollmentService.TryAutoEnrollAsync mints the AUTO_RETURN ticket and transitions
        // visit.Status to RETURN_CONSULTATION when primary room/doctor context is present.
        var existingOpenReturn = clinicalEntries.FirstOrDefault(q =>
            q.QueueDate == todayLocal &&
            ClinicalQueueRules.ResolveQueueType(q.QueueType, null) == ClinicalQueueRules.QueueTypeReturnConsultation &&
            !q.CompletedAt.HasValue &&
            AppointmentBookingRules.NormalizeStatusKey(q.Status) is not ("COMPLETED" or "DONE" or "CANCELLED" or "DEFERRED"));

        if (!isPresentToday)
        {
            if (existingOpenReturn is not null && !existingOpenReturn.StartedAt.HasValue)
            {
                existingOpenReturn.Status = "DEFERRED";
                existingOpenReturn.PresenceStatus = "LEFT";
                existingOpenReturn.CalledAt = null;
                existingOpenReturn.CompletedAt = nowLocal;
                existingOpenReturn.StateVersion = (existingOpenReturn.StateVersion is > 0 ? existingOpenReturn.StateVersion.Value : 1) + 1;
            }

            visit.Status = "AWAITING_RESULTS";

            await EnqueueZeroPhiReturnReadyNotificationIfMissingAsync(
                db,
                visit,
                DateTime.SpecifyKind(nowLocal, DateTimeKind.Unspecified),
                ct);

            return (false, null);
        }

        if (existingOpenReturn is not null)
        {
            visit.Status = "RETURN_CONSULTATION";
            return (true, existingOpenReturn);
        }

        visit.Status = "AWAITING_RESULTS";

        await EnqueueZeroPhiReturnReadyNotificationIfMissingAsync(
            db,
            visit,
            DateTime.SpecifyKind(nowLocal, DateTimeKind.Unspecified),
            ct);

        return (false, null);
    }

    public static async Task<long?> ResolveClinicalReturnServicePointIdAsync(
        IApplicationDbContext db,
        Visit visit,
        long hospitalId,
        QueueEntry? referenceClinical,
        CancellationToken ct)
    {
        try
        {
            var examPoints = await db.QueueServicePoints.AsNoTracking()
                .Where(sp =>
                    sp.HospitalId == hospitalId &&
                    sp.IsActive != false &&
                    (sp.PointType == null || sp.PointType.ToUpper() == "EXAMINATION_ROOM"))
                .OrderBy(sp => sp.Id)
                .ToListAsync(ct);

            if (examPoints.Count > 0)
            {
                var matchedByRoomAndDoctor = examPoints.FirstOrDefault(sp =>
                    visit.ExaminationRoomId.HasValue &&
                    visit.AssignedDoctorId.HasValue &&
                    sp.RoomId == visit.ExaminationRoomId.Value &&
                    sp.DoctorId == visit.AssignedDoctorId.Value)?.Id;
                if (matchedByRoomAndDoctor.HasValue)
                {
                    return matchedByRoomAndDoctor;
                }

                var matchedByRoom = examPoints.FirstOrDefault(sp =>
                    visit.ExaminationRoomId.HasValue && sp.RoomId == visit.ExaminationRoomId.Value)?.Id;
                if (matchedByRoom.HasValue)
                {
                    return matchedByRoom;
                }

                var matchedByDoctor = examPoints.FirstOrDefault(sp =>
                    visit.AssignedDoctorId.HasValue && sp.DoctorId == visit.AssignedDoctorId.Value)?.Id;
                if (matchedByDoctor.HasValue)
                {
                    return matchedByDoctor;
                }
            }
        }
        catch (NotSupportedException)
        {
            // Minimal unit test DbContext without QueueServicePoints.
        }

        return referenceClinical?.CurrentServicePointId ?? referenceClinical?.ServicePointId;
    }

    private static async Task EnqueueZeroPhiReturnReadyNotificationIfMissingAsync(
        IApplicationDbContext db,
        Visit visit,
        DateTime nowLocalUnspecified,
        CancellationToken ct)
    {
        if (!visit.ReadyForReturnAt.HasValue)
        {
            return;
        }

        var localStamp = DateTime.SpecifyKind(nowLocalUnspecified, DateTimeKind.Unspecified);
        var idempotencyKey = $"visit-return-ready:{visit.Id}:{visit.ReadyForReturnAt.Value:yyyyMMddHHmmss}";
        try
        {
            var alreadyExists = await db.Notifications
                .AsNoTracking()
                .AnyAsync(n => n.IdempotencyKey == idempotencyKey, ct);
            if (alreadyExists)
            {
                return;
            }

            var visitCodeLabel = !string.IsNullOrWhiteSpace(visit.VisitCode)
                ? visit.VisitCode.Trim()
                : $"#{visit.Id}";

            db.Notifications.Add(new Notification
            {
                PatientId = visit.PatientId,
                AppointmentId = visit.AppointmentId,
                VisitId = visit.Id,
                Channel = Notification.ChannelInApp,
                NotificationType = Notification.TypeVisitReturnReady,
                Subject = "Kết quả cận lâm sàng đã sẵn sàng để khám kết luận",
                Body = $"Đã có đủ kết quả cận lâm sàng cho lượt khám {visitCodeLabel}. Vui lòng đến Quầy Tiếp Đón (Reception) để được điều phối bác sĩ và cấp số khám kết luận.",
                Status = Notification.StatusPending,
                RetryCount = 0,
                IdempotencyKey = idempotencyKey,
                ScheduledAt = localStamp,
                CreatedAt = localStamp,
            });
        }
        catch (NotSupportedException)
        {
            // Minimal unit test DbContext without Notifications DbSet.
        }
    }

    /// <summary>
    /// #870: sau khi resolver chọn điểm (tiếp nhận/xác nhận/gọi bệnh nhân), nếu điểm thực tế khác
    /// điểm đã phân công (điểm đóng/quá tải/không khả dụng) thì cập nhật lại phân công + ghi lịch sử.
    /// </summary>
    public static void EnsureAssignedServicePointAfterRouting(
        IApplicationDbContext db,
        DiagnosticOrder order,
        long resolvedServicePointId,
        long hospitalId,
        long actorUserId,
        DateTime nowLocal,
        string reason)
    {
        if (order.AssignedServicePointId == resolvedServicePointId)
        {
            return;
        }

        var fromPointId = order.AssignedServicePointId;
        order.AssignedServicePointId = resolvedServicePointId;
        try
        {
            db.DiagnosticOrderRoutingHistories.Add(new DiagnosticOrderRoutingHistory
            {
                DiagnosticOrderId = order.Id,
                VisitId = order.VisitId,
                HospitalId = hospitalId,
                FromServicePointId = fromPointId,
                ToServicePointId = resolvedServicePointId,
                Source = DiagnosticOrderRoutingHistory.SourceReceiveReroute,
                Reason = reason,
                ChangedByUserId = actorUserId,
                ChangedByRole = null,
                CreatedAt = nowLocal,
            });
        }
        catch (NotSupportedException)
        {
            // Minimal unit-test DbContext without DiagnosticOrderRoutingHistories.
        }
    }

    public static string BuildResultFileContentUrl(long fileId)
        => $"/api/v1/diagnostic/result-files/{fileId.ToString(CultureInfo.InvariantCulture)}/content";

    public static long? TryParseResultFileId(string? url)
    {
        if (string.IsNullOrWhiteSpace(url))
        {
            return null;
        }

        var trimmed = url.Trim();
        const string prefix = "/api/v1/diagnostic/result-files/";
        const string suffix = "/content";
        if (!trimmed.StartsWith(prefix, StringComparison.OrdinalIgnoreCase) ||
            !trimmed.EndsWith(suffix, StringComparison.OrdinalIgnoreCase))
        {
            return null;
        }

        var idSpan = trimmed.AsSpan(prefix.Length, trimmed.Length - prefix.Length - suffix.Length);
        return long.TryParse(idSpan, NumberStyles.None, CultureInfo.InvariantCulture, out var fileId) && fileId > 0
            ? fileId
            : null;
    }

    public static async Task<Dictionary<long, IReadOnlyList<DiagnosticResultFile>>> LoadActiveResultFilesByOrderIdAsync(
        IApplicationDbContext db,
        IReadOnlyCollection<long> orderIds,
        CancellationToken ct)
    {
        if (orderIds.Count == 0)
        {
            return [];
        }

        try
        {
            var distinctIds = orderIds.Where(id => id > 0).Distinct().ToList();
            if (distinctIds.Count == 0)
            {
                return [];
            }

            var files = await db.DiagnosticResultFiles
                .AsNoTracking()
                .Where(f => distinctIds.Contains(f.DiagnosticOrderId) &&
                            f.Status == DiagnosticResultFileStatuses.Active)
                .OrderByDescending(f => f.UploadedAt)
                .ThenByDescending(f => f.Id)
                .ToListAsync(ct);

            return files
                .GroupBy(f => f.DiagnosticOrderId)
                .ToDictionary(g => g.Key, g => (IReadOnlyList<DiagnosticResultFile>)g.ToList());
        }
        catch (NotSupportedException)
        {
            return [];
        }
    }

    public static DiagnosticResultFileDto MapResultFileDto(DiagnosticResultFile file, string? orderCode)
        => new(
            file.Id,
            file.DiagnosticOrderId,
            orderCode,
            file.DiagnosticResultId,
            file.FileName,
            file.MimeType,
            file.SizeBytes,
            file.ChecksumSha256,
            file.UploadedByUserId,
            file.UploadedAt,
            file.Status,
            file.Note);

    public static IReadOnlyList<DiagnosticResultFileDto>? MapResultFileDtos(
        IReadOnlyList<DiagnosticResultFile>? files,
        string? orderCode)
    {
        if (files is null || files.Count == 0)
        {
            return null;
        }

        return files.Select(f => MapResultFileDto(f, orderCode)).ToList();
    }

    public static (string? ReportFileUrl, string? FileName) ResolveEffectiveReportFile(
        string? storedReportFileUrl,
        IReadOnlyList<DiagnosticResultFile>? activeFiles)
    {
        var trimmed = string.IsNullOrWhiteSpace(storedReportFileUrl) ? null : storedReportFileUrl.Trim();
        var referencedFileId = TryParseResultFileId(trimmed);

        if (referencedFileId.HasValue)
        {
            var matched = activeFiles?.FirstOrDefault(f => f.Id == referencedFileId.Value);
            if (matched is not null)
            {
                return (trimmed, matched.FileName);
            }

            // Referenced uploaded file was deleted; fall back to newest remaining active file if any.
            if (activeFiles is { Count: > 0 })
            {
                return (BuildResultFileContentUrl(activeFiles[0].Id), activeFiles[0].FileName);
            }

            return (null, null);
        }

        if (trimmed is not null)
        {
            var fallbackName = activeFiles is { Count: > 0 }
                ? activeFiles[0].FileName
                : ExtractFileNameFromUrl(trimmed);
            return (trimmed, fallbackName);
        }

        if (activeFiles is { Count: > 0 })
        {
            return (BuildResultFileContentUrl(activeFiles[0].Id), activeFiles[0].FileName);
        }

        return (null, null);
    }

    public static string? ExtractFileNameFromUrl(string? url)
    {
        if (string.IsNullOrWhiteSpace(url))
        {
            return null;
        }

        var trimmed = url.Trim();
        var cut = trimmed.IndexOfAny(['?', '#']);
        var path = cut >= 0 ? trimmed[..cut] : trimmed;
        var slash = path.LastIndexOf('/');
        if (slash < 0 || slash == path.Length - 1)
        {
            return null;
        }

        var name = Uri.UnescapeDataString(path[(slash + 1)..]);
        if (string.IsNullOrWhiteSpace(name) ||
            string.Equals(name, "report-file", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(name, "content", StringComparison.OrdinalIgnoreCase))
        {
            return null;
        }

        return name;
    }

    public static async Task AttachPendingResultFilesToResultAsync(
        IApplicationDbContext db,
        long orderId,
        long resultId,
        CancellationToken ct)
    {
        if (orderId <= 0 || resultId <= 0)
        {
            return;
        }

        try
        {
            var unlinked = await db.DiagnosticResultFiles
                .Where(f => f.DiagnosticOrderId == orderId &&
                            f.Status == DiagnosticResultFileStatuses.Active &&
                            f.DiagnosticResultId == null)
                .ToListAsync(ct);

            foreach (var file in unlinked)
            {
                file.DiagnosticResultId = resultId;
            }
        }
        catch (NotSupportedException)
        {
            // Minimal unit-test DbContext without DiagnosticResultFiles.
        }
    }
}

internal sealed record DiagnosticOrderCancellationOutcome(
    DiagnosticOrder Order,
    Visit? Visit,
    QueueEntry? DiagnosticQueueEntry,
    VisitCharge? DiagnosticCharge,
    bool WasAlreadyPaid,
    int ExpiredPendingPaymentCount,
    bool TransitionedToReturnConsultation,
    QueueEntry? ReturnConsultationQueueEntry);
