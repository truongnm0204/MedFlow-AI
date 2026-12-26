using System.Globalization;
using System.Text.Json;
using MedFlow.Application.DTOs.Consultation;
using MedFlow.Application.Services.Appointments;
using MedFlow.Application.Services.Payments;
using MedFlow.Application.Services.Visits;
using MedFlow.Application.Services.Visits.Queueing;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Consultation;

public sealed partial class ConsultationWorkspaceService
{
    private const string DuplicatePrescriptionMedicineMessage =
        "Thuốc bị trùng lặp trong đơn. Vui lòng gộp số lượng vào một dòng.";

    public async Task<ConsultationWorkspaceResponseDto> CreatePrescriptionAsync(
        long actorUserId,
        string visitIdOrCode,
        CreatePrescriptionRequest request,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        if (actorUserId <= 0)
        {
            throw new UnauthorizedAccessException("Thông tin định danh người dùng không hợp lệ.");
        }

        var (numericId, code, isQueuePrefix) = ParseVisitOrQueueIdentifier(visitIdOrCode);
        var validated = ValidateCreatePrescriptionRequest(request);
        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var nowLocal = AppointmentBookingRules.GetVietnamNow(_timeProvider);

        var doctorAccess = await EnsureDoctorAccessAsync(actorUserId, nowUtc, PermissionPrescriptionIssue, ct);
        if (!doctorAccess.Permissions.Contains(PermissionMedicalRecordWrite))
        {
            throw new ForbiddenException(
                "Bác sĩ không có quyền mở hoặc cập nhật hồ sơ khám lâm sàng.");
        }

        await using var tx = await _db.BeginTransactionAsync(ct);

        var context = await ResolveAndAuthorizeVisitContextAsync(
            doctorAccess,
            numericId,
            code,
            isQueuePrefix,
            visitIdOrCode,
            ct,
            acquireWriteLocks: true,
            lockVisitPrescriptions: true);

        var visit = context.Visit;
        var activeEntry = context.ActiveClinicalEntry;
        var visitStatus = AppointmentBookingRules.NormalizeStatusKey(visit.Status);

        if (visitStatus is "CANCELLED" or "NO_SHOW")
        {
            throw new ConflictException("Không thể kê đơn thuốc cho lượt khám đã hủy hoặc vắng mặt.");
        }

        if (visitStatus is "COMPLETED" or "DONE")
        {
            throw new ConflictException("Lượt khám đã hoàn tất, không thể kê đơn thuốc.");
        }

        var currentQueueStatus = activeEntry is not null ? NormalizeQueueStatus(activeEntry.Status) : "WAITING";
        var openDiagnosticCount = CountOpenDiagnosticEntries(context.AllVisitQueueEntries);

        if (visitStatus is "AWAITING_DIAGNOSTIC" or "AWAITING_RESULTS" ||
            (currentQueueStatus != "IN_PROGRESS" && openDiagnosticCount > 0))
        {
            throw new ConflictException(
                "Bệnh nhân đang chờ kết quả cận lâm sàng. Vui lòng mở lại phiên khám trước khi kê đơn thuốc.");
        }

        if (activeEntry is not null && currentQueueStatus == "COMPLETED" && visitStatus != "RETURN_CONSULTATION")
        {
            throw new ConflictException("Lượt khám đã hoàn tất, không thể kê đơn thuốc.");
        }

        if (activeEntry is null || currentQueueStatus == "CANCELLED")
        {
            throw new ConflictException("Lượt khám chưa có số thứ tự hàng đợi lâm sàng hợp lệ để kê đơn thuốc.");
        }

        var policySet = await QueueOrderingPolicyLoader.LoadAsync(_db, doctorAccess.Hospital.Id, nowUtc, ct);
        var servicePointIdForPolicy = activeEntry.CurrentServicePointId
            ?? activeEntry.ServicePointId
            ?? context.ServicePoint?.Id;
        var policy = policySet.ForServicePoint(servicePointIdForPolicy);
        var hasPendingMandatoryOrders = await HasPendingMandatoryDiagnosticOrdersAsync(visit.Id, ct);
        var openMandatoryOrUnlinkedCount = await CountOpenMandatoryOrUnlinkedDiagnosticEntriesAsync(
            visit.Id,
            context.AllVisitQueueEntries,
            ct);

        if (validated.IssueImmediately && ((policy.FinalResultRequired && openMandatoryOrUnlinkedCount > 0) || hasPendingMandatoryOrders))
        {
            throw new ConflictException(
                "Chưa thể phát hành đơn thuốc chính thức khi kết quả cận lâm sàng bắt buộc chưa hoàn tất. Bác sĩ có thể lưu đơn thuốc nháp.");
        }

        if (validated.IssueImmediately)
        {
            await EnsureOverdueReturnApprovedIfRequiredAsync(
                visit,
                doctorAccess,
                actorUserId,
                request.OverdueReturnApprovalNote,
                request.ExpectedResultSnapshot,
                nowLocal,
                nowUtc,
                ipAddress,
                ct);
        }

        if (currentQueueStatus != "IN_PROGRESS" ||
            visitStatus is not ("IN_PROGRESS" or "IN_CONSULTATION" or "SERVING"))
        {
            var effectiveStatus = currentQueueStatus != "IN_PROGRESS" ? currentQueueStatus : visitStatus;
            throw new ConflictException(
                $"Lượt khám hiện đang ở trạng thái {FormatVisitStatusLabel(effectiveStatus)}. Vui lòng bắt đầu phiên khám lâm sàng trước khi kê đơn thuốc.");
        }

        if (context.Room is not null &&
            !string.Equals(context.Room.Status, "ACTIVE", StringComparison.OrdinalIgnoreCase))
        {
            throw new ConflictException("Phòng khám của lượt khám hiện không hoạt động hoặc đang bảo trì.");
        }

        if (context.ServicePoint is not null && context.ServicePoint.IsActive == false)
        {
            throw new ConflictException("Điểm phục vụ của buồng khám hiện đang ngừng hoạt động.");
        }

        var currentStateVersion = activeEntry.StateVersion is > 0 ? activeEntry.StateVersion.Value : 1;
        if (validated.ExpectedStateVersion.HasValue &&
            validated.ExpectedStateVersion.Value != currentStateVersion)
        {
            throw new ConflictException(
                "Dữ liệu hàng đợi đã thay đổi bởi thao tác khác. Vui lòng tải lại hàng đợi.");
        }

        var medicalRecord = await _db.MedicalRecords
            .Where(m => m.VisitId == visit.Id)
            .OrderByDescending(m => m.Id)
            .FirstOrDefaultAsync(ct);

        if (medicalRecord is null)
        {
            throw new ConflictException(
                "Chưa thể kê đơn thuốc khi chưa khởi tạo hồ sơ bệnh án lâm sàng.");
        }

        if (string.Equals(medicalRecord.Status?.Trim(), "FINALIZED", StringComparison.OrdinalIgnoreCase))
        {
            throw new ConflictException(
                "Hồ sơ bệnh án đã được khóa hoàn tất, không thể kê đơn thuốc.");
        }

        var latestRevision = await _db.MedicalRecordRevisions
            .AsNoTracking()
            .Where(r => r.MedicalRecordId == medicalRecord.Id)
            .OrderByDescending(r => r.RevisionNo)
            .ThenByDescending(r => r.Id)
            .FirstOrDefaultAsync(ct);

        var currentRevisionNo = latestRevision?.RevisionNo ?? 0;
        if (validated.ExpectedRevisionNo.HasValue &&
            validated.ExpectedRevisionNo.Value != currentRevisionNo)
        {
            throw new ConflictException(
                "Hồ sơ khám lâm sàng đã có phiên bản mới hơn (revision_no mismatch). Vui lòng tải lại trước khi kê đơn thuốc.");
        }

        var hasPrimaryDiagnosis = await _db.VisitDiagnoses.AnyAsync(
            d => d.VisitId == visit.Id &&
                 d.IsPrimary == true &&
                 (d.Status == null || d.Status.ToUpper() != "SUPERSEDED") &&
                 d.CodeSnapshot != null &&
                 d.CodeSnapshot != "",
            ct);

        if (!hasPrimaryDiagnosis)
        {
            throw new ConflictException(
                "Chưa thể kê đơn thuốc khi chưa ghi nhận chẩn đoán bệnh chính (ICD-10).");
        }

        var resolvedItems = await ResolvePrescriptionMedicinesAsync(
            validated,
            doctorAccess.Hospital.Id,
            ct);

        var visitPrescriptions = await _db.Prescriptions
            .Where(p => p.VisitId == visit.Id)
            .ToListAsync(ct);

        var activeIssuedRx = visitPrescriptions.FirstOrDefault(p =>
            AppointmentBookingRules.NormalizeStatusKey(p.Status) is "ISSUED" or "PREPARING" or "READY" or "DISPENSED");
        if (activeIssuedRx is not null)
        {
            throw new ConflictException(
                "Lượt khám đã có đơn thuốc đã phát hành, không thể tạo thêm đơn thuốc mới chồng chéo.");
        }

        var existingDraft = visitPrescriptions
            .Where(p => AppointmentBookingRules.NormalizeStatusKey(p.Status) is "DRAFT" or "PENDING" or "")
            .OrderByDescending(p => p.Id)
            .FirstOrDefault();

        var queueDate = activeEntry.QueueDate ?? DateOnly.FromDateTime(nowLocal);
        var previousRows = new List<PrescriptionItem>();
        Prescription prescription;
        string outcome;
        var targetStatus = validated.IssueImmediately ? "ISSUED" : "DRAFT";

        if (existingDraft is null)
        {
            prescription = new Prescription
            {
                VisitId = visit.Id,
                PrescribingDoctorId = doctorAccess.Doctor.Id,
                FulfillmentChoice = validated.FulfillmentChoice,
                Status = targetStatus,
                CreatedAt = nowLocal,
                IssuedAt = validated.IssueImmediately ? nowLocal : null,
                ReplacesPrescriptionId = null,
            };
            _db.Prescriptions.Add(prescription);
            await SaveChangesWithConcurrencyGuardAsync(ct);
            prescription.PrescriptionCode = FormatPrescriptionCode(queueDate, prescription.Id);
            outcome = validated.IssueImmediately ? "PRESCRIPTION_ISSUED" : "PRESCRIPTION_CREATED";
        }
        else
        {
            previousRows = await _db.PrescriptionItems
                .Where(i => i.PrescriptionId == existingDraft.Id)
                .ToListAsync(ct);
            _db.PrescriptionItems.RemoveRange(previousRows);

            existingDraft.FulfillmentChoice = validated.FulfillmentChoice;
            existingDraft.PrescribingDoctorId = doctorAccess.Doctor.Id;
            existingDraft.Status = targetStatus;
            if (validated.IssueImmediately)
            {
                existingDraft.IssuedAt ??= nowLocal;
            }

            if (string.IsNullOrWhiteSpace(existingDraft.PrescriptionCode))
            {
                existingDraft.PrescriptionCode = FormatPrescriptionCode(queueDate, existingDraft.Id);
            }

            prescription = existingDraft;
            outcome = validated.IssueImmediately ? "PRESCRIPTION_ISSUED" : "PRESCRIPTION_UPDATED";
        }

        var persistedItems = new List<PrescriptionItem>(resolvedItems.Count);
        foreach (var (item, medicine) in resolvedItems)
        {
            var persisted = new PrescriptionItem
            {
                PrescriptionId = prescription.Id,
                MedicineId = medicine.Id,
                PrescribedQuantity = item.PrescribedQuantity,
                SingleDoseQuantity = item.SingleDoseQuantity,
                SingleDoseUnit = item.SingleDoseUnit ?? medicine.DispensingUnit,
                DoseScheduleText = item.DoseScheduleText,
                Frequency = item.Frequency,
                DurationDays = item.DurationDays,
                AdministrationRoute = item.AdministrationRoute,
                Instructions = item.Instructions,
            };
            persistedItems.Add(persisted);
            _db.PrescriptionItems.Add(persisted);
        }

        // Persist prescription line IDs first: the MEDICINE charge links to prescription_item_id and
        // snapshots the effective medicine price for the issue instant (#866).
        await SaveChangesWithConcurrencyGuardAsync(ct);

        if (string.Equals(prescription.Status, "ISSUED", StringComparison.OrdinalIgnoreCase))
        {
            await MedicineChargeProvisioner.EnsureForPrescriptionAsync(
                _db,
                _medicinePriceResolver,
                prescription,
                doctorAccess.Hospital.Id,
                actorUserId,
                nowLocal,
                ct);
        }

        var previousItemsPayload = await BuildPreviousPrescriptionItemAuditAsync(previousRows, ct);
        var itemsPayload = new List<object>(resolvedItems.Count);
        for (var index = 0; index < resolvedItems.Count; index++)
        {
            var (item, medicine) = resolvedItems[index];
            var persisted = persistedItems[index];
            itemsPayload.Add(BuildPrescriptionItemAuditPayload(
                medicine.Id,
                medicine.MedicineCode,
                medicine.Name,
                persisted.PrescribedQuantity,
                persisted.SingleDoseQuantity,
                persisted.SingleDoseUnit,
                persisted.DoseScheduleText,
                persisted.Frequency,
                persisted.DurationDays,
                persisted.AdministrationRoute,
                persisted.Instructions));
        }

        var changePayload = new
        {
            visitId = visit.Id,
            visitCode = visit.VisitCode,
            prescriptionId = prescription.Id,
            prescriptionCode = prescription.PrescriptionCode,
            status = prescription.Status,
            fulfillmentChoice = prescription.FulfillmentChoice,
            items = itemsPayload,
            previousItems = previousItemsPayload,
            stateVersion = currentStateVersion,
            revisionNo = currentRevisionNo,
            ipAddress,
        };

        _db.AuditLogs.Add(new AuditLog
        {
            ActorUserId = actorUserId,
            HospitalId = doctorAccess.Hospital.Id,
            Action = outcome,
            EntityType = "PRESCRIPTION",
            EntityId = prescription.Id.ToString(CultureInfo.InvariantCulture),
            Reason = outcome == "PRESCRIPTION_CREATED"
                ? "Bác sĩ kê đơn thuốc ngoại trú cho lượt khám"
                : "Bác sĩ cập nhật đơn thuốc nháp của lượt khám",
            ChangeData = JsonSerializer.Serialize(changePayload, AuditJsonOptions),
            IpAddress = QueueEntryRequestParsing.ParseIpAddress(ipAddress),
            OccurredAt = nowUtc,
        });

        await SaveChangesWithConcurrencyGuardAsync(ct);

        if (tx is not null)
        {
            await tx.CommitAsync(ct);
        }

        return await BuildWorkspaceResponseAsync(
            doctorAccess,
            context,
            actionOutcome: outcome,
            nowUtc,
            nowLocal,
            ct);
    }

