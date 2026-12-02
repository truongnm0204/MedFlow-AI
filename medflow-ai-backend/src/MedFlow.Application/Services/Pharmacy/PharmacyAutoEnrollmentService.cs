using System.Globalization;
using System.Text.Json;
using MedFlow.Application.Common.Persistence;
using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Pharmacy;
using MedFlow.Application.DTOs.Realtime;
using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Appointments;
using MedFlow.Application.Services.Payments;
using MedFlow.Application.Services.Pharmacy;
using MedFlow.Application.Services.Realtime;
using MedFlow.Application.Services.Visits;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Pharmacy;

/// <summary>
/// Tự cấp STT PHARMACY ngay sau khi đơn thuốc đã được thanh toán đủ. Chạy post-commit nên mọi
/// lỗi ở đây không được phép làm hỏng giao dịch thanh toán; gọi lặp an toàn nhờ
/// <c>auto-pharmacy:{prescriptionId}:{yyyy-MM-dd}</c>.
/// </summary>
public sealed class PharmacyAutoEnrollmentService : IPharmacyAutoEnrollmentService
{
    public const string AutoEnqueuedAuditAction = "AUTO_PHARMACY_ENQUEUED";
    public const string AutoSkippedAuditAction = "AUTO_PHARMACY_SKIPPED";

    public const string OutcomeEnqueued = "ENQUEUED";
    public const string OutcomeAlreadyEnqueued = "ALREADY_ENQUEUED";
    public const string OutcomeSkippedNoEligiblePrescription = "SKIPPED_NO_ELIGIBLE_PRESCRIPTION";
    public const string OutcomeSkippedPrescriptionNotPaid = "SKIPPED_PRESCRIPTION_NOT_PAID";
    public const string OutcomeSkippedVisitClosed = "SKIPPED_VISIT_CLOSED";
    public const string OutcomeSkippedQueueAlreadyExists = "SKIPPED_QUEUE_ALREADY_EXISTS";
    public const string OutcomeSkippedActiveQueueExists = "SKIPPED_ACTIVE_QUEUE_EXISTS";
    public const string OutcomeSkippedNoPharmacyPoint = "SKIPPED_NO_ACTIVE_PHARMACY_POINT";

    private const string EntityTypePrescription = "PRESCRIPTION";
    private const string EntityTypeQueueEntry = "QUEUE_ENTRY";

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
    private readonly IPrescriptionPaymentSummaryReader _paymentReader;
    private readonly IRealtimeNotificationPublisher _realtimePublisher;

    public PharmacyAutoEnrollmentService(
        IApplicationDbContext db,
        TimeProvider? timeProvider = null,
        IPrescriptionPaymentSummaryReader? paymentReader = null,
        IRealtimeNotificationPublisher? realtimePublisher = null)
    {
        _db = db;
        _timeProvider = timeProvider ?? TimeProvider.System;
        _paymentReader = paymentReader ?? new PrescriptionPaymentSummaryReader(db);
        _realtimePublisher = realtimePublisher ?? NullRealtimeNotificationPublisher.Instance;
    }

