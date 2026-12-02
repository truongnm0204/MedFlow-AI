using System.Globalization;
using System.Text.Json;
using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Pharmacy;
using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Appointments;
using MedFlow.Application.Services.Patients;
using MedFlow.Application.Services.Payments;
using MedFlow.Application.Services.Visits;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Pharmacy;

/// <summary>
/// Chuyển đơn thuốc sang NOT_COLLECTED khi bệnh nhân/người thân từ chối nhận thuốc tại viện,
/// hoặc dược sĩ ghi nhận hộ. Queue PHARMACY đang mở bị đóng thành SKIPPED và lượt khám được đóng
/// theo luật hiện có (chỉ khi chưa phát thuốc).
/// </summary>
public sealed class PrescriptionNotCollectedService : IPrescriptionNotCollectedService
{
    public const string PrescriptionNotCollectedStatus = "NOT_COLLECTED";
    public const string AuditAction = "PRESCRIPTION_NOT_COLLECTED";
    public const string QueueSkippedAuditAction = "PHARMACY_QUEUE_SKIPPED";

    public const string ReasonRequiredMessage =
        "[REASON_REQUIRED] Vui lòng nhập lý do không lấy thuốc (tối thiểu 5 ký tự).";
    public const string ReasonTooLongMessage =
        "[REASON_REQUIRED] Lý do không lấy thuốc tối đa 500 ký tự.";
    public const string NoteTooLongMessage = "[NOTE_INVALID] Ghi chú tối đa 500 ký tự.";
    public const string PrescriptionNotCollectableMessage =
        "[PRESCRIPTION_NOT_COLLECTABLE] Đơn thuốc đã được phát hoặc đã đóng, không thể đánh dấu không lấy thuốc.";
    public const string PrescriptionNotFoundMessage = "Không tìm thấy đơn thuốc.";
    public const string FacilityForbiddenMessage = "Nhân sự không thuộc cơ sở y tế của đơn thuốc này.";

    private const int MinReasonLength = 5;
    private const int MaxReasonLength = 500;
    private const int MaxNoteLength = 500;
    private const int MaxIdentifierLength = 40;

    private static readonly HashSet<string> ActiveQueueStatuses = new(StringComparer.OrdinalIgnoreCase)
    {
        "WAITING",
        "READY",
        "CALLED",
        "IN_PROGRESS",
        "IN_CONSULTATION",
        "SERVING",
    };

    private static readonly HashSet<string> TerminalVisitStatuses = new(StringComparer.OrdinalIgnoreCase)
    {
        "CANCELLED",
        "NO_SHOW",
        "COMPLETED",
        "DONE",
    };