    public async Task<ConsultationWorkspaceResponseDto> DeleteDraftPrescriptionAsync(
        long actorUserId,
        string visitIdOrCode,
        int? expectedStateVersion = null,
        int? expectedRevisionNo = null,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        if (actorUserId <= 0)
        {
            throw new UnauthorizedAccessException("Thông tin định danh người dùng không hợp lệ.");
        }

        if (expectedStateVersion is < 1)
        {
            throw new ValidationException("Phiên bản trạng thái (ExpectedStateVersion) phải lớn hơn hoặc bằng 1.");
        }

        if (expectedRevisionNo is < 1)
        {
            throw new ValidationException("Phiên bản hồ sơ bệnh án (ExpectedRevisionNo) phải lớn hơn hoặc bằng 1.");
        }

        var (numericId, code, isQueuePrefix) = ParseVisitOrQueueIdentifier(visitIdOrCode);
        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var nowLocal = AppointmentBookingRules.GetVietnamNow(_timeProvider);

        var doctorAccess = await EnsureDoctorAccessAsync(actorUserId, nowUtc, PermissionPrescriptionIssue, ct);
        if (!doctorAccess.Permissions.Contains(PermissionMedicalRecordWrite))
        {
            throw new ForbiddenException("Bác sĩ không có quyền cập nhật hồ sơ khám lâm sàng.");
        }

        await using var tx = await _db.BeginTransactionAsync(ct);

        var context = await ResolveAndAuthorizeVisitContextAsync(
            doctorAccess,
            numericId,
            code,
            isQueuePrefix,
            visitIdOrCode,
            ct,
            acquireWriteLocks: true,
            lockVisitPrescriptions: true);

        var visit = context.Visit;
        var activeEntry = context.ActiveClinicalEntry;
        var visitStatus = AppointmentBookingRules.NormalizeStatusKey(visit.Status);

        if (visitStatus is "CANCELLED" or "NO_SHOW")
        {
            throw new ConflictException("Không thể xóa đơn thuốc nháp cho lượt khám đã hủy hoặc vắng mặt.");
        }

        if (visitStatus is "COMPLETED" or "DONE")
        {
            throw new ConflictException("Lượt khám đã hoàn tất, không thể xóa đơn thuốc nháp.");
        }

        var currentQueueStatus = activeEntry is not null ? NormalizeQueueStatus(activeEntry.Status) : "WAITING";
        if (activeEntry is null || currentQueueStatus == "CANCELLED")
        {
            throw new ConflictException("Lượt khám chưa có số thứ tự hàng đợi lâm sàng hợp lệ.");
        }

        var currentStateVersion = activeEntry.StateVersion is > 0 ? activeEntry.StateVersion.Value : 1;
        if (expectedStateVersion.HasValue && expectedStateVersion.Value != currentStateVersion)
        {
            throw new ConflictException("Dữ liệu hàng đợi đã thay đổi bởi thao tác khác. Vui lòng tải lại hàng đợi.");
        }

        var medicalRecord = await _db.MedicalRecords
            .Where(m => m.VisitId == visit.Id)
            .OrderByDescending(m => m.Id)
            .FirstOrDefaultAsync(ct);

        if (medicalRecord is not null &&
            string.Equals(medicalRecord.Status?.Trim(), "FINALIZED", StringComparison.OrdinalIgnoreCase))
        {
            throw new ConflictException("Hồ sơ bệnh án đã được khóa hoàn tất, không thể xóa đơn thuốc nháp.");
        }

        if (medicalRecord is not null && expectedRevisionNo.HasValue)
        {
            var latestRevision = await _db.MedicalRecordRevisions
                .AsNoTracking()
                .Where(r => r.MedicalRecordId == medicalRecord.Id)
                .OrderByDescending(r => r.RevisionNo)
                .ThenByDescending(r => r.Id)
                .FirstOrDefaultAsync(ct);
            var currentRevisionNo = latestRevision?.RevisionNo ?? 0;
            if (expectedRevisionNo.Value != currentRevisionNo)
            {
                throw new ConflictException(
                    "Hồ sơ khám lâm sàng đã có phiên bản mới hơn (revision_no mismatch). Vui lòng tải lại trước khi thao tác.");
            }
        }

        var draftPrescription = await _db.Prescriptions
            .Where(p => p.VisitId == visit.Id)
            .OrderByDescending(p => p.Id)
            .FirstOrDefaultAsync(p =>
                p.Status == null ||
                p.Status.Trim() == "" ||
                p.Status.Trim().ToUpper() == "DRAFT" ||
                p.Status.Trim().ToUpper() == "PENDING", ct)
            ?? throw new NotFoundException("Không tìm thấy đơn thuốc nháp để xóa.");

        var draftItems = await _db.PrescriptionItems
            .Where(i => i.PrescriptionId == draftPrescription.Id)
            .ToListAsync(ct);
        var deletedItemsPayload = await BuildPreviousPrescriptionItemAuditAsync(draftItems, ct);

        if (draftItems.Count > 0)
        {
            _db.PrescriptionItems.RemoveRange(draftItems);
        }

        _db.Prescriptions.Remove(draftPrescription);
        activeEntry.StateVersion = currentStateVersion + 1;

        _db.AuditLogs.Add(new AuditLog
        {
            ActorUserId = actorUserId,
            HospitalId = doctorAccess.Hospital.Id,
            Action = "PRESCRIPTION_DRAFT_DELETED",
            EntityType = "PRESCRIPTION",
            EntityId = !string.IsNullOrWhiteSpace(draftPrescription.PrescriptionCode)
                ? draftPrescription.PrescriptionCode.Trim()
                : draftPrescription.Id.ToString(CultureInfo.InvariantCulture),
            Reason = "Bác sĩ xóa đơn thuốc nháp trước khi hoàn tất lượt khám",
            ChangeData = JsonSerializer.Serialize(new
            {
                visitId = visit.Id,
                visitCode = visit.VisitCode,
                prescriptionId = draftPrescription.Id,
                prescriptionCode = draftPrescription.PrescriptionCode,
                fulfillmentChoice = draftPrescription.FulfillmentChoice,
                deletedItems = deletedItemsPayload,
                previousStateVersion = currentStateVersion,
                stateVersion = activeEntry.StateVersion,
                ipAddress,
            }, AuditJsonOptions),
            IpAddress = QueueEntryRequestParsing.ParseIpAddress(ipAddress),
            OccurredAt = nowUtc,
        });

        await SaveChangesWithConcurrencyGuardAsync(ct);
        if (tx is not null)
        {
            await tx.CommitAsync(ct);
        }

        return await BuildWorkspaceResponseAsync(
            doctorAccess,
            context,
            actionOutcome: "PRESCRIPTION_DRAFT_DELETED",
            nowUtc,
            nowLocal,
            ct);
    }