    public async Task<PharmacyAutoEnrollmentResultDto?> ProcessPostPaymentAsync(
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
        if (payment.VisitChargeId is long directChargeId &&
            !chargeIds.Contains(directChargeId))
        {
            chargeIds.Add(directChargeId);
        }

        if (chargeIds.Count == 0)
        {
            return null;
        }

        var medicineCharges = await _db.VisitCharges.AsNoTracking()
            .Where(c =>
                chargeIds.Contains(c.Id) &&
                c.ChargeType != null &&
                c.ChargeType.ToUpper() == VisitChargeTypes.Medicine)
            .Select(c => new { c.Id, c.PrescriptionId, c.VisitId })
            .ToListAsync(ct);
        var prescriptionIds = medicineCharges
            .Where(c => c.PrescriptionId.HasValue)
            .Select(c => c.PrescriptionId!.Value)
            .Distinct()
            .OrderBy(id => id)
            .ToList();
        if (prescriptionIds.Count == 0)
        {
            return null;
        }

        var visitId = payment.VisitId ?? medicineCharges.FirstOrDefault()?.VisitId;
        if (!visitId.HasValue || visitId.Value <= 0)
        {
            return null;
        }

        var preVisit = await _db.Visits.AsNoTracking()
            .FirstOrDefaultAsync(v => v.Id == visitId.Value, ct);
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
            .Where(q => q.VisitId == visitId.Value)
            .Select(q => q.Id)
            .OrderBy(id => id)
            .ToArrayAsync(ct);

        PharmacyAutoEnrollmentResultDto? result = null;
        long? notifyPointId = null;

        await using (var tx = await _db.BeginTransactionAsync(ct))
        {
            try
            {
                // ADR-0061 lock order: 02 patients -> 06 hospital_rooms -> 09 visits -> 10 queue_service_points
                // -> 11 queue_entries -> 13 prescriptions.
                if (preVisit.PatientId is long patientId && patientId > 0)
                {
                    await _db.TryLockPatientForUpdateAsync(patientId, ct);
                }

                if (preRoomIds.Length > 0)
                {
                    await _db.TryLockRoomsForUpdateAsync(preRoomIds, ct);
                }

                await _db.TryLockVisitForUpdateAsync(visitId.Value, ct);

                if (preSpIds.Length > 0)
                {
                    await _db.TryLockServicePointsForUpdateAsync(preSpIds, ct);
                }

                if (preQeIds.Length > 0)
                {
                    await _db.TryLockQueueEntriesForUpdateAsync(preQeIds, ct);
                }

                var rxLockIds = (await _db.Prescriptions.AsNoTracking()
                    .Where(p => p.VisitId == visitId.Value)
                    .Select(p => p.Id)
                    .OrderBy(id => id)
                    .ToArrayAsync(ct))
                    .Concat(prescriptionIds)
                    .Distinct()
                    .OrderBy(id => id)
                    .ToArray();
                if (rxLockIds.Length > 0)
                {
                    await _db.TryLockPrescriptionsForUpdateAsync(rxLockIds, ct);
                }

                if (_db is DbContext trackerCtx)
                {
                    trackerCtx.ChangeTracker.Clear();
                }

                var visit = await _db.Visits.FirstOrDefaultAsync(v => v.Id == visitId.Value, ct)
                    ?? throw new NotFoundException(VisitPaymentAccess.VisitNotFoundMessage);

                var visitStatus = AppointmentBookingRules.NormalizeStatusKey(visit.Status);
                if (visitStatus is "CANCELLED" or "NO_SHOW")
                {
                    var skip = await WriteSkipAuditAsync(
                        paymentId,
                        hospitalId,
                        actorUserId: null,
                        prescriptionId: prescriptionIds[0],
                        visitId: visit.Id,
                        outcomeCode: OutcomeSkippedVisitClosed,
                        reason: "Lượt khám đã hủy hoặc vắng mặt, không cấp STT nhà thuốc.",
                        nowUtc,
                        ipAddress,
                        ct);
                    await tx.CommitAsync(ct);
                    return skip;
                }

                var visitPrescriptions = await _db.Prescriptions.AsNoTracking()
                    .Where(p => p.VisitId == visit.Id)
                    .OrderByDescending(p => p.Id)
                    .ToListAsync(ct);
                var paymentSummaries = await _paymentReader.LoadAsync(prescriptionIds, ct);

                var roomsById = await _db.HospitalRooms.AsNoTracking()
                    .Where(r => r.HospitalId == hospitalId)
                    .ToDictionaryAsync(r => r.Id, ct);
                var departmentsById = await _db.Departments.AsNoTracking()
                    .Where(d => d.HospitalId == hospitalId)
                    .ToDictionaryAsync(d => d.Id, ct);
                var servicePointsById = await _db.QueueServicePoints.AsNoTracking()
                    .Where(sp => sp.HospitalId == hospitalId)
                    .ToDictionaryAsync(sp => sp.Id, ct);

                var hasAnySkippedAudit = false;
                PharmacyAutoEnrollmentResultDto? skippedResult = null;

                foreach (var prescriptionId in prescriptionIds)
                {
                    var prescription = visitPrescriptions.FirstOrDefault(p => p.Id == prescriptionId);
                    if (prescription is null)
                    {
                        continue;
                    }

                    var prescriptionStatus = AppointmentBookingRules.NormalizeStatusKey(prescription.Status);
                    if (prescriptionStatus is "CANCELLED" or "DRAFT" or "DISPENSED" or "NOT_COLLECTED")
                    {
                        hasAnySkippedAudit = true;
                        continue;
                    }

                    var isHospitalFulfillment =
                        string.Equals(prescription.FulfillmentChoice?.Trim(), "HOSPITAL", StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(prescription.FulfillmentChoice?.Trim(), "HOSPITAL_PHARMACY", StringComparison.OrdinalIgnoreCase);
                    if (!isHospitalFulfillment)
                    {
                        hasAnySkippedAudit = true;
                        continue;
                    }

                    var isSuperseded = visitPrescriptions.Any(other =>
                        other.Id != prescription.Id &&
                        other.ReplacesPrescriptionId == prescription.Id &&
                        AppointmentBookingRules.NormalizeStatusKey(other.Status) is "ISSUED" or "PREPARING" or "READY" or "DISPENSED" or "NOT_COLLECTED");
                    if (isSuperseded)
                    {
                        hasAnySkippedAudit = true;
                        continue;
                    }

                    paymentSummaries.TryGetValue(prescription.Id, out var summary);
                    if (summary is null ||
                        !string.Equals(
                            summary.Status,
                            PrescriptionPaymentSummaryReader.StatusPaid,
                            StringComparison.Ordinal))
                    {
                        hasAnySkippedAudit = true;
                        skippedResult = await WriteSkipAuditAsync(
                            paymentId,
                            hospitalId,
                            actorUserId: null,
                            prescriptionId: prescription.Id,
                            visitId: visit.Id,
                            outcomeCode: OutcomeSkippedPrescriptionNotPaid,
                            reason: $"Đơn thuốc chưa thanh toán đủ tiền thuốc (trạng thái {summary?.Status ?? PrescriptionPaymentSummaryReader.StatusUnpriced}).",
                            nowUtc,
                            ipAddress,
                            ct);
                        continue;
                    }

                    var idempotencyKey =
                        $"auto-pharmacy:{prescription.Id.ToString(CultureInfo.InvariantCulture)}:{todayLocal:yyyy-MM-dd}";
                    var existingByKey = await _db.QueueEntries.AsNoTracking()
                        .FirstOrDefaultAsync(q => q.IdempotencyKey == idempotencyKey, ct);
                    if (existingByKey is not null)
                    {
                        await tx.CommitAsync(ct);
                        return new PharmacyAutoEnrollmentResultDto(
                            Enqueued: false,
                            OutcomeCode: OutcomeAlreadyEnqueued,
                            PrescriptionId: prescription.Id,
                            QueueEntryId: existingByKey.Id,
                            TicketNo: VisitQueueEnrollmentService.FormatTicketNo(
                                QueueEnrollmentTargets.Pharmacy,
                                existingByKey.QueueNumber));
                    }

                    var hasActivePharmacyQueueToday = await _db.QueueEntries.AsNoTracking()
                        .AnyAsync(q =>
                            q.VisitId == visit.Id &&
                            q.QueueDate == todayLocal &&
                            q.QueueType != null &&
                            q.QueueType.ToUpper() == QueueEnrollmentTargets.Pharmacy &&
                            q.Status != null &&
                            ActiveQueueStatuses.Contains(q.Status.ToUpper()) &&
                            (q.PrescriptionId == null || q.PrescriptionId == prescription.Id),
                            ct);
                    if (hasActivePharmacyQueueToday)
                    {
                        hasAnySkippedAudit = true;
                        skippedResult = await WriteSkipAuditAsync(
                            paymentId,
                            hospitalId,
                            actorUserId: null,
                            prescriptionId: prescription.Id,
                            visitId: visit.Id,
                            outcomeCode: OutcomeSkippedQueueAlreadyExists,
                            reason: "Lượt khám đã có STT nhà thuốc đang hoạt động trong ngày.",
                            nowUtc,
                            ipAddress,
                            ct);
                        continue;
                    }

                    var hasOtherActivePostExamQueue = await _db.QueueEntries.AsNoTracking()
                        .AnyAsync(q =>
                            q.VisitId == visit.Id &&
                            q.QueueType != null &&
                            (q.QueueType.ToUpper() == QueueEnrollmentTargets.Diagnostic ||
                             q.QueueType.ToUpper() == QueueEnrollmentTargets.ReturnConsultation ||
                             q.QueueType.ToUpper() == QueueEnrollmentTargets.Pharmacy) &&
                            q.Status != null &&
                            ActiveQueueStatuses.Contains(q.Status.ToUpper()),
                            ct);
                    if (hasOtherActivePostExamQueue)
                    {
                        hasAnySkippedAudit = true;
                        skippedResult = await WriteSkipAuditAsync(
                            paymentId,
                            hospitalId,
                            actorUserId: null,
                            prescriptionId: prescription.Id,
                            visitId: visit.Id,
                            outcomeCode: OutcomeSkippedActiveQueueExists,
                            reason: PatientSingleActiveQueueGuard.ActiveQueueAlreadyExistsMessage,
                            nowUtc,
                            ipAddress,
                            ct);
                        continue;
                    }

                    var preferredPointId = await _db.QueueEntries.AsNoTracking()
                        .Where(q =>
                            q.VisitId == visit.Id &&
                            q.QueueDate == todayLocal &&
                            q.QueueType != null &&
                            q.QueueType.ToUpper() == QueueEnrollmentTargets.Pharmacy)
                        .OrderByDescending(q => q.Id)
                        .Select(q => (long?)(q.CurrentServicePointId ?? q.ServicePointId))
                        .FirstOrDefaultAsync(ct);

                    var pharmacyPoint = VisitQueueEnrollmentService.ResolveOperationalPharmacyServicePoint(
                        servicePointsById.Values,
                        roomsById,
                        departmentsById,
                        hospitalId,
                        requestedServicePointId: null,
                        preferredPointId);
                    if (pharmacyPoint is null)
                    {
                        await WriteSkipAuditAsync(
                            paymentId,
                            hospitalId,
                            actorUserId: null,
                            prescriptionId: prescription.Id,
                            visitId: visit.Id,
                            outcomeCode: OutcomeSkippedNoPharmacyPoint,
                            reason: VisitQueueEnrollmentService.NoActivePharmacyPointMessage,
                            nowUtc,
                            ipAddress,
                            ct);
                        await tx.CommitAsync(ct);
                        throw new ConflictException(VisitQueueEnrollmentService.NoActivePharmacyPointMessage);
                    }

                    var maxQueueNumber = await _db.QueueEntries.AsNoTracking()
                        .Where(q =>
                            q.QueueDate == todayLocal &&
                            (q.ServicePointId == pharmacyPoint.Id || q.CurrentServicePointId == pharmacyPoint.Id))
                        .MaxAsync(q => (int?)q.QueueNumber, ct);
                    var nextQueueNumber = (maxQueueNumber ?? 0) + 1;

                    var newEntry = new QueueEntry
                    {
                        VisitId = visit.Id,
                        AppointmentId = null,
                        DiagnosticOrderId = null,
                        PrescriptionId = prescription.Id,
                        ServicePointId = pharmacyPoint.Id,
                        CurrentServicePointId = pharmacyPoint.Id,
                        QueueDate = todayLocal,
                        QueueNumber = nextQueueNumber,
                        QueueType = QueueEnrollmentTargets.Pharmacy,
                        Status = "WAITING",
                        PresenceStatus = "PRESENT",
                        ArrivedAt = nowLocal,
                        ReadyAt = nowLocal,
                        ArrivalClass = "WALK_IN",
                        ManualPriority = ClinicalQueueRules.NormalizeStoredPriority(null),
                        IdempotencyKey = idempotencyKey,
                        Source = QueueEntrySources.AutoPharmacy,
                        StateVersion = 1,
                    };

                    _db.QueueEntries.Add(newEntry);
                    await _db.SaveChangesAsync(ct);

                    _db.AuditLogs.Add(new AuditLog
                    {
                        ActorUserId = null,
                        HospitalId = hospitalId,
                        Action = AutoEnqueuedAuditAction,
                        EntityType = EntityTypeQueueEntry,
                        EntityId = newEntry.Id.ToString(CultureInfo.InvariantCulture),
                        Reason = $"Tự cấp STT nhà thuốc sau khi thanh toán đủ tiền thuốc cho đơn {prescription.PrescriptionCode ?? $"#{prescription.Id}"}",
                        ChangeData = JsonSerializer.Serialize(new
                        {
                            paymentId,
                            visitId = visit.Id,
                            visitCode = visit.VisitCode,
                            prescriptionId = prescription.Id,
                            prescriptionCode = prescription.PrescriptionCode,
                            queueEntryId = newEntry.Id,
                            servicePointId = pharmacyPoint.Id,
                            queueNumber = nextQueueNumber,
                            ticketNo = VisitQueueEnrollmentService.FormatTicketNo(
                                QueueEnrollmentTargets.Pharmacy,
                                nextQueueNumber),
                            queueDate = todayLocal.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
                            idempotencyKey,
                        }, AuditJsonOptions),
                        IpAddress = QueueEntryRequestParsing.ParseIpAddress(ipAddress),
                        OccurredAt = nowUtc,
                    });

                    await _db.SaveChangesAsync(ct);
                    await tx.CommitAsync(ct);

                    notifyPointId = pharmacyPoint.Id;
                    return new PharmacyAutoEnrollmentResultDto(
                        Enqueued: true,
                        OutcomeCode: OutcomeEnqueued,
                        PrescriptionId: prescription.Id,
                        QueueEntryId: newEntry.Id,
                        TicketNo: VisitQueueEnrollmentService.FormatTicketNo(
                            QueueEnrollmentTargets.Pharmacy,
                            newEntry.QueueNumber));
                }

                if (!hasAnySkippedAudit)
                {
                    skippedResult = await WriteSkipAuditAsync(
                        paymentId,
                        hospitalId,
                        actorUserId: null,
                        prescriptionId: prescriptionIds[0],
                        visitId: visitId.Value,
                        outcomeCode: OutcomeSkippedNoEligiblePrescription,
                        reason: "Không có đơn thuốc hiệu lực nào đủ điều kiện cấp STT nhà thuốc.",
                        nowUtc,
                        ipAddress,
                        ct);
                }

                await tx.CommitAsync(ct);
                result = skippedResult;
            }
            catch (DbUpdateException ex) when (PostgresConcurrencyException.IsUniqueViolation(ex))
            {
                await SafeRollbackAsync(tx, ct);
                if (_db is DbContext dbCtx)
                {
                    dbCtx.ChangeTracker.Clear();
                }

                var raced = await _db.QueueEntries.AsNoTracking()
                    .FirstOrDefaultAsync(q =>
                        q.VisitId == visitId.Value &&
                        q.QueueDate == todayLocal &&
                        q.QueueType != null &&
                        q.QueueType.ToUpper() == QueueEnrollmentTargets.Pharmacy &&
                        q.Status != null &&
                        ActiveQueueStatuses.Contains(q.Status.ToUpper()),
                        ct);
                if (raced is not null)
                {
                    return new PharmacyAutoEnrollmentResultDto(
                        Enqueued: false,
                        OutcomeCode: OutcomeSkippedQueueAlreadyExists,
                        PrescriptionId: raced.PrescriptionId,
                        QueueEntryId: raced.Id,
                        TicketNo: VisitQueueEnrollmentService.FormatTicketNo(
                            QueueEnrollmentTargets.Pharmacy,
                            raced.QueueNumber));
                }

                throw;
            }
            catch
            {
                await SafeRollbackAsync(tx, ct);
                throw;
            }
        }

        if (notifyPointId.HasValue && notifyPointId.Value > 0)
        {
            await _realtimePublisher.TryPublishQueueChangedSafeAsync(
                new QueueChangedNotification(HospitalId: hospitalId, ServicePointId: notifyPointId),
                ct);
        }

        return result;
    }

    private async Task<PharmacyAutoEnrollmentResultDto> WriteSkipAuditAsync(
        long paymentId,
        long hospitalId,
        long? actorUserId,
        long prescriptionId,
        long visitId,
        string outcomeCode,
        string reason,
        DateTime nowUtc,
        string? ipAddress,
        CancellationToken ct)
    {
        _db.AuditLogs.Add(new AuditLog
        {
            ActorUserId = actorUserId,
            HospitalId = hospitalId,
            Action = AutoSkippedAuditAction,
            EntityType = EntityTypePrescription,
            EntityId = prescriptionId.ToString(CultureInfo.InvariantCulture),
            Reason = reason.Length > 500 ? reason[..500] : reason,
            ChangeData = JsonSerializer.Serialize(new
            {
                paymentId,
                visitId,
                prescriptionId,
                outcomeCode,
                reason,
            }, AuditJsonOptions),
            IpAddress = QueueEntryRequestParsing.ParseIpAddress(ipAddress),
            OccurredAt = nowUtc,
        });
        await _db.SaveChangesAsync(ct);

        return new PharmacyAutoEnrollmentResultDto(
            Enqueued: false,
            OutcomeCode: outcomeCode,
            PrescriptionId: prescriptionId,
            QueueEntryId: null,
            TicketNo: null);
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