    private static readonly JsonSerializerOptions AuditJsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
    };

    private readonly IApplicationDbContext _db;
    private readonly TimeProvider _timeProvider;
    private readonly IPharmacyAccessGuard _accessGuard;

    public PrescriptionNotCollectedService(
        IApplicationDbContext db,
        TimeProvider? timeProvider = null,
        IPharmacyAccessGuard? accessGuard = null)
    {
        _db = db;
        _timeProvider = timeProvider ?? TimeProvider.System;
        _accessGuard = accessGuard ?? new PharmacyAccessGuard(db);
    }

    public async Task<PrescriptionNotCollectedResponseDto> MarkByPharmacyAsync(
        long actorUserId,
        string? idOrCode,
        MarkPrescriptionNotCollectedRequest? request,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var access = await _accessGuard.RequireAsync(
            actorUserId,
            PermissionCodes.MedicineDispense,
            nowUtc,
            ct);

        var identifier = ParseIdentifier(idOrCode);
        var prescription = await LoadPrescriptionAsync(identifier, ct)
            ?? throw new NotFoundException(PrescriptionNotFoundMessage);
        var visit = prescription.VisitId is long visitId
            ? await _db.Visits.AsNoTracking().FirstOrDefaultAsync(v => v.Id == visitId, ct)
            : null;
        if (visit is null)
        {
            throw new NotFoundException(PrescriptionNotFoundMessage);
        }

        var hospitalIds = await VisitHospitalResolver.CollectAsync(_db, visit, ct);
        if (hospitalIds.Count == 0 || !hospitalIds.Contains(access.HospitalId))
        {
            throw new ForbiddenException(FacilityForbiddenMessage);
        }

        return await MarkCoreAsync(
            actorUserId,
            prescription.Id,
            hospitalId: access.HospitalId,
            isPatientActor: false,
            request,
            ipAddress,
            ct);
    }

    public async Task<PrescriptionNotCollectedResponseDto> MarkByPatientAsync(
        long actorUserId,
        string? idOrCode,
        MarkPrescriptionNotCollectedRequest? request,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        if (actorUserId <= 0)
        {
            throw new UnauthorizedAccessException("Thông tin định danh người dùng không hợp lệ.");
        }

        var self = await PatientAccessScope.LoadActiveSelfAsync(_db, actorUserId, ct, _timeProvider);
        var phiPatientIds = new HashSet<long> { self.Id };
        var nowLocal = AppointmentBookingRules.GetVietnamNow(_timeProvider);
        var familyMemberIds = await _db.PatientFamilyLinks.AsNoTracking()
            .Include(l => l.MemberPatient)
            .WherePhiMemberOf(self.Id, nowLocal)
            .Select(l => l.MemberPatientId)
            .ToListAsync(ct);
        foreach (var memberId in familyMemberIds)
        {
            phiPatientIds.Add(memberId);
        }

        var identifier = ParseIdentifier(idOrCode);
        var prescription = await LoadPrescriptionAsync(identifier, ct)
            ?? throw new NotFoundException(PrescriptionNotFoundMessage);
        var visit = prescription.VisitId is long visitId
            ? await _db.Visits.AsNoTracking().FirstOrDefaultAsync(v => v.Id == visitId, ct)
            : null;
        if (visit is null)
        {
            throw new NotFoundException(PrescriptionNotFoundMessage);
        }

        var appointment = visit.AppointmentId is long appointmentId
            ? await _db.Appointments.AsNoTracking().FirstOrDefaultAsync(a => a.Id == appointmentId, ct)
            : null;
        var effectivePatientId = visit.PatientId ?? appointment?.PatientId;
        if (!effectivePatientId.HasValue || !phiPatientIds.Contains(effectivePatientId.Value))
        {
            throw new NotFoundException(PrescriptionNotFoundMessage);
        }

        var hospitalIds = await VisitHospitalResolver.CollectAsync(_db, visit, ct);
        var hospitalId = hospitalIds.Count == 1 ? hospitalIds.First() : (long?)null;

        return await MarkCoreAsync(
            actorUserId,
            prescription.Id,
            hospitalId,
            isPatientActor: true,
            request,
            ipAddress,
            ct);
    }

    private async Task<PrescriptionNotCollectedResponseDto> MarkCoreAsync(
        long actorUserId,
        long prescriptionId,
        long? hospitalId,
        bool isPatientActor,
        MarkPrescriptionNotCollectedRequest? request,
        string? ipAddress,
        CancellationToken ct)
    {
        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var nowLocal = HospitalClock.GetNow(_timeProvider);

        await using var tx = await _db.BeginTransactionAsync(ct);
        try
        {
            // ADR-0061 lock order: 02 patients -> 09 visits -> 11 queue_entries -> 13 prescriptions.
            var preVisitId = await _db.Prescriptions.AsNoTracking()
                .Where(p => p.Id == prescriptionId)
                .Select(p => p.VisitId)
                .FirstOrDefaultAsync(ct);
            if (preVisitId is long lockedVisitId)
            {
                var prePatientId = await _db.Visits.AsNoTracking()
                    .Where(v => v.Id == lockedVisitId)
                    .Select(v => v.PatientId)
                    .FirstOrDefaultAsync(ct);
                if (prePatientId is long patientId && patientId > 0)
                {
                    await _db.TryLockPatientForUpdateAsync(patientId, ct);
                }

                await _db.TryLockVisitForUpdateAsync(lockedVisitId, ct);
            }

            var preQueueEntryIds = preVisitId is long visitIdForQueue
                ? await _db.QueueEntries.AsNoTracking()
                    .Where(q => q.VisitId == visitIdForQueue)
                    .Select(q => q.Id)
                    .OrderBy(id => id)
                    .ToArrayAsync(ct)
                : [];
            if (preQueueEntryIds.Length > 0)
            {
                await _db.TryLockQueueEntriesForUpdateAsync(preQueueEntryIds, ct);
            }

            var prePrescriptionIds = preVisitId is long visitIdForPrescription
                ? await _db.Prescriptions.AsNoTracking()
                    .Where(p => p.VisitId == visitIdForPrescription)
                    .Select(p => p.Id)
                    .OrderBy(id => id)
                    .ToArrayAsync(ct)
                : [];
            if (prePrescriptionIds.Length > 0)
            {
                await _db.TryLockPrescriptionsForUpdateAsync(prePrescriptionIds, ct);
            }
            else
            {
                await _db.TryLockPrescriptionForUpdateAsync(prescriptionId, ct);
            }

            if (_db is DbContext trackerCtx)
            {
                trackerCtx.ChangeTracker.Clear();
            }

            var prescription = await _db.Prescriptions.FirstOrDefaultAsync(p => p.Id == prescriptionId, ct)
                ?? throw new NotFoundException(PrescriptionNotFoundMessage);
            var visit = prescription.VisitId is long visitId
                ? await _db.Visits.FirstOrDefaultAsync(v => v.Id == visitId, ct)
                : null;
            if (visit is null)
            {
                throw new NotFoundException(PrescriptionNotFoundMessage);
            }

            var currentStatus = AppointmentBookingRules.NormalizeStatusKey(prescription.Status);
            if (string.Equals(currentStatus, PrescriptionNotCollectedStatus, StringComparison.Ordinal))
            {
                await tx.CommitAsync(ct);
                return await BuildResponseAsync(prescription, visit, ct);
            }

            if (currentStatus is "DISPENSED" or "CANCELLED" or "DRAFT")
            {
                throw new ConflictException(PrescriptionNotCollectableMessage);
            }

            var hasCompletedDispense = await _db.MedicationDispenses.AsNoTracking()
                .AnyAsync(md =>
                    md.PrescriptionId == prescription.Id &&
                    md.Status != null &&
                    (md.Status.ToUpper() == "DISPENSED" || md.Status.ToUpper() == "COMPLETED"),
                    ct);
            if (hasCompletedDispense)
            {
                throw new ConflictException(PrescriptionNotCollectableMessage);
            }

            var reason = ValidateReason(request?.Reason);
            var note = ValidateNote(request?.Note);

            var previousVisitStatus = AppointmentBookingRules.NormalizeStatusKey(visit.Status);
            prescription.Status = PrescriptionNotCollectedStatus;

            var queueEntries = await _db.QueueEntries
                .Where(q =>
                    q.VisitId == visit.Id &&
                    q.QueueType != null &&
                    q.QueueType.ToUpper() == QueueEnrollmentTargets.Pharmacy &&
                    (q.PrescriptionId == null || q.PrescriptionId == prescription.Id))
                .OrderByDescending(q => q.Id)
                .ToListAsync(ct);

            var skippedQueueEntryIds = new List<long>();
            foreach (var entry in queueEntries)
            {
                if (entry.CompletedAt.HasValue)
                {
                    continue;
                }

                var entryStatus = AppointmentBookingRules.NormalizeStatusKey(entry.Status);
                if (!ActiveQueueStatuses.Contains(entryStatus))
                {
                    continue;
                }

                var previousStatus = entryStatus;
                var nextVersion = (entry.StateVersion is > 0 ? entry.StateVersion.Value : 1) + 1;
                entry.Status = "SKIPPED";
                entry.CompletedAt = nowLocal;
                entry.PresenceStatus = string.IsNullOrWhiteSpace(entry.PresenceStatus)
                    ? "LEFT"
                    : entry.PresenceStatus.Trim().ToUpperInvariant();
                entry.BlockedReason = BuildQueueBlockedReason(reason, note);
                entry.StateVersion = nextVersion;
                skippedQueueEntryIds.Add(entry.Id);

                _db.AuditLogs.Add(new AuditLog
                {
                    ActorUserId = actorUserId,
                    HospitalId = hospitalId,
                    Action = QueueSkippedAuditAction,
                    EntityType = "QUEUE_ENTRY",
                    EntityId = entry.Id.ToString(CultureInfo.InvariantCulture),
                    Reason = reason,
                    ChangeData = JsonSerializer.Serialize(new
                    {
                        queueEntryId = entry.Id,
                        visitId = visit.Id,
                        prescriptionId = prescription.Id,
                        previousStatus,
                        newStatus = "SKIPPED",
                        reason,
                        note,
                        stateVersion = nextVersion,
                    }, AuditJsonOptions),
                    IpAddress = QueueEntryRequestParsing.ParseIpAddress(ipAddress),
                    OccurredAt = nowUtc,
                });
            }

            var closedVisitNow = false;
            if (!TerminalVisitStatuses.Contains(previousVisitStatus))
            {
                visit.Status = "COMPLETED";
                visit.CompletedAt ??= nowLocal;
                visit.CompletedByDoctorId ??= visit.AssignedDoctorId;
                closedVisitNow = true;
            }
            else if (string.Equals(previousVisitStatus, "COMPLETED", StringComparison.Ordinal) &&
                     !visit.CompletedAt.HasValue)
            {
                visit.CompletedAt = nowLocal;
                closedVisitNow = true;
            }

            _db.AuditLogs.Add(new AuditLog
            {
                ActorUserId = actorUserId,
                HospitalId = hospitalId,
                Action = AuditAction,
                EntityType = "PRESCRIPTION",
                EntityId = prescription.Id.ToString(CultureInfo.InvariantCulture),
                Reason = reason,
                ChangeData = JsonSerializer.Serialize(new
                {
                    prescriptionId = prescription.Id,
                    prescriptionCode = prescription.PrescriptionCode,
                    visitId = visit.Id,
                    visitCode = visit.VisitCode,
                    previousStatus = currentStatus,
                    newStatus = PrescriptionNotCollectedStatus,
                    previousVisitStatus,
                    newVisitStatus = visit.Status,
                    closedVisitNow,
                    closedAt = visit.CompletedAt,
                    skippedQueueEntryIds,
                    reason,
                    note,
                    actorRole = isPatientActor ? RoleNames.Patient : RoleNames.PharmacyStaff,
                }, AuditJsonOptions),
                IpAddress = QueueEntryRequestParsing.ParseIpAddress(ipAddress),
                OccurredAt = nowUtc,
            });

            await _db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);

            return await BuildResponseAsync(prescription, visit, ct);
        }
        catch
        {
            await SafeRollbackAsync(tx, ct);
            throw;
        }
    }

    private async Task<PrescriptionNotCollectedResponseDto> BuildResponseAsync(
        Prescription prescription,
        Visit visit,
        CancellationToken ct)
    {
        var queueEntryStatus = visit.Id > 0
            ? await _db.QueueEntries.AsNoTracking()
                .Where(q =>
                    q.VisitId == visit.Id &&
                    q.QueueType != null &&
                    q.QueueType.ToUpper() == QueueEnrollmentTargets.Pharmacy &&
                    (q.PrescriptionId == null || q.PrescriptionId == prescription.Id))
                .OrderByDescending(q => q.Id)
                .Select(q => q.Status)
                .FirstOrDefaultAsync(ct)
            : null;

        return new PrescriptionNotCollectedResponseDto(
            PrescriptionId: prescription.Id,
            PrescriptionCode: string.IsNullOrWhiteSpace(prescription.PrescriptionCode)
                ? $"RX-{prescription.Id:D6}"
                : prescription.PrescriptionCode!.Trim(),
            Status: AppointmentBookingRules.NormalizeStatusKey(prescription.Status),
            QueueEntryStatus: string.IsNullOrWhiteSpace(queueEntryStatus)
                ? null
                : AppointmentBookingRules.NormalizeStatusKey(queueEntryStatus),
            VisitStatus: string.IsNullOrWhiteSpace(visit.Status)
                ? null
                : AppointmentBookingRules.NormalizeStatusKey(visit.Status),
            ClosedAt: visit.CompletedAt);
    }

    private async Task<Prescription?> LoadPrescriptionAsync(
        PrescriptionIdentifier identifier,
        CancellationToken ct)
    {
        return identifier.Id is long id
            ? await _db.Prescriptions.AsNoTracking().FirstOrDefaultAsync(p => p.Id == id, ct)
            : await _db.Prescriptions.AsNoTracking()
                .FirstOrDefaultAsync(
                    p => p.PrescriptionCode != null && p.PrescriptionCode.ToUpper() == identifier.Code,
                    ct);
    }

    private static string ValidateReason(string? raw)
    {
        var trimmed = raw?.Trim();
        if (string.IsNullOrEmpty(trimmed) || trimmed.Length < MinReasonLength)
        {
            throw new ValidationException(ReasonRequiredMessage);
        }

        if (trimmed.Length > MaxReasonLength)
        {
            throw new ValidationException(ReasonTooLongMessage);
        }

        if (trimmed.Contains('<') || trimmed.Contains('>'))
        {
            throw new ValidationException(ReasonRequiredMessage);
        }

        return trimmed;
    }

    private static string? ValidateNote(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            return null;
        }

        var trimmed = raw.Trim();
        if (trimmed.Length > MaxNoteLength || trimmed.Contains('<') || trimmed.Contains('>'))
        {
            throw new ValidationException(NoteTooLongMessage);
        }

        return trimmed;
    }

    private static string BuildQueueBlockedReason(string reason, string? note)
    {
        var text = $"[NOT_COLLECTED] {reason}";
        if (!string.IsNullOrWhiteSpace(note))
        {
            text += $" — {note}";
        }

        return text.Length > 500 ? text[..500] : text;
    }

    private static PrescriptionIdentifier ParseIdentifier(string? idOrCode)
    {
        if (string.IsNullOrWhiteSpace(idOrCode))
        {
            throw new ValidationException("Mã đơn thuốc không hợp lệ.");
        }

        var trimmed = idOrCode.Trim();
        if (trimmed.StartsWith('#'))
        {
            trimmed = trimmed[1..].TrimStart();
        }

        if (string.IsNullOrEmpty(trimmed) || trimmed.Length > MaxIdentifierLength)
        {
            throw new ValidationException("Mã đơn thuốc không hợp lệ.");
        }

        if (trimmed.All(char.IsAsciiDigit))
        {
            if (!long.TryParse(trimmed, NumberStyles.None, CultureInfo.InvariantCulture, out var id) || id <= 0)
            {
                throw new ValidationException("Mã đơn thuốc không hợp lệ.");
            }

            return new PrescriptionIdentifier(id, null);
        }

        return new PrescriptionIdentifier(null, trimmed.ToUpperInvariant());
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

    private sealed record PrescriptionIdentifier(long? Id, string? Code);
}