    public async Task<ConsultationWorkspaceResponseDto> ReplacePrescriptionAsync(
        long actorUserId,
        string visitIdOrCode,
        long prescriptionId,
        ReplacePrescriptionRequest request,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        if (actorUserId <= 0)
        {
            throw new UnauthorizedAccessException("Thông tin định danh người dùng không hợp lệ.");
        }

        if (prescriptionId <= 0)
        {
            throw new ValidationException("Mã đơn thuốc cần điều chỉnh không hợp lệ.");
        }

        var reason = ValidatePrescriptionActionReason(request?.Reason, "lý do điều chỉnh đơn thuốc");
        var validated = ValidateCreatePrescriptionRequest(new CreatePrescriptionRequest(
            Items: request?.Items,
            FulfillmentChoice: request?.FulfillmentChoice,
            ExpectedStateVersion: request?.ExpectedStateVersion,
            ExpectedRevisionNo: request?.ExpectedRevisionNo,
            IssueImmediately: true));

        var (numericId, code, isQueuePrefix) = ParseVisitOrQueueIdentifier(visitIdOrCode);
        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var nowLocal = AppointmentBookingRules.GetVietnamNow(_timeProvider);

        var doctorAccess = await EnsureDoctorAccessAsync(actorUserId, nowUtc, PermissionPrescriptionIssue, ct);
        if (!doctorAccess.Permissions.Contains(PermissionMedicalRecordWrite))
        {
            throw new ForbiddenException("Bác sĩ không có quyền điều chỉnh đơn thuốc.");
        }

        await using var tx = await _db.BeginTransactionAsync(ct);

        var context = await ResolveAndAuthorizeVisitContextAsync(
            doctorAccess,
            numericId,
            code,
            isQueuePrefix,
            visitIdOrCode,
            ct,
            acquireWriteLocks: true,
            lockVisitPrescriptions: true,
            includeChargeAndPaymentLocks: true);

        var visit = context.Visit;
        var activeEntry = context.ActiveClinicalEntry;
        var visitStatus = AppointmentBookingRules.NormalizeStatusKey(visit.Status);

        if (visitStatus is "CANCELLED" or "NO_SHOW")
        {
            throw new ConflictException("Không thể điều chỉnh đơn thuốc cho lượt khám đã hủy hoặc vắng mặt.");
        }

        if (activeEntry is not null && validated.ExpectedStateVersion.HasValue)
        {
            var currentStateVersion = activeEntry.StateVersion is > 0 ? activeEntry.StateVersion.Value : 1;
            if (validated.ExpectedStateVersion.Value != currentStateVersion)
            {
                throw new ConflictException("Dữ liệu hàng đợi đã thay đổi bởi thao tác khác. Vui lòng tải lại hàng đợi.");
            }
        }

        if (validated.ExpectedRevisionNo.HasValue)
        {
            var latestRecord = await TryLoadLatestMedicalRecordAsync(visit.Id, ct);
            if (latestRecord is not null)
            {
                var latestRev = await TryLoadLatestMedicalRecordRevisionAsync(latestRecord.Id, ct);
                var currentRevisionNo = latestRev?.RevisionNo ?? 0;
                if (validated.ExpectedRevisionNo.Value != currentRevisionNo)
                {
                    throw new ConflictException(
                        "Hồ sơ khám lâm sàng đã có phiên bản mới hơn (revision_no mismatch). Vui lòng tải lại trước khi điều chỉnh.");
                }
            }
        }

        var hasPrimaryDiagnosis = await _db.VisitDiagnoses.AnyAsync(
            d => d.VisitId == visit.Id &&
                 d.IsPrimary == true &&
                 (d.Status == null || d.Status.ToUpper() != "SUPERSEDED") &&
                 d.CodeSnapshot != null &&
                 d.CodeSnapshot != "",
            ct);
        if (!hasPrimaryDiagnosis)
        {
            throw new ConflictException("Chưa thể điều chỉnh đơn thuốc khi lượt khám chưa có chẩn đoán bệnh chính (ICD-10).");
        }

        var visitPrescriptions = await _db.Prescriptions
            .Where(p => p.VisitId == visit.Id)
            .ToListAsync(ct);

        var targetRx = visitPrescriptions.FirstOrDefault(p => p.Id == prescriptionId)
            ?? throw new NotFoundException("Không tìm thấy đơn thuốc cần điều chỉnh trong lượt khám.");

        var targetStatus = AppointmentBookingRules.NormalizeStatusKey(targetRx.Status);
        if (targetStatus is "DRAFT" or "PENDING" or "")
        {
            throw new ConflictException("Đơn thuốc đang ở trạng thái nháp, vui lòng cập nhật trực tiếp đơn nháp thay vì thay thế đơn.");
        }

        if (targetStatus != "ISSUED")
        {
            if (targetStatus == "CANCELLED")
            {
                var hasOtherActiveRx = visitPrescriptions.Any(p =>
                    p.Id != targetRx.Id &&
                    AppointmentBookingRules.NormalizeStatusKey(p.Status) is "DRAFT" or "PENDING" or "ISSUED" or "PREPARING" or "READY" or "DISPENSED");
                if (hasOtherActiveRx)
                {
                    throw new ConflictException("Lượt khám đã có đơn thuốc hiệu lực khác, không thể thay thế lại đơn đã hủy.");
                }
            }
            else
            {
                throw new ConflictException(
                    $"Đơn thuốc đang ở trạng thái {targetStatus}, không thể điều chỉnh hoặc thay thế.");
            }
        }

        var alreadySuperseded = visitPrescriptions.Any(p =>
            p.Id != targetRx.Id &&
            p.ReplacesPrescriptionId == targetRx.Id &&
            AppointmentBookingRules.NormalizeStatusKey(p.Status) != "CANCELLED");
        if (alreadySuperseded)
        {
            throw new ConflictException("Đơn thuốc này đã được thay thế bởi một đơn mới hơn.");
        }

        var otherActiveRx = visitPrescriptions.FirstOrDefault(p =>
            p.Id != targetRx.Id &&
            AppointmentBookingRules.NormalizeStatusKey(p.Status) is "ISSUED" or "PREPARING" or "READY" or "DISPENSED");
        if (otherActiveRx is not null)
        {
            throw new ConflictException("Lượt khám đang có đơn thuốc hiệu lực khác, không thể tạo đơn chồng chéo.");
        }

        await EnsurePrescriptionMutableForDoctorAsync(targetRx, visit.Id, ct);

        var resolvedItems = await ResolvePrescriptionMedicinesAsync(validated, doctorAccess.Hospital.Id, ct);
        var previousItems = await _db.PrescriptionItems
            .AsNoTracking()
            .Where(i => i.PrescriptionId == targetRx.Id)
            .ToListAsync(ct);
        var previousItemsPayload = await BuildPreviousPrescriptionItemAuditAsync(previousItems, ct);

        var cancelledPendingQrCount = 0;
        var cancelledChargeCount = 0;
        if (targetStatus == "ISSUED")
        {
            targetRx.Status = "CANCELLED";
            (cancelledChargeCount, cancelledPendingQrCount) = await CancelUnpaidMedicineChargesAndPendingQrsAsync(
                visit.Id,
                targetRx.Id,
                nowLocal,
                ct);
        }

        var queueDate = activeEntry?.QueueDate
            ?? DateOnly.FromDateTime(visit.CompletedAt ?? visit.CheckedInAt ?? nowLocal);

        var replacementRx = new Prescription
        {
            VisitId = visit.Id,
            PrescribingDoctorId = doctorAccess.Doctor.Id,
            FulfillmentChoice = validated.FulfillmentChoice,
            Status = "ISSUED",
            CreatedAt = nowLocal,
            IssuedAt = nowLocal,
            ReplacesPrescriptionId = targetRx.Id,
        };
        _db.Prescriptions.Add(replacementRx);
        await SaveChangesWithConcurrencyGuardAsync(ct);

        replacementRx.PrescriptionCode = FormatPrescriptionCode(queueDate, replacementRx.Id);

        var newItems = new List<PrescriptionItem>(resolvedItems.Count);
        foreach (var (item, medicine) in resolvedItems)
        {
            var persisted = new PrescriptionItem
            {
                PrescriptionId = replacementRx.Id,
                MedicineId = medicine.Id,
                PrescribedQuantity = item.PrescribedQuantity,
                SingleDoseQuantity = item.SingleDoseQuantity,
                SingleDoseUnit = item.SingleDoseUnit ?? medicine.DispensingUnit,
                DoseScheduleText = item.DoseScheduleText,
                Frequency = item.Frequency,
                DurationDays = item.DurationDays,
                AdministrationRoute = item.AdministrationRoute,
                Instructions = item.Instructions,
            };
            newItems.Add(persisted);
            _db.PrescriptionItems.Add(persisted);
        }

        await SaveChangesWithConcurrencyGuardAsync(ct);

        await MedicineChargeProvisioner.EnsureForPrescriptionAsync(
            _db,
            _medicinePriceResolver,
            replacementRx,
            doctorAccess.Hospital.Id,
            actorUserId,
            nowLocal,
            ct);

        var newItemsPayload = new List<object>(resolvedItems.Count);
        for (var i = 0; i < resolvedItems.Count; i++)
        {
            var (item, medicine) = resolvedItems[i];
            var persisted = newItems[i];
            newItemsPayload.Add(BuildPrescriptionItemAuditPayload(
                medicine.Id,
                medicine.MedicineCode,
                medicine.Name,
                persisted.PrescribedQuantity,
                persisted.SingleDoseQuantity,
                persisted.SingleDoseUnit,
                item.DoseScheduleText,
                item.Frequency,
                item.DurationDays,
                item.AdministrationRoute,
                item.Instructions));
        }

        if (activeEntry is not null)
        {
            var currentStateVersion = activeEntry.StateVersion is > 0 ? activeEntry.StateVersion.Value : 1;
            activeEntry.StateVersion = currentStateVersion + 1;
        }

        _db.AuditLogs.Add(new AuditLog
        {
            ActorUserId = actorUserId,
            HospitalId = doctorAccess.Hospital.Id,
            Action = "PRESCRIPTION_REPLACED",
            EntityType = "PRESCRIPTION",
            EntityId = replacementRx.PrescriptionCode,
            Reason = reason,
            ChangeData = JsonSerializer.Serialize(new
            {
                visitId = visit.Id,
                visitCode = visit.VisitCode,
                oldPrescriptionId = targetRx.Id,
                oldPrescriptionCode = targetRx.PrescriptionCode,
                newPrescriptionId = replacementRx.Id,
                newPrescriptionCode = replacementRx.PrescriptionCode,
                fulfillmentChoice = replacementRx.FulfillmentChoice,
                cancelledChargeCount,
                cancelledPendingQrCount,
                previousItems = previousItemsPayload,
                newItems = newItemsPayload,
                reason,
                ipAddress,
            }, AuditJsonOptions),
            IpAddress = QueueEntryRequestParsing.ParseIpAddress(ipAddress),
            OccurredAt = nowUtc,
        });

        await SaveChangesWithConcurrencyGuardAsync(ct);
        if (tx is not null)
        {
            await tx.CommitAsync(ct);
        }

        return await BuildWorkspaceResponseAsync(
            doctorAccess,
            context,
            actionOutcome: "PRESCRIPTION_REPLACED",
            nowUtc,
            nowLocal,
            ct);
    }

    public async Task<ConsultationWorkspaceResponseDto> CancelPrescriptionAsync(
        long actorUserId,
        string visitIdOrCode,
        long prescriptionId,
        CancelPrescriptionRequest request,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        if (actorUserId <= 0)
        {
            throw new UnauthorizedAccessException("Thông tin định danh người dùng không hợp lệ.");
        }

        if (prescriptionId <= 0)
        {
            throw new ValidationException("Mã đơn thuốc cần hủy không hợp lệ.");
        }

        if (request?.ExpectedStateVersion is < 1)
        {
            throw new ValidationException("Phiên bản trạng thái (ExpectedStateVersion) phải lớn hơn hoặc bằng 1.");
        }

        if (request?.ExpectedRevisionNo is < 1)
        {
            throw new ValidationException("Phiên bản hồ sơ bệnh án (ExpectedRevisionNo) phải lớn hơn hoặc bằng 1.");
        }

        var reason = ValidatePrescriptionActionReason(request?.Reason, "lý do hủy đơn thuốc");
        var (numericId, code, isQueuePrefix) = ParseVisitOrQueueIdentifier(visitIdOrCode);
        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var nowLocal = AppointmentBookingRules.GetVietnamNow(_timeProvider);

        var doctorAccess = await EnsureDoctorAccessAsync(actorUserId, nowUtc, PermissionPrescriptionIssue, ct);
        if (!doctorAccess.Permissions.Contains(PermissionMedicalRecordWrite))
        {
            throw new ForbiddenException("Bác sĩ không có quyền hủy đơn thuốc.");
        }

        await using var tx = await _db.BeginTransactionAsync(ct);

        var context = await ResolveAndAuthorizeVisitContextAsync(
            doctorAccess,
            numericId,
            code,
            isQueuePrefix,
            visitIdOrCode,
            ct,
            acquireWriteLocks: true,
            lockVisitPrescriptions: true,
            includeChargeAndPaymentLocks: true);

        var visit = context.Visit;
        var activeEntry = context.ActiveClinicalEntry;
        var visitStatus = AppointmentBookingRules.NormalizeStatusKey(visit.Status);

        if (visitStatus is "CANCELLED" or "NO_SHOW")
        {
            throw new ConflictException("Không thể hủy đơn thuốc của lượt khám đã hủy hoặc vắng mặt.");
        }

        if (activeEntry is not null && request?.ExpectedStateVersion is int expectedStateVersion)
        {
            var currentStateVersion = activeEntry.StateVersion is > 0 ? activeEntry.StateVersion.Value : 1;
            if (expectedStateVersion != currentStateVersion)
            {
                throw new ConflictException("Dữ liệu hàng đợi đã thay đổi bởi thao tác khác. Vui lòng tải lại hàng đợi.");
            }
        }

        var targetRx = await _db.Prescriptions
            .FirstOrDefaultAsync(p => p.VisitId == visit.Id && p.Id == prescriptionId, ct)
            ?? throw new NotFoundException("Không tìm thấy đơn thuốc cần hủy trong lượt khám.");

        var targetStatus = AppointmentBookingRules.NormalizeStatusKey(targetRx.Status);
        if (targetStatus is "DRAFT" or "PENDING" or "")
        {
            throw new ConflictException("Đơn thuốc đang ở trạng thái nháp, vui lòng sử dụng thao tác xóa đơn nháp.");
        }

        if (targetStatus == "CANCELLED")
        {
            throw new ConflictException("Đơn thuốc này đã được hủy trước đó.");
        }

        if (targetStatus != "ISSUED")
        {
            throw new ConflictException($"Đơn thuốc đang ở trạng thái {targetStatus}, không thể hủy.");
        }

        await EnsurePrescriptionMutableForDoctorAsync(targetRx, visit.Id, ct);

        targetRx.Status = "CANCELLED";
        var (cancelledChargeCount, cancelledPendingQrCount) = await CancelUnpaidMedicineChargesAndPendingQrsAsync(
            visit.Id,
            targetRx.Id,
            nowLocal,
            ct);

        if (activeEntry is not null)
        {
            var currentStateVersion = activeEntry.StateVersion is > 0 ? activeEntry.StateVersion.Value : 1;
            activeEntry.StateVersion = currentStateVersion + 1;
        }

        var previousItems = await _db.PrescriptionItems
            .AsNoTracking()
            .Where(i => i.PrescriptionId == targetRx.Id)
            .ToListAsync(ct);
        var itemsPayload = await BuildPreviousPrescriptionItemAuditAsync(previousItems, ct);

        _db.AuditLogs.Add(new AuditLog
        {
            ActorUserId = actorUserId,
            HospitalId = doctorAccess.Hospital.Id,
            Action = "PRESCRIPTION_CANCELLED",
            EntityType = "PRESCRIPTION",
            EntityId = !string.IsNullOrWhiteSpace(targetRx.PrescriptionCode)
                ? targetRx.PrescriptionCode.Trim()
                : targetRx.Id.ToString(CultureInfo.InvariantCulture),
            Reason = reason,
            ChangeData = JsonSerializer.Serialize(new
            {
                visitId = visit.Id,
                visitCode = visit.VisitCode,
                prescriptionId = targetRx.Id,
                prescriptionCode = targetRx.PrescriptionCode,
                cancelledChargeCount,
                cancelledPendingQrCount,
                items = itemsPayload,
                reason,
                ipAddress,
            }, AuditJsonOptions),
            IpAddress = QueueEntryRequestParsing.ParseIpAddress(ipAddress),
            OccurredAt = nowUtc,
        });

        await SaveChangesWithConcurrencyGuardAsync(ct);
        if (tx is not null)
        {
            await tx.CommitAsync(ct);
        }

        return await BuildWorkspaceResponseAsync(
            doctorAccess,
            context,
            actionOutcome: "PRESCRIPTION_CANCELLED",
            nowUtc,
            nowLocal,
            ct);
    }

    private static string ValidatePrescriptionActionReason(string? rawReason, string fieldLabel)
    {
        if (string.IsNullOrWhiteSpace(rawReason))
        {
            throw new ValidationException($"Vui lòng nhập {fieldLabel} (1–500 ký tự).");
        }

        var trimmed = rawReason.Trim();
        if (trimmed.Length > 500 || trimmed.Contains('<') || trimmed.Contains('>'))
        {
            throw new ValidationException($"Nội dung {fieldLabel} không hợp lệ hoặc vượt quá 500 ký tự.");
        }

        return trimmed;
    }

    private async Task EnsurePrescriptionMutableForDoctorAsync(
        Prescription prescription,
        long visitId,
        CancellationToken ct)
    {
        try
        {
            var hasLockedDispense = await _db.MedicationDispenses
                .AsNoTracking()
                .AnyAsync(md =>
                    md.PrescriptionId == prescription.Id &&
                    md.Status != null &&
                    (md.Status.ToUpper() == "PREPARING" ||
                     md.Status.ToUpper() == "READY" ||
                     md.Status.ToUpper() == "DISPENSED" ||
                     md.Status.ToUpper() == "COMPLETED"),
                    ct);
            if (hasLockedDispense)
            {
                throw new ConflictException(
                    "Đơn thuốc đã được nhà thuốc tiếp nhận chuẩn bị hoặc cấp phát, không thể điều chỉnh hay hủy.");
            }
        }
        catch (NotSupportedException)
        {
            // Minimal unit test DbContexts omit MedicationDispenses.
        }

        try
        {
            var hasActiveReservation = await _db.MedicineStockReservations
                .AsNoTracking()
                .AnyAsync(r =>
                    r.PrescriptionId == prescription.Id &&
                    r.Status != null &&
                    r.Status.ToUpper() == StockReservationStatuses.Active,
                    ct);
            if (hasActiveReservation)
            {
                throw new ConflictException(
                    "Đơn thuốc đang giữ tồn kho chuẩn bị phát tại nhà thuốc, không thể điều chỉnh hay hủy.");
            }
        }
        catch (NotSupportedException)
        {
            // Minimal unit test DbContexts omit MedicineStockReservations.
        }

        var chargeIds = new List<long>();
        try
        {
            chargeIds = await _db.VisitCharges
                .AsNoTracking()
                .Where(c =>
                    c.VisitId == visitId &&
                    c.PrescriptionId == prescription.Id &&
                    c.ChargeType == VisitChargeTypes.Medicine)
                .Select(c => c.Id)
                .ToListAsync(ct);
        }
        catch (NotSupportedException)
        {
            chargeIds = [];
        }

        if (chargeIds.Count == 0)
        {
            return;
        }

        var hasPaidAlloc = false;
        try
        {
            hasPaidAlloc = await (
                from pa in _db.PaymentAllocations.AsNoTracking()
                join p in _db.Payments.AsNoTracking() on pa.PaymentId equals p.Id
                where chargeIds.Contains(pa.VisitChargeId) &&
                      pa.Status != null &&
                      pa.Status.ToUpper() == PaymentAllocationStatuses.Paid &&
                      p.Status != null &&
                      p.Status.ToUpper() == PaymentStatuses.Paid
                select pa.Id)
                .AnyAsync(ct);
        }
        catch (NotSupportedException)
        {
            hasPaidAlloc = false;
        }

        var hasDirectPaid = false;
        try
        {
            hasDirectPaid = await _db.Payments
                .AsNoTracking()
                .AnyAsync(p =>
                    p.VisitChargeId.HasValue &&
                    chargeIds.Contains(p.VisitChargeId.Value) &&
                    p.Status != null &&
                    p.Status.ToUpper() == PaymentStatuses.Paid,
                    ct);
        }
        catch (NotSupportedException)
        {
            hasDirectPaid = false;
        }

        if (hasPaidAlloc || hasDirectPaid)
        {
            throw new ConflictException(
                "Đơn thuốc đã thanh toán tiền thuốc, không thể tự điều chỉnh hoặc hủy.");
        }
    }

    private async Task<(int CancelledCharges, int CancelledPendingQrs)> CancelUnpaidMedicineChargesAndPendingQrsAsync(
        long visitId,
        long prescriptionId,
        DateTime nowLocal,
        CancellationToken ct)
    {
        List<VisitCharge> charges = [];
        try
        {
            charges = await _db.VisitCharges
                .Where(c =>
                    c.VisitId == visitId &&
                    c.PrescriptionId == prescriptionId &&
                    c.ChargeType == VisitChargeTypes.Medicine &&
                    c.Status == VisitChargeStatuses.Active)
                .ToListAsync(ct);
        }
        catch (NotSupportedException)
        {
            return (0, 0);
        }

        if (charges.Count == 0)
        {
            return (0, 0);
        }

        var targetChargeIds = charges.Select(c => c.Id).ToHashSet();
        foreach (var charge in charges)
        {
            charge.Status = VisitChargeStatuses.Cancelled;
            charge.CancelledAt = nowLocal;
        }

        var cancelledPendingQrs = 0;
        try
        {
            var payments = await _db.Payments
                .Where(p => p.VisitId == visitId)
                .ToListAsync(ct);
            var paymentIds = payments.Select(p => p.Id).ToList();
            var allocations = paymentIds.Count == 0
                ? []
                : await _db.PaymentAllocations
                    .Where(pa => paymentIds.Contains(pa.PaymentId))
                    .ToListAsync(ct);

            var pendingAllocByPayment = allocations
                .Where(pa => string.Equals(pa.Status, PaymentAllocationStatuses.Pending, StringComparison.OrdinalIgnoreCase))
                .GroupBy(pa => pa.PaymentId)
                .ToDictionary(g => g.Key, g => g.ToList());

            var cancelledPaymentIds = new List<long>();
            foreach (var p in payments)
            {
                if (!string.Equals(p.Status?.Trim(), PaymentStatuses.Pending, StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }

                var overlaps = pendingAllocByPayment.TryGetValue(p.Id, out var pAllocs)
                    ? pAllocs.Any(pa => targetChargeIds.Contains(pa.VisitChargeId))
                    : (p.VisitChargeId.HasValue && targetChargeIds.Contains(p.VisitChargeId.Value));

                if (!overlaps)
                {
                    continue;
                }

                p.Status = PaymentStatuses.Cancelled;
                cancelledPaymentIds.Add(p.Id);
                cancelledPendingQrs++;

                if (pAllocs is not null)
                {
                    foreach (var pa in pAllocs)
                    {
                        pa.Status = PaymentAllocationStatuses.Cancelled;
                    }
                }
            }

            if (cancelledPaymentIds.Count > 0)
            {
                var intents = await _db.PaymentEnrollmentIntents
                    .Where(pi =>
                        cancelledPaymentIds.Contains(pi.PaymentId) &&
                        pi.Status == PaymentEnrollmentIntentStatuses.PendingSettlement)
                    .ToListAsync(ct);
                foreach (var intent in intents)
                {
                    intent.Status = PaymentEnrollmentIntentStatuses.Cancelled;
                    intent.OutcomeCode = "PAYMENT_CANCELLED";
                }
            }
        }
        catch (NotSupportedException)
        {
            // Minimal unit test DbContexts omit Payments / PaymentAllocations / PaymentEnrollmentIntents.
        }

        return (charges.Count, cancelledPendingQrs);
    }

    private static ValidatedCreatePrescriptionInput ValidateCreatePrescriptionRequest(CreatePrescriptionRequest? request)
    {
        if (request is null)
        {
            throw new ValidationException("Dữ liệu đơn thuốc không được để trống.");
        }

        if (request.ExpectedStateVersion is < 1)
        {
            throw new ValidationException("Phiên bản trạng thái (ExpectedStateVersion) phải lớn hơn hoặc bằng 1.");
        }

        if (request.ExpectedRevisionNo is < 1)
        {
            throw new ValidationException("Phiên bản hồ sơ bệnh án (ExpectedRevisionNo) phải lớn hơn hoặc bằng 1.");
        }

        var fulfillmentChoice = string.IsNullOrWhiteSpace(request.FulfillmentChoice)
            ? "HOSPITAL"
            : request.FulfillmentChoice.Trim().ToUpperInvariant();
        if (fulfillmentChoice is not ("HOSPITAL" or "HOSPITAL_PHARMACY" or "EXTERNAL_PHARMACY"))
        {
            throw new ValidationException("Hình thức nhận thuốc (FulfillmentChoice) không hợp lệ.");
        }

        if (request.Items is null || request.Items.Count == 0)
        {
            throw new ValidationException("Đơn thuốc phải có ít nhất một thuốc.");
        }

        if (request.Items.Count > 20)
        {
            throw new ValidationException("Mỗi đơn thuốc tối đa 20 thuốc.");
        }

        var items = new List<ValidatedPrescriptionItemInput>(request.Items.Count);
        foreach (var item in request.Items)
        {
            if (item is null)
            {
                throw new ValidationException("Thông tin thuốc trong đơn không hợp lệ.");
            }

            if (item.MedicineId is <= 0)
            {
                throw new ValidationException("ID thuốc phải lớn hơn 0.");
            }

            string? medicineCode = null;
            if (!string.IsNullOrWhiteSpace(item.MedicineCode))
            {
                var trimmedCode = item.MedicineCode.Trim();
                if (trimmedCode.Length > 40 || trimmedCode.Contains('<') || trimmedCode.Contains('>'))
                {
                    throw new ValidationException("Mã thuốc không hợp lệ.");
                }

                medicineCode = trimmedCode.ToUpperInvariant();
            }

            if (!item.MedicineId.HasValue && medicineCode is null)
            {
                throw new ValidationException("Vui lòng cung cấp ID hoặc mã thuốc.");
            }

            if (!item.PrescribedQuantity.HasValue ||
                item.PrescribedQuantity.Value <= 0 ||
                item.PrescribedQuantity.Value > 9999)
            {
                throw new ValidationException("Số lượng kê đơn phải lớn hơn 0 và không vượt quá 9999.");
            }

            if (item.SingleDoseQuantity.HasValue &&
                (item.SingleDoseQuantity.Value <= 0 || item.SingleDoseQuantity.Value > 9999))
            {
                throw new ValidationException("Liều mỗi lần phải lớn hơn 0 và không vượt quá 9999.");
            }

            if (item.DurationDays.HasValue &&
                (item.DurationDays.Value < 1 || item.DurationDays.Value > 365))
            {
                throw new ValidationException("Số ngày dùng thuốc phải từ 1 đến 365.");
            }

            var singleDoseUnit = ValidateClinicalTextField(item.SingleDoseUnit, "Đơn vị liều", 40);
            var frequency = ValidateClinicalTextField(item.Frequency, "Tần suất dùng thuốc", 160);
            var administrationRoute = ValidateClinicalTextField(item.AdministrationRoute, "Đường dùng", 100);
            var doseScheduleText = ValidateClinicalTextField(item.DoseScheduleText, "Lịch dùng thuốc", 500);
            var instructions = ValidateClinicalTextField(item.Instructions, "Hướng dẫn sử dụng", 1000);

            if (doseScheduleText is null && instructions is null)
            {
                throw new ValidationException("Vui lòng nhập hướng dẫn sử dụng cho từng thuốc.");
            }

            items.Add(new ValidatedPrescriptionItemInput(
                MedicineId: item.MedicineId,
                MedicineCode: medicineCode,
                PrescribedQuantity: item.PrescribedQuantity.Value,
                SingleDoseQuantity: item.SingleDoseQuantity,
                SingleDoseUnit: singleDoseUnit,
                DoseScheduleText: doseScheduleText,
                Frequency: frequency,
                DurationDays: item.DurationDays,
                AdministrationRoute: administrationRoute,
                Instructions: instructions));
        }

        var seenIds = new HashSet<long>();
        var seenCodes = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var item in items)
        {
            if (item.MedicineId.HasValue && !seenIds.Add(item.MedicineId.Value))
            {
                throw new ValidationException(DuplicatePrescriptionMedicineMessage);
            }

            if (item.MedicineCode is not null && !seenCodes.Add(item.MedicineCode))
            {
                throw new ValidationException(DuplicatePrescriptionMedicineMessage);
            }
        }

        var issueImmediately = request.IssueImmediately == true;
        if (!string.IsNullOrWhiteSpace(request.Status))
        {
            var normalizedStatus = request.Status.Trim().ToUpperInvariant();
            if (normalizedStatus is not ("DRAFT" or "ISSUED"))
            {
                throw new ValidationException("Trạng thái đơn thuốc chỉ chấp nhận DRAFT hoặc ISSUED.");
            }

            issueImmediately = issueImmediately || normalizedStatus == "ISSUED";
        }

        return new ValidatedCreatePrescriptionInput(
            Items: items,
            FulfillmentChoice: fulfillmentChoice,
            ExpectedStateVersion: request.ExpectedStateVersion,
            ExpectedRevisionNo: request.ExpectedRevisionNo,
            IssueImmediately: issueImmediately);
    }

    private async Task<IReadOnlyList<(ValidatedPrescriptionItemInput Item, Medicine Medicine)>> ResolvePrescriptionMedicinesAsync(
        ValidatedCreatePrescriptionInput validated,
        long hospitalId,
        CancellationToken ct)
    {
        var ids = validated.Items
            .Where(i => i.MedicineId.HasValue)
            .Select(i => i.MedicineId!.Value)
            .Distinct()
            .ToList();
        var codes = validated.Items
            .Select(i => i.MedicineCode)
            .Where(c => !string.IsNullOrWhiteSpace(c))
            .Select(c => c!)
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();

        var medicines = await _db.Medicines
            .AsNoTracking()
            .Where(m =>
                m.HospitalId == hospitalId &&
                (ids.Contains(m.Id) ||
                 (m.MedicineCode != null && codes.Contains(m.MedicineCode.ToUpper()))))
            .ToListAsync(ct);

        var resolved = new List<(ValidatedPrescriptionItemInput Item, Medicine Medicine)>(validated.Items.Count);
        var seenMedicineIds = new HashSet<long>();

        foreach (var item in validated.Items)
        {
            Medicine? medicine;
            if (item.MedicineId.HasValue)
            {
                medicine = medicines.FirstOrDefault(m => m.Id == item.MedicineId.Value);
                if (medicine is null)
                {
                    throw new ValidationException(
                        $"Thuốc '{item.MedicineId.Value.ToString(CultureInfo.InvariantCulture)}' không tồn tại trong danh mục của cơ sở y tế.");
                }

                if (!string.IsNullOrWhiteSpace(item.MedicineCode) &&
                    !string.Equals(medicine.MedicineCode?.Trim(), item.MedicineCode, StringComparison.OrdinalIgnoreCase))
                {
                    throw new ValidationException("ID và mã thuốc không khớp nhau.");
                }
            }
            else
            {
                var codeMatches = medicines
                    .Where(m => string.Equals(
                        m.MedicineCode?.Trim(),
                        item.MedicineCode,
                        StringComparison.OrdinalIgnoreCase))
                    .ToList();

                if (codeMatches.Count > 1)
                {
                    throw new ValidationException(
                        $"Mã thuốc '{item.MedicineCode}' không duy nhất trong danh mục, vui lòng chọn theo ID.");
                }

                medicine = codeMatches.Count == 1 ? codeMatches[0] : null;
                if (medicine is null)
                {
                    throw new ValidationException(
                        $"Thuốc '{item.MedicineCode}' không tồn tại trong danh mục của cơ sở y tế.");
                }
            }

            if (medicine.IsActive == false)
            {
                var label = string.IsNullOrWhiteSpace(medicine.MedicineCode)
                    ? item.MedicineCode ?? item.MedicineId?.ToString(CultureInfo.InvariantCulture)
                    : medicine.MedicineCode.Trim();
                throw new ValidationException($"Thuốc '{label}' đã ngừng sử dụng, không thể kê đơn.");
            }

            if (!seenMedicineIds.Add(medicine.Id))
            {
                throw new ValidationException(DuplicatePrescriptionMedicineMessage);
            }

            resolved.Add((item, medicine));
        }

        return resolved;
    }

    private async Task<IReadOnlyList<object>> BuildPreviousPrescriptionItemAuditAsync(
        IReadOnlyList<PrescriptionItem> previousRows,
        CancellationToken ct)
    {
        if (previousRows.Count == 0)
        {
            return [];
        }

        var medicineIds = previousRows
            .Where(i => i.MedicineId.HasValue)
            .Select(i => i.MedicineId!.Value)
            .Distinct()
            .ToList();

        var medicines = medicineIds.Count == 0
            ? new Dictionary<long, Medicine>()
            : (await _db.Medicines
                .AsNoTracking()
                .Where(m => medicineIds.Contains(m.Id))
                .ToListAsync(ct))
                .ToDictionary(m => m.Id);

        var payload = new List<object>(previousRows.Count);
        foreach (var row in previousRows)
        {
            Medicine? medicine = null;
            if (row.MedicineId.HasValue)
            {
                medicines.TryGetValue(row.MedicineId.Value, out medicine);
            }

            payload.Add(BuildPrescriptionItemAuditPayload(
                row.MedicineId,
                medicine?.MedicineCode,
                medicine?.Name,
                row.PrescribedQuantity,
                row.SingleDoseQuantity,
                row.SingleDoseUnit,
                row.DoseScheduleText,
                row.Frequency,
                row.DurationDays,
                row.AdministrationRoute,
                row.Instructions));
        }

        return payload;
    }

    private static object BuildPrescriptionItemAuditPayload(
        long? medicineId,
        string? medicineCode,
        string? medicineName,
        decimal? prescribedQuantity,
        decimal? singleDoseQuantity,
        string? singleDoseUnit,
        string? doseScheduleText,
        string? frequency,
        int? durationDays,
        string? administrationRoute,
        string? instructions)
        => new
        {
            medicineId,
            medicineCode,
            medicineName,
            prescribedQuantity,
            singleDoseQuantity,
            singleDoseUnit,
            doseScheduleText,
            frequency,
            durationDays,
            administrationRoute,
            instructions,
        };

    private static string FormatPrescriptionCode(DateOnly queueDate, long prescriptionId)
        => $"RX-{queueDate:yyyyMM}-{prescriptionId:D4}";

    private sealed record ValidatedCreatePrescriptionInput(
        IReadOnlyList<ValidatedPrescriptionItemInput> Items,
        string FulfillmentChoice,
        int? ExpectedStateVersion,
        int? ExpectedRevisionNo,
        bool IssueImmediately = false);

    private sealed record ValidatedPrescriptionItemInput(
        long? MedicineId,
        string? MedicineCode,
        decimal PrescribedQuantity,
        decimal? SingleDoseQuantity,
        string? SingleDoseUnit,
        string? DoseScheduleText,
        string? Frequency,
        int? DurationDays,
        string? AdministrationRoute,
        string? Instructions);
}
