using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using MedFlow.Application.Common.Persistence;
using MedFlow.Application.DTOs.Consultation;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Appointments;
using MedFlow.Application.Services.Diagnostic;
using MedFlow.Application.Services.Doctors;
using MedFlow.Application.Services.Payments;
using MedFlow.Application.Services.Pharmacy;
using MedFlow.Application.Services.Visits;
using MedFlow.Application.Services.Visits.Queueing;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Enums;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Consultation;

public sealed partial class ConsultationWorkspaceService : IConsultationWorkspaceService
{
    private const string DoctorRoleCode = RoleNames.Doctor;
    private const string PermissionMedicalRecordWrite = PermissionCodes.MedicalRecordWrite;
    private const string PermissionDiagnosticOrder = PermissionCodes.DiagnosticOrder;
    private const string PermissionPrescriptionIssue = PermissionCodes.PrescriptionIssue;

    public const string PatientNotCheckedInMessage =
        "[PATIENT_NOT_CHECKED_IN] Bệnh nhân chưa check-in tại quầy tiếp đón";

    public const string MissingVitalSignsForDiagnosticOrderMessage =
        "[VITAL_SIGNS_REQUIRED] Vui lòng ghi nhận số liệu sinh hiệu cho bệnh nhân trước khi chỉ định cận lâm sàng.";

    private static readonly string[] AllowedWorkspacePermissions =
    [
        PermissionCodes.MedicalRecordWrite,
        PermissionCodes.DiagnosticOrder,
        PermissionCodes.PrescriptionIssue,
        PermissionCodes.QueueManage,
        PermissionCodes.PatientProfileRead,
    ];

    private static readonly JsonSerializerOptions AuditJsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
    };

    private static readonly Regex Icd10CodeRegex = new(
        @"^[A-Z][0-9]{2}(\.[0-9A-Z]{1,4})?$",
        RegexOptions.Compiled | RegexOptions.CultureInvariant);

    private readonly IApplicationDbContext _db;
    private readonly TimeProvider _timeProvider;
    private readonly IRealtimeNotificationPublisher _realtimePublisher;
    private readonly IRealtimeAccessRevoker _accessRevoker;
    private readonly IVisitChargeSettlementReader _settlementReader;
    private readonly IMedicinePriceResolver _medicinePriceResolver;
    private readonly IDiagnosticQueueAutoEnrollmentService _diagnosticQueueAutoEnrollment;

    public ConsultationWorkspaceService(
        IApplicationDbContext db,
        TimeProvider timeProvider,
        IRealtimeNotificationPublisher? realtimePublisher = null,
        IRealtimeAccessRevoker? accessRevoker = null,
        IVisitChargeSettlementReader? settlementReader = null,
        IMedicinePriceResolver? medicinePriceResolver = null,
        IDiagnosticQueueAutoEnrollmentService? diagnosticQueueAutoEnrollment = null)
    {
        _db = db;
        _timeProvider = timeProvider;
        _realtimePublisher = realtimePublisher ?? MedFlow.Application.Services.Realtime.NullRealtimeNotificationPublisher.Instance;
        _accessRevoker = accessRevoker ?? MedFlow.Application.Services.Realtime.NullRealtimeAccessRevoker.Instance;
        _settlementReader = settlementReader ?? new VisitChargeSettlementReader(_db, _timeProvider);
        _medicinePriceResolver = medicinePriceResolver ?? new MedicinePriceResolver(_db, _timeProvider);
        _diagnosticQueueAutoEnrollment = diagnosticQueueAutoEnrollment
            ?? new DiagnosticQueueAutoEnrollmentService(_db, _timeProvider);
    }

    public async Task<ConsultationWorkspaceResponseDto> GetWorkspaceAsync(
        long actorUserId,
        string visitIdOrCode,
        CancellationToken ct = default)
    {
        if (actorUserId <= 0)
        {
            throw new UnauthorizedAccessException("Thông tin định danh người dùng không hợp lệ.");
        }

        var (numericId, code, isQueuePrefix) = ParseVisitOrQueueIdentifier(visitIdOrCode);
        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var nowLocal = AppointmentBookingRules.GetVietnamNow(_timeProvider);

        var doctorAccess = await EnsureDoctorAccessAsync(actorUserId, nowUtc, requiredPermission: null, ct);
        var context = await ResolveAndAuthorizeVisitContextAsync(
            doctorAccess,
            numericId,
            code,
            isQueuePrefix,
            visitIdOrCode,
            ct);

        var visitStatus = AppointmentBookingRules.NormalizeStatusKey(context.Visit.Status);
        if (visitStatus is "CANCELLED" or "NO_SHOW")
        {
            throw new ConflictException("Không thể xem không gian khám của lượt khám đã hủy hoặc vắng mặt.");
        }

        if (context.ActiveClinicalEntry is not null &&
            NormalizeQueueStatus(context.ActiveClinicalEntry.Status) == "CANCELLED")
        {
            throw new ConflictException("Lượt xếp hàng của ca khám này đã bị hủy.");
        }

        return await BuildWorkspaceResponseAsync(
            doctorAccess,
            context,
            actionOutcome: "VIEWED",
            nowUtc,
            nowLocal,
            ct);
    }

    public async Task<ConsultationWorkspaceResponseDto> OpenWorkspaceAsync(
        long actorUserId,
        string visitIdOrCode,
        OpenConsultationWorkspaceRequest? request = null,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        if (actorUserId <= 0)
        {
            throw new UnauthorizedAccessException("Thông tin định danh người dùng không hợp lệ.");
        }

        var (numericId, code, isQueuePrefix) = ParseVisitOrQueueIdentifier(visitIdOrCode);
        var trimmedNotes = ValidateOpenRequest(request);
        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var nowLocal = AppointmentBookingRules.GetVietnamNow(_timeProvider);

        var doctorAccess = await EnsureDoctorAccessAsync(actorUserId, nowUtc, PermissionMedicalRecordWrite, ct);

        await using var tx = await _db.BeginTransactionAsync(ct);

        var context = await ResolveAndAuthorizeVisitContextAsync(
            doctorAccess,
            numericId,
            code,
            isQueuePrefix,
            visitIdOrCode,
            ct,
            acquireWriteLocks: true);

        var visit = context.Visit;
        var activeEntry = context.ActiveClinicalEntry;
        var visitStatus = AppointmentBookingRules.NormalizeStatusKey(visit.Status);

        if (visitStatus is "CANCELLED" or "NO_SHOW")
        {
            throw new ConflictException("Không thể mở không gian khám cho lượt khám đã hủy hoặc vắng mặt.");
        }

        if (visitStatus is "COMPLETED" or "DONE")
        {
            throw new ConflictException("Lượt khám đã hoàn tất. Vui lòng sử dụng chế độ xem hồ sơ khám thay vì mở phiên khám mới.");
        }

        if (visitStatus is "AWAITING_DIAGNOSTIC" or "AWAITING_RESULTS")
        {
            throw new ConflictException(
                "Bệnh nhân đang chờ kết quả cận lâm sàng. Vui lòng gọi bệnh nhân vào khám lại sau khi có kết quả.");
        }

        if (activeEntry is not null && NormalizeQueueStatus(activeEntry.Status) == "COMPLETED")
        {
            throw new ConflictException("Lượt khám đã hoàn tất. Vui lòng sử dụng chế độ xem hồ sơ khám thay vì mở phiên khám mới.");
        }

        if (activeEntry is null || NormalizeQueueStatus(activeEntry.Status) == "CANCELLED")
        {
            throw new ConflictException("Lượt khám chưa có số thứ tự hàng đợi lâm sàng hợp lệ để bắt đầu khám.");
        }

        var examGate = await _settlementReader.CheckExaminationEligibilityAsync(visit.Id, ct);
        if (!examGate.IsUnlocked)
        {
            throw new ConflictException(
                examGate.Message
                ?? "Lượt khám chưa hoàn tất thanh toán phí khám lâm sàng trước khi bắt đầu khám.");
        }

        var currentStateVersion = activeEntry.StateVersion is > 0 ? activeEntry.StateVersion.Value : 1;
        if (request?.ExpectedStateVersion.HasValue == true &&
            request.ExpectedStateVersion.Value != currentStateVersion)
        {
            throw new ConflictException("Dữ liệu hàng đợi đã thay đổi bởi thao tác khác. Vui lòng tải lại hàng đợi.");
        }

        if (!visit.ExaminationRoomId.HasValue &&
            !activeEntry.ServicePointId.HasValue &&
            !activeEntry.CurrentServicePointId.HasValue)
        {
            throw new ConflictException("Lượt khám chưa được gán phòng khám lâm sàng, không thể bắt đầu khám.");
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

        var policySet = await QueueOrderingPolicyLoader.LoadAsync(_db, doctorAccess.Hospital.Id, nowUtc, ct);
        var servicePointIdForPolicy = activeEntry.CurrentServicePointId ?? activeEntry.ServicePointId ?? context.ServicePoint?.Id;
        var policy = policySet.ForServicePoint(servicePointIdForPolicy);

        var openDiagnosticCount = CountOpenDiagnosticEntries(context.AllVisitQueueEntries);
        var openMandatoryOrUnlinkedCount = await CountOpenMandatoryOrUnlinkedDiagnosticEntriesAsync(
            visit.Id,
            context.AllVisitQueueEntries,
            ct);
        var hasPendingMandatory = await HasPendingMandatoryDiagnosticOrdersAsync(visit.Id, ct);
        var resolvedQueueType = ClinicalQueueRules.ResolveQueueType(activeEntry.QueueType, visit.Status);
        var isClinicalReviewCoordination = string.Equals(
            activeEntry.CoordinationPurpose?.Trim(),
            QueueCoordinationPurposes.ClinicalReview,
            StringComparison.OrdinalIgnoreCase);

        if (resolvedQueueType == ClinicalQueueRules.QueueTypeReturnConsultation &&
            !isClinicalReviewCoordination &&
            policy.FinalResultRequired &&
            (openMandatoryOrUnlinkedCount > 0 || hasPendingMandatory))
        {
            throw new ConflictException("Chưa thể mở phiên khám lại vì kết quả cận lâm sàng bắt buộc chưa sẵn sàng.");
        }

        var presenceStatus = string.IsNullOrWhiteSpace(activeEntry.PresenceStatus)
            ? "PRESENT"
            : activeEntry.PresenceStatus.Trim().ToUpperInvariant();

        if (presenceStatus is "NOT_ARRIVED" or "LEFT")
        {
            throw new ConflictException("Không thể bắt đầu khám khi bệnh nhân chưa có mặt tại phòng khám.");
        }

        var currentQueueStatus = NormalizeQueueStatus(activeEntry.Status);
        string actionOutcome;

        if (currentQueueStatus == "IN_PROGRESS")
        {
            actionOutcome = "ALREADY_IN_PROGRESS";
            var mutated = false;

            if (!string.Equals(visit.Status, "IN_PROGRESS", StringComparison.OrdinalIgnoreCase))
            {
                visit.Status = "IN_PROGRESS";
                mutated = true;
            }

            var (_, createdRecord) = await EnsureDraftMedicalRecordAsync(
                visit,
                context.Appointment,
                doctorAccess.Doctor.Id,
                nowLocal,
                ct);

            if (mutated || createdRecord)
            {
                await SaveChangesWithConcurrencyGuardAsync(ct);
            }

            if (tx is not null)
            {
                await tx.CommitAsync(ct);
            }
        }
        else if (currentQueueStatus == "CALLED")
        {
            await EnsureNoOtherActiveInProgressEntryAsync(activeEntry, visit, ct);

            var previousQueueStatus = activeEntry.Status ?? "CALLED";
            var previousVisitStatus = visit.Status ?? "CALLED";

            activeEntry.Status = "IN_PROGRESS";
            activeEntry.ArrivedAt ??= visit.CheckedInAt ?? nowLocal;
            activeEntry.ReadyAt ??= nowLocal;
            activeEntry.CalledAt ??= nowLocal;
            activeEntry.StartedAt = nowLocal;
            activeEntry.PresenceStatus = "PRESENT";
            activeEntry.BlockedReason = null;
            activeEntry.StateVersion = currentStateVersion + 1;

            visit.Status = "IN_PROGRESS";
            visit.AssignedDoctorId ??= doctorAccess.Doctor.Id;
            visit.ExaminationRoomId ??= context.Room?.Id;

            var (medicalRecord, _) = await EnsureDraftMedicalRecordAsync(
                visit,
                context.Appointment,
                doctorAccess.Doctor.Id,
                nowLocal,
                ct);

            var changePayload = new
            {
                visitId = visit.Id,
                visitCode = visit.VisitCode,
                queueEntryId = activeEntry.Id,
                previousQueueStatus,
                targetQueueStatus = "IN_PROGRESS",
                previousVisitStatus,
                targetVisitStatus = "IN_PROGRESS",
                previousStateVersion = currentStateVersion,
                stateVersion = activeEntry.StateVersion,
                medicalRecordId = medicalRecord?.Id,
                ipAddress,
            };

            _db.AuditLogs.Add(new AuditLog
            {
                ActorUserId = actorUserId,
                HospitalId = doctorAccess.Hospital.Id,
                Action = "CONSULTATION_WORKSPACE_OPENED",
                EntityType = "VISIT",
                EntityId = !string.IsNullOrWhiteSpace(visit.VisitCode)
                    ? visit.VisitCode.Trim()
                    : visit.Id.ToString(CultureInfo.InvariantCulture),
                Reason = trimmedNotes ?? "Bác sĩ mở không gian khám lâm sàng",
                ChangeData = JsonSerializer.Serialize(changePayload, AuditJsonOptions),
                IpAddress = QueueEntryRequestParsing.ParseIpAddress(ipAddress),
                OccurredAt = nowUtc,
            });

            await SaveChangesWithConcurrencyGuardAsync(ct);

            if (tx is not null)
            {
                await tx.CommitAsync(ct);
            }

            await MedFlow.Application.Services.Realtime.RealtimePublishSafeExtensions.TryPublishQueueChangedSafeAsync(
                _realtimePublisher,
                new MedFlow.Application.DTOs.Realtime.QueueChangedNotification(
                    HospitalId: doctorAccess.Hospital.Id,
                    ServicePointId: activeEntry.CurrentServicePointId ?? activeEntry.ServicePointId,
                    RoomId: visit.ExaminationRoomId ?? context.Room?.Id,
                    AppointmentId: activeEntry.AppointmentId ?? visit.AppointmentId),
                ct);

            actionOutcome = "OPENED";
        }
        else
        {
            throw new ConflictException(
                $"Lượt khám hiện đang ở trạng thái {FormatVisitStatusLabel(NormalizeQueueStatus(currentQueueStatus))}. Vui lòng gọi bệnh nhân vào phòng trước khi mở phiên khám lâm sàng.");
        }

        return await BuildWorkspaceResponseAsync(
            doctorAccess,
            context,
            actionOutcome,
            nowUtc,
            nowLocal,
            ct);
    }

    public async Task<ConsultationWorkspaceResponseDto> RecordClinicalExaminationAsync(
        long actorUserId,
        string visitIdOrCode,
        RecordClinicalExaminationRequest request,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        if (actorUserId <= 0)
        {
            throw new UnauthorizedAccessException("Thông tin định danh người dùng không hợp lệ.");
        }

        var (numericId, code, isQueuePrefix) = ParseVisitOrQueueIdentifier(visitIdOrCode);
        var validated = ValidateRecordClinicalExaminationRequest(request);
        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var nowLocal = AppointmentBookingRules.GetVietnamNow(_timeProvider);

        var doctorAccess = await EnsureDoctorAccessAsync(actorUserId, nowUtc, PermissionMedicalRecordWrite, ct);

        await using var tx = await _db.BeginTransactionAsync(ct);

        var context = await ResolveAndAuthorizeVisitContextAsync(
            doctorAccess,
            numericId,
            code,
            isQueuePrefix,
            visitIdOrCode,
            ct,
            acquireWriteLocks: true);

        var visit = context.Visit;
        var activeEntry = context.ActiveClinicalEntry;
        var visitStatus = AppointmentBookingRules.NormalizeStatusKey(visit.Status);

        if (visitStatus is "CANCELLED" or "NO_SHOW")
        {
            throw new ConflictException("Không thể ghi nhận khám lâm sàng cho lượt khám đã hủy hoặc vắng mặt.");
        }

        if (visitStatus is "COMPLETED" or "DONE")
        {
            throw new ConflictException("Lượt khám đã hoàn tất, không thể chỉnh sửa khám lâm sàng trực tiếp.");
        }

        var currentQueueStatus = activeEntry is not null ? NormalizeQueueStatus(activeEntry.Status) : "WAITING";
        var openDiagnosticCount = CountOpenDiagnosticEntries(context.AllVisitQueueEntries);

        if (visitStatus is "AWAITING_DIAGNOSTIC" or "AWAITING_RESULTS" ||
            (currentQueueStatus != "IN_PROGRESS" && openDiagnosticCount > 0))
        {
            throw new ConflictException(
                "Bệnh nhân đang chờ kết quả cận lâm sàng. Vui lòng mở lại phiên khám trước khi cập nhật khám lâm sàng.");
        }

        if (activeEntry is not null && currentQueueStatus == "COMPLETED" && visitStatus != "RETURN_CONSULTATION")
        {
            throw new ConflictException("Lượt khám đã hoàn tất, không thể chỉnh sửa khám lâm sàng trực tiếp.");
        }

        if (activeEntry is null || currentQueueStatus == "CANCELLED")
        {
            throw new ConflictException("Lượt khám chưa có số thứ tự hàng đợi lâm sàng hợp lệ để ghi nhận khám.");
        }

        if (currentQueueStatus != "IN_PROGRESS" ||
            visitStatus is not ("IN_PROGRESS" or "IN_CONSULTATION" or "SERVING"))
        {
            var effectiveStatus = currentQueueStatus != "IN_PROGRESS" ? currentQueueStatus : visitStatus;
            throw new ConflictException(
                $"Lượt khám hiện đang ở trạng thái {FormatVisitStatusLabel(effectiveStatus)}. Vui lòng bắt đầu phiên khám lâm sàng trước khi ghi nhận thông tin khám.");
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
        if (request.ExpectedStateVersion.HasValue &&
            request.ExpectedStateVersion.Value != currentStateVersion)
        {
            throw new ConflictException(
                "Dữ liệu hàng đợi đã thay đổi bởi thao tác khác. Vui lòng tải lại hàng đợi.");
        }

        var medicalRecord = await _db.MedicalRecords
            .Where(m => m.VisitId == visit.Id)
            .OrderByDescending(m => m.Id)
            .FirstOrDefaultAsync(ct);

        if (medicalRecord is not null &&
            string.Equals(medicalRecord.Status?.Trim(), "FINALIZED", StringComparison.OrdinalIgnoreCase))
        {
            throw new ConflictException(
                "Hồ sơ bệnh án đã được khóa hoàn tất, không thể ghi nhận thêm phiên bản nháp.");
        }

        if (medicalRecord is null)
        {
            medicalRecord = new MedicalRecord
            {
                VisitId = visit.Id,
                CreatedByDoctorId = doctorAccess.Doctor.Id,
                Status = "DRAFT",
                FinalizedAt = null,
            };
            _db.MedicalRecords.Add(medicalRecord);
            await SaveChangesWithConcurrencyGuardAsync(ct);
        }

        var latestRevision = await _db.MedicalRecordRevisions
            .AsNoTracking()
            .Where(r => r.MedicalRecordId == medicalRecord.Id)
            .OrderByDescending(r => r.RevisionNo)
            .ThenByDescending(r => r.Id)
            .FirstOrDefaultAsync(ct);

        var currentRevisionNo = latestRevision?.RevisionNo ?? 0;
        if (request.ExpectedRevisionNo.HasValue &&
            request.ExpectedRevisionNo.Value != currentRevisionNo)
        {
            throw new ConflictException(
                "Hồ sơ khám lâm sàng đã có phiên bản mới hơn (revision_no mismatch). Vui lòng tải lại trước khi lưu.");
        }

        var previousVitals = ParseVitalSigns(latestRevision?.VitalSigns);
        var bpSystolic = validated.BpSystolicMmhg ?? previousVitals.BpSystolicMmhg;
        var bpDiastolic = validated.BpDiastolicMmhg ?? previousVitals.BpDiastolicMmhg;
        var pulseBpm = validated.PulseBpm ?? previousVitals.PulseBpm;
        var temperatureC = validated.TemperatureC ?? previousVitals.TemperatureC;
        var spo2Percent = validated.Spo2Percent ?? previousVitals.Spo2Percent;
        var heightCm = validated.HeightCm ?? previousVitals.HeightCm;
        var weightKg = validated.WeightKg ?? previousVitals.WeightKg;

        var vitalSignsJson = SerializeVitalSigns(
            bpSystolic,
            bpDiastolic,
            pulseBpm,
            temperatureC,
            spo2Percent,
            heightCm,
            weightKg);

        var presentingComplaint = validated.PresentingComplaint
            ?? latestRevision?.PresentingComplaint
            ?? visit.ReasonForVisit
            ?? context.Appointment?.ReasonForVisit;
        var symptomHistory = validated.SymptomHistory ?? latestRevision?.SymptomHistory;
        var relevantHistoryAllergies = validated.RelevantHistoryAllergies ?? latestRevision?.RelevantHistoryAllergies;
        var clinicalFindings = validated.ClinicalFindings ?? latestRevision?.ClinicalFindings;
        var clinicalConclusion = validated.ClinicalConclusion ?? latestRevision?.ClinicalConclusion;

        var nextRevisionNo = currentRevisionNo + 1;
        var newRevision = new MedicalRecordRevision
        {
            MedicalRecordId = medicalRecord.Id,
            RevisionNo = nextRevisionNo,
            PresentingComplaint = presentingComplaint,
            SymptomHistory = symptomHistory,
            RelevantHistoryAllergies = relevantHistoryAllergies,
            VitalSigns = vitalSignsJson,
            ClinicalFindings = clinicalFindings,
            ClinicalConclusion = clinicalConclusion,
            ClinicalProgressionNote = validated.ClinicalProgressionNote ?? latestRevision?.ClinicalProgressionNote,
            ClinicalInterpretation = latestRevision?.ClinicalInterpretation,
            TreatmentPlan = validated.TreatmentPlan ?? latestRevision?.TreatmentPlan,
            DischargeInstructions = latestRevision?.DischargeInstructions,
            FollowUpInstructions = latestRevision?.FollowUpInstructions,
            FollowUpDate = latestRevision?.FollowUpDate,
            WarningSigns = latestRevision?.WarningSigns,
            EditedByDoctorId = doctorAccess.Doctor.Id,
            RecordedAt = nowLocal,
            IsConfirmed = request.IsConfirmed ?? true,
            AmendmentReason = validated.AmendmentReason,
        };
        _db.MedicalRecordRevisions.Add(newRevision);

        if (!string.Equals(visit.Status, "IN_PROGRESS", StringComparison.OrdinalIgnoreCase))
        {
            visit.Status = "IN_PROGRESS";
        }

        if (!string.Equals(activeEntry.Status, "IN_PROGRESS", StringComparison.OrdinalIgnoreCase))
        {
            activeEntry.Status = "IN_PROGRESS";
        }

        var changePayload = new
        {
            visitId = visit.Id,
            visitCode = visit.VisitCode,
            queueEntryId = activeEntry.Id,
            medicalRecordId = medicalRecord.Id,
            previousRevisionNo = currentRevisionNo > 0 ? (int?)currentRevisionNo : null,
            revisionNo = nextRevisionNo,
            isConfirmed = newRevision.IsConfirmed,
            hasVitalSigns = vitalSignsJson is not null,
            stateVersion = currentStateVersion,
            ipAddress,
        };

        _db.AuditLogs.Add(new AuditLog
        {
            ActorUserId = actorUserId,
            HospitalId = doctorAccess.Hospital.Id,
            Action = "CLINICAL_EXAMINATION_RECORDED",
            EntityType = "MEDICAL_RECORD",
            EntityId = medicalRecord.Id.ToString(CultureInfo.InvariantCulture),
            Reason = validated.AmendmentReason ?? "Bác sĩ ghi nhận khám lâm sàng và sinh hiệu",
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
            actionOutcome: "CLINICAL_EXAMINATION_RECORDED",
            nowUtc,
            nowLocal,
            ct);
    }

    public async Task<DiagnosticOrderCatalogResponseDto> GetDiagnosticOrderCatalogAsync(
        long actorUserId,
        string visitIdOrCode,
        CancellationToken ct = default)
    {
        if (actorUserId <= 0)
        {
            throw new UnauthorizedAccessException("Thông tin định danh người dùng không hợp lệ.");
        }

        var (numericId, code, isQueuePrefix) = ParseVisitOrQueueIdentifier(visitIdOrCode);
        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var nowLocal = AppointmentBookingRules.GetVietnamNow(_timeProvider);

        var doctorAccess = await EnsureDoctorAccessAsync(actorUserId, nowUtc, requiredPermission: null, ct);
        var context = await ResolveAndAuthorizeVisitContextAsync(
            doctorAccess,
            numericId,
            code,
            isQueuePrefix,
            visitIdOrCode,
            ct);

        var visit = context.Visit;
        var activeEntry = context.ActiveClinicalEntry;
        var visitStatus = AppointmentBookingRules.NormalizeStatusKey(visit.Status);

        if (visitStatus is "CANCELLED" or "NO_SHOW")
        {
            throw new ConflictException(
                "Không thể xem danh mục chỉ định cận lâm sàng của lượt khám đã hủy hoặc vắng mặt.");
        }

        if (activeEntry is not null && NormalizeQueueStatus(activeEntry.Status) == "CANCELLED")
        {
            throw new ConflictException("Lượt xếp hàng của ca khám này đã bị hủy.");
        }

        var policySet = await QueueOrderingPolicyLoader.LoadAsync(_db, doctorAccess.Hospital.Id, nowUtc, ct);
        var servicePointIdForPolicy = activeEntry?.CurrentServicePointId
            ?? activeEntry?.ServicePointId
            ?? context.ServicePoint?.Id;
        var policy = policySet.ForServicePoint(servicePointIdForPolicy);

        var visitDiagnosticOrders = await TryLoadVisitDiagnosticOrdersAsync(visit.Id, ct);
        var resultsBundle = await LoadDiagnosticResultsBundleAsync(visitDiagnosticOrders, ct);
        var visitDiagnosesForCatalog = await TryLoadActiveVisitDiagnosesAsync(visit.Id, ct);
        var diagnosticSummary = BuildDiagnosticSummary(
            visit,
            context.AllVisitQueueEntries,
            visitDiagnosticOrders,
            policy.FinalResultRequired,
            nowLocal,
            DateOnly.FromDateTime(nowLocal),
            resultsBundle.FinalizedOrderIds,
            resultsBundle.UnfinalizedResultOrderIds,
            visitDiagnosesForCatalog);
        var workspaceState = ResolveWorkspaceState(visit, activeEntry, diagnosticSummary.OpenQueueEntries);
        var latestMedicalRecord = await TryLoadLatestMedicalRecordAsync(visit.Id, ct);
        var latestRevision = latestMedicalRecord is not null
            ? await TryLoadLatestMedicalRecordRevisionAsync(latestMedicalRecord.Id, ct)
            : null;
        var hasRecordedVitalSigns = HasRecordedVitalSigns(latestRevision);
        var isRecordFinalized = string.Equals(
            latestMedicalRecord?.Status?.Trim(),
            "FINALIZED",
            StringComparison.OrdinalIgnoreCase);

        var hasMedicalRecordWrite = doctorAccess.Permissions.Contains(PermissionMedicalRecordWrite);
        var hasDiagnosticOrder = doctorAccess.Permissions.Contains(PermissionDiagnosticOrder);
        var canEditClinical = workspaceState == "IN_PROGRESS" && !isRecordFinalized && hasMedicalRecordWrite;
        var clinicalDisabledReason = canEditClinical
            ? null
            : ResolveReadOnlyReason(canEditClinical, workspaceState, isRecordFinalized, hasMedicalRecordWrite);

        var (canCreateDiagnosticOrder, disabledReason) = ResolveDiagnosticOrderAvailability(
            workspaceState,
            isRecordFinalized,
            hasDiagnosticOrder,
            hasRecordedVitalSigns,
            clinicalDisabledReason);

        var referenceDate = activeEntry?.QueueDate
            ?? (visit.CheckedInAt.HasValue
                ? DateOnly.FromDateTime(visit.CheckedInAt.Value)
                : DateOnly.FromDateTime(nowLocal));

        var visitCode = !string.IsNullOrWhiteSpace(visit.VisitCode)
            ? visit.VisitCode.Trim()
            : $"VIS-{referenceDate:yyyyMM}-{visit.Id:D4}";

        var diagnosticServices = await _db.Services
            .AsNoTracking()
            .Where(s =>
                (s.HospitalId == doctorAccess.Hospital.Id || s.HospitalId == null) &&
                s.ServiceType != null &&
                s.ServiceType.ToUpper() == "DIAGNOSTIC" &&
                s.IsActive != false)
            .OrderBy(s => s.ServiceCode)
            .ThenBy(s => s.Id)
            .ToListAsync(ct);

        var departmentsById = await _db.Departments
            .AsNoTracking()
            .Where(d => d.HospitalId == doctorAccess.Hospital.Id || d.HospitalId == null)
            .ToDictionaryAsync(d => d.Id, ct);

        var specialtiesById = await _db.Specialties
            .AsNoTracking()
            .ToDictionaryAsync(s => s.Id, ct);

        var hospitalDiagPoints = await TryLoadHospitalDiagnosticServicePointsAsync(doctorAccess.Hospital.Id, ct);
        var roomsById = await _db.HospitalRooms
            .AsNoTracking()
            .Where(r => r.HospitalId == doctorAccess.Hospital.Id || r.HospitalId == null)
            .ToDictionaryAsync(r => r.Id, ct);

        MedicalRecordRevision? latestCatalogRevision = null;
        if (latestMedicalRecord is not null)
        {
            try
            {
                latestCatalogRevision = await _db.MedicalRecordRevisions
                    .AsNoTracking()
                    .Where(r => r.MedicalRecordId == latestMedicalRecord.Id)
                    .OrderByDescending(r => r.RevisionNo)
                    .ThenByDescending(r => r.Id)
                    .FirstOrDefaultAsync(ct);
            }
            catch (NotSupportedException)
            {
                latestCatalogRevision = null;
            }
        }

        var existingOrderDtos = await BuildDiagnosticOrderDtosAsync(
            visit,
            visitCode,
            referenceDate,
            context.AssignedDoctor,
            context.AllVisitQueueEntries,
            visitDiagnosticOrders,
            nowLocal,
            ct);

        var activeOrderServiceIds = visitDiagnosticOrders
            .Where(o =>
                o.ServiceId.HasValue &&
                IsDiagnosticOrderActive(
                    o,
                    context.AllVisitQueueEntries,
                    resultsBundle.FinalizedOrderIds,
                    resultsBundle.UnfinalizedResultOrderIds))
            .Select(o => o.ServiceId!.Value)
            .ToHashSet();

        var catalogItems = new List<DiagnosticServiceCatalogItemDto>(diagnosticServices.Count);
        foreach (var svc in diagnosticServices)
        {
            var dept = svc.DepartmentId.HasValue && departmentsById.TryGetValue(svc.DepartmentId.Value, out var d)
                ? d
                : null;
            if (dept is not null && dept.IsActive == false)
            {
                continue;
            }

            var spec = svc.SpecialtyId.HasValue && specialtiesById.TryGetValue(svc.SpecialtyId.Value, out var sp)
                ? sp
                : null;

            var unitPrice = await ResolveActiveServicePriceAsync(svc.Id, nowLocal, ct);
            var isAuthorized = await IsDoctorAuthorizedForServiceAsync(doctorAccess.Doctor.Id, svc.Id, ct);
            var diagSp = ResolveDiagnosticServicePointForCatalog(svc.Id, hospitalDiagPoints);
            var diagRoom = diagSp?.RoomId.HasValue == true && roomsById.TryGetValue(diagSp.RoomId.Value, out var rm)
                ? rm
                : null;

            var serviceOrders = existingOrderDtos
                .Where(o =>
                    o.ServiceId == svc.Id &&
                    !string.Equals(o.Status, "CANCELLED", StringComparison.OrdinalIgnoreCase))
                .ToList();
            var hasCompletedOrderInVisit = serviceOrders.Any(o =>
                o.IsResultFinalized ||
                string.Equals(o.Status, "COMPLETED", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(o.QueueStatus, "COMPLETED", StringComparison.OrdinalIgnoreCase));
            var latestServiceOrder = serviceOrders.FirstOrDefault();
            var latestOrderStatusInVisit = latestServiceOrder is null
                ? null
                : latestServiceOrder.IsResultFinalized
                    ? "FINALIZED"
                    : latestServiceOrder.Status;

            catalogItems.Add(new DiagnosticServiceCatalogItemDto(
                ServiceId: svc.Id,
                ServiceCode: svc.ServiceCode,
                Name: svc.Name,
                Description: svc.Description,
                Category: ResolveDiagnosticCategory(svc, specialtiesById),
                DepartmentId: dept?.Id ?? svc.DepartmentId,
                DepartmentCode: dept?.DepartmentCode,
                DepartmentName: dept?.Name ?? "Khoa Cận lâm sàng",
                SpecialtyId: spec?.Id ?? svc.SpecialtyId,
                SpecialtyCode: spec?.SpecialtyCode,
                SpecialtyName: spec?.Name ?? "Cận lâm sàng",
                UnitPrice: unitPrice,
                RequiresResultVerification: false,
                IsDoctorAuthorized: isAuthorized,
                ServicePointId: diagSp?.Id,
                ServicePointName: diagSp?.Name,
                RoomId: diagRoom?.Id ?? diagSp?.RoomId,
                RoomCode: diagRoom?.RoomCode,
                RoomName: diagRoom?.Name,
                HasActiveOrderInVisit: activeOrderServiceIds.Contains(svc.Id),
                HasCompletedOrderInVisit: hasCompletedOrderInVisit,
                PreviousOrderCountInVisit: serviceOrders.Count,
                LatestOrderCodeInVisit: latestServiceOrder?.OrderCode,
                LatestOrderStatusInVisit: latestOrderStatusInVisit));
        }

        var nonCancelledExistingOrders = existingOrderDtos
            .Where(o => !string.Equals(o.Status, "CANCELLED", StringComparison.OrdinalIgnoreCase))
            .ToList();
        var completedOrdersCount = nonCancelledExistingOrders.Count(o =>
            o.IsResultFinalized ||
            string.Equals(o.Status, "COMPLETED", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(o.QueueStatus, "COMPLETED", StringComparison.OrdinalIgnoreCase));
        var canCreateAdditionalDiagnosticOrder = canCreateDiagnosticOrder &&
            (nonCancelledExistingOrders.Count > 0 || HasRecordedClinicalProgress(latestCatalogRevision));

        return new DiagnosticOrderCatalogResponseDto(
            VisitId: visit.Id,
            VisitCode: visitCode,
            VisitStatus: NormalizeVisitDisplayStatus(visit.Status, activeEntry?.Status),
            WorkspaceState: workspaceState,
            CanCreateDiagnosticOrder: canCreateDiagnosticOrder,
            DisabledReason: disabledReason,
            GeneratedAtUtc: nowUtc,
            DiagnosticSummary: diagnosticSummary,
            Services: catalogItems,
            ExistingOrders: existingOrderDtos,
            CanCreateAdditionalDiagnosticOrder: canCreateAdditionalDiagnosticOrder,
            CompletedOrdersCount: completedOrdersCount);
    }

    public Task<ConsultationWorkspaceResponseDto> CreateDiagnosticOrderAsync(
        long actorUserId,
        string visitIdOrCode,
        CreateDiagnosticOrderRequest request,
        string? ipAddress = null,
        CancellationToken ct = default)
        => CreateDiagnosticOrderCoreAsync(
            actorUserId,
            visitIdOrCode,
            request,
            forceAdditionalInvocation: false,
            ipAddress,
            ct);

    public Task<ConsultationWorkspaceResponseDto> CreateAdditionalDiagnosticOrderAsync(
        long actorUserId,
        string visitIdOrCode,
        CreateAdditionalDiagnosticOrderRequest request,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        if (request is null)
        {
            throw new ValidationException("Dữ liệu chỉ định cận lâm sàng bổ sung không được để trống.");
        }

        var mappedRequest = new CreateDiagnosticOrderRequest(
            ServiceId: request.ServiceId,
            ServiceCode: request.ServiceCode,
            Instruction: request.Instruction,
            Priority: request.Priority,
            RequiredForConclusion: request.RequiredForConclusion,
            Items: request.Items,
            ExpectedStateVersion: request.ExpectedStateVersion,
            TransitionToAwaitingResults: request.TransitionToAwaitingResults,
            ClinicalNote: request.ClinicalNote,
            IsAdditionalOrder: true,
            FollowUpToOrderId: request.FollowUpToOrderId,
            FollowUpToOrderCode: request.FollowUpToOrderCode,
            AdditionalOrderReason: request.AdditionalOrderReason,
            ClinicalProgressionNote: request.ClinicalProgressionNote,
            ExpectedRevisionNo: request.ExpectedRevisionNo,
            PatientAccepted: request.PatientAccepted);

        return CreateDiagnosticOrderCoreAsync(
            actorUserId,
            visitIdOrCode,
            mappedRequest,
            forceAdditionalInvocation: true,
            ipAddress,
            ct);
    }

    private async Task<ConsultationWorkspaceResponseDto> CreateDiagnosticOrderCoreAsync(
        long actorUserId,
        string visitIdOrCode,
        CreateDiagnosticOrderRequest request,
        bool forceAdditionalInvocation,
        string? ipAddress,
        CancellationToken ct)
    {
        if (actorUserId <= 0)
        {
            throw new UnauthorizedAccessException("Thông tin định danh người dùng không hợp lệ.");
        }

        var (numericId, code, isQueuePrefix) = ParseVisitOrQueueIdentifier(visitIdOrCode);
        var validated = ValidateCreateDiagnosticOrderRequest(request, forceAdditionalInvocation);
        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var nowLocal = AppointmentBookingRules.GetVietnamNow(_timeProvider);

        var doctorAccess = await EnsureDoctorAccessAsync(actorUserId, nowUtc, PermissionDiagnosticOrder, ct);
        if (validated.ClinicalProgressionNote is not null &&
            !doctorAccess.Permissions.Contains(PermissionMedicalRecordWrite))
        {
            throw new ForbiddenException(
                "Bác sĩ không có quyền cập nhật diễn biến hồ sơ bệnh án.");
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
            lockHospitalDiagnosticPoints: true);

        var visit = context.Visit;
        var activeEntry = context.ActiveClinicalEntry;
        var visitStatus = AppointmentBookingRules.NormalizeStatusKey(visit.Status);

        if (visitStatus is "CANCELLED" or "NO_SHOW")
        {
            throw new ConflictException(
                "Không thể chỉ định cận lâm sàng cho lượt khám đã hủy hoặc vắng mặt.");
        }

        if (visitStatus is "COMPLETED" or "DONE")
        {
            throw new ConflictException(
                "Lượt khám đã hoàn tất, không thể tạo thêm chỉ định cận lâm sàng.");
        }

        var currentQueueStatus = activeEntry is not null ? NormalizeQueueStatus(activeEntry.Status) : "WAITING";
        var openDiagnosticCount = CountOpenDiagnosticEntries(context.AllVisitQueueEntries);

        if (visitStatus is "AWAITING_DIAGNOSTIC" or "AWAITING_RESULTS" ||
            (currentQueueStatus != "IN_PROGRESS" && openDiagnosticCount > 0))
        {
            throw new ConflictException(
                "Bệnh nhân đang chờ kết quả cận lâm sàng. Vui lòng mở lại phiên khám trước khi chỉ định bổ sung.");
        }

        if (activeEntry is not null && currentQueueStatus == "COMPLETED" && visitStatus != "RETURN_CONSULTATION")
        {
            throw new ConflictException(
                "Lượt khám đã hoàn tất, không thể tạo thêm chỉ định cận lâm sàng.");
        }

        if (activeEntry is null || currentQueueStatus == "CANCELLED")
        {
            throw new ConflictException(
                "Lượt khám chưa có số thứ tự hàng đợi lâm sàng hợp lệ để chỉ định cận lâm sàng.");
        }

        if (currentQueueStatus != "IN_PROGRESS" ||
            visitStatus is not ("IN_PROGRESS" or "IN_CONSULTATION" or "SERVING"))
        {
            var effectiveStatus = currentQueueStatus != "IN_PROGRESS" ? currentQueueStatus : visitStatus;
            throw new ConflictException(
                $"Lượt khám hiện đang ở trạng thái {FormatVisitStatusLabel(effectiveStatus)}. Vui lòng bắt đầu phiên khám lâm sàng trước khi chỉ định cận lâm sàng.");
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

        var latestMedicalRecord = await _db.MedicalRecords
            .Where(m => m.VisitId == visit.Id)
            .OrderByDescending(m => m.Id)
            .FirstOrDefaultAsync(ct);

        if (latestMedicalRecord is not null &&
            string.Equals(latestMedicalRecord.Status?.Trim(), "FINALIZED", StringComparison.OrdinalIgnoreCase))
        {
            throw new ConflictException(
                "Hồ sơ bệnh án đã được khóa hoàn tất, không thể tạo thêm chỉ định cận lâm sàng.");
        }

        if (latestMedicalRecord is null)
        {
            var (ensuredRecord, _) = await EnsureDraftMedicalRecordAsync(
                visit,
                context.Appointment,
                doctorAccess.Doctor.Id,
                nowLocal,
                ct);
            latestMedicalRecord = ensuredRecord;
        }

        MedicalRecordRevision? latestRevision = null;
        if (latestMedicalRecord is not null)
        {
            try
            {
                latestRevision = await _db.MedicalRecordRevisions
                    .Where(r => r.MedicalRecordId == latestMedicalRecord.Id)
                    .OrderByDescending(r => r.RevisionNo)
                    .ThenByDescending(r => r.Id)
                    .FirstOrDefaultAsync(ct);
            }
            catch (NotSupportedException)
            {
                latestRevision = null;
            }
        }

        var currentRevisionNo = latestRevision?.RevisionNo ?? 0;
        if (validated.ExpectedRevisionNo.HasValue &&
            validated.ExpectedRevisionNo.Value != currentRevisionNo)
        {
            throw new ConflictException(
                $"Phiên bản hồ sơ bệnh án đã thay đổi (hiện tại: {currentRevisionNo}, yêu cầu: {validated.ExpectedRevisionNo.Value}). Vui lòng tải lại không gian khám.");
        }

        var queueDate = activeEntry.QueueDate ?? DateOnly.FromDateTime(nowLocal);
        var visitCode = !string.IsNullOrWhiteSpace(visit.VisitCode)
            ? visit.VisitCode.Trim()
            : $"VIS-{queueDate:yyyyMM}-{visit.Id:D4}";

        var existingVisitOrders = await TryLoadVisitDiagnosticOrdersAsync(visit.Id, ct);
        var resultsBundle = await LoadDiagnosticResultsBundleAsync(existingVisitOrders, ct);
        var existingNonCancelledOrders = existingVisitOrders
            .Where(o => AppointmentBookingRules.NormalizeStatusKey(o.Status) != "CANCELLED")
            .OrderBy(o => o.OrderedAt ?? DateTime.MinValue)
            .ThenBy(o => o.Id)
            .ToList();

        if (validated.IsAdditionalOrder)
        {
            var hasPriorOrders = existingNonCancelledOrders.Count > 0;
            var hasClinicalProgress = HasRecordedClinicalProgress(latestRevision);
            var hasRequestJustification =
                !string.IsNullOrWhiteSpace(validated.AdditionalOrderReason) ||
                !string.IsNullOrWhiteSpace(validated.ClinicalProgressionNote) ||
                !string.IsNullOrWhiteSpace(validated.ClinicalNote) ||
                validated.Items.Any(i => !string.IsNullOrWhiteSpace(i.AdditionalOrderReason));

            if (!hasPriorOrders && !hasClinicalProgress && !hasRequestJustification)
            {
                throw new ConflictException(
                    "Chưa thể tạo chỉ định cận lâm sàng bổ sung khi lượt khám chưa có chỉ định cận lâm sàng trước đó hoặc chưa ghi nhận diễn biến khám lâm sàng.");
            }
        }

        var hospitalDiagPoints = await TryLoadHospitalDiagnosticServicePointsAsync(doctorAccess.Hospital.Id, ct);
        var specialtiesById = await _db.Specialties
            .AsNoTracking()
            .ToDictionaryAsync(s => s.Id, ct);
        var routingWaitCounts = await DiagnosticRoutingRules.LoadWaitingCountsAsync(
            _db,
            hospitalDiagPoints.Select(sp => sp.Id).ToList(),
            queueDate,
            ct);
        var routingRoomsById = await TryLoadHospitalRoomsAsync(doctorAccess.Hospital.Id, ct);
        var routingDepartmentsById = await TryLoadHospitalDepartmentsAsync(doctorAccess.Hospital.Id, ct);

        var seenServiceIds = new HashSet<long>();
        var resolvedItems = new List<ResolvedDiagnosticOrderCreationItem>(validated.Items.Count);

        foreach (var item in validated.Items)
        {
            DiagnosticOrder? followUpOrder = null;
            if (item.FollowUpToOrderId.HasValue || item.FollowUpToOrderCode is not null)
            {
                DiagnosticOrder? byId = null;
                DiagnosticOrder? byCode = null;

                if (item.FollowUpToOrderId.HasValue)
                {
                    byId = existingVisitOrders.FirstOrDefault(o => o.Id == item.FollowUpToOrderId.Value)
                        ?? throw new NotFoundException(
                            "DiagnosticOrder",
                            item.FollowUpToOrderId.Value.ToString(CultureInfo.InvariantCulture));
                }

                if (item.FollowUpToOrderCode is not null)
                {
                    byCode = existingVisitOrders.FirstOrDefault(o =>
                            string.Equals(
                                FormatOrderCode(o, queueDate),
                                item.FollowUpToOrderCode,
                                StringComparison.OrdinalIgnoreCase))
                        ?? throw new NotFoundException("DiagnosticOrder", item.FollowUpToOrderCode);
                }

                if (byId is not null && byCode is not null && byId.Id != byCode.Id)
                {
                    throw new ValidationException(
                        "Mã phiếu chỉ định gốc (FollowUpToOrderCode) không khớp với ID phiếu chỉ định gốc (FollowUpToOrderId).");
                }

                followUpOrder = byId ?? byCode;
                if (followUpOrder is not null &&
                    AppointmentBookingRules.NormalizeStatusKey(followUpOrder.Status) == "CANCELLED")
                {
                    var cancelledCode = FormatOrderCode(followUpOrder, queueDate);
                    throw new ConflictException(
                        $"Không thể tạo chỉ định bổ sung dựa trên phiếu chỉ định '{cancelledCode}' đã bị hủy.");
                }
            }

            Service? service = null;
            if (item.ServiceId.HasValue)
            {
                service = await _db.Services
                    .AsNoTracking()
                    .FirstOrDefaultAsync(s => s.Id == item.ServiceId.Value, ct);

                if (service is not null &&
                    item.ServiceCode is not null &&
                    !string.Equals(service.ServiceCode?.Trim(), item.ServiceCode, StringComparison.OrdinalIgnoreCase))
                {
                    throw new ValidationException(
                        $"Mã dịch vụ '{item.ServiceCode}' không khớp với ID dịch vụ '{item.ServiceId.Value}'.");
                }
            }
            else if (item.ServiceCode is not null)
            {
                var matchingServices = await _db.Services
                    .AsNoTracking()
                    .Where(s => s.ServiceCode != null && s.ServiceCode.ToUpper() == item.ServiceCode)
                    .OrderBy(s => s.HospitalId == doctorAccess.Hospital.Id ? 0 : s.HospitalId == null ? 1 : 2)
                    .ThenBy(s => s.Id)
                    .ToListAsync(ct);

                service = matchingServices.FirstOrDefault();
            }

            if (service is null)
            {
                throw new NotFoundException(
                    "Service",
                    item.ServiceId?.ToString(CultureInfo.InvariantCulture) ?? item.ServiceCode!);
            }

            if (service.HospitalId.HasValue && service.HospitalId.Value != doctorAccess.Hospital.Id)
            {
                throw new ForbiddenException(
                    "Không thể chỉ định dịch vụ cận lâm sàng thuộc cơ sở y tế khác.");
            }

            if (!seenServiceIds.Add(service.Id))
            {
                throw new ValidationException(
                    $"Dịch vụ cận lâm sàng '{service.Name}' bị trùng lặp trong cùng phiếu chỉ định.");
            }

            if (!string.Equals(service.ServiceType?.Trim(), "DIAGNOSTIC", StringComparison.OrdinalIgnoreCase))
            {
                throw new ValidationException(
                    $"Dịch vụ '{service.Name}' ({service.ServiceCode}) không phải là dịch vụ cận lâm sàng.");
            }

            if (service.IsActive == false)
            {
                throw new ConflictException(
                    $"Dịch vụ cận lâm sàng '{service.Name}' ({service.ServiceCode}) hiện đang ngừng hoạt động.");
            }

            if (service.DepartmentId.HasValue)
            {
                var department = await _db.Departments
                    .AsNoTracking()
                    .FirstOrDefaultAsync(d => d.Id == service.DepartmentId.Value, ct);

                if (department is not null && department.IsActive == false)
                {
                    throw new ConflictException(
                        $"Khoa thực hiện dịch vụ '{service.Name}' hiện đang ngừng hoạt động.");
                }
            }

            var isAuthorized = await IsDoctorAuthorizedForServiceAsync(doctorAccess.Doctor.Id, service.Id, ct);
            if (!isAuthorized)
            {
                throw new ForbiddenException(
                    $"Bác sĩ '{doctorAccess.Doctor.DoctorCode}' chưa được phân quyền chỉ định dịch vụ cận lâm sàng '{service.Name}' ({service.ServiceCode}).");
            }

            var hasOpenOrderForService = existingVisitOrders.Any(o =>
                o.ServiceId == service.Id &&
                IsDiagnosticOrderActive(
                    o,
                    context.AllVisitQueueEntries,
                    resultsBundle.FinalizedOrderIds,
                    resultsBundle.UnfinalizedResultOrderIds));

            if (hasOpenOrderForService)
            {
                throw new ConflictException(
                    $"Dịch vụ cận lâm sàng '{service.Name}' ({service.ServiceCode}) đã có phiếu chỉ định đang chờ xử lý trong lượt khám này.");
            }

            if (followUpOrder is null)
            {
                var completedSameServiceOrder = existingNonCancelledOrders
                    .Where(o =>
                        o.ServiceId == service.Id &&
                        !IsDiagnosticOrderActive(
                            o,
                            context.AllVisitQueueEntries,
                            resultsBundle.FinalizedOrderIds,
                            resultsBundle.UnfinalizedResultOrderIds))
                    .OrderByDescending(o => o.OrderedAt ?? DateTime.MinValue)
                    .ThenByDescending(o => o.Id)
                    .FirstOrDefault();

                if (completedSameServiceOrder is not null)
                {
                    followUpOrder = completedSameServiceOrder;
                }
                else if (validated.IsAdditionalOrder)
                {
                    followUpOrder = existingNonCancelledOrders
                        .Where(o =>
                            !IsDiagnosticOrderActive(
                                o,
                                context.AllVisitQueueEntries,
                                resultsBundle.FinalizedOrderIds,
                                resultsBundle.UnfinalizedResultOrderIds))
                        .OrderByDescending(o => o.OrderedAt ?? DateTime.MinValue)
                        .ThenByDescending(o => o.Id)
                        .FirstOrDefault();
                }
            }

            // #869: gán điểm ngay khi tạo chỉ định, chọn theo TẢI (số người đang chờ) sau khi
            // đã loại điểm không hoạt động / không tương thích chuyên môn. Hết điểm => order giữ ORDERED.
            var diagServicePoint = DiagnosticServicePointResolver.ResolveForAssignment(
                service,
                hospitalDiagPoints,
                routingRoomsById,
                routingDepartmentsById,
                doctorAccess.Hospital.Id,
                routingWaitCounts);

            HospitalRoom? diagRoom = null;
            if (diagServicePoint?.RoomId.HasValue == true &&
                routingRoomsById.TryGetValue(diagServicePoint.RoomId.Value, out var routedRoom))
            {
                diagRoom = routedRoom;
            }

            var unitPrice = await ResolveRequiredEffectiveServicePriceAsync(service, nowLocal, ct);
            var category = ResolveDiagnosticCategory(service, specialtiesById);

            resolvedItems.Add(new ResolvedDiagnosticOrderCreationItem(
                Item: item,
                Service: service,
                Category: category,
                UnitPrice: unitPrice,
                ServicePoint: diagServicePoint,
                Room: diagRoom,
                FollowUpOrder: followUpOrder));
        }

        var hasNewMandatoryItem = resolvedItems.Any(r => r.Item.RequiredForConclusion);

        if (!HasRecordedVitalSigns(latestRevision))
        {
            throw new ConflictException(MissingVitalSignsForDiagnosticOrderMessage);
        }

        // #869: đề xuất thứ tự CLS (nhịn đói -> nhóm chuyên môn -> tải điểm) + tôn trọng điều kiện phụ thuộc.
        var routingDependencies = await TryLoadDiagnosticDependenciesAsync(
            doctorAccess.Hospital.Id,
            resolvedItems.Select(r => r.Service.Id).ToList(),
            ct);
        var sequencedItems = DiagnosticRoutingRules.OrderForSequencing(
            resolvedItems,
            r => r.Service.Id,
            r => r.Service,
            r => r.ServicePoint is not null && routingWaitCounts.TryGetValue(r.ServicePoint.Id, out var waiting)
                ? waiting
                : int.MaxValue,
            routingDependencies);
        var orderedResolvedItems = sequencedItems.ToList();
        var hasUnroutedOrders = orderedResolvedItems.Any(r => r.ServicePoint is null);
        if (hasNewMandatoryItem)
        {
            await DemoteConfirmedDiagnosesForMandatoryOrderAsync(
                visit,
                actorUserId,
                doctorAccess.Hospital.Id,
                nowUtc,
                ipAddress,
                ct);
        }

        var finalRevisionNo = currentRevisionNo;
        if (latestMedicalRecord is not null && validated.ClinicalProgressionNote is not null)
        {
            var presentingComplaint = latestRevision?.PresentingComplaint
                ?? visit.ReasonForVisit
                ?? context.Appointment?.ReasonForVisit;
            var symptomHistory = latestRevision?.SymptomHistory;
            var relevantHistoryAllergies = latestRevision?.RelevantHistoryAllergies;
            var vitalSigns = latestRevision?.VitalSigns;
            var clinicalConclusion = latestRevision?.ClinicalConclusion;

            finalRevisionNo = currentRevisionNo + 1;
            var newRevision = new MedicalRecordRevision
            {
                MedicalRecordId = latestMedicalRecord.Id,
                RevisionNo = finalRevisionNo,
                PresentingComplaint = presentingComplaint,
                SymptomHistory = symptomHistory,
                RelevantHistoryAllergies = relevantHistoryAllergies,
                VitalSigns = vitalSigns,
                ClinicalFindings = latestRevision?.ClinicalFindings,
                ClinicalConclusion = clinicalConclusion,
                ClinicalProgressionNote = validated.ClinicalProgressionNote,
                ClinicalInterpretation = latestRevision?.ClinicalInterpretation,
                TreatmentPlan = latestRevision?.TreatmentPlan,
                DischargeInstructions = latestRevision?.DischargeInstructions,
                FollowUpInstructions = latestRevision?.FollowUpInstructions,
                FollowUpDate = latestRevision?.FollowUpDate,
                WarningSigns = latestRevision?.WarningSigns,
                EditedByDoctorId = doctorAccess.Doctor.Id,
                RecordedAt = nowLocal,
                IsConfirmed = hasNewMandatoryItem ? false : (latestRevision?.IsConfirmed == true),
                AmendmentReason = validated.AdditionalOrderReason
                    ?? validated.ClinicalNote
                    ?? "Bác sĩ ghi nhận diễn biến khám và chỉ định bổ sung cận lâm sàng",
            };

            _db.MedicalRecordRevisions.Add(newRevision);
        }
        else if (hasNewMandatoryItem && latestRevision?.IsConfirmed == true)
        {
            latestRevision.IsConfirmed = false;
        }

        var doctorTitle = string.IsNullOrWhiteSpace(doctorAccess.Doctor.ProfessionalTitle)
            ? "BS"
            : doctorAccess.Doctor.ProfessionalTitle.Trim();
        var doctorFullName = doctorAccess.Doctor.Staff?.FullName ?? doctorAccess.Doctor.DoctorCode;
        var formattedDoctorName = DoctorCatalogService.FormatDisplayName(doctorFullName, doctorTitle);

        var nextStateVersion = currentStateVersion + 1;
        var createdOrderDtos = new List<ConsultationDiagnosticOrderDto>(resolvedItems.Count);
        var existingNonCancelledCount = existingNonCancelledOrders.Count;
        var auditAction = validated.IsAdditionalOrder
            ? "ADDITIONAL_DIAGNOSTIC_ORDER_CREATED"
            : "DIAGNOSTIC_ORDER_CREATED";

        // Stage E2 (QE-03 / E-BR08): Doctor order creation NEVER pre-allocates DIAGNOSTIC QueueEntry rows.
        // Queue tickets are created strictly upon explicit post-settlement enrollment.
        for (var index = 0; index < orderedResolvedItems.Count; index++)
        {
            var resolved = orderedResolvedItems[index];
            var diagSpId = resolved.ServicePoint?.Id;

            var initialSelectionStatus = resolved.Item.RequiredForConclusion
                ? DiagnosticSelectionStatuses.Accepted
                : (resolved.Item.PatientAccepted == true
                    ? DiagnosticSelectionStatuses.Accepted
                    : DiagnosticSelectionStatuses.Undecided);

            var diagnosticOrder = new DiagnosticOrder
            {
                VisitId = visit.Id,
                OrderingDoctorId = doctorAccess.Doctor.Id,
                ServiceId = resolved.Service.Id,
                QueueEntryId = null,
                Instruction = resolved.Item.Instruction,
                RequiredForConclusion = resolved.Item.RequiredForConclusion,
                Priority = resolved.Item.Priority,
                Status = "ORDERED",
                SelectionStatus = initialSelectionStatus,
                ConfirmedByStaffId = null,
                ConfirmedAt = null,
                OrderedAt = nowLocal,
                AssignedServicePointId = diagSpId,
                SequenceNo = existingNonCancelledCount + index + 1,
            };

            _db.DiagnosticOrders.Add(diagnosticOrder);
            await SaveChangesWithConcurrencyGuardAsync(ct);

            diagnosticOrder.OrderCode = $"DIA-{queueDate:yyyyMM}-{diagnosticOrder.Id:D4}";

            if (diagSpId.HasValue)
            {
                try
                {
                    _db.DiagnosticOrderRoutingHistories.Add(new DiagnosticOrderRoutingHistory
                    {
                        DiagnosticOrderId = diagnosticOrder.Id,
                        VisitId = visit.Id,
                        HospitalId = doctorAccess.Hospital.Id,
                        FromServicePointId = null,
                        ToServicePointId = diagSpId.Value,
                        Source = DiagnosticOrderRoutingHistory.SourceAutoRouting,
                        Reason = "Hệ thống tự đề xuất điểm theo tải và thứ tự CLS khi bác sĩ tạo chỉ định.",
                        ChangedByUserId = actorUserId,
                        ChangedByRole = RoleNames.Doctor,
                        CreatedAt = nowLocal,
                    });
                }
                catch (NotSupportedException)
                {
                    // Minimal unit-test DbContext without DiagnosticOrderRoutingHistories.
                }
            }
            else
            {
                _db.AuditLogs.Add(new AuditLog
                {
                    ActorUserId = actorUserId,
                    HospitalId = doctorAccess.Hospital.Id,
                    Action = "DIAGNOSTIC_ROUTING_EXHAUSTED",
                    EntityType = "DIAGNOSTIC_ORDER",
                    EntityId = diagnosticOrder.Id.ToString(CultureInfo.InvariantCulture),
                    Reason = $"Không còn điểm phục vụ cận lâm sàng khả dụng cho dịch vụ '{resolved.Service.Name}'. Phiếu đang chờ nhân viên phân công.",
                    ChangeData = JsonSerializer.Serialize(new
                    {
                        visitId = visit.Id,
                        visitCode,
                        diagnosticOrderId = diagnosticOrder.Id,
                        serviceId = resolved.Service.Id,
                        serviceCode = resolved.Service.ServiceCode,
                        serviceName = resolved.Service.Name,
                        requiredForConclusion = diagnosticOrder.RequiredForConclusion == true,
                    }, AuditJsonOptions),
                    IpAddress = QueueEntryRequestParsing.ParseIpAddress(ipAddress),
                    OccurredAt = nowUtc,
                });
            }

            var diagnosticCharge = VisitCharge.CreateDiagnostic(
                visitId: visit.Id,
                diagnosticOrderId: diagnosticOrder.Id,
                serviceId: resolved.Service.Id,
                unitPrice: resolved.UnitPrice,
                createdAtLocal: nowLocal);
            _db.VisitCharges.Add(diagnosticCharge);
            await SaveChangesWithConcurrencyGuardAsync(ct);

            var orderSequenceNo = existingNonCancelledCount + index + 1;
            var isOrderAdditional = validated.IsAdditionalOrder ||
                existingNonCancelledCount > 0 ||
                resolved.FollowUpOrder is not null;
            var followUpOrderId = resolved.FollowUpOrder?.Id;
            var followUpOrderCode = resolved.FollowUpOrder is not null
                ? FormatOrderCode(resolved.FollowUpOrder, queueDate)
                : null;
            var effectiveAdditionalReason = resolved.Item.AdditionalOrderReason
                ?? validated.AdditionalOrderReason
                ?? (isOrderAdditional ? validated.ClinicalNote : null);

            var changePayload = new
            {
                visitId = visit.Id,
                visitCode,
                clinicalQueueEntryId = activeEntry.Id,
                diagnosticOrderId = diagnosticOrder.Id,
                orderCode = diagnosticOrder.OrderCode,
                serviceId = resolved.Service.Id,
                serviceCode = resolved.Service.ServiceCode,
                serviceName = resolved.Service.Name,
                category = resolved.Category,
                unitPrice = resolved.UnitPrice,
                priority = diagnosticOrder.Priority,
                status = diagnosticOrder.Status,
                requiredForConclusion = diagnosticOrder.RequiredForConclusion == true,
                instruction = diagnosticOrder.Instruction,
                diagnosticQueueEntryId = (long?)null,
                diagnosticServicePointId = diagSpId,
                diagnosticRoomCode = resolved.Room?.RoomCode,
                diagnosticQueueNumber = (int?)null,
                diagnosticTicketNo = (string?)null,
                isAdditionalOrder = isOrderAdditional,
                orderSequenceNo,
                followUpToOrderId = followUpOrderId,
                followUpToOrderCode = followUpOrderCode,
                additionalOrderReason = effectiveAdditionalReason,
                clinicalProgressionNote = validated.ClinicalProgressionNote,
                previousRevisionNo = currentRevisionNo > 0 ? (int?)currentRevisionNo : null,
                revisionNo = finalRevisionNo > 0 ? (int?)finalRevisionNo : null,
                transitionedToAwaitingResults = validated.TransitionToAwaitingResults,
                stateVersion = nextStateVersion,
                ipAddress,
            };

            var auditReason = effectiveAdditionalReason
                ?? validated.ClinicalNote
                ?? (isOrderAdditional
                    ? $"Bác sĩ chỉ định bổ sung cận lâm sàng: {resolved.Service.Name} ({resolved.Service.ServiceCode})"
                    : $"Bác sĩ chỉ định cận lâm sàng: {resolved.Service.Name} ({resolved.Service.ServiceCode})");

            _db.AuditLogs.Add(new AuditLog
            {
                ActorUserId = actorUserId,
                HospitalId = doctorAccess.Hospital.Id,
                Action = auditAction,
                EntityType = "DIAGNOSTIC_ORDER",
                EntityId = diagnosticOrder.Id.ToString(CultureInfo.InvariantCulture),
                Reason = auditReason,
                ChangeData = JsonSerializer.Serialize(changePayload, AuditJsonOptions),
                IpAddress = QueueEntryRequestParsing.ParseIpAddress(ipAddress),
                OccurredAt = nowUtc,
            });

            createdOrderDtos.Add(new ConsultationDiagnosticOrderDto(
                OrderId: diagnosticOrder.Id,
                OrderCode: diagnosticOrder.OrderCode,
                VisitId: visit.Id,
                VisitCode: visitCode,
                OrderingDoctorId: doctorAccess.Doctor.Id,
                OrderingDoctorCode: doctorAccess.Doctor.DoctorCode,
                OrderingDoctorName: formattedDoctorName,
                ServiceId: resolved.Service.Id,
                ServiceCode: resolved.Service.ServiceCode,
                ServiceName: resolved.Service.Name,
                Category: resolved.Category,
                UnitPrice: resolved.UnitPrice,
                RequiresResultVerification: false,
                QueueEntryId: null,
                FormattedQueueEntryId: null,
                TicketNo: null,
                QueueNumber: null,
                QueueStatus: null,
                ServicePointId: diagSpId,
                ServicePointName: resolved.ServicePoint?.Name,
                RoomId: resolved.Room?.Id ?? resolved.ServicePoint?.RoomId,
                RoomCode: resolved.Room?.RoomCode,
                RoomName: resolved.Room?.Name,
                Priority: diagnosticOrder.Priority ?? "NORMAL",
                Status: diagnosticOrder.Status ?? "ORDERED",
                RequiredForConclusion: diagnosticOrder.RequiredForConclusion ?? true,
                Instruction: diagnosticOrder.Instruction,
                OrderedAt: nowLocal,
                ConfirmedAt: null,
                IsResultFinalized: false,
                IsAdditionalOrder: isOrderAdditional,
                OrderSequenceNo: orderSequenceNo,
                FollowUpToOrderId: followUpOrderId,
                FollowUpToOrderCode: followUpOrderCode,
                AdditionalOrderReason: effectiveAdditionalReason,
                SelectionStatus: diagnosticOrder.SelectionStatus,
                VisitChargeId: diagnosticCharge.Id,
                ChargeStatus: diagnosticCharge.Status,
                PaymentStatus: resolved.UnitPrice == 0m ? "WAIVED" : "UNPAID"));
        }

        var hasNewMandatoryOrAcceptedActive = resolvedItems.Any(r => r.Item.RequiredForConclusion);
        var crossDayPolicyForOrder = await MedFlow.Application.Services.Policies.CrossDayVisitPolicyReader.LoadAsync(
            _db,
            doctorAccess.Hospital.Id,
            nowUtc,
            ct);
        var wasAlreadyReturnOverdue = MedFlow.Application.Services.Policies.CrossDayVisitPolicyReader.IsReturnConsultationOverdue(
            visit,
            crossDayPolicyForOrder.ReturnConsultationWindowDays,
            nowLocal);

        visit.OverdueReturnResultSnapshot = null;
        if ((hasNewMandatoryOrAcceptedActive || validated.TransitionToAwaitingResults) && !wasAlreadyReturnOverdue)
        {
            visit.ReadyForReturnAt = null;
        }

        activeEntry.StateVersion = nextStateVersion;
        if (validated.TransitionToAwaitingResults)
        {
            visit.Status = "AWAITING_RESULTS";
            activeEntry.Status = "COMPLETED";
            activeEntry.CompletedAt ??= nowLocal;
        }
        else
        {
            visit.Status = "IN_PROGRESS";
            activeEntry.Status = "IN_PROGRESS";
        }

        await SaveChangesWithConcurrencyGuardAsync(ct);

        if (tx is not null)
        {
            await tx.CommitAsync(ct);
        }

        // Chỉ định giá 0 / WAIVED không phát sinh payment; sau khi phiên khám đóng, cấp STT
        // cho mọi chỉ định đã settle (PAID hoặc WAIVED). Lỗi cấp STT không làm hỏng lệnh khám.
        try
        {
            await _diagnosticQueueAutoEnrollment.EnsureSettledOrdersEnqueuedAsync(visit.Id, ipAddress, ct);
        }
        catch
        {
        }

        await MedFlow.Application.Services.Realtime.RealtimePublishSafeExtensions.TryPublishQueueChangedSafeAsync(
            _realtimePublisher,
            new MedFlow.Application.DTOs.Realtime.QueueChangedNotification(
                HospitalId: doctorAccess.Hospital.Id,
                ServicePointId: activeEntry.CurrentServicePointId ?? activeEntry.ServicePointId,
                RoomId: visit.ExaminationRoomId ?? context.Room?.Id,
                AppointmentId: activeEntry.AppointmentId ?? visit.AppointmentId),
            ct);

        if (hasUnroutedOrders)
        {
            // #869: hết điểm -> cảnh báo nhân viên qua kênh hospital queue (SignalR) để phân công lại.
            await MedFlow.Application.Services.Realtime.RealtimePublishSafeExtensions.TryPublishQueueChangedSafeAsync(
                _realtimePublisher,
                new MedFlow.Application.DTOs.Realtime.QueueChangedNotification(
                    HospitalId: doctorAccess.Hospital.Id,
                    ServicePointId: null,
                    RoomId: null,
                    AppointmentId: visit.AppointmentId),
                ct);
        }

        return await BuildWorkspaceResponseAsync(
            doctorAccess,
            context,
            actionOutcome: auditAction,
            nowUtc,
            nowLocal,
            ct,
            createdOrderDtos);
    }

    public async Task<ConsultationWorkspaceResponseDto> CancelDiagnosticOrderAsync(
        long actorUserId,
        string visitIdOrCode,
        string orderIdOrCode,
        CancelConsultationDiagnosticOrderRequest? request = null,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        if (actorUserId <= 0)
        {
            throw new UnauthorizedAccessException("Thông tin định danh người dùng không hợp lệ.");
        }

        var (numericId, code, isQueuePrefix) = ParseVisitOrQueueIdentifier(visitIdOrCode);
        var (orderNumericId, orderCode) = QueueEntryRequestParsing.ParseIdentifier(orderIdOrCode);

        if (request?.ExpectedStateVersion is < 1)
        {
            throw new ValidationException("Phiên bản trạng thái (ExpectedStateVersion) phải lớn hơn hoặc bằng 1.");
        }

        var cancelReason = ValidateClinicalTextField(
            request?.Reason,
            "Lý do hủy phiếu chỉ định cận lâm sàng",
            500);

        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var nowLocal = AppointmentBookingRules.GetVietnamNow(_timeProvider);

        var doctorAccess = await EnsureDoctorAccessAsync(actorUserId, nowUtc, PermissionDiagnosticOrder, ct);

        await using var tx = await _db.BeginTransactionAsync(ct);

        var context = await ResolveAndAuthorizeVisitContextAsync(
            doctorAccess,
            numericId,
            code,
            isQueuePrefix,
            visitIdOrCode,
            ct,
            acquireWriteLocks: true);

        var visit = context.Visit;
        var activeEntry = context.ActiveClinicalEntry;
        var visitStatus = AppointmentBookingRules.NormalizeStatusKey(visit.Status);

        if (visitStatus is "CANCELLED" or "NO_SHOW")
        {
            throw new ConflictException(
                "Không thể hủy phiếu chỉ định cận lâm sàng của lượt khám đã hủy hoặc vắng mặt.");
        }

        if (visitStatus is "COMPLETED" or "DONE")
        {
            throw new ConflictException(
                "Lượt khám đã hoàn tất, không thể hủy phiếu chỉ định cận lâm sàng.");
        }

        if (request?.ExpectedStateVersion.HasValue == true && activeEntry is not null)
        {
            var currentStateVersion = activeEntry.StateVersion is > 0 ? activeEntry.StateVersion.Value : 1;
            if (request.ExpectedStateVersion.Value != currentStateVersion)
            {
                throw new ConflictException(
                    "Dữ liệu hàng đợi đã thay đổi bởi thao tác khác. Vui lòng tải lại hàng đợi.");
            }
        }

        var latestRecord = await TryLoadLatestMedicalRecordAsync(visit.Id, ct);
        if (latestRecord is not null &&
            string.Equals(latestRecord.Status?.Trim(), "FINALIZED", StringComparison.OrdinalIgnoreCase))
        {
            throw new ConflictException(
                "Hồ sơ bệnh án đã được khóa hoàn tất, không thể hủy phiếu chỉ định cận lâm sàng.");
        }

        var referenceDate = activeEntry?.QueueDate
            ?? (visit.CheckedInAt.HasValue
                ? DateOnly.FromDateTime(visit.CheckedInAt.Value)
                : DateOnly.FromDateTime(nowLocal));

        var visitOrders = await _db.DiagnosticOrders.AsNoTracking()
            .Where(o => o.VisitId == visit.Id)
            .ToListAsync(ct);

        DiagnosticOrder? targetOrder = null;
        if (orderNumericId.HasValue)
        {
            targetOrder = visitOrders.FirstOrDefault(o => o.Id == orderNumericId.Value);
        }
        else if (!string.IsNullOrEmpty(orderCode))
        {
            targetOrder = visitOrders.FirstOrDefault(o =>
                string.Equals(FormatOrderCode(o, referenceDate), orderCode, StringComparison.OrdinalIgnoreCase));
        }

        if (targetOrder is null)
        {
            throw new NotFoundException("DiagnosticOrder", orderIdOrCode.Trim());
        }

        var isVoluntarySkip = request?.VoluntarySkipByPatient == true ||
            (targetOrder.RequiredForConclusion == false &&
             request?.ReconciliationRequired != true &&
             request?.TechnicalAbort != true);

        var cancelOutcome = await DiagnosticOrderLifecycleHelper.CancelOrderStateAwareAsync(
            db: _db,
            actorUserId: actorUserId,
            hospitalId: doctorAccess.Hospital.Id,
            diagnosticOrderId: targetOrder.Id,
            reason: cancelReason,
            technicalAbort: request?.TechnicalAbort == true,
            cancelDisposition: request?.CancelDisposition,
            nowLocal: nowLocal,
            nowUtc: nowUtc,
            ipAddress: QueueEntryRequestParsing.ParseIpAddress(ipAddress),
            ct: ct,
            cancelledByDoctor: true,
            voluntarySkipAfterPaid: isVoluntarySkip,
            reconciliationRequired: request?.ReconciliationRequired == true);

        await SaveChangesWithConcurrencyGuardAsync(ct);

        if (tx is not null)
        {
            await tx.CommitAsync(ct);
        }

        if (cancelOutcome.DiagnosticQueueEntry?.ServicePointId is long diagSpId)
        {
            await MedFlow.Application.Services.Realtime.RealtimePublishSafeExtensions.TryPublishQueueChangedSafeAsync(
                _realtimePublisher,
                new MedFlow.Application.DTOs.Realtime.QueueChangedNotification(
                    HospitalId: doctorAccess.Hospital.Id,
                    ServicePointId: diagSpId),
                ct);
        }

        if (cancelOutcome.TransitionedToReturnConsultation)
        {
            var examSpId = cancelOutcome.ReturnConsultationQueueEntry?.CurrentServicePointId
                ?? cancelOutcome.ReturnConsultationQueueEntry?.ServicePointId
                ?? activeEntry?.CurrentServicePointId
                ?? activeEntry?.ServicePointId;

            await MedFlow.Application.Services.Realtime.RealtimePublishSafeExtensions.TryPublishQueueChangedSafeAsync(
                _realtimePublisher,
                new MedFlow.Application.DTOs.Realtime.QueueChangedNotification(
                    HospitalId: doctorAccess.Hospital.Id,
                    ServicePointId: examSpId,
                    RoomId: visit.ExaminationRoomId ?? context.Room?.Id,
                    AppointmentId: visit.AppointmentId),
                ct);
        }

        var refreshedContext = await ResolveAndAuthorizeVisitContextAsync(
            doctorAccess,
             visit.Id,
            null,
            isQueuePrefix: false,
            visitIdOrCode,
            ct);

        var outcomeCode = cancelOutcome.WasAlreadyPaid
            ? (string.Equals(cancelOutcome.DiagnosticCharge?.Status, VisitChargeStatuses.PaidNotPerformed, StringComparison.OrdinalIgnoreCase)
                ? "PAID_DIAGNOSTIC_ORDER_SKIPPED_BY_PATIENT"
                : "DIAGNOSTIC_ORDER_CANCELLED_REFUND_PENDING")
            : "DIAGNOSTIC_ORDER_CANCELLED";

        return await BuildWorkspaceResponseAsync(
            doctorAccess,
            refreshedContext,
            actionOutcome: outcomeCode,
            nowUtc,
            nowLocal,
            ct);
    }

    public async Task<ConsultationWorkspaceResponseDto> RevalidateDiagnosticOrderAsync(
        long actorUserId,
        string visitIdOrCode,
        string orderIdOrCode,
        RevalidateDiagnosticOrderRequest request,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        if (actorUserId <= 0)
        {
            throw new UnauthorizedAccessException("Thông tin định danh người dùng không hợp lệ.");
        }

        if (request is null)
        {
            throw new ValidationException("Dữ liệu gia hạn hiệu lực phiếu chỉ định cận lâm sàng không được để trống.");
        }

        var (numericId, code, isQueuePrefix) = ParseVisitOrQueueIdentifier(visitIdOrCode);
        var (orderNumericId, orderCode) = QueueEntryRequestParsing.ParseIdentifier(orderIdOrCode);
        if (!orderNumericId.HasValue && string.IsNullOrWhiteSpace(orderCode))
        {
            throw new ValidationException("Mã phiếu chỉ định cận lâm sàng không hợp lệ.");
        }

        if (request.ExpectedStateVersion is < 1)
        {
            throw new ValidationException("Phiên bản trạng thái (ExpectedStateVersion) phải lớn hơn hoặc bằng 1.");
        }

        if (request.ExtendDays is <= 0 or > 365)
        {
            throw new ValidationException("Số ngày gia hạn hiệu lực (ExtendDays) phải nằm trong khoảng từ 1 đến 365 ngày.");
        }

        var reason = ValidateClinicalTextField(
            request.Reason,
            "Lý do gia hạn hiệu lực chỉ định cận lâm sàng",
            500);
        if (string.IsNullOrWhiteSpace(reason) || reason.Length < 3)
        {
            throw new ValidationException("Vui lòng nhập lý do chuyên môn gia hạn hiệu lực chỉ định cận lâm sàng (tối thiểu 3 ký tự).");
        }

        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var nowLocal = AppointmentBookingRules.GetVietnamNow(_timeProvider);

        var doctorAccess = await EnsureDoctorAccessAsync(actorUserId, nowUtc, PermissionDiagnosticOrder, ct);

        await using var tx = await _db.BeginTransactionAsync(ct);

        var context = await ResolveAndAuthorizeVisitContextAsync(
            doctorAccess,
            numericId,
            code,
            isQueuePrefix,
            visitIdOrCode,
            ct,
            acquireWriteLocks: true);

        // Post-lock live user/role/permission & strict assigned-doctor verification (RV-03)
        doctorAccess = await EnsureDoctorAccessAsync(actorUserId, nowUtc, PermissionDiagnosticOrder, ct);
        if (!context.Visit.AssignedDoctorId.HasValue || context.Visit.AssignedDoctorId.Value != doctorAccess.Doctor.Id)
        {
            throw new ForbiddenException("Bác sĩ chỉ được phép gia hạn chỉ định cho lượt khám được phân công.");
        }

        var visit = context.Visit;
        var activeEntry = context.ActiveClinicalEntry;
        var visitStatus = AppointmentBookingRules.NormalizeStatusKey(visit.Status);

        if (visitStatus is "CANCELLED" or "NO_SHOW")
        {
            throw new ConflictException("Không thể gia hạn phiếu chỉ định cận lâm sàng của lượt khám đã hủy hoặc vắng mặt.");
        }

        if (visitStatus is "COMPLETED" or "DONE")
        {
            throw new ConflictException("Lượt khám đã hoàn tất, không thể gia hạn phiếu chỉ định cận lâm sàng.");
        }

        var activeQueueStatus = activeEntry is not null ? NormalizeQueueStatus(activeEntry.Status) : string.Empty;
        if (activeEntry is null ||
            activeEntry.CompletedAt.HasValue ||
            !activeEntry.StartedAt.HasValue ||
            activeQueueStatus != "IN_PROGRESS")
        {
            throw new ConflictException(
                "[CLINICAL_SESSION_NOT_IN_PROGRESS] Chỉ có thể gia hạn hiệu lực chỉ định cận lâm sàng khi phiên khám lâm sàng đang diễn ra. Vui lòng gọi bệnh nhân và mở phiên khám trước.");
        }

        var currentStateVersion = activeEntry.StateVersion is > 0 ? activeEntry.StateVersion.Value : 1;
        if (request.ExpectedStateVersion.HasValue && request.ExpectedStateVersion.Value != currentStateVersion)
        {
            throw new ConflictException(
                "Dữ liệu hàng đợi đã thay đổi bởi thao tác khác. Vui lòng tải lại hàng đợi.");
        }

        var latestRecord = await TryLoadLatestMedicalRecordAsync(visit.Id, ct);
        if (latestRecord is not null &&
            string.Equals(latestRecord.Status?.Trim(), "FINALIZED", StringComparison.OrdinalIgnoreCase))
        {
            throw new ConflictException(
                "Hồ sơ bệnh án đã được khóa hoàn tất, không thể gia hạn phiếu chỉ định cận lâm sàng.");
        }

        var referenceDate = activeEntry.QueueDate
            ?? (visit.CheckedInAt.HasValue
                ? DateOnly.FromDateTime(visit.CheckedInAt.Value)
                : DateOnly.FromDateTime(nowLocal));

        var visitOrders = await _db.DiagnosticOrders
            .Where(o => o.VisitId == visit.Id)
            .OrderBy(o => o.Id)
            .ToListAsync(ct);

        DiagnosticOrder? targetOrder = null;
        if (orderNumericId.HasValue)
        {
            targetOrder = visitOrders.FirstOrDefault(o => o.Id == orderNumericId.Value);
        }
        else if (!string.IsNullOrEmpty(orderCode))
        {
            targetOrder = visitOrders.FirstOrDefault(o =>
                (o.OrderCode != null && string.Equals(o.OrderCode.Trim(), orderCode, StringComparison.OrdinalIgnoreCase)) ||
                string.Equals(FormatOrderCode(o, referenceDate), orderCode, StringComparison.OrdinalIgnoreCase));
        }

        if (targetOrder is null)
        {
            throw new NotFoundException("DiagnosticOrder", orderIdOrCode.Trim());
        }

        var targetOrderStatus = AppointmentBookingRules.NormalizeStatusKey(targetOrder.Status);
        if (targetOrderStatus is not ("ORDERED" or "CONFIRMED"))
        {
            throw new ConflictException(
                $"Phiếu chỉ định cận lâm sàng '{FormatOrderCode(targetOrder, referenceDate)}' đang ở trạng thái '{DiagnosticOrderRoutingService.OrderStatusLabel(targetOrderStatus)}', chỉ được phép gia hạn hiệu lực cho chỉ định ở trạng thái Chờ xác nhận hoặc Đã xác nhận.");
        }

        var normalizedSelectionStatus = AppointmentBookingRules.NormalizeStatusKey(targetOrder.SelectionStatus);
        if (normalizedSelectionStatus is "DECLINED" or "SKIPPED_AFTER_PAID")
        {
            throw new ConflictException(
                $"Phiếu chỉ định cận lâm sàng '{FormatOrderCode(targetOrder, referenceDate)}' đã bị từ chối hoặc bỏ qua, không thể gia hạn hiệu lực.");
        }

        var crossDayPolicy = await MedFlow.Application.Services.Policies.CrossDayVisitPolicyReader.LoadAsync(
            _db,
            doctorAccess.Hospital.Id,
            nowUtc,
            ct);

        var maxExtendDays = request.ExtendDays ?? 365;
        DateTime newValidityExtendedUntil;
        if (request.ValidityExtendedUntil.HasValue)
        {
            newValidityExtendedUntil = DateTime.SpecifyKind(request.ValidityExtendedUntil.Value, DateTimeKind.Unspecified);
            if (newValidityExtendedUntil <= nowLocal)
            {
                throw new ValidationException("Thời điểm gia hạn hiệu lực phải lớn hơn thời điểm hiện tại.");
            }

            if (newValidityExtendedUntil > nowLocal.AddDays(maxExtendDays))
            {
                throw new ValidationException(
                    $"Thời điểm gia hạn hiệu lực vượt quá giới hạn tối đa cho phép ({maxExtendDays} ngày).");
            }
        }
        else
        {
            var extendDays = request.ExtendDays ?? crossDayPolicy.DiagnosticOrderValidityDays;
            newValidityExtendedUntil = nowLocal.AddDays(extendDays);
        }

        var previousValidityExtendedUntil = targetOrder.ValidityExtendedUntil;
        var previousSelectionStatus = targetOrder.SelectionStatus;

        targetOrder.ValidityExtendedUntil = newValidityExtendedUntil;
        targetOrder.RevalidatedByDoctorId = doctorAccess.Doctor.Id;
        targetOrder.RevalidatedAt = nowLocal;
        targetOrder.RevalidationNote = reason;
        targetOrder.DeferredUntilDate = null;

        // E1-02 / RV-T14: Revalidation ONLY extends execution validity on the target order.
        // It NEVER auto-flips REVIEW_REQUIRED to ACCEPTED and NEVER closes the active clinical session
        // (even if TransitionToAwaitingResults was passed); closing CLINICAL_REVIEW requires CompleteClinicalReviewAsync.
        visit.OverdueReturnResultSnapshot = null;

        var resolvedOrderCode = FormatOrderCode(targetOrder, referenceDate);
        _db.AuditLogs.Add(new AuditLog
        {
            ActorUserId = actorUserId,
            HospitalId = doctorAccess.Hospital.Id,
            Action = "DIAGNOSTIC_ORDER_REVALIDATED",
            EntityType = "DIAGNOSTIC_ORDER",
            EntityId = targetOrder.Id.ToString(CultureInfo.InvariantCulture),
            Reason = reason,
            ChangeData = JsonSerializer.Serialize(new
            {
                visitId = visit.Id,
                visitCode = visit.VisitCode,
                diagnosticOrderId = targetOrder.Id,
                orderCode = resolvedOrderCode,
                doctorId = doctorAccess.Doctor.Id,
                previousValidityExtendedUntil,
                newValidityExtendedUntil,
                previousSelectionStatus,
                selectionStatus = targetOrder.SelectionStatus,
                releasedToAwaitingResults = false,
                reason,
            }, AuditJsonOptions),
            IpAddress = QueueEntryRequestParsing.ParseIpAddress(ipAddress),
            OccurredAt = nowUtc,
        });

        await SaveChangesWithConcurrencyGuardAsync(ct);

        if (tx is not null)
        {
            await tx.CommitAsync(ct);
        }

        var refreshedAfterReval = await ResolveAndAuthorizeVisitContextAsync(
            doctorAccess,
            visit.Id,
            null,
            isQueuePrefix: false,
            visitIdOrCode,
            ct);

        return await BuildWorkspaceResponseAsync(
            doctorAccess,
            refreshedAfterReval,
            actionOutcome: "DIAGNOSTIC_ORDER_REVALIDATED",
            nowUtc,
            nowLocal,
            ct);
    }

    public async Task<ConsultationWorkspaceResponseDto> CompleteClinicalReviewAsync(
        long actorUserId,
        string visitIdOrCode,
        CompleteClinicalReviewRequest request,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        if (actorUserId <= 0)
        {
            throw new UnauthorizedAccessException("Thông tin định danh người dùng không hợp lệ.");
        }

        if (request is null || !request.ExpectedStateVersion.HasValue || request.ExpectedStateVersion.Value < 1)
        {
            throw new ValidationException(
                "Phiên bản trạng thái hàng đợi (ExpectedStateVersion >= 1) là bắt buộc khi kết thúc phiên đánh giá lại chỉ định cận lâm sàng.");
        }

        var clinicalNote = ValidateClinicalTextField(
            request.ClinicalNote,
            "Ghi chú kết thúc phiên đánh giá chỉ định cận lâm sàng",
            500);

        var (numericId, code, isQueuePrefix) = ParseVisitOrQueueIdentifier(visitIdOrCode);
        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var nowLocal = AppointmentBookingRules.GetVietnamNow(_timeProvider);

        var doctorAccess = await EnsureDoctorAccessAsync(actorUserId, nowUtc, PermissionMedicalRecordWrite, ct);

        await using var tx = await _db.BeginTransactionAsync(ct);

        var context = await ResolveAndAuthorizeVisitContextAsync(
            doctorAccess,
            numericId,
            code,
            isQueuePrefix,
            visitIdOrCode,
            ct,
            acquireWriteLocks: true);

        // Post-lock live user/role/permission & strict assigned-doctor verification (RV-03)
        doctorAccess = await EnsureDoctorAccessAsync(actorUserId, nowUtc, PermissionMedicalRecordWrite, ct);
        if (!context.Visit.AssignedDoctorId.HasValue || context.Visit.AssignedDoctorId.Value != doctorAccess.Doctor.Id)
        {
            throw new ForbiddenException("Bác sĩ chỉ được phép kết thúc phiên đánh giá cho lượt khám được phân công.");
        }

        var visit = context.Visit;
        var activeEntry = context.ActiveClinicalEntry;
        var visitStatus = AppointmentBookingRules.NormalizeStatusKey(visit.Status);

        if (visitStatus is "CANCELLED" or "NO_SHOW")
        {
            throw new ConflictException("Không thể kết thúc phiên đánh giá cho lượt khám đã hủy hoặc vắng mặt.");
        }

        if (visitStatus is "COMPLETED" or "DONE")
        {
            throw new ConflictException("Lượt khám đã hoàn tất.");
        }

        var latestRecord = await TryLoadLatestMedicalRecordAsync(visit.Id, ct);
        if (latestRecord is not null &&
            string.Equals(latestRecord.Status?.Trim(), "FINALIZED", StringComparison.OrdinalIgnoreCase))
        {
            throw new ConflictException("Hồ sơ bệnh án đã được khóa hoàn tất.");
        }

        var activeQueueStatus = activeEntry is not null ? NormalizeQueueStatus(activeEntry.Status) : string.Empty;
        if (activeEntry is null ||
            activeEntry.CompletedAt.HasValue ||
            !activeEntry.StartedAt.HasValue ||
            activeQueueStatus != "IN_PROGRESS")
        {
            throw new ConflictException(
                "[CLINICAL_REVIEW_NOT_IN_PROGRESS] Phiên đánh giá lại chỉ định cận lâm sàng chưa mở hoặc không ở trạng thái đang thực hiện.");
        }

        if (!string.Equals(
                activeEntry.CoordinationPurpose?.Trim(),
                QueueCoordinationPurposes.ClinicalReview,
                StringComparison.OrdinalIgnoreCase))
        {
            throw new ConflictException(
                "[INVALID_SESSION_PURPOSE_FOR_REVIEW_COMPLETION] Thao tác này chỉ áp dụng cho phiên khám đánh giá lại chỉ định quá hạn. Với phiên khám ban đầu hoặc khám kết luận, vui lòng hoàn tất lượt khám hoặc chuyển chờ kết quả cận lâm sàng.");
        }

        var currentStateVersion = activeEntry.StateVersion is > 0 ? activeEntry.StateVersion.Value : 1;
        if (request.ExpectedStateVersion.Value != currentStateVersion)
        {
            throw new ConflictException(
                "[STATE_VERSION_MISMATCH] Dữ liệu hàng đợi đã thay đổi bởi thao tác khác. Vui lòng tải lại không gian khám.");
        }

        var crossDayPolicy = await MedFlow.Application.Services.Policies.CrossDayVisitPolicyReader.LoadAsync(
            _db,
            doctorAccess.Hospital.Id,
            nowUtc,
            ct);

        var visitOrders = await _db.DiagnosticOrders
            .AsNoTracking()
            .Where(o => o.VisitId == visit.Id)
            .OrderBy(o => o.Id)
            .ToListAsync(ct);

        var hasUnresolvedReviewItems = visitOrders.Any(o =>
            AppointmentBookingRules.NormalizeStatusKey(o.Status) != "CANCELLED" &&
            (MedFlow.Application.Services.Policies.CrossDayVisitPolicyReader.IsOrderExpiredForExecution(
                 o,
                 crossDayPolicy.DiagnosticOrderValidityDays,
                 nowLocal) ||
             string.Equals(o.SelectionStatus?.Trim(), DiagnosticSelectionStatuses.ReviewRequired, StringComparison.OrdinalIgnoreCase)));

        if (hasUnresolvedReviewItems)
        {
            throw new ConflictException(
                "[UNRESOLVED_CLINICAL_REVIEW_ITEMS] Vẫn còn chỉ định cận lâm sàng quá hạn hiệu lực hoặc đang chờ bác sĩ xem xét lại. Vui lòng gia hạn, chỉ định thay thế hoặc hủy lâm sàng trước khi kết thúc phiên đánh giá.");
        }

        var nextStateVersion = currentStateVersion + 1;
        activeEntry.Status = "COMPLETED";
        activeEntry.CompletedAt = nowLocal;
        activeEntry.StateVersion = nextStateVersion;

        var isReadyForReturn = await MedFlow.Application.Services.Diagnostic.DiagnosticOrderLifecycleHelper
            .EvaluateVisitReturnReadinessAsync(_db, visit.Id, ct: ct);
        var wasAlreadyReturnOverdue = MedFlow.Application.Services.Policies.CrossDayVisitPolicyReader.IsReturnConsultationOverdue(
            visit,
            crossDayPolicy.ReturnConsultationWindowDays,
            nowLocal);

        visit.OverdueReturnResultSnapshot = null;
        if (isReadyForReturn)
        {
            visit.Status = "RETURN_CONSULTATION";
            visit.ReadyForReturnAt ??= nowLocal;
        }
        else
        {
            visit.Status = "AWAITING_RESULTS";
            if (!wasAlreadyReturnOverdue)
            {
                visit.ReadyForReturnAt = null;
            }
        }

        _db.AuditLogs.Add(new AuditLog
        {
            ActorUserId = actorUserId,
            HospitalId = doctorAccess.Hospital.Id,
            Action = "CLINICAL_REVIEW_COMPLETED",
            EntityType = "VISIT",
            EntityId = visit.Id.ToString(CultureInfo.InvariantCulture),
            Reason = clinicalNote ?? "Bác sĩ kết thúc phiên đánh giá lại chỉ định cận lâm sàng",
            ChangeData = JsonSerializer.Serialize(new
            {
                visitId = visit.Id,
                visitCode = visit.VisitCode,
                queueEntryId = activeEntry.Id,
                doctorId = doctorAccess.Doctor.Id,
                previousStateVersion = currentStateVersion,
                newStateVersion = nextStateVersion,
                resultingVisitStatus = visit.Status,
                isReadyForReturn,
                clinicalNote,
            }, AuditJsonOptions),
            IpAddress = QueueEntryRequestParsing.ParseIpAddress(ipAddress),
            OccurredAt = nowUtc,
        });

        await SaveChangesWithConcurrencyGuardAsync(ct);

        if (tx is not null)
        {
            await tx.CommitAsync(ct);
        }

        await MedFlow.Application.Services.Realtime.RealtimePublishSafeExtensions.TryPublishQueueChangedSafeAsync(
            _realtimePublisher,
            new MedFlow.Application.DTOs.Realtime.QueueChangedNotification(
                HospitalId: doctorAccess.Hospital.Id,
                ServicePointId: activeEntry.CurrentServicePointId ?? activeEntry.ServicePointId,
                RoomId: visit.ExaminationRoomId ?? context.Room?.Id,
                AppointmentId: visit.AppointmentId),
            ct);

        var refreshedAfterReviewComplete = await ResolveAndAuthorizeVisitContextAsync(
            doctorAccess,
            visit.Id,
            null,
            isQueuePrefix: false,
            visitIdOrCode,
            ct);

        return await BuildWorkspaceResponseAsync(
            doctorAccess,
            refreshedAfterReviewComplete,
            actionOutcome: "CLINICAL_REVIEW_COMPLETED",
            nowUtc,
            nowLocal,
            ct);
    }

    public async Task<ConsultationWorkspaceResponseDto> HandoffToDiagnosticAsync(
        long actorUserId,
        string visitIdOrCode,
        HandoffToDiagnosticRequest? request = null,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        if (actorUserId <= 0)
        {
            throw new UnauthorizedAccessException("Thông tin định danh người dùng không hợp lệ.");
        }

        if (request?.ExpectedStateVersion is < 1)
        {
            throw new ValidationException("Phiên bản trạng thái hàng đợi (ExpectedStateVersion) phải lớn hơn hoặc bằng 1.");
        }

        var clinicalNote = ValidateClinicalTextField(
            request?.ClinicalNote,
            "Ghi chú bàn giao cận lâm sàng",
            500);

        var (numericId, code, isQueuePrefix) = ParseVisitOrQueueIdentifier(visitIdOrCode);
        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var nowLocal = AppointmentBookingRules.GetVietnamNow(_timeProvider);

        var doctorAccess = await EnsureDoctorAccessAsync(actorUserId, nowUtc, PermissionMedicalRecordWrite, ct);

        await using var tx = await _db.BeginTransactionAsync(ct);

        var context = await ResolveAndAuthorizeVisitContextAsync(
            doctorAccess,
            numericId,
            code,
            isQueuePrefix,
            visitIdOrCode,
            ct,
            acquireWriteLocks: true);

        doctorAccess = await EnsureDoctorAccessAsync(actorUserId, nowUtc, PermissionMedicalRecordWrite, ct);
        if (!context.Visit.AssignedDoctorId.HasValue || context.Visit.AssignedDoctorId.Value != doctorAccess.Doctor.Id)
        {
            throw new ForbiddenException("Bác sĩ chỉ được phép bàn giao cận lâm sàng cho lượt khám được phân công.");
        }

        var visit = context.Visit;
        var activeEntry = context.ActiveClinicalEntry;
        var visitStatus = AppointmentBookingRules.NormalizeStatusKey(visit.Status);

        if (visitStatus is "CANCELLED" or "NO_SHOW")
        {
            throw new ConflictException("Không thể bàn giao cận lâm sàng cho lượt khám đã hủy hoặc vắng mặt.");
        }

        if (visitStatus is "COMPLETED" or "DONE")
        {
            throw new ConflictException("Lượt khám đã hoàn tất.");
        }

        var latestRecord = await TryLoadLatestMedicalRecordAsync(visit.Id, ct);
        if (latestRecord is not null &&
            string.Equals(latestRecord.Status?.Trim(), "FINALIZED", StringComparison.OrdinalIgnoreCase))
        {
            throw new ConflictException("Hồ sơ bệnh án đã được khóa hoàn tất.");
        }

        var activeQueueStatus = activeEntry is not null ? NormalizeQueueStatus(activeEntry.Status) : string.Empty;
        if (activeEntry is null ||
            activeEntry.CompletedAt.HasValue ||
            !activeEntry.StartedAt.HasValue ||
            activeQueueStatus != "IN_PROGRESS")
        {
            throw new ConflictException(
                "[CLINICAL_SESSION_NOT_IN_PROGRESS] Phiên khám lâm sàng chưa mở hoặc không ở trạng thái đang khám, không thể thực hiện bàn giao cận lâm sàng.");
        }

        var currentStateVersion = activeEntry.StateVersion is > 0 ? activeEntry.StateVersion.Value : 1;
        if (request?.ExpectedStateVersion.HasValue == true && request.ExpectedStateVersion.Value != currentStateVersion)
        {
            throw new ConflictException(
                "[STATE_VERSION_MISMATCH] Dữ liệu hàng đợi đã thay đổi bởi thao tác khác. Vui lòng tải lại không gian khám.");
        }

        var visitOrders = await _db.DiagnosticOrders
            .AsNoTracking()
            .Where(o => o.VisitId == visit.Id)
            .OrderBy(o => o.Id)
            .ToListAsync(ct);

        var openPendingOrders = visitOrders
            .Where(o =>
                AppointmentBookingRules.NormalizeStatusKey(o.Status) is not ("CANCELLED" or "COMPLETED" or "DONE" or "FINALIZED" or "VERIFIED") &&
                !string.Equals(o.SelectionStatus?.Trim(), DiagnosticSelectionStatuses.Declined, StringComparison.OrdinalIgnoreCase) &&
                !string.Equals(o.SelectionStatus?.Trim(), DiagnosticSelectionStatuses.SkippedAfterPaid, StringComparison.OrdinalIgnoreCase))
            .ToList();

        if (openPendingOrders.Count == 0)
        {
            throw new ConflictException(
                "[NO_PENDING_DIAGNOSTIC_ORDERS] Lượt khám hiện không có chỉ định cận lâm sàng nào đang chờ thanh toán hoặc thực hiện để bàn giao.");
        }

        var crossDayPolicy = await MedFlow.Application.Services.Policies.CrossDayVisitPolicyReader.LoadAsync(
            _db,
            doctorAccess.Hospital.Id,
            nowUtc,
            ct);
        var wasAlreadyReturnOverdue = MedFlow.Application.Services.Policies.CrossDayVisitPolicyReader.IsReturnConsultationOverdue(
            visit,
            crossDayPolicy.ReturnConsultationWindowDays,
            nowLocal);

        var nextStateVersion = currentStateVersion + 1;
        activeEntry.Status = "COMPLETED";
        activeEntry.CompletedAt ??= nowLocal;
        activeEntry.StateVersion = nextStateVersion;

        visit.Status = "AWAITING_RESULTS";
        visit.OverdueReturnResultSnapshot = null;
        if (!wasAlreadyReturnOverdue)
        {
            visit.ReadyForReturnAt = null;
        }

        _db.AuditLogs.Add(new AuditLog
        {
            ActorUserId = actorUserId,
            HospitalId = doctorAccess.Hospital.Id,
            Action = "CLINICAL_HANDOFF_TO_DIAGNOSTIC",
            EntityType = "VISIT",
            EntityId = visit.Id.ToString(CultureInfo.InvariantCulture),
            Reason = clinicalNote ?? "Bác sĩ kết thúc phiên khám hiện tại và bàn giao bệnh nhân sang bước thanh toán / thực hiện cận lâm sàng",
            ChangeData = JsonSerializer.Serialize(new
            {
                visitId = visit.Id,
                visitCode = visit.VisitCode,
                clinicalQueueEntryId = activeEntry.Id,
                doctorId = doctorAccess.Doctor.Id,
                previousStateVersion = currentStateVersion,
                newStateVersion = nextStateVersion,
                pendingDiagnosticOrderCount = openPendingOrders.Count,
                pendingDiagnosticOrderIds = openPendingOrders.Select(o => o.Id).ToArray(),
                resultingVisitStatus = visit.Status,
                clinicalNote,
            }, AuditJsonOptions),
            IpAddress = QueueEntryRequestParsing.ParseIpAddress(ipAddress),
            OccurredAt = nowUtc,
        });

        await SaveChangesWithConcurrencyGuardAsync(ct);

        if (tx is not null)
        {
            await tx.CommitAsync(ct);
        }

        // #1044: Nếu bệnh nhân đã thanh toán / miễn thu CLS trong lúc phiên khám vẫn đang mở,
        // cấp STT hàng đợi CLS ngay khi bác sĩ xác nhận bàn giao sang Chờ kết quả.
        try
        {
            await _diagnosticQueueAutoEnrollment.EnsureSettledOrdersEnqueuedAsync(visit.Id, ipAddress, ct);
        }
        catch
        {
        }

        await MedFlow.Application.Services.Realtime.RealtimePublishSafeExtensions.TryPublishQueueChangedSafeAsync(
            _realtimePublisher,
            new MedFlow.Application.DTOs.Realtime.QueueChangedNotification(
                HospitalId: doctorAccess.Hospital.Id,
                ServicePointId: activeEntry.CurrentServicePointId ?? activeEntry.ServicePointId,
                RoomId: visit.ExaminationRoomId ?? context.Room?.Id,
                AppointmentId: activeEntry.AppointmentId ?? visit.AppointmentId),
            ct);

        var refreshedAfterHandoff = await ResolveAndAuthorizeVisitContextAsync(
            doctorAccess,
            visit.Id,
            null,
            isQueuePrefix: false,
            visitIdOrCode,
            ct);

        return await BuildWorkspaceResponseAsync(
            doctorAccess,
            refreshedAfterHandoff,
            actionOutcome: "CLINICAL_HANDOFF_TO_DIAGNOSTIC",
            nowUtc,
            nowLocal,
            ct);
    }

    public async Task<ConsultationWorkspaceResponseDto> ApproveOverdueReturnResultsAsync(
        long actorUserId,
        string visitIdOrCode,
        ApproveOverdueReturnResultsRequest request,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        if (actorUserId <= 0)
        {
            throw new UnauthorizedAccessException("Thông tin định danh người dùng không hợp lệ.");
        }

        if (request is null)
        {
            throw new ValidationException("Dữ liệu xác nhận kết quả cận lâm sàng quá hạn không được để trống.");
        }

        if (request.ExpectedStateVersion is < 1)
        {
            throw new ValidationException("Phiên bản trạng thái (ExpectedStateVersion) phải lớn hơn hoặc bằng 1.");
        }

        if (!OverdueReturnSnapshotHelper.IsValidSnapshotHex(request.ExpectedResultSnapshot))
        {
            throw new ValidationException(
                "Mã đối chiếu tập kết quả cận lâm sàng (ExpectedResultSnapshot) bắt buộc là chuỗi băm SHA-256 hợp lệ gồm 64 ký tự hex.");
        }

        var reason = ValidateClinicalTextField(
            request.Reason,
            "Ghi chú xác nhận chuyên môn kết quả cận lâm sàng quá hạn",
            500);
        if (string.IsNullOrWhiteSpace(reason) || reason.Length < 3)
        {
            throw new ValidationException("Vui lòng nhập nhận định chuyên môn khi xác nhận sử dụng kết quả cận lâm sàng quá hạn (tối thiểu 3 ký tự).");
        }

        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var nowLocal = AppointmentBookingRules.GetVietnamNow(_timeProvider);

        var doctorAccess = await EnsureDoctorAccessAsync(actorUserId, nowUtc, PermissionMedicalRecordWrite, ct);
        var (numericId, code, isQueuePrefix) = ParseVisitOrQueueIdentifier(visitIdOrCode);

        await using var tx = await _db.BeginTransactionAsync(ct);

        var context = await ResolveAndAuthorizeVisitContextAsync(
            doctorAccess,
            numericId,
            code,
            isQueuePrefix,
            visitIdOrCode,
            ct,
            acquireWriteLocks: true);

        // Post-lock live user/role/permission & strict assigned-doctor verification (SN-05)
        doctorAccess = await EnsureDoctorAccessAsync(actorUserId, nowUtc, PermissionMedicalRecordWrite, ct);
        if (!context.Visit.AssignedDoctorId.HasValue || context.Visit.AssignedDoctorId.Value != doctorAccess.Doctor.Id)
        {
            throw new ForbiddenException("Bác sĩ chỉ được phép xác nhận kết quả cho lượt khám được phân công.");
        }

        var visit = context.Visit;
        var activeEntry = context.ActiveClinicalEntry;
        var visitStatus = AppointmentBookingRules.NormalizeStatusKey(visit.Status);

        if (visitStatus is "CANCELLED" or "NO_SHOW")
        {
            throw new ConflictException("Không thể xác nhận kết quả cho lượt khám đã hủy hoặc vắng mặt.");
        }

        if (visitStatus is "COMPLETED" or "DONE")
        {
            throw new ConflictException("Lượt khám đã hoàn tất, không thể cập nhật xác nhận kết quả quá hạn.");
        }

        if (request.ExpectedStateVersion.HasValue && activeEntry is not null)
        {
            var currentStateVersion = activeEntry.StateVersion is > 0 ? activeEntry.StateVersion.Value : 1;
            if (request.ExpectedStateVersion.Value != currentStateVersion)
            {
                throw new ConflictException(
                    "Dữ liệu hàng đợi đã thay đổi bởi thao tác khác. Vui lòng tải lại hàng đợi.");
            }
        }

        var latestRecord = await TryLoadLatestMedicalRecordAsync(visit.Id, ct);
        if (latestRecord is not null &&
            string.Equals(latestRecord.Status?.Trim(), "FINALIZED", StringComparison.OrdinalIgnoreCase))
        {
            throw new ConflictException("Hồ sơ bệnh án đã được khóa hoàn tất.");
        }

        var hasPendingMandatory = await HasPendingMandatoryDiagnosticOrdersAsync(visit.Id, ct);
        var isReadyForReturn = await MedFlow.Application.Services.Diagnostic.DiagnosticOrderLifecycleHelper
            .EvaluateVisitReturnReadinessAsync(_db, visit.Id, ct: ct);

        if (hasPendingMandatory || !isReadyForReturn)
        {
            throw new ConflictException(
                "Chưa thể xác nhận giá trị chuyên môn cho khám kết luận quá hạn khi các kết quả cận lâm sàng bắt buộc chưa hoàn tất.");
        }

        var liveSnapshotHash = await OverdueReturnSnapshotHelper.ComputeSnapshotHashAsync(_db, visit, ct);
        if (!string.Equals(request.ExpectedResultSnapshot!.Trim(), liveSnapshotHash, StringComparison.OrdinalIgnoreCase))
        {
            throw new ConflictException(OverdueReturnSnapshotHelper.SnapshotMismatchMessage);
        }

        StampOverdueReturnApproval(
            visit,
            doctorAccess,
            actorUserId,
            reason,
            liveSnapshotHash,
            nowLocal,
            nowUtc,
            ipAddress);

        await SaveChangesWithConcurrencyGuardAsync(ct);

        if (tx is not null)
        {
            await tx.CommitAsync(ct);
        }

        var refreshedAfterApprove = await ResolveAndAuthorizeVisitContextAsync(
            doctorAccess,
            visit.Id,
            null,
            isQueuePrefix: false,
            visitIdOrCode,
            ct);

        return await BuildWorkspaceResponseAsync(
            doctorAccess,
            refreshedAfterApprove,
            actionOutcome: "OVERDUE_RETURN_RESULTS_APPROVED",
            nowUtc,
            nowLocal,
            ct);
    }

    private async Task EnsureOverdueReturnApprovedIfRequiredAsync(
        Visit visit,
        DoctorAccessContext doctorAccess,
        long actorUserId,
        string? inlineApprovalNote,
        string? expectedResultSnapshot,
        DateTime nowLocal,
        DateTime nowUtc,
        string? ipAddress,
        CancellationToken ct)
    {
        var crossDayPolicy = await MedFlow.Application.Services.Policies.CrossDayVisitPolicyReader.LoadAsync(
            _db,
            doctorAccess.Hospital.Id,
            nowUtc,
            ct);

        if (!MedFlow.Application.Services.Policies.CrossDayVisitPolicyReader.IsReturnConsultationOverdue(
                visit,
                crossDayPolicy.ReturnConsultationWindowDays,
                nowLocal))
        {
            return;
        }

        if (!visit.AssignedDoctorId.HasValue || visit.AssignedDoctorId.Value != doctorAccess.Doctor.Id)
        {
            throw new ForbiddenException("Bác sĩ chỉ được phép kết luận hoặc xác nhận kết quả quá hạn cho lượt khám được phân công.");
        }

        var currentSnapshotHash = await OverdueReturnSnapshotHelper.ComputeSnapshotHashAsync(_db, visit, ct);

        if (!string.IsNullOrWhiteSpace(inlineApprovalNote))
        {
            var validatedInlineNote = ValidateClinicalTextField(
                inlineApprovalNote,
                "Ghi chú xác nhận chuyên môn kết quả cận lâm sàng quá hạn",
                500);
            if (string.IsNullOrWhiteSpace(validatedInlineNote) || validatedInlineNote.Length < 3)
            {
                throw new ValidationException(
                    "Ghi chú xác nhận chuyên môn kết quả cận lâm sàng quá hạn phải có ít nhất 3 ký tự.");
            }

            if (!OverdueReturnSnapshotHelper.IsValidSnapshotHex(expectedResultSnapshot))
            {
                throw new ValidationException(
                    "Khi xác nhận giá trị kết quả quá hạn trực tiếp (inline), bắt buộc gửi kèm mã đối chiếu kết quả hợp lệ (ExpectedResultSnapshot 64 ký tự hex).");
            }

            if (!string.Equals(expectedResultSnapshot!.Trim(), currentSnapshotHash, StringComparison.OrdinalIgnoreCase))
            {
                throw new ConflictException(OverdueReturnSnapshotHelper.SnapshotMismatchMessage);
            }

            StampOverdueReturnApproval(
                visit,
                doctorAccess,
                actorUserId,
                validatedInlineNote,
                currentSnapshotHash,
                nowLocal,
                nowUtc,
                ipAddress);
            return;
        }

        if (!string.IsNullOrWhiteSpace(expectedResultSnapshot))
        {
            if (!OverdueReturnSnapshotHelper.IsValidSnapshotHex(expectedResultSnapshot))
            {
                throw new ValidationException(
                    "Mã đối chiếu tập kết quả cận lâm sàng (ExpectedResultSnapshot) phải là chuỗi băm SHA-256 hợp lệ gồm 64 ký tự hex.");
            }

            if (!string.Equals(expectedResultSnapshot.Trim(), currentSnapshotHash, StringComparison.OrdinalIgnoreCase))
            {
                throw new ConflictException(OverdueReturnSnapshotHelper.SnapshotMismatchMessage);
            }
        }

        if (OverdueReturnSnapshotHelper.IsApprovedForComputedSnapshot(
                visit,
                doctorAccess.Doctor.Id,
                currentSnapshotHash))
        {
            return;
        }

        throw new ConflictException(OverdueReturnSnapshotHelper.OverdueDoctorApprovalRequiredMessage);
    }

    private void StampOverdueReturnApproval(
        Visit visit,
        DoctorAccessContext doctorAccess,
        long actorUserId,
        string reason,
        string snapshotHash,
        DateTime nowLocal,
        DateTime nowUtc,
        string? ipAddress)
    {
        visit.OverdueReturnApprovedByDoctorId = doctorAccess.Doctor.Id;
        visit.OverdueReturnApprovedAt = nowLocal;
        visit.OverdueReturnApprovalNote = reason;
        visit.OverdueReturnResultSnapshot = snapshotHash;

        _db.AuditLogs.Add(new AuditLog
        {
            ActorUserId = actorUserId > 0 ? actorUserId : null,
            HospitalId = doctorAccess.Hospital.Id,
            Action = "OVERDUE_RETURN_RESULTS_CLINICALLY_APPROVED",
            EntityType = "VISIT",
            EntityId = visit.Id.ToString(CultureInfo.InvariantCulture),
            Reason = reason,
            ChangeData = JsonSerializer.Serialize(new
            {
                visitId = visit.Id,
                visitCode = visit.VisitCode,
                doctorId = doctorAccess.Doctor.Id,
                approvedAt = nowLocal,
                resultSnapshot = snapshotHash,
                reason,
            }, AuditJsonOptions),
            IpAddress = QueueEntryRequestParsing.ParseIpAddress(ipAddress),
            OccurredAt = nowUtc,
        });
    }

    public async Task<DiagnosticResultsReviewResponseDto> GetDiagnosticResultsAsync(
        long actorUserId,
        string visitIdOrCode,
        GetDiagnosticResultsRequest? request = null,
        CancellationToken ct = default)
    {
        if (actorUserId <= 0)
        {
            throw new UnauthorizedAccessException("Thông tin định danh người dùng không hợp lệ.");
        }

        var (numericId, code, isQueuePrefix) = ParseVisitOrQueueIdentifier(visitIdOrCode);
        var validatedFilter = ValidateGetDiagnosticResultsRequest(request);
        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var nowLocal = AppointmentBookingRules.GetVietnamNow(_timeProvider);

        var doctorAccess = await EnsureDoctorAccessAsync(actorUserId, nowUtc, requiredPermission: null, ct);
        var context = await ResolveAndAuthorizeVisitContextAsync(
            doctorAccess,
            numericId,
            code,
            isQueuePrefix,
            visitIdOrCode,
            ct);

        var visit = context.Visit;
        var activeEntry = context.ActiveClinicalEntry;
        var visitStatus = AppointmentBookingRules.NormalizeStatusKey(visit.Status);

        if (visitStatus is "CANCELLED" or "NO_SHOW")
        {
            throw new ConflictException(
                "Không thể xem kết quả cận lâm sàng của lượt khám đã hủy hoặc vắng mặt.");
        }

        if (activeEntry is not null && NormalizeQueueStatus(activeEntry.Status) == "CANCELLED")
        {
            throw new ConflictException("Lượt xếp hàng của ca khám này đã bị hủy.");
        }

        var policySet = await QueueOrderingPolicyLoader.LoadAsync(_db, doctorAccess.Hospital.Id, nowUtc, ct);
        var servicePointIdForPolicy = activeEntry?.CurrentServicePointId
            ?? activeEntry?.ServicePointId
            ?? context.ServicePoint?.Id;
        var policy = policySet.ForServicePoint(servicePointIdForPolicy);

        var visitDiagnosticOrders = await TryLoadVisitDiagnosticOrdersAsync(visit.Id, ct);
        var resultsBundle = await LoadDiagnosticResultsBundleAsync(visitDiagnosticOrders, ct);
        var visitDiagnosesForCatalog = await TryLoadActiveVisitDiagnosesAsync(visit.Id, ct);
        var diagnosticSummary = BuildDiagnosticSummary(
            visit,
            context.AllVisitQueueEntries,
            visitDiagnosticOrders,
            policy.FinalResultRequired,
            nowLocal,
            DateOnly.FromDateTime(nowLocal),
            resultsBundle.FinalizedOrderIds,
            resultsBundle.UnfinalizedResultOrderIds,
            visitDiagnosesForCatalog);

        var workspaceState = ResolveWorkspaceState(visit, activeEntry, diagnosticSummary.OpenQueueEntries);
        var latestMedicalRecord = await TryLoadLatestMedicalRecordAsync(visit.Id, ct);
        MedicalRecordRevision? latestRevision = null;
        if (latestMedicalRecord is not null)
        {
            try
            {
                latestRevision = await _db.MedicalRecordRevisions
                    .AsNoTracking()
                    .Where(r => r.MedicalRecordId == latestMedicalRecord.Id)
                    .OrderByDescending(r => r.RevisionNo)
                    .ThenByDescending(r => r.Id)
                    .FirstOrDefaultAsync(ct);
            }
            catch (NotSupportedException)
            {
                latestRevision = null;
            }
        }

        var isRecordFinalized = string.Equals(
            latestMedicalRecord?.Status?.Trim(),
            "FINALIZED",
            StringComparison.OrdinalIgnoreCase);
        var hasMedicalRecordWrite = doctorAccess.Permissions.Contains(PermissionMedicalRecordWrite);
        var canEditClinical = workspaceState == "IN_PROGRESS" && !isRecordFinalized && hasMedicalRecordWrite;
        var clinicalDisabledReason = canEditClinical
            ? null
            : ResolveReadOnlyReason(canEditClinical, workspaceState, isRecordFinalized, hasMedicalRecordWrite);

        var referenceDate = activeEntry?.QueueDate
            ?? (visit.CheckedInAt.HasValue
                ? DateOnly.FromDateTime(visit.CheckedInAt.Value)
                : context.Appointment?.Slot?.StartsAt.HasValue == true
                    ? DateOnly.FromDateTime(context.Appointment.Slot.StartsAt.Value)
                    : DateOnly.FromDateTime(nowLocal));

        var visitCode = !string.IsNullOrWhiteSpace(visit.VisitCode)
            ? visit.VisitCode.Trim()
            : $"VIS-{referenceDate:yyyyMM}-{visit.Id:D4}";

        var allItems = await BuildDiagnosticResultItemDtosAsync(
            visit,
            visitCode,
            referenceDate,
            context.AssignedDoctor,
            doctorAccess.Hospital.Id,
            context.AllVisitQueueEntries,
            visitDiagnosticOrders,
            resultsBundle,
            nowLocal,
            ct);

        var nonCancelledItems = allItems
            .Where(i => !string.Equals(i.OrderStatus, "CANCELLED", StringComparison.OrdinalIgnoreCase))
            .ToList();

        var totalOrdersCount = nonCancelledItems.Count;
        var readyResultsCount = nonCancelledItems.Count(i => i.IsResultReady);
        var pendingResultsCount = nonCancelledItems.Count(i => !i.IsResultReady);
        var mandatoryOrdersCount = nonCancelledItems.Count(i => i.RequiredForConclusion);
        var mandatoryReadyCount = nonCancelledItems.Count(i => i.RequiredForConclusion && i.IsResultReady);
        var mandatoryPendingCount = nonCancelledItems.Count(i => i.RequiredForConclusion && !i.IsResultReady);

        var canAcknowledgeDiagnosticResults = canEditClinical && readyResultsCount > 0;
        var disabledReason = canAcknowledgeDiagnosticResults
            ? null
            : clinicalDisabledReason
                ?? (totalOrdersCount == 0
                    ? "Lượt khám hiện chưa có phiếu chỉ định cận lâm sàng nào."
                    : "Chưa có kết quả cận lâm sàng nào sẵn sàng để bác sĩ xem xét.");

        var filteredItems = ApplyDiagnosticResultFilters(allItems, validatedFilter);
        var normalizedVisitStatus = NormalizeVisitDisplayStatus(visit.Status, activeEntry?.Status);
        var patientSummary = BuildPatientSummary(
            context.Patient,
            latestRevision?.RelevantHistoryAllergies,
            referenceDate);

        var currentResultSnapshot = OverdueReturnSnapshotHelper.ComputeSnapshotHash(
            visit,
            visitDiagnosticOrders,
            resultsBundle.ResultsByOrderId.Values,
            resultsBundle.VersionsByResultId.Values.SelectMany(v => v));

        return new DiagnosticResultsReviewResponseDto(
            VisitId: visit.Id,
            VisitCode: visitCode,
            VisitStatus: normalizedVisitStatus,
            VisitStatusLabel: FormatVisitStatusLabel(normalizedVisitStatus),
            WorkspaceState: workspaceState,
            CanViewDiagnosticResults: true,
            CanAcknowledgeDiagnosticResults: canAcknowledgeDiagnosticResults,
            DisabledReason: disabledReason,
            GeneratedAtUtc: nowUtc,
            Patient: patientSummary,
            DiagnosticSummary: diagnosticSummary,
            TotalOrdersCount: totalOrdersCount,
            ReadyResultsCount: readyResultsCount,
            PendingResultsCount: pendingResultsCount,
            MandatoryOrdersCount: mandatoryOrdersCount,
            MandatoryReadyCount: mandatoryReadyCount,
            MandatoryPendingCount: mandatoryPendingCount,
            Items: filteredItems,
            CurrentResultSnapshot: currentResultSnapshot);
    }

    public async Task<ConsultationDiagnosticResultItemDto> GetDiagnosticResultByOrderAsync(
        long actorUserId,
        string visitIdOrCode,
        string orderIdOrCode,
        CancellationToken ct = default)
    {
        if (actorUserId <= 0)
        {
            throw new UnauthorizedAccessException("Thông tin định danh người dùng không hợp lệ.");
        }

        _ = ParseVisitOrQueueIdentifier(visitIdOrCode);
        var (orderNumericId, orderCode) = QueueEntryRequestParsing.ParseIdentifier(orderIdOrCode);

        var reviewResponse = await GetDiagnosticResultsAsync(
            actorUserId,
            visitIdOrCode,
            new GetDiagnosticResultsRequest(),
            ct);

        ConsultationDiagnosticResultItemDto? matched = null;
        if (orderNumericId.HasValue)
        {
            matched = reviewResponse.Items.FirstOrDefault(i => i.OrderId == orderNumericId.Value);
        }
        else if (!string.IsNullOrEmpty(orderCode))
        {
            matched = reviewResponse.Items.FirstOrDefault(i =>
                string.Equals(i.OrderCode, orderCode, StringComparison.OrdinalIgnoreCase));

            if (matched is null &&
                orderCode.StartsWith("DIA-", StringComparison.OrdinalIgnoreCase))
            {
                var suffix = orderCode[4..];
                var lastHyphenIndex = suffix.LastIndexOf('-');
                var candidateNumericPart = lastHyphenIndex >= 0 ? suffix[(lastHyphenIndex + 1)..] : suffix;
                if (long.TryParse(candidateNumericPart, NumberStyles.None, CultureInfo.InvariantCulture, out var parsedOrderId) &&
                    parsedOrderId > 0)
                {
                    matched = reviewResponse.Items.FirstOrDefault(i => i.OrderId == parsedOrderId);
                }
            }
        }

        if (matched is null)
        {
            throw new NotFoundException("DiagnosticOrder", orderIdOrCode.Trim());
        }

        return matched;
    }

    public async Task<ConsultationWorkspaceResponseDto> ReviewDiagnosticResultsAsync(
        long actorUserId,
        string visitIdOrCode,
        ReviewDiagnosticResultsRequest? request = null,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        if (actorUserId <= 0)
        {
            throw new UnauthorizedAccessException("Thông tin định danh người dùng không hợp lệ.");
        }

        var (numericId, code, isQueuePrefix) = ParseVisitOrQueueIdentifier(visitIdOrCode);
        var validated = ValidateReviewDiagnosticResultsRequest(request);
        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var nowLocal = AppointmentBookingRules.GetVietnamNow(_timeProvider);

        var doctorAccess = await EnsureDoctorAccessAsync(actorUserId, nowUtc, PermissionMedicalRecordWrite, ct);

        await using var tx = await _db.BeginTransactionAsync(ct);

        var context = await ResolveAndAuthorizeVisitContextAsync(
            doctorAccess,
            numericId,
            code,
            isQueuePrefix,
            visitIdOrCode,
            ct,
            acquireWriteLocks: true);

        var visit = context.Visit;
        var activeEntry = context.ActiveClinicalEntry;
        var visitStatus = AppointmentBookingRules.NormalizeStatusKey(visit.Status);

        if (visitStatus is "CANCELLED" or "NO_SHOW")
        {
            throw new ConflictException(
                "Không thể xem xét kết quả cận lâm sàng cho lượt khám đã hủy hoặc vắng mặt.");
        }

        if (visitStatus is "COMPLETED" or "DONE")
        {
            throw new ConflictException(
                "Lượt khám đã hoàn tất, không thể cập nhật đánh giá kết quả cận lâm sàng trực tiếp.");
        }

        if (visitStatus is "AWAITING_DIAGNOSTIC" or "AWAITING_RESULTS")
        {
            throw new ConflictException(
                "Bệnh nhân đang ở trạng thái chờ kết quả cận lâm sàng. Vui lòng mở lại phiên khám trước khi ghi nhận đánh giá kết quả.");
        }

        var currentQueueStatus = activeEntry is not null ? NormalizeQueueStatus(activeEntry.Status) : "WAITING";
        if (activeEntry is not null && currentQueueStatus == "COMPLETED" && visitStatus != "RETURN_CONSULTATION")
        {
            throw new ConflictException(
                "Lượt khám đã hoàn tất, không thể cập nhật đánh giá kết quả cận lâm sàng trực tiếp.");
        }

        if (activeEntry is null || currentQueueStatus == "CANCELLED")
        {
            throw new ConflictException(
                "Lượt khám chưa có số thứ tự hàng đợi lâm sàng hợp lệ để đánh giá kết quả cận lâm sàng.");
        }

        if (currentQueueStatus != "IN_PROGRESS" ||
            visitStatus is not ("IN_PROGRESS" or "IN_CONSULTATION" or "SERVING"))
        {
            var effectiveStatus = currentQueueStatus != "IN_PROGRESS" ? currentQueueStatus : visitStatus;
            throw new ConflictException(
                $"Lượt khám hiện đang ở trạng thái {FormatVisitStatusLabel(effectiveStatus)}. Vui lòng bắt đầu phiên khám lâm sàng trước khi đánh giá kết quả cận lâm sàng.");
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

        if (medicalRecord is not null &&
            string.Equals(medicalRecord.Status?.Trim(), "FINALIZED", StringComparison.OrdinalIgnoreCase))
        {
            throw new ConflictException(
                "Hồ sơ bệnh án đã được khóa hoàn tất, không thể cập nhật đánh giá kết quả cận lâm sàng.");
        }

        MedicalRecordRevision? latestRevision = null;
        if (medicalRecord is not null)
        {
            latestRevision = await _db.MedicalRecordRevisions
                .Where(r => r.MedicalRecordId == medicalRecord.Id)
                .OrderByDescending(r => r.RevisionNo)
                .ThenByDescending(r => r.Id)
                .FirstOrDefaultAsync(ct);
        }

        var currentRevisionNo = latestRevision?.RevisionNo ?? 0;
        if (validated.ExpectedRevisionNo.HasValue &&
            validated.ExpectedRevisionNo.Value != currentRevisionNo)
        {
            throw new ConflictException(
                $"Phiên bản hồ sơ bệnh án đã thay đổi (hiện tại: {currentRevisionNo}, yêu cầu: {validated.ExpectedRevisionNo.Value}). Vui lòng tải lại không gian khám.");
        }

        var referenceDate = activeEntry.QueueDate
            ?? (visit.CheckedInAt.HasValue
                ? DateOnly.FromDateTime(visit.CheckedInAt.Value)
                : DateOnly.FromDateTime(nowLocal));

        var visitCode = !string.IsNullOrWhiteSpace(visit.VisitCode)
            ? visit.VisitCode.Trim()
            : $"VIS-{referenceDate:yyyyMM}-{visit.Id:D4}";

        var visitDiagnosticOrders = await TryLoadVisitDiagnosticOrdersAsync(visit.Id, ct);
        var resultsBundle = await LoadDiagnosticResultsBundleAsync(visitDiagnosticOrders, ct);
        var allResultItems = await BuildDiagnosticResultItemDtosAsync(
            visit,
            visitCode,
            referenceDate,
            context.AssignedDoctor,
            doctorAccess.Hospital.Id,
            context.AllVisitQueueEntries,
            visitDiagnosticOrders,
            resultsBundle,
            nowLocal,
            ct);

        var nonCancelledItems = allResultItems
            .Where(i => !string.Equals(i.OrderStatus, "CANCELLED", StringComparison.OrdinalIgnoreCase))
            .ToList();

        if (nonCancelledItems.Count == 0)
        {
            throw new ConflictException(
                "Lượt khám hiện chưa có phiếu chỉ định cận lâm sàng nào để xem xét kết quả.");
        }

        var hasExplicitSelection = validated.OrderIds.Count > 0 || validated.OrderCodes.Count > 0;
        var targetItems = new List<ConsultationDiagnosticResultItemDto>();

        if (hasExplicitSelection)
        {
            var seenOrderIds = new HashSet<long>();

            foreach (var targetOrderId in validated.OrderIds)
            {
                var matched = allResultItems.FirstOrDefault(i => i.OrderId == targetOrderId)
                    ?? throw new NotFoundException("DiagnosticOrder", targetOrderId);

                if (seenOrderIds.Add(matched.OrderId))
                {
                    targetItems.Add(matched);
                }
            }

            foreach (var targetOrderCode in validated.OrderCodes)
            {
                var matched = allResultItems.FirstOrDefault(i =>
                    string.Equals(i.OrderCode, targetOrderCode, StringComparison.OrdinalIgnoreCase))
                    ?? throw new NotFoundException("DiagnosticOrder", targetOrderCode);

                if (seenOrderIds.Add(matched.OrderId))
                {
                    targetItems.Add(matched);
                }
            }

            foreach (var item in targetItems)
            {
                if (string.Equals(item.OrderStatus, "CANCELLED", StringComparison.OrdinalIgnoreCase))
                {
                    throw new ConflictException(
                        $"Phiếu chỉ định cận lâm sàng '{item.OrderCode}' ({item.ServiceName}) đã bị hủy.");
                }

                if (!item.IsResultReady)
                {
                    throw new ConflictException(
                        $"Kết quả cận lâm sàng của phiếu chỉ định '{item.OrderCode}' ({item.ServiceName}) chưa sẵn sàng hoặc chưa được xác nhận hoàn tất.");
                }
            }
        }
        else
        {
            targetItems = nonCancelledItems.Where(i => i.IsResultReady).ToList();
            if (targetItems.Count == 0)
            {
                throw new ConflictException(
                    "Chưa có kết quả cận lâm sàng nào sẵn sàng để bác sĩ xem xét.");
            }
        }

        if (medicalRecord is null)
        {
            var (ensuredRecord, _) = await EnsureDraftMedicalRecordAsync(
                visit,
                context.Appointment,
                doctorAccess.Doctor.Id,
                nowLocal,
                ct);
            medicalRecord = ensuredRecord;
            if (medicalRecord is not null)
            {
                latestRevision = await _db.MedicalRecordRevisions
                    .Where(r => r.MedicalRecordId == medicalRecord.Id)
                    .OrderByDescending(r => r.RevisionNo)
                    .ThenByDescending(r => r.Id)
                    .FirstOrDefaultAsync(ct);
                currentRevisionNo = latestRevision?.RevisionNo ?? 0;
            }
        }

        var finalRevisionNo = currentRevisionNo;
        if (medicalRecord is not null &&
            (validated.ClinicalInterpretation is not null || validated.ClinicalConclusion is not null))
        {
            var presentingComplaint = latestRevision?.PresentingComplaint
                ?? visit.ReasonForVisit
                ?? context.Appointment?.ReasonForVisit;
            var symptomHistory = latestRevision?.SymptomHistory;
            var relevantHistoryAllergies = latestRevision?.RelevantHistoryAllergies;
            var vitalSigns = latestRevision?.VitalSigns;
            var clinicalFindings = latestRevision?.ClinicalFindings;
            var clinicalConclusion = validated.ClinicalConclusion ?? latestRevision?.ClinicalConclusion;

            finalRevisionNo = currentRevisionNo + 1;
            var newRevision = new MedicalRecordRevision
            {
                MedicalRecordId = medicalRecord.Id,
                RevisionNo = finalRevisionNo,
                PresentingComplaint = presentingComplaint,
                SymptomHistory = symptomHistory,
                RelevantHistoryAllergies = relevantHistoryAllergies,
                VitalSigns = vitalSigns,
                ClinicalFindings = clinicalFindings,
                ClinicalConclusion = clinicalConclusion,
                ClinicalProgressionNote = latestRevision?.ClinicalProgressionNote,
                ClinicalInterpretation = validated.ClinicalInterpretation ?? latestRevision?.ClinicalInterpretation,
                TreatmentPlan = latestRevision?.TreatmentPlan,
                DischargeInstructions = latestRevision?.DischargeInstructions,
                FollowUpInstructions = latestRevision?.FollowUpInstructions,
                FollowUpDate = latestRevision?.FollowUpDate,
                WarningSigns = latestRevision?.WarningSigns,
                EditedByDoctorId = doctorAccess.Doctor.Id,
                RecordedAt = nowLocal,
                IsConfirmed = latestRevision?.IsConfirmed == true,
                AmendmentReason = validated.AmendmentReason ??
                    "Bác sĩ xem xét và ghi nhận nhận định kết quả cận lâm sàng",
            };

            _db.MedicalRecordRevisions.Add(newRevision);
        }

        var nextStateVersion = currentStateVersion + 1;
        activeEntry.StateVersion = nextStateVersion;

        if (!string.Equals(visit.Status, "IN_PROGRESS", StringComparison.OrdinalIgnoreCase))
        {
            visit.Status = "IN_PROGRESS";
        }

        if (!string.Equals(activeEntry.Status, "IN_PROGRESS", StringComparison.OrdinalIgnoreCase))
        {
            activeEntry.Status = "IN_PROGRESS";
        }

        var readyResultsCount = nonCancelledItems.Count(i => i.IsResultReady);
        var allMandatoryResultsReady = nonCancelledItems
            .Where(i => i.RequiredForConclusion)
            .All(i => i.IsResultReady);

        var changePayload = new
        {
            visitId = visit.Id,
            visitCode,
            queueEntryId = activeEntry.Id,
            medicalRecordId = medicalRecord?.Id,
            reviewedOrderIds = targetItems.Select(i => i.OrderId).ToList(),
            reviewedOrderCodes = targetItems.Select(i => i.OrderCode).ToList(),
            reviewedResultIds = targetItems.Where(i => i.ResultId.HasValue).Select(i => i.ResultId!.Value).ToList(),
            readyResultsCount,
            totalOrdersCount = nonCancelledItems.Count,
            allMandatoryResultsReady,
            clinicalInterpretation = validated.ClinicalInterpretation,
            clinicalConclusion = validated.ClinicalConclusion,
            previousRevisionNo = currentRevisionNo > 0 ? (int?)currentRevisionNo : null,
            revisionNo = finalRevisionNo > 0 ? (int?)finalRevisionNo : null,
            previousStateVersion = currentStateVersion,
            stateVersion = nextStateVersion,
            ipAddress,
        };

        _db.AuditLogs.Add(new AuditLog
        {
            ActorUserId = actorUserId,
            HospitalId = doctorAccess.Hospital.Id,
            Action = "DIAGNOSTIC_RESULTS_REVIEWED",
            EntityType = "VISIT",
            EntityId = visitCode,
            Reason = validated.AmendmentReason
                ?? validated.ClinicalInterpretation
                ?? "Bác sĩ xem xét kết quả cận lâm sàng của lượt khám",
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
            actionOutcome: "DIAGNOSTIC_RESULTS_REVIEWED",
            nowUtc,
            nowLocal,
            ct);
    }

    public async Task<IReadOnlyList<Icd10CatalogItemDto>> SearchIcd10CodesAsync(
        long actorUserId,
        string? query = null,
        bool primaryOnly = false,
        int limit = 50,
        CancellationToken ct = default)
    {
        if (actorUserId <= 0)
        {
            throw new UnauthorizedAccessException("Thông tin định danh người dùng không hợp lệ.");
        }

        if (limit is < 1 or > 200)
        {
            throw new ValidationException("Giới hạn kết quả tra cứu ICD-10 (limit) phải nằm trong khoảng 1–200.");
        }

        string? trimmedQuery = null;
        if (!string.IsNullOrWhiteSpace(query))
        {
            trimmedQuery = query.Trim();
            if (trimmedQuery.Contains('<') || trimmedQuery.Contains('>'))
            {
                throw new ValidationException("Từ khóa tra cứu ICD-10 không được chứa ký tự < hoặc >.");
            }

            if (trimmedQuery.Length > 100)
            {
                throw new ValidationException("Từ khóa tra cứu ICD-10 tối đa 100 ký tự.");
            }
        }

        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        await EnsureDoctorAccessAsync(actorUserId, nowUtc, requireWritePermission: false, ct);

        List<Icd10Code> catalogRows;
        try
        {
            catalogRows = await _db.Icd10Codes
                .AsNoTracking()
                .Where(c => c.IsSelectable != false && (!primaryOnly || c.NotPrimaryDx != true))
                .ToListAsync(ct);
        }
        catch (NotSupportedException)
        {
            return [];
        }

        IEnumerable<Icd10Code> filtered = catalogRows
            .Where(c => !string.IsNullOrWhiteSpace(c.Code));

        if (!string.IsNullOrWhiteSpace(trimmedQuery))
        {
            var normalizedQueryNoDiacritics = RemoveVietnameseDiacritics(trimmedQuery);
            filtered = filtered
                .Where(c =>
                {
                    var code = c.Code?.Trim() ?? string.Empty;
                    var nameVi = c.NameVi?.Trim() ?? string.Empty;
                    if (code.Contains(trimmedQuery, StringComparison.OrdinalIgnoreCase) ||
                        nameVi.Contains(trimmedQuery, StringComparison.OrdinalIgnoreCase))
                    {
                        return true;
                    }

                    if (!string.IsNullOrEmpty(normalizedQueryNoDiacritics) && !string.IsNullOrEmpty(nameVi))
                    {
                        var nameNoDiacritics = RemoveVietnameseDiacritics(nameVi);
                        return nameNoDiacritics.Contains(normalizedQueryNoDiacritics, StringComparison.OrdinalIgnoreCase);
                    }

                    return false;
                })
                .OrderBy(c =>
                {
                    var code = c.Code?.Trim() ?? string.Empty;
                    if (string.Equals(code, trimmedQuery, StringComparison.OrdinalIgnoreCase))
                    {
                        return 0;
                    }

                    if (code.StartsWith(trimmedQuery, StringComparison.OrdinalIgnoreCase))
                    {
                        return 1;
                    }

                    if (code.Contains(trimmedQuery, StringComparison.OrdinalIgnoreCase))
                    {
                        return 2;
                    }

                    return 3;
                })
                .ThenBy(c => c.Code, StringComparer.OrdinalIgnoreCase)
                .ThenBy(c => c.Id);
        }
        else
        {
            filtered = filtered
                .OrderBy(c => c.Code, StringComparer.OrdinalIgnoreCase)
                .ThenBy(c => c.Id);
        }

        return filtered
            .Take(limit)
            .Select(c => new Icd10CatalogItemDto(
                Id: c.Id,
                Code: c.Code?.Trim() ?? string.Empty,
                NameVi: c.NameVi?.Trim() ?? string.Empty,
                CatalogVersion: c.CatalogVersion,
                NodeType: c.NodeType,
                IsSelectable: c.IsSelectable != false,
                NotPrimaryDx: c.NotPrimaryDx == true))
            .ToList();
    }

    public async Task<ConsultationWorkspaceResponseDto> RecordDiagnosisAsync(
        long actorUserId,
        string visitIdOrCode,
        RecordDiagnosisRequest request,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        if (actorUserId <= 0)
        {
            throw new UnauthorizedAccessException("Thông tin định danh người dùng không hợp lệ.");
        }

        var (numericId, code, isQueuePrefix) = ParseVisitOrQueueIdentifier(visitIdOrCode);
        var validated = ValidateRecordDiagnosisRequest(request);
        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var nowLocal = AppointmentBookingRules.GetVietnamNow(_timeProvider);

        var doctorAccess = await EnsureDoctorAccessAsync(actorUserId, nowUtc, requireWritePermission: true, ct);

        await using var tx = await _db.BeginTransactionAsync(ct);

        var context = await ResolveAndAuthorizeVisitContextAsync(
            doctorAccess,
            numericId,
            code,
            isQueuePrefix,
            visitIdOrCode,
            ct,
            acquireWriteLocks: true);

        var visit = context.Visit;
        var activeEntry = context.ActiveClinicalEntry;
        var visitStatus = AppointmentBookingRules.NormalizeStatusKey(visit.Status);

        if (visitStatus is "CANCELLED" or "NO_SHOW")
        {
            throw new ConflictException("Không thể ghi nhận chẩn đoán cho lượt khám đã hủy hoặc vắng mặt.");
        }

        if (visitStatus is "COMPLETED" or "DONE")
        {
            throw new ConflictException("Lượt khám đã hoàn tất, không thể chỉnh sửa chẩn đoán và kết luận trực tiếp.");
        }

        var currentQueueStatus = activeEntry is not null ? NormalizeQueueStatus(activeEntry.Status) : "WAITING";
        var openDiagnosticCount = CountOpenDiagnosticEntries(context.AllVisitQueueEntries);

        if (visitStatus is "AWAITING_DIAGNOSTIC" or "AWAITING_RESULTS" ||
            (currentQueueStatus != "IN_PROGRESS" && openDiagnosticCount > 0))
        {
            throw new ConflictException(
                "Bệnh nhân đang chờ kết quả cận lâm sàng. Vui lòng mở lại phiên khám trước khi ghi nhận chẩn đoán.");
        }

        if (activeEntry is not null && currentQueueStatus == "COMPLETED" && visitStatus != "RETURN_CONSULTATION")
        {
            throw new ConflictException("Lượt khám đã hoàn tất, không thể chỉnh sửa chẩn đoán và kết luận trực tiếp.");
        }

        if (activeEntry is null || currentQueueStatus == "CANCELLED")
        {
            throw new ConflictException("Lượt khám chưa có số thứ tự hàng đợi lâm sàng hợp lệ để ghi nhận chẩn đoán.");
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
        var wantsConfirmedDiagnosis = request.IsConfirmed == true ||
            validated.Items.Any(i => string.Equals(i.Status, "CONFIRMED", StringComparison.OrdinalIgnoreCase));

        if (wantsConfirmedDiagnosis && ((policy.FinalResultRequired && openMandatoryOrUnlinkedCount > 0) || hasPendingMandatoryOrders))
        {
            throw new ConflictException(
                "Chưa thể xác nhận chẩn đoán cuối cùng khi kết quả cận lâm sàng bắt buộc chưa hoàn tất. Bác sĩ có thể lưu chẩn đoán sơ bộ.");
        }

        if (wantsConfirmedDiagnosis)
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
                $"Lượt khám hiện đang ở trạng thái {FormatVisitStatusLabel(effectiveStatus)}. Vui lòng bắt đầu phiên khám lâm sàng trước khi ghi nhận chẩn đoán.");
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
        if (request.ExpectedStateVersion.HasValue &&
            request.ExpectedStateVersion.Value != currentStateVersion)
        {
            throw new ConflictException(
                "Dữ liệu hàng đợi đã thay đổi bởi thao tác khác. Vui lòng tải lại hàng đợi.");
        }

        var medicalRecord = await _db.MedicalRecords
            .Where(m => m.VisitId == visit.Id)
            .OrderByDescending(m => m.Id)
            .FirstOrDefaultAsync(ct);

        if (medicalRecord is not null &&
            string.Equals(medicalRecord.Status?.Trim(), "FINALIZED", StringComparison.OrdinalIgnoreCase))
        {
            throw new ConflictException(
                "Hồ sơ bệnh án đã được khóa hoàn tất, không thể chỉnh sửa chẩn đoán.");
        }

        var latestRevision = medicalRecord is null
            ? null
            : await _db.MedicalRecordRevisions
                .AsNoTracking()
                .Where(r => r.MedicalRecordId == medicalRecord.Id)
                .OrderByDescending(r => r.RevisionNo)
                .ThenByDescending(r => r.Id)
                .FirstOrDefaultAsync(ct);

        var currentRevisionNo = latestRevision?.RevisionNo ?? 0;
        if (request.ExpectedRevisionNo.HasValue &&
            request.ExpectedRevisionNo.Value != currentRevisionNo)
        {
            throw new ConflictException(
                "Hồ sơ khám lâm sàng đã có phiên bản mới hơn (revision_no mismatch). Vui lòng tải lại trước khi lưu.");
        }

        var resolvedItems = await ResolveAndValidateDiagnosisItemsAsync(validated, ct);

        if (medicalRecord is null)
        {
            medicalRecord = new MedicalRecord
            {
                VisitId = visit.Id,
                CreatedByDoctorId = doctorAccess.Doctor.Id,
                Status = "DRAFT",
                FinalizedAt = null,
            };
            _db.MedicalRecords.Add(medicalRecord);
            await SaveChangesWithConcurrencyGuardAsync(ct);
        }

        var existingDiagnoses = await _db.VisitDiagnoses
            .Where(d => d.VisitId == visit.Id)
            .OrderByDescending(d => d.IsPrimary == true)
            .ThenBy(d => d.Id)
            .ToListAsync(ct);

        var previousDiagnosesSnapshot = existingDiagnoses
            .Select(d => new
            {
                id = d.Id,
                icd10CodeId = d.Icd10CodeId,
                code = d.CodeSnapshot,
                name = d.NameSnapshot,
                isPrimary = d.IsPrimary == true,
                clinicalDiagnosis = d.ClinicalDiagnosis,
                status = d.Status,
            })
            .ToList();

        var matchedExisting = new HashSet<VisitDiagnosis>();

        foreach (var resolved in resolvedItems)
        {
            var existing = existingDiagnoses.FirstOrDefault(d =>
                !matchedExisting.Contains(d) &&
                AppointmentBookingRules.NormalizeStatusKey(d.Status) != "SUPERSEDED" &&
                ((resolved.Icd10CodeId.HasValue && d.Icd10CodeId == resolved.Icd10CodeId.Value) ||
                 (!string.IsNullOrWhiteSpace(d.CodeSnapshot) &&
                  string.Equals(d.CodeSnapshot.Trim(), resolved.CodeSnapshot, StringComparison.OrdinalIgnoreCase))));

            if (existing is not null)
            {
                matchedExisting.Add(existing);
                existing.Icd10CodeId = resolved.Icd10CodeId;
                existing.IsPrimary = resolved.IsPrimary;
                existing.CodeSnapshot = resolved.CodeSnapshot;
                existing.NameSnapshot = resolved.NameSnapshot;
                existing.CatalogVersion = resolved.CatalogVersion;
                existing.ClinicalDiagnosis = resolved.ClinicalDiagnosis;
                existing.Status = resolved.Status;
                existing.ConfirmedAt = string.Equals(resolved.Status, "CONFIRMED", StringComparison.OrdinalIgnoreCase)
                    ? nowLocal
                    : null;
                existing.RecordedByDoctorId = doctorAccess.Doctor.Id;
                existing.RecordedAt = nowLocal;
            }
            else
            {
                _db.VisitDiagnoses.Add(new VisitDiagnosis
                {
                    VisitId = visit.Id,
                    Icd10CodeId = resolved.Icd10CodeId,
                    IsPrimary = resolved.IsPrimary,
                    CodeSnapshot = resolved.CodeSnapshot,
                    NameSnapshot = resolved.NameSnapshot,
                    CatalogVersion = resolved.CatalogVersion,
                    ClinicalDiagnosis = resolved.ClinicalDiagnosis,
                    Status = resolved.Status,
                    ConfirmedAt = string.Equals(resolved.Status, "CONFIRMED", StringComparison.OrdinalIgnoreCase)
                        ? nowLocal
                        : null,
                    RecordedByDoctorId = doctorAccess.Doctor.Id,
                    RecordedAt = nowLocal,
                });
            }
        }

        var unmatchedExisting = existingDiagnoses.Where(d => !matchedExisting.Contains(d)).ToList();
        foreach (var stale in unmatchedExisting)
        {
            var staleStatus = AppointmentBookingRules.NormalizeStatusKey(stale.Status);
            if (staleStatus == "SUPERSEDED")
            {
                continue;
            }

            if (stale.ConfirmedAt.HasValue || staleStatus == "CONFIRMED")
            {
                stale.Status = "SUPERSEDED";
                stale.IsPrimary = false;
            }
            else
            {
                _db.VisitDiagnoses.Remove(stale);
            }
        }

        var primaryDiagnosis = resolvedItems.First(i => i.IsPrimary);
        var presentingComplaint = latestRevision?.PresentingComplaint
            ?? visit.ReasonForVisit
            ?? context.Appointment?.ReasonForVisit;
        var symptomHistory = latestRevision?.SymptomHistory;
        var relevantHistoryAllergies = latestRevision?.RelevantHistoryAllergies;
        var vitalSignsJson = latestRevision?.VitalSigns;
        var clinicalFindings = validated.ClinicalFindings ?? latestRevision?.ClinicalFindings;
        var clinicalConclusion = validated.ClinicalConclusion
            ?? latestRevision?.ClinicalConclusion
            ?? primaryDiagnosis.ClinicalDiagnosis
            ?? primaryDiagnosis.NameSnapshot;

        var nextRevisionNo = currentRevisionNo + 1;
        var isConfirmed = request.IsConfirmed ??
            string.Equals(primaryDiagnosis.Status, "CONFIRMED", StringComparison.OrdinalIgnoreCase);

        var newRevision = new MedicalRecordRevision
        {
            MedicalRecordId = medicalRecord.Id,
            RevisionNo = nextRevisionNo,
            PresentingComplaint = presentingComplaint,
            SymptomHistory = symptomHistory,
            RelevantHistoryAllergies = relevantHistoryAllergies,
            VitalSigns = vitalSignsJson,
            ClinicalFindings = clinicalFindings,
            ClinicalConclusion = clinicalConclusion,
            ClinicalProgressionNote = latestRevision?.ClinicalProgressionNote,
            ClinicalInterpretation = latestRevision?.ClinicalInterpretation,
            TreatmentPlan = validated.TreatmentPlan ?? validated.LifestyleInstructions ?? latestRevision?.TreatmentPlan,
            DischargeInstructions = latestRevision?.DischargeInstructions,
            FollowUpInstructions = latestRevision?.FollowUpInstructions,
            FollowUpDate = latestRevision?.FollowUpDate,
            WarningSigns = validated.WarningSigns ?? latestRevision?.WarningSigns,
            EditedByDoctorId = doctorAccess.Doctor.Id,
            RecordedAt = nowLocal,
            IsConfirmed = isConfirmed,
            AmendmentReason = validated.AmendmentReason,
        };
        _db.MedicalRecordRevisions.Add(newRevision);

        if (!string.Equals(visit.Status, "IN_PROGRESS", StringComparison.OrdinalIgnoreCase))
        {
            visit.Status = "IN_PROGRESS";
        }

        if (!string.Equals(activeEntry.Status, "IN_PROGRESS", StringComparison.OrdinalIgnoreCase))
        {
            activeEntry.Status = "IN_PROGRESS";
        }

        var changePayload = new
        {
            visitId = visit.Id,
            visitCode = visit.VisitCode,
            queueEntryId = activeEntry.Id,
            medicalRecordId = medicalRecord.Id,
            previousRevisionNo = currentRevisionNo > 0 ? (int?)currentRevisionNo : null,
            revisionNo = nextRevisionNo,
            isConfirmed,
            primaryIcd10Code = primaryDiagnosis.CodeSnapshot,
            diagnosisCount = resolvedItems.Count,
            diagnoses = resolvedItems
                .Select(i => new
                {
                    icd10CodeId = i.Icd10CodeId,
                    code = i.CodeSnapshot,
                    name = i.NameSnapshot,
                    isPrimary = i.IsPrimary,
                    clinicalDiagnosis = i.ClinicalDiagnosis,
                    status = i.Status,
                })
                .ToList(),
            previousDiagnoses = previousDiagnosesSnapshot,
            clinicalConclusion,
            differentialNotes = validated.DifferentialNotes,
            lifestyleInstructions = validated.LifestyleInstructions,
            warningSigns = validated.WarningSigns,
            stateVersion = currentStateVersion,
            ipAddress,
        };

        _db.AuditLogs.Add(new AuditLog
        {
            ActorUserId = actorUserId,
            HospitalId = doctorAccess.Hospital.Id,
            Action = "DIAGNOSIS_RECORDED",
            EntityType = "MEDICAL_RECORD",
            EntityId = medicalRecord.Id.ToString(CultureInfo.InvariantCulture),
            Reason = validated.AmendmentReason ?? "Bác sĩ ghi nhận chẩn đoán ICD-10 và kết luận lâm sàng",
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
            actionOutcome: "DIAGNOSIS_RECORDED",
            nowUtc,
            nowLocal,
            ct);
    }

    public async Task<ConsultationWorkspaceResponseDto> CompleteVisitAsync(
        long actorUserId,
        string visitIdOrCode,
        CompleteVisitRequest? request = null,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        if (actorUserId <= 0)
        {
            throw new UnauthorizedAccessException("Thông tin định danh người dùng không hợp lệ.");
        }

        var (numericId, code, isQueuePrefix) = ParseVisitOrQueueIdentifier(visitIdOrCode);
        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var nowLocal = AppointmentBookingRules.GetVietnamNow(_timeProvider);
        var validated = ValidateCompleteVisitRequest(request, DateOnly.FromDateTime(nowLocal));

        var doctorAccess = await EnsureDoctorAccessAsync(actorUserId, nowUtc, PermissionMedicalRecordWrite, ct);

        await using var tx = await _db.BeginTransactionAsync(ct);

        var context = await ResolveAndAuthorizeVisitContextAsync(
            doctorAccess,
            numericId,
            code,
            isQueuePrefix,
            visitIdOrCode,
            ct,
            acquireWriteLocks: true);

        var visit = context.Visit;
        var activeEntry = context.ActiveClinicalEntry;
        var visitStatus = AppointmentBookingRules.NormalizeStatusKey(visit.Status);

        if (visitStatus is "CANCELLED" or "NO_SHOW")
        {
            throw new ConflictException("Không thể hoàn tất lượt khám đã hủy hoặc vắng mặt.");
        }

        if (visitStatus is "COMPLETED" or "DONE")
        {
            throw new ConflictException("Lượt khám đã hoàn tất trước đó.");
        }

        var currentQueueStatus = activeEntry is not null ? NormalizeQueueStatus(activeEntry.Status) : "WAITING";
        var openDiagnosticCount = CountOpenDiagnosticEntries(context.AllVisitQueueEntries);

        if (visitStatus is "AWAITING_DIAGNOSTIC" or "AWAITING_RESULTS" ||
            (currentQueueStatus != "IN_PROGRESS" && openDiagnosticCount > 0))
        {
            throw new ConflictException(
                "Bệnh nhân đang chờ kết quả cận lâm sàng. Vui lòng mở lại phiên khám trước khi hoàn tất lượt khám.");
        }

        if (activeEntry is not null && currentQueueStatus == "COMPLETED" && visitStatus != "RETURN_CONSULTATION")
        {
            throw new ConflictException("Lượt khám đã hoàn tất trước đó.");
        }

        if (activeEntry is null || currentQueueStatus == "CANCELLED")
        {
            throw new ConflictException("Lượt khám chưa có số thứ tự hàng đợi lâm sàng hợp lệ để hoàn tất khám.");
        }

        var policySet = await QueueOrderingPolicyLoader.LoadAsync(_db, doctorAccess.Hospital.Id, nowUtc, ct);
        var servicePointIdForPolicy = activeEntry.CurrentServicePointId
            ?? activeEntry.ServicePointId
            ?? context.ServicePoint?.Id;
        var policy = policySet.ForServicePoint(servicePointIdForPolicy);
        var hasPendingMandatoryOrders = await HasPendingMandatoryDiagnosticOrdersAsync(visit.Id, ct);

        if (hasPendingMandatoryOrders)
        {
            throw new ConflictException(
                "Chưa thể hoàn tất lượt khám khi kết quả cận lâm sàng bắt buộc chưa hoàn tất hoặc đang chờ bác sĩ xử lý.");
        }

        // PAY-22: Handle unpaid, unexecuted UNDECIDED optional orders cleanly at Visit Completion
        var refreshedQueuesAfterUndecided = await HandleUndecidedOptionalOrdersBeforeCompleteAsync(
            visit,
            doctorAccess.Hospital.Id,
            actorUserId,
            validated.CloseUndecidedOptionalOrders,
            nowLocal,
            nowUtc,
            ipAddress,
            context.AllVisitQueueEntries,
            ct);
        context = context with { AllVisitQueueEntries = refreshedQueuesAfterUndecided };
        openDiagnosticCount = CountOpenDiagnosticEntries(context.AllVisitQueueEntries);

        var hasAnyOpenDiagnosticOrders = await HasAnyOpenDiagnosticOrdersAsync(visit.Id, ct);

        if ((policy.FinalResultRequired && openDiagnosticCount > 0) || hasPendingMandatoryOrders)
        {
            throw new ConflictException(
                "Chưa thể hoàn tất lượt khám khi kết quả cận lâm sàng bắt buộc chưa hoàn tất.");
        }

        if (openDiagnosticCount > 0 || hasAnyOpenDiagnosticOrders)
        {
            throw new ConflictException(
                "Chưa thể hoàn tất lượt khám khi còn chỉ định cận lâm sàng đang chờ thực hiện, chưa trả kết quả hoàn tất hoặc chưa được hủy.");
        }

        await EnsureOverdueReturnApprovedIfRequiredAsync(
            visit,
            doctorAccess,
            actorUserId,
            validated.OverdueReturnApprovalNote,
            validated.ExpectedResultSnapshot,
            nowLocal,
            nowUtc,
            ipAddress,
            ct);

        if (currentQueueStatus != "IN_PROGRESS" ||
            visitStatus is not ("IN_PROGRESS" or "IN_CONSULTATION" or "SERVING"))
        {
            var effectiveStatus = currentQueueStatus != "IN_PROGRESS" ? currentQueueStatus : visitStatus;
            throw new ConflictException(
                $"Lượt khám hiện đang ở trạng thái {FormatVisitStatusLabel(effectiveStatus)}. Vui lòng bắt đầu phiên khám lâm sàng trước khi hoàn tất lượt khám.");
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

        if (medicalRecord is not null &&
            string.Equals(medicalRecord.Status?.Trim(), "FINALIZED", StringComparison.OrdinalIgnoreCase))
        {
            throw new ConflictException(
                "Hồ sơ bệnh án đã được khóa hoàn tất trước đó.");
        }

        if (medicalRecord is null)
        {
            throw new ConflictException(
                "Chưa thể hoàn tất lượt khám khi chưa khởi tạo hồ sơ bệnh án lâm sàng.");
        }

        var latestRevision = await _db.MedicalRecordRevisions
            .Where(r => r.MedicalRecordId == medicalRecord.Id)
            .OrderByDescending(r => r.RevisionNo)
            .ThenByDescending(r => r.Id)
            .FirstOrDefaultAsync(ct);

        if (latestRevision is null)
        {
            throw new ConflictException(
                "Chưa thể hoàn tất lượt khám khi chưa ghi nhận thông tin khám lâm sàng.");
        }

        var currentRevisionNo = latestRevision.RevisionNo ?? 1;
        if (validated.ExpectedRevisionNo.HasValue &&
            validated.ExpectedRevisionNo.Value != currentRevisionNo)
        {
            throw new ConflictException(
                "Hồ sơ khám lâm sàng đã có phiên bản mới hơn (revision_no mismatch). Vui lòng tải lại trước khi hoàn tất.");
        }

        var allVisitDiagnoses = await _db.VisitDiagnoses
            .Where(d => d.VisitId == visit.Id)
            .OrderByDescending(d => d.IsPrimary == true)
            .ThenBy(d => d.Id)
            .ToListAsync(ct);

        var existingDiagnoses = allVisitDiagnoses
            .Where(d => AppointmentBookingRules.NormalizeStatusKey(d.Status) != "SUPERSEDED")
            .ToList();

        var primaryDiagnosis = existingDiagnoses.FirstOrDefault(
            d => d.IsPrimary == true && !string.IsNullOrWhiteSpace(d.CodeSnapshot));

        if (primaryDiagnosis is null)
        {
            throw new ConflictException(
                "Chưa thể hoàn tất lượt khám khi chưa ghi nhận chẩn đoán bệnh chính (ICD-10).");
        }

        var visitDiagnosticOrdersForGate = await TryLoadVisitDiagnosticOrdersAsync(visit.Id, ct);
        if (DoesVisitRequireDiagnosisReconfirmation(visitDiagnosticOrdersForGate, existingDiagnoses))
        {
            throw new ConflictException(
                "Chưa thể hoàn tất lượt khám khi chưa xác nhận lại chẩn đoán cuối cùng sau khi có chỉ định cận lâm sàng bắt buộc mới.");
        }

        var effectiveClinicalConclusion = validated.ClinicalConclusion
            ?? latestRevision.ClinicalConclusion?.Trim()
            ?? primaryDiagnosis.ClinicalDiagnosis?.Trim();

        if (string.IsNullOrWhiteSpace(effectiveClinicalConclusion))
        {
            throw new ConflictException(
                "Chưa thể hoàn tất lượt khám khi chưa ghi nhận kết luận lâm sàng.");
        }

        var activePrescriptionCount = 0;
        try
        {
            var visitPrescriptions = await _db.Prescriptions
                .Where(p => p.VisitId == visit.Id)
                .OrderByDescending(p => p.Id)
                .ToListAsync(ct);

            foreach (var prescription in visitPrescriptions)
            {
                var rxStatus = AppointmentBookingRules.NormalizeStatusKey(prescription.Status);
                if (rxStatus == "CANCELLED")
                {
                    continue;
                }

                activePrescriptionCount++;
                if (rxStatus is "DRAFT" or "PENDING" or "")
                {
                    var hasItems = true;
                    try
                    {
                        hasItems = await _db.PrescriptionItems
                            .AsNoTracking()
                            .AnyAsync(i => i.PrescriptionId == prescription.Id, ct);
                    }
                    catch (NotSupportedException)
                    {
                        hasItems = true;
                    }

                    if (!hasItems)
                    {
                        throw new ConflictException(
                            "Đơn thuốc nháp của lượt khám chưa có thuốc kê đơn. Vui lòng hoàn tất hoặc hủy đơn thuốc nháp trước khi đóng ca khám.");
                    }

                    prescription.Status = "ISSUED";
                    prescription.IssuedAt ??= nowLocal;

                    // #866: draft prescription becomes billable medicine at the exact issue instant.
                    await MedicineChargeProvisioner.EnsureForPrescriptionAsync(
                        _db,
                        _medicinePriceResolver,
                        prescription,
                        doctorAccess.Hospital.Id,
                        actorUserId,
                        nowLocal,
                        ct);
                }
            }
        }
        catch (NotSupportedException)
        {
            activePrescriptionCount = 0;
        }

        foreach (var dx in existingDiagnoses)
        {
            dx.Status = "CONFIRMED";
            dx.ConfirmedAt ??= nowLocal;
        }

        var finalRevisionNo = currentRevisionNo;
        var hasNewConclusion = validated.ClinicalConclusion is not null &&
            !string.Equals(validated.ClinicalConclusion, latestRevision.ClinicalConclusion?.Trim(), StringComparison.Ordinal);
        var hasNewCompletionDedicatedFields =
            validated.DischargeInstructions is not null ||
            validated.FollowUpInstructions is not null ||
            validated.FollowUpDate.HasValue ||
            validated.WarningSigns is not null;

        if (hasNewConclusion || validated.CompletionNote is not null || hasNewCompletionDedicatedFields)
        {
            finalRevisionNo = currentRevisionNo + 1;
            var completionRevision = new MedicalRecordRevision
            {
                MedicalRecordId = medicalRecord.Id,
                RevisionNo = finalRevisionNo,
                PresentingComplaint = latestRevision.PresentingComplaint
                    ?? visit.ReasonForVisit
                    ?? context.Appointment?.ReasonForVisit,
                SymptomHistory = latestRevision.SymptomHistory,
                RelevantHistoryAllergies = latestRevision.RelevantHistoryAllergies,
                VitalSigns = latestRevision.VitalSigns,
                ClinicalFindings = latestRevision.ClinicalFindings,
                ClinicalConclusion = effectiveClinicalConclusion,
                ClinicalProgressionNote = latestRevision.ClinicalProgressionNote,
                ClinicalInterpretation = latestRevision.ClinicalInterpretation,
                TreatmentPlan = latestRevision.TreatmentPlan,
                DischargeInstructions = validated.DischargeInstructions ?? latestRevision.DischargeInstructions,
                FollowUpInstructions = validated.FollowUpInstructions ?? latestRevision.FollowUpInstructions,
                FollowUpDate = validated.FollowUpDate ?? latestRevision.FollowUpDate,
                WarningSigns = validated.WarningSigns ?? latestRevision.WarningSigns,
                EditedByDoctorId = doctorAccess.Doctor.Id,
                RecordedAt = nowLocal,
                IsConfirmed = true,
                AmendmentReason = validated.CompletionNote
                    ?? "Xác nhận kết luận lâm sàng và khóa hồ sơ khi hoàn tất lượt khám",
            };
            _db.MedicalRecordRevisions.Add(completionRevision);
        }
        else
        {
            latestRevision.IsConfirmed = true;
            latestRevision.ClinicalConclusion ??= effectiveClinicalConclusion;
        }

        medicalRecord.Status = "FINALIZED";
        medicalRecord.FinalizedAt = nowLocal;

        var previousQueueStatus = activeEntry.Status ?? "IN_PROGRESS";
        var previousVisitStatus = visit.Status ?? "IN_PROGRESS";
        var nextStateVersion = currentStateVersion + 1;

        activeEntry.Status = "COMPLETED";
        activeEntry.CompletedAt = nowLocal;
        activeEntry.PresenceStatus = "PRESENT";
        activeEntry.BlockedReason = null;
        activeEntry.StateVersion = nextStateVersion;

        foreach (var entry in context.AllVisitQueueEntries)
        {
            if (entry.Id != activeEntry.Id &&
                ClinicalQueueRules.IsClinicalExaminationQueueType(entry.QueueType) &&
                NormalizeQueueStatus(entry.Status) is not ("COMPLETED" or "CANCELLED"))
            {
                entry.Status = "COMPLETED";
                entry.CompletedAt ??= nowLocal;
            }
        }

        visit.Status = "COMPLETED";
        visit.CompletedAt = nowLocal;
        visit.CompletedByDoctorId = doctorAccess.Doctor.Id;
        visit.AssignedDoctorId ??= doctorAccess.Doctor.Id;
        visit.ExaminationRoomId ??= context.Room?.Id;

        // #1007: visit đã hoàn tất thì phiếu hẹn trả kết quả SCHEDULED/RESCHEDULED không còn
        // hiệu lực — đóng (CANCELLED, actor hệ thống) trong cùng transaction + khoá visit Level 09
        // hiện có. Phiếu ARRIVED giữ nguyên vì sự kiện quay lại đã xảy ra.
        var closedReturnScheduleCount = await VisitReturnScheduleService.CloseActiveSchedulesForCompletedVisitAsync(
            _db,
            visit.Id,
            doctorAccess.Hospital.Id,
            actorUserId,
            nowLocal,
            nowUtc,
            ipAddress,
            ct);

        var changePayload = new
        {
            visitId = visit.Id,
            visitCode = visit.VisitCode,
            queueEntryId = activeEntry.Id,
            previousQueueStatus,
            targetQueueStatus = "COMPLETED",
            previousVisitStatus,
            targetVisitStatus = "COMPLETED",
            previousStateVersion = currentStateVersion,
            stateVersion = nextStateVersion,
            medicalRecordId = medicalRecord.Id,
            medicalRecordStatus = "FINALIZED",
            finalizedAt = nowLocal,
            previousRevisionNo = currentRevisionNo,
            revisionNo = finalRevisionNo,
            completedByDoctorId = doctorAccess.Doctor.Id,
            primaryIcd10Code = primaryDiagnosis.CodeSnapshot,
            diagnosisCount = existingDiagnoses.Count,
            prescriptionCount = activePrescriptionCount,
            clinicalConclusion = effectiveClinicalConclusion,
            dischargeInstructions = validated.DischargeInstructions,
            followUpInstructions = validated.FollowUpInstructions,
            followUpDate = validated.FollowUpDate?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            warningSigns = validated.WarningSigns,
            confirmNoPrescription = validated.ConfirmNoPrescription,
            closedReturnScheduleCount,
            ipAddress,
        };

        _db.AuditLogs.Add(new AuditLog
        {
            ActorUserId = actorUserId,
            HospitalId = doctorAccess.Hospital.Id,
            Action = "VISIT_COMPLETED",
            EntityType = "VISIT",
            EntityId = !string.IsNullOrWhiteSpace(visit.VisitCode)
                ? visit.VisitCode.Trim()
                : visit.Id.ToString(CultureInfo.InvariantCulture),
            Reason = validated.CompletionNote ?? "Bác sĩ hoàn tất lượt khám và khóa hồ sơ bệnh án",
            ChangeData = JsonSerializer.Serialize(changePayload, AuditJsonOptions),
            IpAddress = QueueEntryRequestParsing.ParseIpAddress(ipAddress),
            OccurredAt = nowUtc,
        });

        await SaveChangesWithConcurrencyGuardAsync(ct);

        if (tx is not null)
        {
            await tx.CommitAsync(ct);
        }

        var completedApptId = activeEntry.AppointmentId ?? visit.AppointmentId;
        await MedFlow.Application.Services.Realtime.RealtimePublishSafeExtensions.TryPublishQueueChangedSafeAsync(
            _realtimePublisher,
            new MedFlow.Application.DTOs.Realtime.QueueChangedNotification(
                HospitalId: doctorAccess.Hospital.Id,
                ServicePointId: activeEntry.CurrentServicePointId ?? activeEntry.ServicePointId,
                RoomId: visit.ExaminationRoomId ?? context.Room?.Id,
                AppointmentId: completedApptId),
            ct);

        if (completedApptId is long finalizedApptId)
        {
            await MedFlow.Application.Services.Realtime.RealtimeRevokeSafeExtensions.TryMigrateAppointmentBucketSafeAsync(
                _accessRevoker,
                finalizedApptId,
                null,
                null,
                ct);
        }

        return await BuildWorkspaceResponseAsync(
            doctorAccess,
            context,
            actionOutcome: "VISIT_COMPLETED",
            nowUtc,
            nowLocal,
            ct);
    }

    private static (long? NumericId, string? Code, bool IsQueuePrefix) ParseVisitOrQueueIdentifier(string? visitIdOrCode)
    {
        var (numericId, code) = QueueEntryRequestParsing.ParseIdentifier(visitIdOrCode);
        var trimmed = visitIdOrCode!.Trim();
        if (trimmed.StartsWith('#'))
        {
            trimmed = trimmed[1..].TrimStart();
        }

        var isQueuePrefix = trimmed.StartsWith("q-", StringComparison.OrdinalIgnoreCase) ||
            trimmed.StartsWith("q_", StringComparison.OrdinalIgnoreCase);

        return (numericId, code, isQueuePrefix);
    }

    private static string? ValidateOpenRequest(OpenConsultationWorkspaceRequest? request)
    {
        if (request is null)
        {
            return null;
        }

        if (request.ExpectedStateVersion is < 1)
        {
            throw new ValidationException("Phiên bản trạng thái (ExpectedStateVersion) phải lớn hơn hoặc bằng 1.");
        }

        if (string.IsNullOrWhiteSpace(request.Notes))
        {
            return null;
        }

        var trimmed = request.Notes.Trim();
        if (trimmed.Length > 300)
        {
            throw new ValidationException("Ghi chú tối đa 300 ký tự.");
        }

        if (trimmed.Contains('<') || trimmed.Contains('>'))
        {
            throw new ValidationException("Ghi chú không được chứa ký tự < hoặc >.");
        }

        return trimmed;
    }

    private static ValidatedClinicalExaminationInput ValidateRecordClinicalExaminationRequest(
        RecordClinicalExaminationRequest? request)
    {
        if (request is null)
        {
            throw new ValidationException("Dữ liệu ghi nhận khám lâm sàng không được để trống.");
        }

        if (request.ExpectedStateVersion is < 1)
        {
            throw new ValidationException("Phiên bản trạng thái (ExpectedStateVersion) phải lớn hơn hoặc bằng 1.");
        }

        if (request.ExpectedRevisionNo is < 1)
        {
            throw new ValidationException("Phiên bản bệnh án (ExpectedRevisionNo) phải lớn hơn hoặc bằng 1.");
        }

        var presentingComplaint = ValidateClinicalTextField(
            request.PresentingComplaint,
            "Lý do khám / triệu chứng chính",
            1000);
        var symptomHistory = ValidateClinicalTextField(
            request.SymptomHistory,
            "Bệnh sử & diễn tiến triệu chứng",
            4000);
        var relevantHistoryAllergies = ValidateClinicalTextField(
            request.RelevantHistoryAllergies,
            "Tiền sử & dị ứng liên quan",
            2000);
        var clinicalFindings = ValidateClinicalTextField(
            request.ClinicalFindings,
            "Khám lâm sàng",
            4000);
        var clinicalConclusion = ValidateClinicalTextField(
            request.ClinicalConclusion,
            "Nhận định & kết luận lâm sàng ban đầu",
            2000);
        var amendmentReason = ValidateClinicalTextField(
            request.AmendmentReason,
            "Lý do cập nhật",
            500);
        var treatmentPlan = ValidateClinicalTextField(
            request.TreatmentPlan,
            "Hướng xử trí / Kế hoạch điều trị",
            2000);
        var clinicalProgressionNote = ValidateClinicalTextField(
            request.ClinicalProgressionNote,
            "Diễn biến lâm sàng",
            2000);

        var v = request.VitalSigns;
        var bpSystolic = v?.BpSystolicMmhg ?? request.BpSystolicMmhg;
        var bpDiastolic = v?.BpDiastolicMmhg ?? request.BpDiastolicMmhg;
        var pulseBpm = v?.PulseBpm ?? request.PulseBpm;
        var temperatureC = v?.TemperatureC ?? request.TemperatureC;
        var spo2Percent = v?.Spo2Percent ?? request.Spo2Percent;
        var heightCm = v?.HeightCm ?? request.HeightCm;
        var weightKg = v?.WeightKg ?? request.WeightKg;

        if (bpSystolic.HasValue != bpDiastolic.HasValue)
        {
            throw new ValidationException("Huyết áp tâm thu và huyết áp tâm trương phải được nhập cùng nhau.");
        }

        if (bpSystolic is < 40 or > 300)
        {
            throw new ValidationException("Huyết áp tâm thu phải nằm trong khoảng 40–300 mmHg.");
        }

        if (bpDiastolic is < 20 or > 200)
        {
            throw new ValidationException("Huyết áp tâm trương phải nằm trong khoảng 20–200 mmHg.");
        }

        if (bpSystolic.HasValue && bpDiastolic.HasValue && bpSystolic.Value <= bpDiastolic.Value)
        {
            throw new ValidationException("Huyết áp tâm thu phải lớn hơn huyết áp tâm trương.");
        }

        if (pulseBpm is < 20 or > 300)
        {
            throw new ValidationException("Mạch phải nằm trong khoảng 20–300 lần/phút.");
        }

        if (temperatureC is < 30.0m or > 45.0m)
        {
            throw new ValidationException("Nhiệt độ cơ thể phải nằm trong khoảng 30.0–45.0 °C.");
        }

        if (spo2Percent is < 50 or > 100)
        {
            throw new ValidationException("Chỉ số SpO2 phải nằm trong khoảng 50–100%.");
        }

        if (heightCm is < 30.0m or > 250.0m)
        {
            throw new ValidationException("Chiều cao phải nằm trong khoảng 30–250 cm.");
        }

        if (weightKg is < 1.0m or > 500.0m)
        {
            throw new ValidationException("Cân nặng phải nằm trong khoảng 1–500 kg.");
        }

        var hasAnyText = presentingComplaint is not null ||
            symptomHistory is not null ||
            relevantHistoryAllergies is not null ||
            clinicalFindings is not null ||
            clinicalConclusion is not null ||
            treatmentPlan is not null ||
            clinicalProgressionNote is not null;

        var hasAnyVitalSign = bpSystolic.HasValue ||
            bpDiastolic.HasValue ||
            pulseBpm.HasValue ||
            temperatureC.HasValue ||
            spo2Percent.HasValue ||
            heightCm.HasValue ||
            weightKg.HasValue;

        if (!hasAnyText && !hasAnyVitalSign)
        {
            throw new ValidationException(
                "Vui lòng nhập ít nhất một thông tin triệu chứng, dấu hiệu sinh tồn hoặc nhận xét khám lâm sàng.");
        }

        return new ValidatedClinicalExaminationInput(
            PresentingComplaint: presentingComplaint,
            SymptomHistory: symptomHistory,
            RelevantHistoryAllergies: relevantHistoryAllergies,
            BpSystolicMmhg: bpSystolic,
            BpDiastolicMmhg: bpDiastolic,
            PulseBpm: pulseBpm,
            TemperatureC: temperatureC.HasValue
                ? Math.Round(temperatureC.Value, 1, MidpointRounding.AwayFromZero)
                : null,
            Spo2Percent: spo2Percent,
            HeightCm: heightCm.HasValue
                ? Math.Round(heightCm.Value, 1, MidpointRounding.AwayFromZero)
                : null,
            WeightKg: weightKg.HasValue
                ? Math.Round(weightKg.Value, 1, MidpointRounding.AwayFromZero)
                : null,
            ClinicalFindings: clinicalFindings,
            ClinicalConclusion: clinicalConclusion,
            AmendmentReason: amendmentReason,
            TreatmentPlan: treatmentPlan,
            ClinicalProgressionNote: clinicalProgressionNote);
    }

    private static ValidatedCreateDiagnosticOrderInput ValidateCreateDiagnosticOrderRequest(
        CreateDiagnosticOrderRequest? request,
        bool forceAdditionalInvocation = false)
    {
        if (request is null)
        {
            throw new ValidationException("Dữ liệu chỉ định cận lâm sàng không được để trống.");
        }

        if (request.ExpectedStateVersion is < 1)
        {
            throw new ValidationException("Phiên bản trạng thái (ExpectedStateVersion) phải lớn hơn hoặc bằng 1.");
        }

        if (request.ExpectedRevisionNo is < 1)
        {
            throw new ValidationException("Phiên bản hồ sơ bệnh án (ExpectedRevisionNo) phải lớn hơn hoặc bằng 1.");
        }

        if (request.FollowUpToOrderId is <= 0)
        {
            throw new ValidationException("ID phiếu chỉ định gốc (FollowUpToOrderId) phải lớn hơn 0.");
        }

        var topFollowUpOrderCode = NormalizeOptionalOrderCode(
            request.FollowUpToOrderCode,
            "Mã phiếu chỉ định gốc (FollowUpToOrderCode)");

        var clinicalNote = ValidateClinicalTextField(
            request.ClinicalNote,
            "Ghi chú lâm sàng",
            500);

        var additionalOrderReason = ValidateClinicalTextField(
            request.AdditionalOrderReason,
            "Lý do chỉ định bổ sung",
            500);

        var clinicalProgressionNote = ValidateClinicalTextField(
            request.ClinicalProgressionNote,
            "Diễn biến lâm sàng bổ sung",
            2000);

        IReadOnlyList<CreateDiagnosticOrderItemRequest> rawItems;
        if (request.Items is { Count: > 0 })
        {
            if (request.Items.Count > 10)
            {
                throw new ValidationException("Mỗi lần chỉ định tối đa 10 dịch vụ cận lâm sàng.");
            }

            rawItems = request.Items;
        }
        else if (request.ServiceId.HasValue || request.ServiceCode is not null)
        {
            rawItems =
            [
                new CreateDiagnosticOrderItemRequest(
                    ServiceId: request.ServiceId,
                    ServiceCode: request.ServiceCode,
                    Instruction: request.Instruction,
                    Priority: request.Priority,
                    RequiredForConclusion: request.RequiredForConclusion,
                    FollowUpToOrderId: request.FollowUpToOrderId,
                    FollowUpToOrderCode: request.FollowUpToOrderCode,
                    AdditionalOrderReason: request.AdditionalOrderReason,
                    PatientAccepted: request.PatientAccepted),
            ];
        }
        else
        {
            throw new ValidationException("Vui lòng chọn ít nhất một dịch vụ cận lâm sàng để chỉ định.");
        }

        var normalizedItems = new List<ValidatedDiagnosticOrderItemInput>(rawItems.Count);
        foreach (var item in rawItems)
        {
            if (item is null)
            {
                throw new ValidationException("Thông tin mục chỉ định cận lâm sàng không hợp lệ.");
            }

            if (item.ServiceId.HasValue && item.ServiceId.Value <= 0)
            {
                throw new ValidationException("ID dịch vụ cận lâm sàng phải lớn hơn 0.");
            }

            string? normalizedCode = null;
            if (item.ServiceCode is not null)
            {
                var trimmedCode = item.ServiceCode.Trim();
                if (trimmedCode.Length == 0)
                {
                    if (!item.ServiceId.HasValue)
                    {
                        throw new ValidationException("Mã dịch vụ cận lâm sàng không được để trống.");
                    }
                }
                else
                {
                    if (trimmedCode.Length > 40 || trimmedCode.Contains('<') || trimmedCode.Contains('>'))
                    {
                        throw new ValidationException("Mã dịch vụ cận lâm sàng không hợp lệ.");
                    }

                    normalizedCode = trimmedCode.ToUpperInvariant();
                }
            }

            if (!item.ServiceId.HasValue && string.IsNullOrWhiteSpace(normalizedCode))
            {
                throw new ValidationException("Vui lòng cung cấp ID hoặc mã dịch vụ cận lâm sàng.");
            }

            if (item.FollowUpToOrderId is <= 0)
            {
                throw new ValidationException("ID phiếu chỉ định gốc (FollowUpToOrderId) phải lớn hơn 0.");
            }

            var itemFollowUpOrderCode = NormalizeOptionalOrderCode(
                item.FollowUpToOrderCode,
                "Mã phiếu chỉ định gốc (FollowUpToOrderCode)");

            var itemAdditionalReason = ValidateClinicalTextField(
                item.AdditionalOrderReason,
                "Lý do chỉ định bổ sung",
                500);

            var hasItemFollowUp = item.FollowUpToOrderId.HasValue || itemFollowUpOrderCode is not null;
            var effectiveFollowUpId = hasItemFollowUp ? item.FollowUpToOrderId : request.FollowUpToOrderId;
            var effectiveFollowUpCode = hasItemFollowUp ? itemFollowUpOrderCode : topFollowUpOrderCode;
            var effectiveAdditionalReason = itemAdditionalReason ?? additionalOrderReason;

            var instruction = ValidateClinicalTextField(
                item.Instruction,
                "Chỉ dẫn cận lâm sàng",
                1000);

            var priority = NormalizeDiagnosticOrderPriority(item.Priority);
            var requiredForConclusion = item.RequiredForConclusion ?? true;
            var effectiveAccepted = item.PatientAccepted ?? request.PatientAccepted;

            normalizedItems.Add(new ValidatedDiagnosticOrderItemInput(
                ServiceId: item.ServiceId,
                ServiceCode: normalizedCode,
                Instruction: instruction,
                Priority: priority,
                RequiredForConclusion: requiredForConclusion,
                FollowUpToOrderId: effectiveFollowUpId,
                FollowUpToOrderCode: effectiveFollowUpCode,
                AdditionalOrderReason: effectiveAdditionalReason,
                PatientAccepted: effectiveAccepted));
        }

        var isAdditionalOrder = forceAdditionalInvocation ||
            request.IsAdditionalOrder == true ||
            request.FollowUpToOrderId.HasValue ||
            topFollowUpOrderCode is not null ||
            additionalOrderReason is not null ||
            clinicalProgressionNote is not null ||
            normalizedItems.Any(i =>
                i.FollowUpToOrderId.HasValue ||
                i.FollowUpToOrderCode is not null ||
                i.AdditionalOrderReason is not null);

        return new ValidatedCreateDiagnosticOrderInput(
            Items: normalizedItems,
            ExpectedStateVersion: request.ExpectedStateVersion,
            ExpectedRevisionNo: request.ExpectedRevisionNo,
            TransitionToAwaitingResults: request.TransitionToAwaitingResults == true,
            ClinicalNote: clinicalNote,
            IsAdditionalOrder: isAdditionalOrder,
            AdditionalOrderReason: additionalOrderReason,
            ClinicalProgressionNote: clinicalProgressionNote,
            FollowUpToOrderId: request.FollowUpToOrderId,
            FollowUpToOrderCode: topFollowUpOrderCode);
    }

    private static string? NormalizeOptionalOrderCode(string? rawOrderCode, string fieldLabel)
    {
        if (string.IsNullOrWhiteSpace(rawOrderCode))
        {
            return null;
        }

        var trimmed = rawOrderCode.Trim();
        if (trimmed.Length > 40 || trimmed.Contains('<') || trimmed.Contains('>'))
        {
            throw new ValidationException($"{fieldLabel} không hợp lệ.");
        }

        return trimmed.ToUpperInvariant();
    }

    private static string NormalizeDiagnosticOrderPriority(string? rawPriority)
    {
        if (string.IsNullOrWhiteSpace(rawPriority))
        {
            return "NORMAL";
        }

        var normalized = rawPriority.Trim().ToUpperInvariant();
        return normalized switch
        {
            "NORMAL" or "STANDARD" or "ROUTINE" => "NORMAL",
            "URGENT" => "URGENT",
            "STAT" => "STAT",
            _ => throw new ValidationException(
                "Mức độ ưu tiên chỉ định cận lâm sàng không hợp lệ. Chỉ chấp nhận NORMAL, URGENT hoặc STAT."),
        };
    }

    private static ValidatedGetDiagnosticResultsFilter ValidateGetDiagnosticResultsRequest(
        GetDiagnosticResultsRequest? request)
    {
        if (request is null)
        {
            return new ValidatedGetDiagnosticResultsFilter(null, null, false, null, null);
        }

        string? normalizedCategory = null;
        if (!string.IsNullOrWhiteSpace(request.Category))
        {
            var rawCat = request.Category.Trim().ToUpperInvariant();
            if (rawCat != "ALL")
            {
                if (rawCat is not ("LABORATORY" or "IMAGING" or "FUNCTIONAL"))
                {
                    throw new ValidationException(
                        "Nhóm dịch vụ cận lâm sàng lọc không hợp lệ. Chỉ chấp nhận ALL, LABORATORY, IMAGING hoặc FUNCTIONAL.");
                }

                normalizedCategory = rawCat;
            }
        }

        string? normalizedStatus = null;
        if (!string.IsNullOrWhiteSpace(request.Status))
        {
            var rawStatus = request.Status.Trim().ToUpperInvariant();
            if (rawStatus != "ALL")
            {
                if (rawStatus is not ("ORDERED" or "CONFIRMED" or "IN_PROGRESS" or "COMPLETED" or "PERFORMED_AWAITING_RESULT" or "FINALIZED" or "VERIFIED" or "READY" or "PENDING" or "CANCELLED"))
                {
                    throw new ValidationException("Trạng thái lọc kết quả cận lâm sàng không hợp lệ.");
                }

                normalizedStatus = rawStatus;
            }
        }

        if (request.OrderId is <= 0)
        {
            throw new ValidationException("ID phiếu chỉ định cận lâm sàng phải lớn hơn 0.");
        }

        string? normalizedOrderCode = null;
        if (!string.IsNullOrWhiteSpace(request.OrderCode))
        {
            var trimmedCode = request.OrderCode.Trim();
            if (trimmedCode.Length > 40 || trimmedCode.Contains('<') || trimmedCode.Contains('>'))
            {
                throw new ValidationException("Mã phiếu chỉ định cận lâm sàng không hợp lệ.");
            }

            normalizedOrderCode = trimmedCode.ToUpperInvariant();
        }

        return new ValidatedGetDiagnosticResultsFilter(
            Category: normalizedCategory,
            Status: normalizedStatus,
            ReadyOnly: request.ReadyOnly,
            OrderId: request.OrderId,
            OrderCode: normalizedOrderCode);
    }

    private static ValidatedReviewDiagnosticResultsInput ValidateReviewDiagnosticResultsRequest(
        ReviewDiagnosticResultsRequest? request)
    {
        if (request is null)
        {
            return new ValidatedReviewDiagnosticResultsInput(
                OrderIds: [],
                OrderCodes: [],
                ClinicalInterpretation: null,
                ClinicalConclusion: null,
                AmendmentReason: null,
                ExpectedStateVersion: null,
                ExpectedRevisionNo: null);
        }

        if (request.ExpectedStateVersion is < 1)
        {
            throw new ValidationException("Phiên bản trạng thái (ExpectedStateVersion) phải lớn hơn hoặc bằng 1.");
        }

        if (request.ExpectedRevisionNo is < 1)
        {
            throw new ValidationException("Phiên bản bệnh án (ExpectedRevisionNo) phải lớn hơn hoặc bằng 1.");
        }

        var orderIds = new List<long>();
        if (request.OrderIds is not null)
        {
            if (request.OrderIds.Count > 20)
            {
                throw new ValidationException(
                    "Tối đa 20 phiếu chỉ định cận lâm sàng trong một lần xác nhận xem xét.");
            }

            var seenIds = new HashSet<long>();
            foreach (var id in request.OrderIds)
            {
                if (id <= 0)
                {
                    throw new ValidationException("ID phiếu chỉ định cận lâm sàng phải lớn hơn 0.");
                }

                if (!seenIds.Add(id))
                {
                    throw new ValidationException(
                        "Danh sách ID phiếu chỉ định cận lâm sàng chứa phần tử trùng lặp.");
                }

                orderIds.Add(id);
            }
        }

        var orderCodes = new List<string>();
        if (request.OrderCodes is not null)
        {
            if (request.OrderCodes.Count > 20)
            {
                throw new ValidationException(
                    "Tối đa 20 mã phiếu chỉ định cận lâm sàng trong một lần xác nhận xem xét.");
            }

            var seenCodes = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var rawCode in request.OrderCodes)
            {
                if (string.IsNullOrWhiteSpace(rawCode))
                {
                    throw new ValidationException("Mã phiếu chỉ định cận lâm sàng không được để trống.");
                }

                var trimmed = rawCode.Trim();
                if (trimmed.Length > 40 || trimmed.Contains('<') || trimmed.Contains('>'))
                {
                    throw new ValidationException("Mã phiếu chỉ định cận lâm sàng không hợp lệ.");
                }

                var normalizedCode = trimmed.ToUpperInvariant();
                if (!seenCodes.Add(normalizedCode))
                {
                    throw new ValidationException(
                        "Danh sách mã phiếu chỉ định cận lâm sàng chứa phần tử trùng lặp.");
                }

                orderCodes.Add(normalizedCode);
            }
        }

        var clinicalInterpretation = ValidateClinicalTextField(
            request.ClinicalInterpretation ?? request.ReviewNote,
            "Nhận định kết quả cận lâm sàng",
            2000);

        if (request.ClinicalConclusion is not null &&
            string.IsNullOrWhiteSpace(request.ClinicalConclusion) &&
            request.ClinicalConclusion.Length > 0)
        {
            throw new ValidationException("Kết luận lâm sàng phải có tối thiểu 3 ký tự.");
        }

        var clinicalConclusion = ValidateClinicalTextField(
            request.ClinicalConclusion,
            "Kết luận lâm sàng",
            2000);

        if (clinicalConclusion is not null && clinicalConclusion.Length < 3)
        {
            throw new ValidationException("Kết luận lâm sàng phải có tối thiểu 3 ký tự.");
        }

        var amendmentReason = ValidateClinicalTextField(
            request.AmendmentReason,
            "Lý do cập nhật",
            500);

        return new ValidatedReviewDiagnosticResultsInput(
            OrderIds: orderIds,
            OrderCodes: orderCodes,
            ClinicalInterpretation: clinicalInterpretation,
            ClinicalConclusion: clinicalConclusion,
            AmendmentReason: amendmentReason,
            ExpectedStateVersion: request.ExpectedStateVersion,
            ExpectedRevisionNo: request.ExpectedRevisionNo);
    }

    private static ValidatedDiagnosisInput ValidateRecordDiagnosisRequest(RecordDiagnosisRequest? request)
    {
        if (request is null)
        {
            throw new ValidationException("Dữ liệu ghi nhận chẩn đoán và kết luận lâm sàng không được để trống.");
        }

        if (request.ExpectedStateVersion is < 1)
        {
            throw new ValidationException("Phiên bản trạng thái (ExpectedStateVersion) phải lớn hơn hoặc bằng 1.");
        }

        if (request.ExpectedRevisionNo is < 1)
        {
            throw new ValidationException("Phiên bản bệnh án (ExpectedRevisionNo) phải lớn hơn hoặc bằng 1.");
        }

        if (request.ClinicalConclusion is not null &&
            string.IsNullOrWhiteSpace(request.ClinicalConclusion) &&
            request.ClinicalConclusion.Length > 0)
        {
            throw new ValidationException("Kết luận lâm sàng phải có tối thiểu 3 ký tự.");
        }

        var clinicalConclusion = ValidateClinicalTextField(
            request.ClinicalConclusion,
            "Kết luận lâm sàng",
            2000);

        if (clinicalConclusion is not null && clinicalConclusion.Length < 3)
        {
            throw new ValidationException("Kết luận lâm sàng phải có tối thiểu 3 ký tự.");
        }

        var clinicalFindings = ValidateClinicalTextField(
            request.ClinicalFindings,
            "Khám lâm sàng",
            4000);
        var differentialNotes = ValidateClinicalTextField(
            request.DifferentialNotes,
            "Ghi chú chẩn đoán phân biệt",
            1000);
        var lifestyleInstructions = ValidateClinicalTextField(
            request.LifestyleInstructions,
            "Dặn dò sinh hoạt",
            1000);
        var treatmentPlan = ValidateClinicalTextField(
            request.TreatmentPlan,
            "Hướng xử trí / Kế hoạch điều trị",
            2000);
        var clinicalProgressionNote = ValidateClinicalTextField(
            request.ClinicalProgressionNote,
            "Diễn biến lâm sàng",
            2000);
        var warningSigns = ValidateClinicalTextField(
            request.WarningSigns,
            "Dấu hiệu cảnh báo",
            1000);
        var amendmentReason = ValidateClinicalTextField(
            request.AmendmentReason,
            "Lý do cập nhật",
            500);
        var primaryClinicalDiagnosis = ValidateClinicalTextField(
            request.PrimaryClinicalDiagnosis,
            "Chẩn đoán lâm sàng chính",
            500);

        var defaultStatus = request.IsConfirmed == false ? "PRELIMINARY" : "CONFIRMED";
        if (!string.IsNullOrWhiteSpace(request.DiagnosisStatus))
        {
            var normalizedReqStatus = request.DiagnosisStatus.Trim().ToUpperInvariant();
            if (normalizedReqStatus is not ("PRELIMINARY" or "PROVISIONAL" or "CONFIRMED"))
            {
                throw new ValidationException("Trạng thái chẩn đoán chỉ chấp nhận PRELIMINARY, PROVISIONAL hoặc CONFIRMED.");
            }

            defaultStatus = normalizedReqStatus;
        }

        var rawItems = new List<RecordDiagnosisItemRequest>();
        if (request.Diagnoses is not null && request.Diagnoses.Count > 0)
        {
            if (request.Diagnoses.Count == 1 && request.Diagnoses[0] is not null && request.Diagnoses[0].IsPrimary is null)
            {
                rawItems.Add(request.Diagnoses[0] with { IsPrimary = true });
            }
            else
            {
                rawItems.AddRange(request.Diagnoses);
            }
        }
        else
        {
            if (request.PrimaryIcd10CodeId.HasValue || !string.IsNullOrWhiteSpace(request.PrimaryIcd10Code))
            {
                rawItems.Add(new RecordDiagnosisItemRequest(
                    Icd10CodeId: request.PrimaryIcd10CodeId,
                    Code: request.PrimaryIcd10Code,
                    IsPrimary: true,
                    ClinicalDiagnosis: primaryClinicalDiagnosis,
                    Status: defaultStatus));
            }

            if (request.SecondaryIcd10CodeIds is not null)
            {
                foreach (var secId in request.SecondaryIcd10CodeIds)
                {
                    rawItems.Add(new RecordDiagnosisItemRequest(
                        Icd10CodeId: secId,
                        IsPrimary: false,
                        Status: defaultStatus));
                }
            }

            if (request.SecondaryIcd10Codes is not null)
            {
                foreach (var secCode in request.SecondaryIcd10Codes)
                {
                    if (!string.IsNullOrWhiteSpace(secCode))
                    {
                        rawItems.Add(new RecordDiagnosisItemRequest(
                            Code: secCode,
                            IsPrimary: false,
                            Status: defaultStatus));
                    }
                }
            }
        }

        if (rawItems.Count == 0)
        {
            throw new ValidationException("Vui lòng chọn ít nhất một chẩn đoán bệnh chính (ICD-10).");
        }

        if (rawItems.Count > 11)
        {
            throw new ValidationException("Tối đa 1 chẩn đoán chính và 10 chẩn đoán bệnh kèm theo.");
        }
        foreach (var item in rawItems)
        {
            if (item is null)
            {
                throw new ValidationException("Mục chẩn đoán không hợp lệ.");
            }
        }

        var primaryCount = rawItems.Count(i => i.IsPrimary == true);
        if (primaryCount == 0)
        {
            throw new ValidationException("Phải có đúng 1 chẩn đoán chính (isPrimary = true).");
        }

        if (primaryCount > 1)
        {
            throw new ValidationException("Chỉ được phép chọn tối đa 1 chẩn đoán chính (isPrimary = true).");
        }

        var seenIds = new HashSet<long>();
        var seenCodes = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var validatedItems = new List<ValidatedDiagnosisItemInput>(rawItems.Count);

        foreach (var item in rawItems)
        {
            var rawCode = !string.IsNullOrWhiteSpace(item.Code) ? item.Code : item.Icd10Code;
            var hasId = item.Icd10CodeId.HasValue;
            var hasCode = !string.IsNullOrWhiteSpace(rawCode);

            if (!hasId && !hasCode)
            {
                throw new ValidationException("Mỗi mục chẩn đoán phải có mã ICD-10 (code) hoặc ID danh mục (icd10CodeId).");
            }

            if (item.Icd10CodeId is <= 0)
            {
                throw new ValidationException("Mã định danh ICD-10 (icd10CodeId) phải lớn hơn 0.");
            }

            string? normalizedCode = null;
            if (hasCode)
            {
                normalizedCode = rawCode!.Trim().ToUpperInvariant();
                if (normalizedCode.Length > 20 || !Icd10CodeRegex.IsMatch(normalizedCode))
                {
                    throw new ValidationException($"Mã ICD-10 '{rawCode.Trim()}' không hợp lệ (ví dụ: K29.5, I10).");
                }
            }

            if (hasId && !seenIds.Add(item.Icd10CodeId!.Value))
            {
                throw new ValidationException("Danh sách chẩn đoán không được chứa mã bệnh ICD-10 trùng lặp.");
            }

            if (normalizedCode is not null && !seenCodes.Add(normalizedCode))
            {
                throw new ValidationException("Danh sách chẩn đoán không được chứa mã bệnh ICD-10 trùng lặp.");
            }

            var itemName = ValidateClinicalTextField(item.Name, "Tên chẩn đoán ICD-10", 300);
            var itemClinicalDiagnosis = ValidateClinicalTextField(item.ClinicalDiagnosis, "Chẩn đoán lâm sàng", 500);

            var itemStatus = defaultStatus;
            if (!string.IsNullOrWhiteSpace(item.Status))
            {
                var normalizedItemStatus = item.Status.Trim().ToUpperInvariant();
                if (normalizedItemStatus is not ("PRELIMINARY" or "PROVISIONAL" or "CONFIRMED"))
                {
                    throw new ValidationException("Trạng thái chẩn đoán chỉ chấp nhận PRELIMINARY, PROVISIONAL hoặc CONFIRMED.");
                }

                itemStatus = normalizedItemStatus;
            }

            validatedItems.Add(new ValidatedDiagnosisItemInput(
                Icd10CodeId: item.Icd10CodeId,
                Code: normalizedCode,
                Name: itemName,
                IsPrimary: item.IsPrimary == true,
                ClinicalDiagnosis: itemClinicalDiagnosis,
                Status: itemStatus));
        }

        var orderedItems = validatedItems
            .OrderByDescending(i => i.IsPrimary)
            .ToList();

        return new ValidatedDiagnosisInput(
            Items: orderedItems,
            PrimaryClinicalDiagnosis: primaryClinicalDiagnosis,
            ClinicalConclusion: clinicalConclusion,
            ClinicalFindings: clinicalFindings,
            DifferentialNotes: differentialNotes,
            LifestyleInstructions: lifestyleInstructions,
            WarningSigns: warningSigns,
            AmendmentReason: amendmentReason,
            TreatmentPlan: treatmentPlan);
    }

    private static ValidatedCompleteVisitInput ValidateCompleteVisitRequest(
        CompleteVisitRequest? request,
        DateOnly todayLocal)
    {
        if (request is null)
        {
            return new ValidatedCompleteVisitInput(
                ClinicalConclusion: null,
                DischargeInstructions: null,
                FollowUpInstructions: null,
                FollowUpDate: null,
                WarningSigns: null,
                CompletionNote: null,
                ConfirmNoPrescription: null,
                ExpectedStateVersion: null,
                ExpectedRevisionNo: null,
                CloseUndecidedOptionalOrders: null,
                OverdueReturnApprovalNote: null,
                ExpectedResultSnapshot: null);
        }

        if (request.ExpectedStateVersion is < 1)
        {
            throw new ValidationException("Phiên bản trạng thái (ExpectedStateVersion) phải lớn hơn hoặc bằng 1.");
        }

        if (request.ExpectedRevisionNo is < 1)
        {
            throw new ValidationException("Phiên bản bệnh án (ExpectedRevisionNo) phải lớn hơn hoặc bằng 1.");
        }

        var clinicalConclusion = ValidateClinicalTextField(
            request.ClinicalConclusion,
            "Kết luận lâm sàng",
            2000);

        if (clinicalConclusion is not null && clinicalConclusion.Length < 3)
        {
            throw new ValidationException("Kết luận lâm sàng phải có ít nhất 3 ký tự.");
        }

        var dischargeInstructions = ValidateClinicalTextField(
            request.DischargeInstructions,
            "Hướng dẫn điều trị / dặn dò xuất viện",
            2000);
        var followUpInstructions = ValidateClinicalTextField(
            request.FollowUpInstructions,
            "Hướng dẫn tái khám",
            1000);
        var warningSigns = ValidateClinicalTextField(
            request.WarningSigns,
            "Dấu hiệu cảnh báo cần tái khám ngay",
            1000);
        var completionNote = ValidateClinicalTextField(
            request.CompletionNote ?? request.Notes,
            "Ghi chú hoàn tất lượt khám",
            500);
        var overdueApprovalNote = ValidateClinicalTextField(
            request.OverdueReturnApprovalNote,
            "Ghi chú xác nhận chuyên môn kết quả cận lâm sàng quá hạn",
            500);

        if (request.FollowUpDate.HasValue && request.FollowUpDate.Value <= todayLocal)
        {
            throw new ValidationException("Ngày hẹn tái khám phải sau ngày khám hiện tại.");
        }

        return new ValidatedCompleteVisitInput(
            ClinicalConclusion: clinicalConclusion,
            DischargeInstructions: dischargeInstructions,
            FollowUpInstructions: followUpInstructions,
            FollowUpDate: request.FollowUpDate,
            WarningSigns: warningSigns,
            CompletionNote: completionNote,
            ConfirmNoPrescription: request.ConfirmNoPrescription,
            ExpectedStateVersion: request.ExpectedStateVersion,
            ExpectedRevisionNo: request.ExpectedRevisionNo,
            CloseUndecidedOptionalOrders: request.CloseUndecidedOptionalOrders,
            OverdueReturnApprovalNote: overdueApprovalNote,
            ExpectedResultSnapshot: request.ExpectedResultSnapshot);
    }

    private async Task<List<ResolvedDiagnosisItem>> ResolveAndValidateDiagnosisItemsAsync(
        ValidatedDiagnosisInput validated,
        CancellationToken ct)
    {
        var catalogRows = await _db.Icd10Codes
            .AsNoTracking()
            .ToListAsync(ct);

        if (catalogRows.Count == 0)
        {
            throw new ValidationException("Danh mục mã bệnh ICD-10 chưa được cấu hình trên hệ thống.");
        }

        var resolved = new List<ResolvedDiagnosisItem>(validated.Items.Count);
        var byId = catalogRows.ToDictionary(c => c.Id);
        var byCode = catalogRows
            .Where(c => !string.IsNullOrWhiteSpace(c.Code))
            .GroupBy(c => c.Code!.Trim().ToUpperInvariant(), StringComparer.OrdinalIgnoreCase)
            .ToDictionary(g => g.Key, g => g.First(), StringComparer.OrdinalIgnoreCase);

        var seenIds = new HashSet<long>();
        var seenCodes = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        foreach (var item in validated.Items)
        {
            Icd10Code? matchedById = null;
            Icd10Code? matchedByCode = null;

            if (item.Icd10CodeId.HasValue &&
                !byId.TryGetValue(item.Icd10CodeId.Value, out matchedById))
            {
                throw new ValidationException(
                    $"Không tìm thấy mã bệnh ICD-10 có ID = {item.Icd10CodeId.Value} trong danh mục.");
            }

            if (!string.IsNullOrWhiteSpace(item.Code) &&
                !byCode.TryGetValue(item.Code, out matchedByCode))
            {
                throw new ValidationException(
                    $"Mã bệnh ICD-10 '{item.Code}' không tồn tại trong danh mục hệ thống.");
            }

            if (matchedById is not null &&
                matchedByCode is not null &&
                matchedById.Id != matchedByCode.Id)
            {
                throw new ValidationException(
                    $"Mã ICD-10 '{item.Code}' không khớp với ID danh mục {item.Icd10CodeId!.Value} ({matchedById.Code}).");
            }

            var matched = matchedById ?? matchedByCode
                ?? throw new ValidationException("Vui lòng chọn mã bệnh ICD-10 hợp lệ từ danh mục hệ thống.");
            var matchedCode = matched.Code?.Trim().ToUpperInvariant() ?? item.Code ?? string.Empty;

            if (matched.IsSelectable == false)
            {
                throw new ValidationException(
                    $"Mã ICD-10 '{matchedCode}' là nhóm chương/mục không được phép chọn trực tiếp (is_selectable = false).");
            }

            if (item.IsPrimary && matched.NotPrimaryDx == true)
            {
                throw new ValidationException(
                    $"Mã ICD-10 '{matchedCode}' không được phép chọn làm chẩn đoán chính (not_primary_dx = true).");
            }

            var resolvedId = matched.Id;
            var resolvedCode = matchedCode;
            var resolvedName = !string.IsNullOrWhiteSpace(item.Name)
                ? item.Name
                : (matched.NameVi?.Trim() ?? matchedCode);
            var resolvedVersion = !string.IsNullOrWhiteSpace(matched.CatalogVersion)
                ? matched.CatalogVersion.Trim()
                : "ICD-10-VN";

            if (!seenIds.Add(resolvedId))
            {
                throw new ValidationException("Danh sách chẩn đoán không được chứa mã bệnh ICD-10 trùng lặp.");
            }

            if (!seenCodes.Add(resolvedCode))
            {
                throw new ValidationException("Danh sách chẩn đoán không được chứa mã bệnh ICD-10 trùng lặp.");
            }

            var clinicalDiagnosis = item.ClinicalDiagnosis;
            if (item.IsPrimary && string.IsNullOrWhiteSpace(clinicalDiagnosis))
            {
                clinicalDiagnosis = validated.PrimaryClinicalDiagnosis
                    ?? validated.ClinicalConclusion
                    ?? resolvedName;
            }

            resolved.Add(new ResolvedDiagnosisItem(
                Icd10CodeId: resolvedId,
                CodeSnapshot: resolvedCode,
                NameSnapshot: resolvedName,
                CatalogVersion: resolvedVersion,
                IsPrimary: item.IsPrimary,
                ClinicalDiagnosis: clinicalDiagnosis,
                Status: item.Status));
        }

        return resolved;
    }

    private static string RemoveVietnameseDiacritics(string text)
    {
        if (string.IsNullOrWhiteSpace(text))
        {
            return string.Empty;
        }

        var normalized = text.Normalize(NormalizationForm.FormD);
        var sb = new StringBuilder(normalized.Length);

        foreach (var ch in normalized)
        {
            var category = CharUnicodeInfo.GetUnicodeCategory(ch);
            if (category == UnicodeCategory.NonSpacingMark)
            {
                continue;
            }

            sb.Append(ch switch
            {
                'đ' => 'd',
                'Đ' => 'D',
                _ => ch,
            });
        }

        return sb.ToString().Normalize(NormalizationForm.FormC);
    }

    private static string? ValidateClinicalTextField(
        string? rawValue,
        string fieldLabel,
        int maxLength)
    {
        if (string.IsNullOrWhiteSpace(rawValue))
        {
            return null;
        }

        var trimmed = rawValue.Trim();
        if (trimmed.Contains('<') || trimmed.Contains('>'))
        {
            throw new ValidationException($"{fieldLabel} không được chứa ký tự < hoặc >.");
        }

        if (trimmed.Length > maxLength)
        {
            throw new ValidationException($"{fieldLabel} tối đa {maxLength} ký tự.");
        }

        return trimmed;
    }

    private static string? SerializeVitalSigns(
        int? bpSystolic,
        int? bpDiastolic,
        int? pulseBpm,
        decimal? temperatureC,
        int? spo2Percent,
        decimal? heightCm,
        decimal? weightKg)
    {
        if (!bpSystolic.HasValue &&
            !bpDiastolic.HasValue &&
            !pulseBpm.HasValue &&
            !temperatureC.HasValue &&
            !spo2Percent.HasValue &&
            !heightCm.HasValue &&
            !weightKg.HasValue)
        {
            return null;
        }

        var payload = new Dictionary<string, object>();
        if (bpSystolic.HasValue)
        {
            payload["bp_systolic_mmhg"] = bpSystolic.Value;
        }

        if (bpDiastolic.HasValue)
        {
            payload["bp_diastolic_mmhg"] = bpDiastolic.Value;
        }

        if (pulseBpm.HasValue)
        {
            payload["pulse_bpm"] = pulseBpm.Value;
        }

        if (temperatureC.HasValue)
        {
            payload["temperature_c"] = Math.Round(temperatureC.Value, 1, MidpointRounding.AwayFromZero);
        }

        if (spo2Percent.HasValue)
        {
            payload["spo2_percent"] = spo2Percent.Value;
        }

        if (heightCm.HasValue)
        {
            payload["height_cm"] = Math.Round(heightCm.Value, 1, MidpointRounding.AwayFromZero);
        }

        if (weightKg.HasValue)
        {
            payload["weight_kg"] = Math.Round(weightKg.Value, 1, MidpointRounding.AwayFromZero);
        }

        return JsonSerializer.Serialize(payload);
    }

    private Task<DoctorAccessContext> EnsureDoctorAccessAsync(
        long actorUserId,
        DateTime nowUtc,
        bool requireWritePermission,
        CancellationToken ct)
        => EnsureDoctorAccessAsync(
            actorUserId,
            nowUtc,
            requireWritePermission ? PermissionMedicalRecordWrite : null,
            ct);

    private async Task<DoctorAccessContext> EnsureDoctorAccessAsync(
        long actorUserId,
        DateTime nowUtc,
        string? requiredPermission,
        CancellationToken ct)
    {
        var actorUser = await _db.Users
            .AsNoTracking()
            .FirstOrDefaultAsync(u => u.Id == actorUserId, ct)
            ?? throw new NotFoundException("User", actorUserId);

        if (actorUser.AccountStatus != AccountStatus.ACTIVE)
        {
            throw new ForbiddenException("Tài khoản bác sĩ không ở trạng thái hoạt động.");
        }

        if (actorUser.LockedUntil.HasValue && actorUser.LockedUntil.Value > nowUtc)
        {
            throw new ForbiddenException("Tài khoản bác sĩ đang bị tạm khóa.");
        }

        var actorRoleIds = (await _db.UserRoles
            .AsNoTracking()
            .Where(ur => ur.UserId == actorUserId)
            .Select(ur => ur.RoleId)
            .ToListAsync(ct))
            .ToHashSet();

        var actorRoleCodes = await _db.Roles
            .AsNoTracking()
            .Where(r => actorRoleIds.Contains(r.Id))
            .Select(r => r.Code)
            .ToListAsync(ct);

        if (!actorRoleCodes.Any(c => string.Equals(c, DoctorRoleCode, StringComparison.OrdinalIgnoreCase)))
        {
            throw new ForbiddenException("Người dùng không có quyền truy cập không gian khám lâm sàng của Bác sĩ.");
        }

        var actorStaff = await _db.Staff
            .AsNoTracking()
            .FirstOrDefaultAsync(s => s.UserId == actorUserId, ct);

        if (actorStaff is null || !actorStaff.HospitalId.HasValue)
        {
            throw new ForbiddenException("Tài khoản bác sĩ chưa được gán cơ sở y tế.");
        }

        if (!string.Equals(actorStaff.Status, "ACTIVE", StringComparison.OrdinalIgnoreCase))
        {
            throw new ForbiddenException("Hồ sơ nhân sự của bác sĩ đã ngừng hoạt động.");
        }

        var actorDoctor = await _db.Doctors
            .AsNoTracking()
            .Include(d => d.Staff)
            .Include(d => d.Specialty)
            .FirstOrDefaultAsync(d => d.StaffId == actorStaff.Id, ct)
            ?? throw new ForbiddenException("Tài khoản chưa được liên kết với hồ sơ bác sĩ lâm sàng.");

        if (!actorDoctor.IsActive)
        {
            throw new ForbiddenException("Hồ sơ hành nghề của bác sĩ hiện đang tạm ngừng hoạt động.");
        }

        if (actorDoctor.HospitalId.HasValue &&
            actorDoctor.HospitalId.Value != actorStaff.HospitalId.Value)
        {
            throw new ForbiddenException("Hồ sơ bác sĩ không thuộc cùng cơ sở y tế với hồ sơ nhân sự.");
        }

        var hospitalId = actorDoctor.HospitalId ?? actorStaff.HospitalId.Value;

        var hospital = await _db.Hospitals
            .AsNoTracking()
            .FirstOrDefaultAsync(h => h.Id == hospitalId, ct)
            ?? throw new NotFoundException("Hospital", hospitalId);

        if (hospital.IsActive == false)
        {
            throw new ForbiddenException("Cơ sở y tế được gán cho bác sĩ hiện đang ngừng hoạt động.");
        }

        var allPermissions = await _db.Permissions
            .AsNoTracking()
            .ToListAsync(ct);

        var allRolePermissions = await _db.RolePermissions
            .AsNoTracking()
            .ToListAsync(ct);

        var permissionsById = allPermissions.ToDictionary(p => p.Id, p => p.Code);

        var actorPermissions = allRolePermissions
            .Where(rp => actorRoleIds.Contains(rp.RoleId) && permissionsById.ContainsKey(rp.PermissionId))
            .Select(rp => permissionsById[rp.PermissionId])
            .ToHashSet(StringComparer.OrdinalIgnoreCase);

        if (!actorPermissions.Overlaps(AllowedWorkspacePermissions))
        {
            throw new ForbiddenException(
                "Tài khoản bác sĩ chưa được cấp quyền truy cập không gian khám lâm sàng.");
        }

        if (string.Equals(requiredPermission, PermissionMedicalRecordWrite, StringComparison.OrdinalIgnoreCase) &&
            !actorPermissions.Contains(PermissionMedicalRecordWrite))
        {
            throw new ForbiddenException(
                "Bác sĩ không có quyền mở hoặc cập nhật hồ sơ khám lâm sàng.");
        }

        if (string.Equals(requiredPermission, PermissionDiagnosticOrder, StringComparison.OrdinalIgnoreCase) &&
            !actorPermissions.Contains(PermissionDiagnosticOrder))
        {
            throw new ForbiddenException(
                "Bác sĩ không có quyền chỉ định cận lâm sàng.");
        }

        if (string.Equals(requiredPermission, PermissionPrescriptionIssue, StringComparison.OrdinalIgnoreCase) &&
            !actorPermissions.Contains(PermissionPrescriptionIssue))
        {
            throw new ForbiddenException(
                "Bác sĩ không có quyền kê đơn thuốc.");
        }

        return new DoctorAccessContext(hospital, actorStaff, actorDoctor, actorPermissions);
    }

    private async Task<ResolvedVisitWorkspaceContext> ResolveAndAuthorizeVisitContextAsync(
        DoctorAccessContext doctorAccess,
        long? numericId,
        string? code,
        bool isQueuePrefix,
        string rawIdOrCode,
        CancellationToken ct,
        bool acquireWriteLocks = false,
        bool lockHospitalDiagnosticPoints = false,
        bool lockVisitPrescriptions = false,
        bool includeChargeAndPaymentLocks = false)
    {
        if (acquireWriteLocks)
        {
            await AcquireWorkspaceWriteLocksAsync(
                doctorAccess.Hospital.Id,
                numericId,
                code,
                isQueuePrefix,
                lockHospitalDiagnosticPoints,
                lockVisitPrescriptions,
                includeChargeAndPaymentLocks,
                ct);

            if (_db is DbContext trackerCtx &&
                !string.Equals(trackerCtx.Database.ProviderName, "Microsoft.EntityFrameworkCore.InMemory", StringComparison.Ordinal))
            {
                trackerCtx.ChangeTracker.Clear();
            }
        }

        Visit? visit = null;
        QueueEntry? explicitQueueEntry = null;

        if (numericId.HasValue && isQueuePrefix)
        {
            explicitQueueEntry = await _db.QueueEntries
                .FirstOrDefaultAsync(q => q.Id == numericId.Value, ct)
                ?? throw new NotFoundException("Không tìm thấy lượt xếp hàng khám.");

            if (!ClinicalQueueRules.IsClinicalExaminationQueueType(explicitQueueEntry.QueueType))
            {
                throw new ConflictException("Chỉ hỗ trợ mở không gian khám lâm sàng từ lượt xếp hàng khám của Bác sĩ.");
            }

            visit = await ResolveVisitFromQueueEntryAsync(explicitQueueEntry, ct);
        }
        else if (numericId.HasValue)
        {
            visit = await _db.Visits.FirstOrDefaultAsync(v => v.Id == numericId.Value, ct);
            if (visit is null)
            {
                var candidateQueueEntry = await _db.QueueEntries
                    .FirstOrDefaultAsync(q => q.Id == numericId.Value, ct);

                if (candidateQueueEntry is not null)
                {
                    if (!ClinicalQueueRules.IsClinicalExaminationQueueType(candidateQueueEntry.QueueType))
                    {
                        throw new ConflictException("Chỉ hỗ trợ mở không gian khám lâm sàng từ lượt xếp hàng khám của Bác sĩ.");
                    }

                    explicitQueueEntry = candidateQueueEntry;
                    visit = await ResolveVisitFromQueueEntryAsync(candidateQueueEntry, ct);
                }
                else
                {
                    await ThrowIfScheduledAppointmentNotCheckedInAsync(doctorAccess, numericId, null, ct);
                    throw new NotFoundException("Visit", rawIdOrCode.Trim());
                }
            }
        }
        else if (!string.IsNullOrEmpty(code))
        {
            visit = await _db.Visits
                .FirstOrDefaultAsync(v => v.VisitCode != null && v.VisitCode.ToUpper() == code, ct);

            if (visit is null &&
                code.StartsWith("VIS-", StringComparison.OrdinalIgnoreCase) &&
                long.TryParse(code.AsSpan(4), NumberStyles.None, CultureInfo.InvariantCulture, out var parsedVisitId) &&
                parsedVisitId > 0)
            {
                visit = await _db.Visits.FirstOrDefaultAsync(v => v.Id == parsedVisitId, ct);
            }

            if (visit is null)
            {
                await ThrowIfScheduledAppointmentNotCheckedInAsync(doctorAccess, null, code, ct);
                throw new NotFoundException("Visit", rawIdOrCode.Trim());
            }
        }

        if (visit is null)
        {
            await ThrowIfScheduledAppointmentNotCheckedInAsync(doctorAccess, numericId, code, ct);
            throw new NotFoundException("Visit", rawIdOrCode.Trim());
        }

        var allVisitQueueEntries = await _db.QueueEntries
            .Where(q =>
                q.VisitId == visit.Id ||
                (visit.AppointmentId.HasValue && q.AppointmentId == visit.AppointmentId.Value))
            .OrderByDescending(q => q.Id)
            .ToListAsync(ct);

        var clinicalEntries = allVisitQueueEntries
            .Where(q => ClinicalQueueRules.IsClinicalExaminationQueueType(q.QueueType))
            .ToList();

        var nonCancelledClinicalEntries = clinicalEntries
            .Where(q =>
                NormalizeQueueStatus(q.Status) is not ("CANCELLED" or "DEFERRED") &&
                AppointmentBookingRules.NormalizeStatusKey(q.Status) is not ("CANCELLED" or "DEFERRED"))
            .ToList();

        QueueEntry? activeClinicalEntry;
        if (explicitQueueEntry is not null &&
            AppointmentBookingRules.NormalizeStatusKey(explicitQueueEntry.Status) is not ("CANCELLED" or "DEFERRED"))
        {
            activeClinicalEntry = explicitQueueEntry;
        }
        else
        {
            var openClinicalEntries = nonCancelledClinicalEntries
                .Where(q =>
                    !q.CompletedAt.HasValue &&
                    NormalizeQueueStatus(q.Status) != "COMPLETED")
                .ToList();

            activeClinicalEntry = openClinicalEntries.FirstOrDefault(q =>
                    ClinicalQueueRules.ResolveQueueType(q.QueueType, null) == ClinicalQueueRules.QueueTypeReturnConsultation)
                ?? openClinicalEntries.FirstOrDefault()
                ?? nonCancelledClinicalEntries.FirstOrDefault(q =>
                    ClinicalQueueRules.ResolveQueueType(q.QueueType, null) == ClinicalQueueRules.QueueTypeReturnConsultation)
                ?? nonCancelledClinicalEntries.FirstOrDefault()
                ?? explicitQueueEntry
                ?? clinicalEntries.FirstOrDefault();
        }

        Appointment? appointment = null;
        if (visit.AppointmentId.HasValue)
        {
            appointment = await _db.Appointments
                .AsNoTracking()
                .Include(a => a.Slot)
                    .ThenInclude(s => s!.Service)
                .Include(a => a.Slot)
                    .ThenInclude(s => s!.Room)
                .Include(a => a.Slot)
                    .ThenInclude(s => s!.Doctor)
                .FirstOrDefaultAsync(a => a.Id == visit.AppointmentId.Value, ct);
        }

        QueueServicePoint? servicePoint = null;
        var servicePointId = activeClinicalEntry?.CurrentServicePointId ?? activeClinicalEntry?.ServicePointId;
        if (servicePointId.HasValue)
        {
            try
            {
                servicePoint = await _db.QueueServicePoints
                    .AsNoTracking()
                    .FirstOrDefaultAsync(sp => sp.Id == servicePointId.Value, ct);
            }
            catch (NotSupportedException)
            {
                servicePoint = null;
            }
        }

        var roomId = visit.ExaminationRoomId ?? servicePoint?.RoomId ?? appointment?.Slot?.RoomId;
        HospitalRoom? room = null;
        if (roomId.HasValue)
        {
            room = await _db.HospitalRooms
                .AsNoTracking()
                .Include(r => r.Department)
                .FirstOrDefaultAsync(r => r.Id == roomId.Value, ct);
        }

        if (servicePoint is null && (roomId.HasValue || visit.AssignedDoctorId.HasValue))
        {
            servicePoint = await TryFindMatchingServicePointAsync(
                doctorAccess.Hospital.Id,
                roomId,
                visit.AssignedDoctorId,
                ct);
        }

        var assignedDoctorId = visit.AssignedDoctorId
            ?? servicePoint?.DoctorId
            ?? appointment?.Slot?.DoctorId
            ?? visit.CompletedByDoctorId;

        Doctor? assignedDoctor = null;
        if (assignedDoctorId.HasValue)
        {
            if (assignedDoctorId.Value == doctorAccess.Doctor.Id)
            {
                assignedDoctor = doctorAccess.Doctor;
            }
            else
            {
                assignedDoctor = await _db.Doctors
                    .AsNoTracking()
                    .Include(d => d.Staff)
                    .Include(d => d.Specialty)
                    .FirstOrDefaultAsync(d => d.Id == assignedDoctorId.Value, ct);
            }
        }

        // Layer 2 Hospital ownership check
        var visitHospitalId = room?.HospitalId
            ?? servicePoint?.HospitalId
            ?? assignedDoctor?.HospitalId
            ?? assignedDoctor?.Staff?.HospitalId
            ?? appointment?.Slot?.Service?.HospitalId
            ?? appointment?.Slot?.Room?.HospitalId;

        if (visitHospitalId.HasValue && visitHospitalId.Value != doctorAccess.Hospital.Id)
        {
            throw new ForbiddenException("Bạn không có quyền truy cập lượt khám thuộc cơ sở y tế khác.");
        }

        // Layer 2 Doctor/ServicePoint ownership check (post-lock AssignedDoctorId strictly wins when set)
        bool isOwnedByDoctor;
        if (visit.AssignedDoctorId.HasValue)
        {
            isOwnedByDoctor = visit.AssignedDoctorId.Value == doctorAccess.Doctor.Id;
        }
        else
        {
            isOwnedByDoctor = (assignedDoctorId.HasValue && assignedDoctorId.Value == doctorAccess.Doctor.Id) ||
                (servicePoint?.DoctorId.HasValue == true && servicePoint.DoctorId.Value == doctorAccess.Doctor.Id);
        }

        if (!isOwnedByDoctor)
        {
            throw new ForbiddenException(
                "Bác sĩ chỉ được phép mở không gian khám cho lượt khám hoặc buồng khám được phân công.");
        }

        var patientId = visit.PatientId ?? appointment?.PatientId;
        if (!patientId.HasValue)
        {
            throw new NotFoundException("Patient", 0);
        }

        var patient = await _db.Patients
            .AsNoTracking()
            .FirstOrDefaultAsync(p => p.Id == patientId.Value, ct)
            ?? throw new NotFoundException("Patient", patientId.Value);

        var serviceId = appointment?.Slot?.ServiceId ?? servicePoint?.ServiceId;
        Service? service = appointment?.Slot?.Service;
        if (service is null && serviceId.HasValue)
        {
            service = await _db.Services
                .AsNoTracking()
                .FirstOrDefaultAsync(s => s.Id == serviceId.Value, ct);
        }

        var departmentId = room?.DepartmentId ?? service?.DepartmentId ?? assignedDoctor?.Staff?.DepartmentId;
        Department? department = room?.Department;
        if (department is null && departmentId.HasValue)
        {
            department = await _db.Departments
                .AsNoTracking()
                .FirstOrDefaultAsync(d => d.Id == departmentId.Value, ct);
        }

        var specialtyId = service?.SpecialtyId ?? assignedDoctor?.SpecialtyId ?? doctorAccess.Doctor.SpecialtyId;
        Specialty? specialty = assignedDoctor?.Specialty ?? doctorAccess.Doctor.Specialty;
        if ((specialty is null || specialty.Id != specialtyId) && specialtyId.HasValue)
        {
            specialty = await _db.Specialties
                .AsNoTracking()
                .FirstOrDefaultAsync(s => s.Id == specialtyId.Value, ct);
        }

        return new ResolvedVisitWorkspaceContext(
            Visit: visit,
            Patient: patient,
            Appointment: appointment,
            Room: room,
            Department: department,
            Specialty: specialty,
            Service: service,
            ServicePoint: servicePoint,
            AssignedDoctor: assignedDoctor ?? doctorAccess.Doctor,
            ActiveClinicalEntry: activeClinicalEntry,
            AllVisitQueueEntries: allVisitQueueEntries);
    }

    private async Task<Visit> ResolveVisitFromQueueEntryAsync(
        QueueEntry queueEntry,
        CancellationToken ct)
    {
        Visit? visit = null;
        if (queueEntry.VisitId.HasValue)
        {
            visit = await _db.Visits.FirstOrDefaultAsync(v => v.Id == queueEntry.VisitId.Value, ct);
        }

        if (visit is null && queueEntry.AppointmentId.HasValue)
        {
            visit = await _db.Visits
                .Where(v => v.AppointmentId == queueEntry.AppointmentId.Value)
                .OrderByDescending(v => v.Id)
                .FirstOrDefaultAsync(ct);
        }

        if (visit is null)
        {
            throw new ConflictException(PatientNotCheckedInMessage);
        }

        return visit;
    }

    /// <summary>
    /// Resolves a scheduled appointment identifier when no visit exists yet. If the appointment
    /// belongs to the acting doctor's hospital and is still awaiting check-in, the workspace entry
    /// is rejected with 409 PATIENT_NOT_CHECKED_IN instead of a misleading 404 Visit.
    /// </summary>
    private async Task ThrowIfScheduledAppointmentNotCheckedInAsync(
        DoctorAccessContext doctorAccess,
        long? numericId,
        string? code,
        CancellationToken ct)
    {
        var appointmentId = numericId;
        if (code is not null)
        {
            var trimmedCode = code.Trim();
            if (trimmedCode.StartsWith("APT-", StringComparison.OrdinalIgnoreCase) ||
                trimmedCode.StartsWith("APPT-", StringComparison.OrdinalIgnoreCase) ||
                trimmedCode.StartsWith("APT_", StringComparison.OrdinalIgnoreCase) ||
                trimmedCode.StartsWith("APPT_", StringComparison.OrdinalIgnoreCase))
            {
                var separatorIndex = trimmedCode.IndexOfAny(['-', '_']);
                var suffix = separatorIndex >= 0 ? trimmedCode[(separatorIndex + 1)..] : string.Empty;
                if (suffix.Length > 0 &&
                    suffix.All(char.IsAsciiDigit) &&
                    long.TryParse(suffix, NumberStyles.None, CultureInfo.InvariantCulture, out var parsedAppointmentId) &&
                    parsedAppointmentId > 0)
                {
                    appointmentId ??= parsedAppointmentId;
                }
            }
        }

        Appointment? appointment = null;
        if (!string.IsNullOrEmpty(code))
        {
            appointment = await _db.Appointments
                .AsNoTracking()
                .Include(a => a.Slot)
                    .ThenInclude(s => s!.Service)
                .Include(a => a.Slot)
                    .ThenInclude(s => s!.Room)
                .FirstOrDefaultAsync(a => a.AppointmentCode != null && a.AppointmentCode.ToUpper() == code, ct);
        }

        if (appointment is null && appointmentId.HasValue)
        {
            appointment = await _db.Appointments
                .AsNoTracking()
                .Include(a => a.Slot)
                    .ThenInclude(s => s!.Service)
                .Include(a => a.Slot)
                    .ThenInclude(s => s!.Room)
                .FirstOrDefaultAsync(a => a.Id == appointmentId.Value, ct);
        }

        if (appointment is null)
        {
            return;
        }

        var slot = appointment.Slot;
        if (slot?.DoctorId != doctorAccess.Doctor.Id)
        {
            return;
        }

        var appointmentHospitalId = slot.Room?.HospitalId ?? slot.Service?.HospitalId;
        if (appointmentHospitalId.HasValue && appointmentHospitalId.Value != doctorAccess.Hospital.Id)
        {
            return;
        }

        var appointmentStatus = AppointmentBookingRules.NormalizeStatusKey(appointment.Status);
        if (appointmentStatus is "CHECKED_IN" or "COMPLETED" or "CANCELLED" or "NO_SHOW")
        {
            return;
        }

        var hasVisit = await _db.Visits
            .AsNoTracking()
            .AnyAsync(v => v.AppointmentId == appointment.Id, ct);
        if (hasVisit)
        {
            return;
        }

        throw new ConflictException(PatientNotCheckedInMessage);
    }

    private async Task<QueueServicePoint?> TryFindMatchingServicePointAsync(
        long hospitalId,
        long? roomId,
        long? doctorId,
        CancellationToken ct)
    {
        try
        {
            var points = await _db.QueueServicePoints
                .AsNoTracking()
                .Where(sp =>
                    sp.HospitalId == hospitalId &&
                    (sp.PointType == null || sp.PointType.ToUpper() == "EXAMINATION_ROOM"))
                .OrderBy(sp => sp.Id)
                .ToListAsync(ct);

            if (roomId.HasValue && doctorId.HasValue)
            {
                var exact = points.FirstOrDefault(sp => sp.RoomId == roomId.Value && sp.DoctorId == doctorId.Value);
                if (exact is not null)
                {
                    return exact;
                }
            }

            if (roomId.HasValue)
            {
                var byRoom = points.FirstOrDefault(sp => sp.RoomId == roomId.Value);
                if (byRoom is not null)
                {
                    return byRoom;
                }
            }

            if (doctorId.HasValue)
            {
                return points.FirstOrDefault(sp => sp.DoctorId == doctorId.Value);
            }

            return null;
        }
        catch (NotSupportedException)
        {
            return null;
        }
    }

    private async Task EnsureNoOtherActiveInProgressEntryAsync(
        QueueEntry currentEntry,
        Visit currentVisit,
        CancellationToken ct)
    {
        var sameVisitBusy = await _db.QueueEntries
            .AsNoTracking()
            .AnyAsync(q =>
                q.Id != currentEntry.Id &&
                q.VisitId == currentVisit.Id &&
                q.CompletedAt == null &&
                q.Status != null &&
                (q.Status.ToUpper() == "IN_PROGRESS" ||
                 q.Status.ToUpper() == "IN_CONSULTATION" ||
                 q.Status.ToUpper() == "SERVING"),
                ct);

        if (sameVisitBusy)
        {
            throw new ConflictException(
                "[PATIENT_BUSY_AT_ANOTHER_POINT] Bệnh nhân đang trong quá trình khám hoặc thực hiện kỹ thuật cận lâm sàng tại một điểm phục vụ khác, không thể bắt đầu đồng thời tại hai nơi.");
        }

        var effectiveServicePointId = currentEntry.CurrentServicePointId ?? currentEntry.ServicePointId;
        var effectiveRoomId = currentVisit.ExaminationRoomId;

        if (!effectiveServicePointId.HasValue && !effectiveRoomId.HasValue)
        {
            return;
        }

        var candidateEntries = await _db.QueueEntries
            .AsNoTracking()
            .Where(q =>
                q.Id != currentEntry.Id &&
                q.CompletedAt == null &&
                (!currentEntry.QueueDate.HasValue || q.QueueDate == currentEntry.QueueDate) &&
                q.Status != null &&
                (q.Status.ToUpper() == "IN_PROGRESS" ||
                 q.Status.ToUpper() == "IN_CONSULTATION" ||
                 q.Status.ToUpper() == "SERVING"))
            .ToListAsync(ct);

        if (candidateEntries.Count == 0)
        {
            return;
        }

        if (effectiveServicePointId.HasValue &&
            candidateEntries.Any(q =>
                q.CurrentServicePointId == effectiveServicePointId.Value ||
                q.ServicePointId == effectiveServicePointId.Value))
        {
            throw new ConflictException(
                "Điểm dịch vụ/phòng khám hiện đang có bệnh nhân khác trong trạng thái đang khám.");
        }

        if (effectiveRoomId.HasValue)
        {
            var candidateVisitIds = candidateEntries
                .Where(q =>
                    q.VisitId.HasValue &&
                    ClinicalQueueRules.IsClinicalExaminationQueueType(q.QueueType))
                .Select(q => q.VisitId!.Value)
                .Distinct()
                .ToList();

            if (candidateVisitIds.Count > 0)
            {
                var hasSameRoomActiveVisit = await _db.Visits
                    .AsNoTracking()
                    .AnyAsync(v =>
                        candidateVisitIds.Contains(v.Id) &&
                        v.ExaminationRoomId == effectiveRoomId.Value &&
                        v.CompletedAt == null,
                        ct);

                if (hasSameRoomActiveVisit)
                {
                    throw new ConflictException(
                        "Điểm dịch vụ/phòng khám hiện đang có bệnh nhân khác trong trạng thái đang khám.");
                }
            }
        }
    }

    private async Task<(MedicalRecord? Record, bool Created)> EnsureDraftMedicalRecordAsync(
        Visit visit,
        Appointment? appointment,
        long doctorId,
        DateTime nowLocal,
        CancellationToken ct)
    {
        try
        {
            var existingRecord = await _db.MedicalRecords
                .FirstOrDefaultAsync(m => m.VisitId == visit.Id, ct);

            if (existingRecord is not null)
            {
                return (existingRecord, false);
            }

            var newRecord = new MedicalRecord
            {
                VisitId = visit.Id,
                CreatedByDoctorId = doctorId,
                Status = "DRAFT",
                FinalizedAt = null,
            };

            _db.MedicalRecords.Add(newRecord);
            await SaveChangesWithConcurrencyGuardAsync(ct);

            var initialRevision = new MedicalRecordRevision
            {
                MedicalRecordId = newRecord.Id,
                RevisionNo = 1,
                PresentingComplaint = visit.ReasonForVisit ?? appointment?.ReasonForVisit,
                EditedByDoctorId = doctorId,
                RecordedAt = nowLocal,
                IsConfirmed = false,
            };

            _db.MedicalRecordRevisions.Add(initialRevision);
            return (newRecord, true);
        }
        catch (NotSupportedException)
        {
            return (null, false);
        }
    }

    private async Task SaveChangesWithConcurrencyGuardAsync(CancellationToken ct)
    {
        try
        {
            await _db.SaveChangesAsync(ct);
        }
        catch (DbUpdateConcurrencyException)
        {
            if (_db is DbContext dbCtx)
            {
                dbCtx.ChangeTracker.Clear();
            }

            throw new ConflictException(
                "Dữ liệu hàng đợi đã thay đổi bởi thao tác khác. Vui lòng tải lại hàng đợi.");
        }
        catch (Exception ex) when (
            PostgresConcurrencyException.IsUniqueViolation(ex) ||
            PostgresConcurrencyException.IsDeadlockOrSerializationFailure(ex))
        {
            if (_db is DbContext dbCtx)
            {
                dbCtx.ChangeTracker.Clear();
            }

            throw new ConflictException(
                "Phát hiện xung đột cập nhật đồng thời trên hồ sơ lâm sàng hoặc hàng đợi. Vui lòng tải lại không gian khám và thử lại.");
        }
    }

    private async Task AcquireWorkspaceWriteLocksAsync(
        long hospitalId,
        long? numericId,
        string? code,
        bool isQueuePrefix,
        bool lockHospitalDiagnosticPoints,
        bool lockVisitPrescriptions,
        bool includeChargeAndPaymentLocks,
        CancellationToken ct)
    {
        long? targetVisitId = null;
        long? extraQueueEntryId = null;

        if (numericId.HasValue && isQueuePrefix)
        {
            var qe = await _db.QueueEntries.AsNoTracking()
                .FirstOrDefaultAsync(q => q.Id == numericId.Value, ct);
            if (qe is not null)
            {
                extraQueueEntryId = qe.Id;
                targetVisitId = qe.VisitId;
                if (!targetVisitId.HasValue && qe.AppointmentId.HasValue)
                {
                    targetVisitId = await _db.Visits.AsNoTracking()
                        .Where(v => v.AppointmentId == qe.AppointmentId.Value)
                        .OrderByDescending(v => v.Id)
                        .Select(v => (long?)v.Id)
                        .FirstOrDefaultAsync(ct);
                }
            }
        }
        else if (numericId.HasValue)
        {
            targetVisitId = await _db.Visits.AsNoTracking()
                .Where(v => v.Id == numericId.Value)
                .Select(v => (long?)v.Id)
                .FirstOrDefaultAsync(ct);

            if (!targetVisitId.HasValue)
            {
                var qe = await _db.QueueEntries.AsNoTracking()
                    .FirstOrDefaultAsync(q => q.Id == numericId.Value, ct);
                if (qe is not null)
                {
                    extraQueueEntryId = qe.Id;
                    targetVisitId = qe.VisitId;
                    if (!targetVisitId.HasValue && qe.AppointmentId.HasValue)
                    {
                        targetVisitId = await _db.Visits.AsNoTracking()
                            .Where(v => v.AppointmentId == qe.AppointmentId.Value)
                            .OrderByDescending(v => v.Id)
                            .Select(v => (long?)v.Id)
                            .FirstOrDefaultAsync(ct);
                    }
                }
            }
        }
        else if (!string.IsNullOrEmpty(code))
        {
            targetVisitId = await _db.Visits.AsNoTracking()
                .Where(v => v.VisitCode != null && v.VisitCode.ToUpper() == code)
                .Select(v => (long?)v.Id)
                .FirstOrDefaultAsync(ct);

            if (!targetVisitId.HasValue &&
                code.StartsWith("VIS-", StringComparison.OrdinalIgnoreCase) &&
                long.TryParse(code.AsSpan(4), NumberStyles.None, CultureInfo.InvariantCulture, out var parsedVisitId) &&
                parsedVisitId > 0)
            {
                targetVisitId = await _db.Visits.AsNoTracking()
                    .Where(v => v.Id == parsedVisitId)
                    .Select(v => (long?)v.Id)
                    .FirstOrDefaultAsync(ct);
            }
        }

        if (!targetVisitId.HasValue)
        {
            return;
        }

        List<long>? extraSpIds = null;
        if (lockHospitalDiagnosticPoints)
        {
            try
            {
                extraSpIds = await _db.QueueServicePoints.AsNoTracking()
                    .Where(sp => sp.HospitalId == hospitalId)
                    .Select(sp => sp.Id)
                    .ToListAsync(ct);
            }
            catch (NotSupportedException)
            {
                extraSpIds = null;
            }
        }

        await DiagnosticOrderLifecycleHelper.AcquireVisitAndDiagnosticLocksAsync(
            _db,
            visitId: targetVisitId.Value,
            extraServicePointIds: extraSpIds,
            extraQueueEntryIds: extraQueueEntryId.HasValue ? [extraQueueEntryId.Value] : null,
            extraDiagnosticOrderIds: null,
            includeChargeAndPaymentLocks: includeChargeAndPaymentLocks,
            ct: ct);

        if (lockVisitPrescriptions)
        {
            try
            {
                var rxIds = await _db.Prescriptions.AsNoTracking()
                    .Where(p => p.VisitId == targetVisitId.Value)
                    .OrderBy(p => p.Id)
                    .Select(p => p.Id)
                    .ToListAsync(ct);

                var lockedRx = false;
                foreach (var rxId in rxIds)
                {
                    if (await _db.TryLockPrescriptionForUpdateAsync(rxId, ct))
                    {
                        lockedRx = true;
                    }
                }

                if (lockedRx && _db is DbContext efCtx)
                {
                    efCtx.ChangeTracker.Clear();
                }
            }
            catch (NotSupportedException)
            {
                // Minimal unit test DbContext without Prescriptions.
            }
        }
    }

    private async Task<List<VisitDiagnosis>> TryLoadActiveVisitDiagnosesAsync(
        long visitId,
        CancellationToken ct)
    {
        try
        {
            var rows = await _db.VisitDiagnoses.AsNoTracking()
                .Where(d => d.VisitId == visitId)
                .ToListAsync(ct);
            return rows
                .Where(d => AppointmentBookingRules.NormalizeStatusKey(d.Status) != "SUPERSEDED")
                .ToList();
        }
        catch (NotSupportedException)
        {
            return [];
        }
    }

    private async Task DemoteConfirmedDiagnosesForMandatoryOrderAsync(
        Visit visit,
        long actorUserId,
        long hospitalId,
        DateTime nowUtc,
        string? ipAddress,
        CancellationToken ct)
    {
        List<VisitDiagnosis> confirmedRows;
        try
        {
            var visitDiagnoses = await _db.VisitDiagnoses
                .Where(d => d.VisitId == visit.Id)
                .ToListAsync(ct);

            confirmedRows = visitDiagnoses
                .Where(d => AppointmentBookingRules.NormalizeStatusKey(d.Status) == "CONFIRMED")
                .ToList();
        }
        catch (NotSupportedException)
        {
            return;
        }

        if (confirmedRows.Count == 0)
        {
            return;
        }

        var priorSnapshot = confirmedRows
            .Select(d => new
            {
                id = d.Id,
                icd10CodeId = d.Icd10CodeId,
                code = d.CodeSnapshot,
                name = d.NameSnapshot,
                isPrimary = d.IsPrimary == true,
                clinicalDiagnosis = d.ClinicalDiagnosis,
                previousStatus = d.Status,
                priorConfirmedAt = d.ConfirmedAt,
            })
            .ToList();

        foreach (var dx in confirmedRows)
        {
            dx.Status = "PROVISIONAL";
        }

        _db.AuditLogs.Add(new AuditLog
        {
            ActorUserId = actorUserId,
            HospitalId = hospitalId,
            Action = "DIAGNOSIS_RECONFIRMATION_REQUIRED",
            EntityType = "VISIT",
            EntityId = !string.IsNullOrWhiteSpace(visit.VisitCode)
                ? visit.VisitCode.Trim()
                : visit.Id.ToString(CultureInfo.InvariantCulture),
            Reason = "Chuyển chẩn đoán đã xác nhận về trạng thái sơ bộ chờ xác nhận lại sau chỉ định cận lâm sàng bắt buộc mới",
            ChangeData = JsonSerializer.Serialize(new
            {
                visitId = visit.Id,
                visitCode = visit.VisitCode,
                demotedCount = confirmedRows.Count,
                priorConfirmedDiagnoses = priorSnapshot,
                ipAddress,
            }, AuditJsonOptions),
            IpAddress = QueueEntryRequestParsing.ParseIpAddress(ipAddress),
            OccurredAt = nowUtc,
        });
    }

    private static bool DoesVisitRequireDiagnosisReconfirmation(
        IReadOnlyList<DiagnosticOrder> visitDiagnosticOrders,
        IReadOnlyList<VisitDiagnosis>? activeDiagnoses)
    {
        if (activeDiagnoses is null || activeDiagnoses.Count == 0)
        {
            return false;
        }

        var nonCancelledMandatoryOrders = visitDiagnosticOrders
            .Where(o =>
                o.RequiredForConclusion == true &&
                AppointmentBookingRules.NormalizeStatusKey(o.Status) != "CANCELLED")
            .ToList();

        if (nonCancelledMandatoryOrders.Count == 0)
        {
            return false;
        }

        // Case 1: A previously CONFIRMED diagnosis was demoted to PROVISIONAL when a mandatory order was added.
        if (activeDiagnoses.Any(d =>
                d.ConfirmedAt.HasValue &&
                AppointmentBookingRules.NormalizeStatusKey(d.Status) != "CONFIRMED"))
        {
            return true;
        }

        // Case 2: Active primary diagnosis is CONFIRMED, but a mandatory order was placed strictly after ConfirmedAt.
        var primaryConfirmed = activeDiagnoses.FirstOrDefault(d =>
            d.IsPrimary == true &&
            AppointmentBookingRules.NormalizeStatusKey(d.Status) == "CONFIRMED" &&
            d.ConfirmedAt.HasValue);

        if (primaryConfirmed?.ConfirmedAt is DateTime confirmedAt)
        {
            return nonCancelledMandatoryOrders.Any(o => o.OrderedAt.HasValue && o.OrderedAt.Value > confirmedAt);
        }

        return false;
    }

    private async Task<ConsultationWorkspaceResponseDto> BuildWorkspaceResponseAsync(
        DoctorAccessContext doctorAccess,
        ResolvedVisitWorkspaceContext context,
        string actionOutcome,
        DateTime nowUtc,
        DateTime nowLocal,
        CancellationToken ct,
        IReadOnlyList<ConsultationDiagnosticOrderDto>? createdDiagnosticOrders = null)
    {
        var visit = context.Visit;
        var patient = context.Patient;
        var appointment = context.Appointment;
        var activeEntry = context.ActiveClinicalEntry;

        var policySet = await QueueOrderingPolicyLoader.LoadAsync(_db, doctorAccess.Hospital.Id, nowUtc, ct);
        var servicePointIdForPolicy = activeEntry?.CurrentServicePointId
            ?? activeEntry?.ServicePointId
            ?? context.ServicePoint?.Id;
        var policy = policySet.ForServicePoint(servicePointIdForPolicy);


        var queueDate = activeEntry?.QueueDate
            ?? (visit.CheckedInAt.HasValue
                ? DateOnly.FromDateTime(visit.CheckedInAt.Value)
                : appointment?.Slot?.StartsAt.HasValue == true
                    ? DateOnly.FromDateTime(appointment.Slot.StartsAt.Value)
                    : DateOnly.FromDateTime(nowLocal));

        var visitDiagnosticOrders = await TryLoadVisitDiagnosticOrdersAsync(visit.Id, ct);
        var resultsBundle = await LoadDiagnosticResultsBundleAsync(visitDiagnosticOrders, ct);
        var visitDiagnosesForCatalog = await TryLoadActiveVisitDiagnosesAsync(visit.Id, ct);
        var diagnosticSummary = BuildDiagnosticSummary(
            visit,
            context.AllVisitQueueEntries,
            visitDiagnosticOrders,
            policy.FinalResultRequired,
            nowLocal,
            DateOnly.FromDateTime(nowLocal),
            resultsBundle.FinalizedOrderIds,
            resultsBundle.UnfinalizedResultOrderIds,
            visitDiagnosesForCatalog);
        var clinicalContext = await BuildClinicalContextAsync(
            visit,
            appointment,
            context.AssignedDoctor,
            context.AllVisitQueueEntries,
            visitDiagnosticOrders,
            diagnosticSummary,
            queueDate,
            nowLocal,
            ct);
        var queueContext = await BuildQueueContextAsync(
            doctorAccess.Hospital.Id,
            context,
            policy,
            queueDate,
            diagnosticSummary.OpenQueueEntries > 0,
            nowLocal,
            ct);

        var workspaceState = ResolveWorkspaceState(visit, activeEntry, diagnosticSummary.OpenQueueEntries);
        var hasMedicalRecordWrite = doctorAccess.Permissions.Contains(PermissionMedicalRecordWrite);
        var hasDiagnosticOrder = doctorAccess.Permissions.Contains(PermissionDiagnosticOrder);
        var hasPrescriptionIssue = doctorAccess.Permissions.Contains(PermissionPrescriptionIssue);

        var isRecordFinalized = string.Equals(
            clinicalContext.MedicalRecordStatus,
            "FINALIZED",
            StringComparison.OrdinalIgnoreCase);

        var canEditClinical = workspaceState == "IN_PROGRESS" && !isRecordFinalized && hasMedicalRecordWrite;
        var readOnlyReason = ResolveReadOnlyReason(
            canEditClinical,
            workspaceState,
            isRecordFinalized,
            hasMedicalRecordWrite);

        var hasDiagnosticOrders = visitDiagnosticOrders.Any(o =>
            AppointmentBookingRules.NormalizeStatusKey(o.Status) != "CANCELLED");
        var hasReadyDiagnosticResults = (clinicalContext.DiagnosticOrders?.Any(o =>
            o.IsResultFinalized &&
            !string.Equals(o.Status, "CANCELLED", StringComparison.OrdinalIgnoreCase)) == true) ||
            diagnosticSummary.CompletedQueueEntries > 0;
        var hasRecordedVitalSigns = HasRecordedVitalSigns(clinicalContext.VitalSigns);
        var hasRecordedClinicalProgress =
            (clinicalContext.CurrentRevisionNo ?? 0) >= 2 ||
            !string.IsNullOrWhiteSpace(clinicalContext.ClinicalFindings) ||
            !string.IsNullOrWhiteSpace(clinicalContext.ClinicalConclusion) ||
            !string.IsNullOrWhiteSpace(clinicalContext.SymptomHistory) ||
            hasRecordedVitalSigns;

        var allowedActions = BuildAllowedActions(
            workspaceState,
            canEditClinical,
            isRecordFinalized,
            hasMedicalRecordWrite,
            hasDiagnosticOrder,
            hasPrescriptionIssue,
            diagnosticSummary,
            hasDiagnosticOrders,
            hasReadyDiagnosticResults,
            hasRecordedClinicalProgress,
            hasRecordedVitalSigns);
        var crossDayPolicy = await MedFlow.Application.Services.Policies.CrossDayVisitPolicyReader.LoadAsync(
            _db,
            doctorAccess.Hospital.Id,
            nowUtc,
            ct);
        var hasExpiredOrderForReview = visitDiagnosticOrders.Any(o =>
            MedFlow.Application.Services.Policies.CrossDayVisitPolicyReader.IsOrderExpiredForExecution(
                o,
                crossDayPolicy.DiagnosticOrderValidityDays,
                nowLocal));
        var isReturnOverdueForReview = MedFlow.Application.Services.Policies.CrossDayVisitPolicyReader.IsReturnConsultationOverdue(
            visit,
            crossDayPolicy.ReturnConsultationWindowDays,
            nowLocal);
        var currentResultSnapshot = OverdueReturnSnapshotHelper.ComputeSnapshotHash(
            visit,
            visitDiagnosticOrders,
            resultsBundle.ResultsByOrderId.Values,
            resultsBundle.VersionsByResultId.Values.SelectMany(v => v));
        var isOverdueReturnApproved = isReturnOverdueForReview &&
            OverdueReturnSnapshotHelper.IsApprovedForComputedSnapshot(
                visit,
                doctorAccess.Doctor.Id,
                currentResultSnapshot);

        var visitSummary = BuildVisitSummary(
            doctorAccess.Hospital,
            context,
            queueDate,
            isOverdueForReview: hasExpiredOrderForReview || (isReturnOverdueForReview && !isOverdueReturnApproved),
            isReturnOverdue: isReturnOverdueForReview,
            isOverdueReturnApproved: isOverdueReturnApproved,
            currentResultSnapshot: currentResultSnapshot);

        var patientSummary = BuildPatientSummary(
            patient,
            clinicalContext.RelevantHistoryAllergies,
            queueDate);

        return new ConsultationWorkspaceResponseDto(
            ActionOutcome: actionOutcome,
            WorkspaceState: workspaceState,
            CanEditClinical: canEditClinical,
            ReadOnlyReason: readOnlyReason,
            GeneratedAtUtc: nowUtc,
            Visit: visitSummary,
            Patient: patientSummary,
            Queue: queueContext,
            ClinicalContext: clinicalContext,
            AllowedActions: allowedActions,
            CreatedDiagnosticOrders: createdDiagnosticOrders);
    }

    private static ConsultationVisitSummaryDto BuildVisitSummary(
        Hospital hospital,
        ResolvedVisitWorkspaceContext context,
        DateOnly referenceDate,
        bool isOverdueForReview = false,
        bool isReturnOverdue = false,
        bool isOverdueReturnApproved = false,
        string? currentResultSnapshot = null)
    {
        var visit = context.Visit;
        var appointment = context.Appointment;
        var slot = appointment?.Slot;
        var room = context.Room;
        var department = context.Department;
        var specialty = context.Specialty;
        var service = context.Service;
        var assignedDoctor = context.AssignedDoctor;
        var activeEntry = context.ActiveClinicalEntry;

        var visitCode = !string.IsNullOrWhiteSpace(visit.VisitCode)
            ? visit.VisitCode.Trim()
            : $"VIS-{referenceDate:yyyyMM}-{visit.Id:D4}";

        var normalizedStatus = NormalizeVisitDisplayStatus(visit.Status, activeEntry?.Status);
        var statusLabel = FormatVisitStatusLabel(normalizedStatus);

        var isScheduled = visit.AppointmentId.HasValue || activeEntry?.AppointmentId.HasValue == true;
        var visitType = isScheduled ? "SCHEDULED" : "WALK_IN";
        var visitTypeLabel = isScheduled ? "Đặt lịch hẹn" : "Khám trực tiếp (Vãng lai)";

        var doctorTitle = string.IsNullOrWhiteSpace(assignedDoctor.ProfessionalTitle)
            ? "BS"
            : assignedDoctor.ProfessionalTitle.Trim();
        var doctorFullName = assignedDoctor.Staff?.FullName ?? assignedDoctor.DoctorCode;
        var formattedDoctorName = DoctorCatalogService.FormatDisplayName(doctorFullName, doctorTitle);

        return new ConsultationVisitSummaryDto(
            VisitId: visit.Id,
            VisitCode: visitCode,
            Status: normalizedStatus,
            StatusLabel: statusLabel,
            VisitType: visitType,
            VisitTypeLabel: visitTypeLabel,
            ReasonForVisit: visit.ReasonForVisit ?? appointment?.ReasonForVisit,
            AppointmentId: visit.AppointmentId,
            AppointmentCode: appointment?.AppointmentCode,
            ScheduledStartAt: slot?.StartsAt ?? activeEntry?.ScheduledAt,
            ScheduledEndAt: slot?.EndsAt,
            CheckedInAt: visit.CheckedInAt ?? activeEntry?.ArrivedAt,
            StartedAt: activeEntry?.StartedAt,
            CompletedAt: visit.CompletedAt ?? activeEntry?.CompletedAt,
            HospitalId: hospital.Id,
            HospitalCode: hospital.HospitalCode,
            HospitalName: hospital.Name,
            DepartmentId: department?.Id,
            DepartmentCode: department?.DepartmentCode,
            DepartmentName: department?.Name ?? "Khoa Khám bệnh",
            SpecialtyId: specialty?.Id,
            SpecialtyCode: specialty?.SpecialtyCode,
            SpecialtyName: specialty?.Name ?? "Đa khoa",
            RoomId: room?.Id ?? visit.ExaminationRoomId,
            RoomCode: room?.RoomCode,
            RoomName: room?.Name,
            RoomLocation: room?.Location,
            AssignedDoctorId: assignedDoctor.Id,
            AssignedDoctorCode: assignedDoctor.DoctorCode,
            AssignedDoctorName: formattedDoctorName,
            AssignedDoctorTitle: doctorTitle,
            ServiceId: service?.Id,
            ServiceCode: service?.ServiceCode,
            ServiceName: service?.Name,
            ReadyForReturnAt: visit.ReadyForReturnAt,
            PresenceState: MedFlow.Application.Services.Visits.VisitPresenceEvaluator.NormalizePresenceState(visit.PresenceState),
            IsCrossDayVisit: visit.CheckedInAt.HasValue && DateOnly.FromDateTime(visit.CheckedInAt.Value) < referenceDate,
            IsOverdueForReview: isOverdueForReview,
            IsReturnOverdue: isReturnOverdue,
            IsOverdueReturnApproved: isOverdueReturnApproved,
            OverdueReturnApprovedAt: visit.OverdueReturnApprovedAt,
            OverdueReturnApprovalNote: visit.OverdueReturnApprovalNote,
            CurrentResultSnapshot: currentResultSnapshot);
    }

    private static ConsultationPatientSummaryDto BuildPatientSummary(
        Patient patient,
        string? allergiesSummary,
        DateOnly referenceDate)
    {
        var dobString = patient.DateOfBirth?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        var birthYear = patient.DateOfBirth?.Year;
        var age = ClinicalQueueRules.CalculateAge(patient.DateOfBirth, referenceDate);
        var gender = string.IsNullOrWhiteSpace(patient.Gender)
            ? null
            : patient.Gender.Trim().ToUpperInvariant();
        var genderLabel = gender switch
        {
            "MALE" or "NAM" => "Nam",
            "FEMALE" or "NU" or "NỮ" => "Nữ",
            "OTHER" or "KHAC" or "KHÁC" => "Khác",
            _ => "Chưa xác định",
        };

        return new ConsultationPatientSummaryDto(
            PatientId: patient.Id,
            PatientCode: patient.PatientCode,
            FullName: patient.FullName,
            DateOfBirth: dobString,
            BirthYear: birthYear,
            Age: age,
            Gender: gender,
            GenderLabel: genderLabel,
            Phone: patient.Phone,
            Email: patient.Email,
            Address: patient.Address,
            BloodType: patient.BloodType,
            AllergiesSummary: allergiesSummary);
    }

    private async Task<ConsultationQueueContextDto?> BuildQueueContextAsync(
        long hospitalId,
        ResolvedVisitWorkspaceContext context,
        QueueOrderingPolicy policy,
        DateOnly queueDate,
        bool hasOpenDiagnostics,
        DateTime nowLocal,
        CancellationToken ct)
    {
        var entry = context.ActiveClinicalEntry;
        if (entry is null)
        {
            return null;
        }

        var visit = context.Visit;
        var slot = context.Appointment?.Slot;
        var isScheduled = (visit.AppointmentId ?? entry.AppointmentId).HasValue;
        var normalizedStatus = NormalizeQueueStatus(entry.Status);
        var queueType = ClinicalQueueRules.ResolveQueueType(entry.QueueType, visit.Status);
        var priority = ClinicalQueueRules.ResolveEffectivePriority(
            entry.ManualPriority,
            context.Patient.DateOfBirth,
            queueDate);
        var presenceStatus = string.IsNullOrWhiteSpace(entry.PresenceStatus)
            ? "PRESENT"
            : entry.PresenceStatus.Trim().ToUpperInvariant();
        var storedArrivalClass = string.IsNullOrWhiteSpace(entry.ArrivalClass)
            ? (isScheduled ? "ON_TIME" : "WALK_IN")
            : entry.ArrivalClass.Trim().ToUpperInvariant();

        var scheduledAt = entry.ScheduledAt ?? slot?.StartsAt;
        var arrivedAt = entry.ArrivedAt ?? visit.CheckedInAt;
        var readySince = entry.ReadyAt ?? arrivedAt ?? scheduledAt;
        var queueNumber = entry.QueueNumber is > 0 ? entry.QueueNumber.Value : 1;
        var blockedReason = string.IsNullOrWhiteSpace(entry.BlockedReason) ? null : entry.BlockedReason.Trim();

        var servicePointId = entry.CurrentServicePointId ?? entry.ServicePointId ?? context.ServicePoint?.Id;
        var isClinicalReviewEntry = string.Equals(
            entry.CoordinationPurpose?.Trim(),
            QueueCoordinationPurposes.ClinicalReview,
            StringComparison.OrdinalIgnoreCase);
        var evaluation = await EvaluateQueueEntryPositionAsync(
            entry,
            new QueueOrderingItem(
                Status: normalizedStatus,
                Priority: priority,
                PresenceStatus: presenceStatus,
                IsScheduled: isScheduled,
                StoredArrivalClass: storedArrivalClass,
                ScheduledAt: scheduledAt,
                ArrivedAt: arrivedAt,
                ReadySince: readySince,
                BackfilledAt: entry.BackfilledAt,
                QueueNumber: queueNumber,
                QueueType: queueType,
                BlockedReason: blockedReason,
                PendingRequiredResults: !isClinicalReviewEntry && hasOpenDiagnostics),
            servicePointId,
            queueDate,
            policy,
            nowLocal,
            ct);

        var queueGroup = normalizedStatus switch
        {
            "IN_PROGRESS" => QueueGroups.InProgress,
            "CALLED" => QueueGroups.Called,
            "SKIPPED" => QueueGroups.Skipped,
            "COMPLETED" => QueueGroups.Completed,
            _ => evaluation.IsEligible ? QueueGroups.Eligible : QueueGroups.NotEligible,
        };

        var formattedServicePointId = servicePointId.HasValue
            ? $"sp-{servicePointId.Value:D3}"
            : context.Room is not null
                ? $"room-{context.Room.Id:D3}"
                : $"doc-{context.AssignedDoctor.Id:D3}";

        var servicePointName = !string.IsNullOrWhiteSpace(context.ServicePoint?.Name)
            ? context.ServicePoint.Name
            : !string.IsNullOrWhiteSpace(context.Room?.Name)
                ? context.Room.Name
                : $"Buồng khám #{context.AssignedDoctor.Id}";

        return new ConsultationQueueContextDto(
            QueueEntryId: entry.Id,
            FormattedQueueEntryId: $"q-{entry.Id:D3}",
            TicketNo: VisitQueueEnrollmentService.FormatTicketNo(queueType, queueNumber),
            QueueNumber: queueNumber,
            QueueDate: queueDate.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            QueueType: queueType,
            Status: normalizedStatus,
            QueueGroup: queueGroup,
            IneligibleReason: evaluation.IneligibleReason,
            Priority: priority,
            PresenceStatus: presenceStatus,
            ArrivalClass: evaluation.EffectiveArrivalClass,
            ServingOrder: evaluation.ServingOrder,
            IsEligible: evaluation.IsEligible,
            IsAppointmentProtected: evaluation.IsAppointmentProtected,
            HoldReason: evaluation.HoldReason,
            BlockedReason: blockedReason,
            StateVersion: entry.StateVersion is > 0 ? entry.StateVersion.Value : 1,
            ServicePointId: formattedServicePointId,
            ServicePointName: servicePointName,
            ScheduledAt: FormatTime(scheduledAt),
            ArrivedAt: FormatTime(arrivedAt),
            ReadyAt: FormatTime(entry.ReadyAt),
            CalledAt: FormatTime(entry.CalledAt),
            StartedAt: FormatTime(entry.StartedAt),
            CompletedAt: FormatTime(entry.CompletedAt),
            CoordinationPurpose: entry.CoordinationPurpose);
    }

    private async Task<QueueEntryEvaluation> EvaluateQueueEntryPositionAsync(
        QueueEntry targetEntry,
        QueueOrderingItem targetOrderingItem,
        long? servicePointId,
        DateOnly queueDate,
        QueueOrderingPolicy policy,
        DateTime nowLocal,
        CancellationToken ct)
    {
        if (!servicePointId.HasValue)
        {
            var singleResult = ExaminationQueueOrderingEngine.Evaluate([targetOrderingItem], policy, nowLocal);
            return singleResult.Evaluations[0];
        }

        var bucketEntries = await _db.QueueEntries
            .AsNoTracking()
            .Where(q =>
                q.QueueDate == queueDate &&
                (q.CurrentServicePointId == servicePointId.Value || q.ServicePointId == servicePointId.Value) &&
                (q.Status == null || q.Status.ToUpper() != "CANCELLED"))
            .OrderBy(q => q.QueueNumber)
            .ThenBy(q => q.Id)
            .ToListAsync(ct);

        var clinicalBucketEntries = bucketEntries
            .Where(q => ClinicalQueueRules.IsClinicalExaminationQueueType(q.QueueType))
            .ToList();

        if (clinicalBucketEntries.All(q => q.Id != targetEntry.Id))
        {
            clinicalBucketEntries.Add(targetEntry);
        }

        var visitIds = clinicalBucketEntries
            .Where(q => q.VisitId.HasValue)
            .Select(q => q.VisitId!.Value)
            .Distinct()
            .ToList();

        var openDiagVisitIds = new HashSet<long>();
        if (visitIds.Count > 0)
        {
            var openIds = await _db.QueueEntries
                .AsNoTracking()
                .Where(q =>
                    q.VisitId.HasValue &&
                    visitIds.Contains(q.VisitId.Value) &&
                    q.QueueType != null &&
                    q.QueueType.ToUpper() == "DIAGNOSTIC" &&
                    q.CompletedAt == null &&
                    (q.Status == null ||
                     (q.Status.ToUpper() != "COMPLETED" &&
                      q.Status.ToUpper() != "CANCELLED" &&
                      q.Status.ToUpper() != "DEFERRED")))
                .Select(q => q.VisitId!.Value)
                .ToListAsync(ct);

            openDiagVisitIds = openIds.ToHashSet();
        }

        var items = new List<QueueOrderingItem>(clinicalBucketEntries.Count);
        var targetIndex = 0;

        for (var i = 0; i < clinicalBucketEntries.Count; i++)
        {
            var q = clinicalBucketEntries[i];
            if (q.Id == targetEntry.Id)
            {
                targetIndex = i;
                items.Add(targetOrderingItem);
                continue;
            }

            var isSched = q.AppointmentId.HasValue;
            var status = NormalizeQueueStatus(q.Status);
            var priority = ClinicalQueueRules.NormalizeStoredPriority(q.ManualPriority);
            var presence = string.IsNullOrWhiteSpace(q.PresenceStatus)
                ? "PRESENT"
                : q.PresenceStatus.Trim().ToUpperInvariant();
            var arrivalClass = string.IsNullOrWhiteSpace(q.ArrivalClass)
                ? (isSched ? "ON_TIME" : "WALK_IN")
                : q.ArrivalClass.Trim().ToUpperInvariant();
            var qType = ClinicalQueueRules.ResolveQueueType(q.QueueType, null);
            var isClinicalReviewRow = string.Equals(
                q.CoordinationPurpose?.Trim(),
                QueueCoordinationPurposes.ClinicalReview,
                StringComparison.OrdinalIgnoreCase);
            var pendingDiag = !isClinicalReviewRow && q.VisitId.HasValue && openDiagVisitIds.Contains(q.VisitId.Value);

            items.Add(new QueueOrderingItem(
                Status: status,
                Priority: priority,
                PresenceStatus: presence,
                IsScheduled: isSched,
                StoredArrivalClass: arrivalClass,
                ScheduledAt: q.ScheduledAt,
                ArrivedAt: q.ArrivedAt,
                ReadySince: q.ReadyAt ?? q.ArrivedAt ?? q.ScheduledAt,
                BackfilledAt: q.BackfilledAt,
                QueueNumber: q.QueueNumber ?? (i + 1),
                QueueType: qType,
                BlockedReason: string.IsNullOrWhiteSpace(q.BlockedReason) ? null : q.BlockedReason.Trim(),
                PendingRequiredResults: pendingDiag));
        }

        var fairnessCounter = 0;
        try
        {
            var fairnessRow = await _db.QueueFairnessStates
                .AsNoTracking()
                .FirstOrDefaultAsync(
                    s => s.ServicePointId == servicePointId.Value && s.QueueDate == queueDate,
                    ct);

            if (fairnessRow is not null)
            {
                fairnessCounter = QueueFairnessRotation.ResolveEffectiveCounter(
                    fairnessRow.ConsecutivePriorityStarted,
                    fairnessRow.PolicyVersion,
                    policy);
            }
        }
        catch (NotSupportedException)
        {
            fairnessCounter = 0;
        }

        var result = ExaminationQueueOrderingEngine.Evaluate(items, policy, nowLocal, fairnessCounter);
        return result.Evaluations[targetIndex];
    }

    private async Task<ConsultationClinicalContextDto> BuildClinicalContextAsync(
        Visit visit,
        Appointment? appointment,
        Doctor assignedDoctor,
        IReadOnlyList<QueueEntry> allVisitQueueEntries,
        IReadOnlyList<DiagnosticOrder> visitDiagnosticOrders,
        ConsultationDiagnosticSummaryDto diagnosticSummary,
        DateOnly referenceDate,
        DateTime nowLocal,
        CancellationToken ct)
    {
        MedicalRecord? medicalRecord = null;
        MedicalRecordRevision? latestRevision = null;
        List<VisitDiagnosis> diagnoses = [];

        try
        {
            medicalRecord = await _db.MedicalRecords
                .AsNoTracking()
                .Where(m => m.VisitId == visit.Id)
                .OrderByDescending(m => m.Id)
                .FirstOrDefaultAsync(ct);

            if (medicalRecord is not null)
            {
                latestRevision = await _db.MedicalRecordRevisions
                    .AsNoTracking()
                    .Where(r => r.MedicalRecordId == medicalRecord.Id)
                    .OrderByDescending(r => r.RevisionNo)
                    .ThenByDescending(r => r.Id)
                    .FirstOrDefaultAsync(ct);
            }
        }
        catch (NotSupportedException)
        {
            medicalRecord = null;
            latestRevision = null;
        }

        try
        {
            diagnoses = await _db.VisitDiagnoses
                .AsNoTracking()
                .Where(d => d.VisitId == visit.Id)
                .OrderByDescending(d => d.IsPrimary == true)
                .ThenBy(d => d.RecordedAt)
                .ThenBy(d => d.Id)
                .ToListAsync(ct);
        }
        catch (NotSupportedException)
        {
            diagnoses = [];
        }

        var prescriptionSummary = await BuildPrescriptionSummaryAsync(visit.Id, ct);
        var vitalSigns = ParseVitalSigns(latestRevision?.VitalSigns);

        var activeDiagnoses = diagnoses
            .Where(d => AppointmentBookingRules.NormalizeStatusKey(d.Status) != "SUPERSEDED")
            .ToList();

        var diagnosisDtos = activeDiagnoses
            .Select(d => new ConsultationDiagnosisItemDto(
                Id: d.Id,
                Icd10CodeId: d.Icd10CodeId,
                Code: d.CodeSnapshot ?? string.Empty,
                Name: d.NameSnapshot ?? string.Empty,
                IsPrimary: d.IsPrimary == true,
                ClinicalDiagnosis: d.ClinicalDiagnosis,
                Status: string.IsNullOrWhiteSpace(d.Status) ? "PRELIMINARY" : d.Status.Trim().ToUpperInvariant(),
                ConfirmedAt: d.ConfirmedAt,
                RecordedAt: d.RecordedAt))
            .ToList();

        var recordStatus = string.IsNullOrWhiteSpace(medicalRecord?.Status)
            ? "NOT_CREATED"
            : medicalRecord.Status.Trim().ToUpperInvariant();

        var visitCode = !string.IsNullOrWhiteSpace(visit.VisitCode)
            ? visit.VisitCode.Trim()
            : $"VIS-{referenceDate:yyyyMM}-{visit.Id:D4}";

        var diagnosticOrderDtos = await BuildDiagnosticOrderDtosAsync(
            visit,
            visitCode,
            referenceDate,
            assignedDoctor,
            allVisitQueueEntries,
            visitDiagnosticOrders,
            nowLocal,
            ct);

        return new ConsultationClinicalContextDto(
            MedicalRecordId: medicalRecord?.Id,
            MedicalRecordStatus: recordStatus,
            FinalizedAt: medicalRecord?.FinalizedAt,
            CurrentRevisionNo: latestRevision?.RevisionNo,
            IsConfirmed: latestRevision?.IsConfirmed == true,
            LastRecordedAt: latestRevision?.RecordedAt,
            PresentingComplaint: latestRevision?.PresentingComplaint ?? visit.ReasonForVisit ?? appointment?.ReasonForVisit,
            SymptomHistory: latestRevision?.SymptomHistory,
            RelevantHistoryAllergies: latestRevision?.RelevantHistoryAllergies,
            VitalSigns: vitalSigns,
            ClinicalFindings: latestRevision?.ClinicalFindings,
            ClinicalConclusion: latestRevision?.ClinicalConclusion,
            AmendmentReason: latestRevision?.AmendmentReason,
            Diagnoses: diagnosisDtos,
            DiagnosticSummary: diagnosticSummary,
            PrescriptionSummary: prescriptionSummary,
            DiagnosticOrders: diagnosticOrderDtos,
            ClinicalProgressionNote: latestRevision?.ClinicalProgressionNote,
            ClinicalInterpretation: latestRevision?.ClinicalInterpretation,
            TreatmentPlan: latestRevision?.TreatmentPlan,
            DischargeInstructions: latestRevision?.DischargeInstructions,
            FollowUpInstructions: latestRevision?.FollowUpInstructions,
            FollowUpDate: latestRevision?.FollowUpDate?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            WarningSigns: latestRevision?.WarningSigns);
    }

    private async Task<ConsultationPrescriptionSummaryDto> BuildPrescriptionSummaryAsync(
        long visitId,
        CancellationToken ct)
    {
        try
        {
            var prescriptions = await _db.Prescriptions
                .AsNoTracking()
                .Where(p => p.VisitId == visitId)
                .OrderByDescending(p => p.IssuedAt ?? p.CreatedAt)
                .ThenByDescending(p => p.Id)
                .ToListAsync(ct);

            if (prescriptions.Count == 0)
            {
                return new ConsultationPrescriptionSummaryDto(0, null, null, null, 0);
            }

            var rxIds = prescriptions.Select(p => p.Id).ToList();
            List<PrescriptionItem> allItems = [];
            try
            {
                allItems = await _db.PrescriptionItems
                    .AsNoTracking()
                    .Where(i => i.PrescriptionId.HasValue && rxIds.Contains(i.PrescriptionId.Value))
                    .OrderBy(i => i.Id)
                    .ToListAsync(ct);
            }
            catch (NotSupportedException)
            {
                allItems = [];
            }

            var medicineIds = allItems
                .Where(i => i.MedicineId.HasValue)
                .Select(i => i.MedicineId!.Value)
                .Distinct()
                .ToList();

            Dictionary<long, Medicine> medicinesById = new();
            if (medicineIds.Count > 0)
            {
                try
                {
                    medicinesById = await _db.Medicines
                        .AsNoTracking()
                        .Where(m => medicineIds.Contains(m.Id))
                        .ToDictionaryAsync(m => m.Id, ct);
                }
                catch (NotSupportedException)
                {
                    medicinesById = new();
                }
            }

            var itemsByRxId = allItems
                .Where(i => i.PrescriptionId.HasValue)
                .GroupBy(i => i.PrescriptionId!.Value)
                .ToDictionary(
                    g => g.Key,
                    g => (IReadOnlyList<ConsultationPrescriptionItemDto>)g
                        .Select(item =>
                        {
                            Medicine? med = null;
                            if (item.MedicineId.HasValue)
                            {
                                medicinesById.TryGetValue(item.MedicineId.Value, out med);
                            }

                            return new ConsultationPrescriptionItemDto(
                                ItemId: item.Id,
                                MedicineId: item.MedicineId ?? 0,
                                MedicineCode: med?.MedicineCode,
                                MedicineName: med?.Name ?? $"Thuốc #{item.MedicineId}",
                                Strength: med?.Strength,
                                DosageForm: med?.DosageForm,
                                DispensingUnit: med?.DispensingUnit ?? item.SingleDoseUnit,
                                PrescribedQuantity: item.PrescribedQuantity ?? 0m,
                                SingleDoseQuantity: item.SingleDoseQuantity,
                                SingleDoseUnit: item.SingleDoseUnit,
                                DoseScheduleText: item.DoseScheduleText,
                                Frequency: item.Frequency,
                                DurationDays: item.DurationDays,
                                AdministrationRoute: item.AdministrationRoute,
                                Instructions: item.Instructions);
                        })
                        .ToList());

            var lockedRxIdsByDispense = await LoadDispenseLockedPrescriptionIdsAsync(rxIds, ct);
            var paidRxIds = await LoadPaidPrescriptionIdsAsync(visitId, rxIds, ct);
            var medicineChargeStatusesByRx = await LoadMedicineChargeStateByPrescriptionAsync(rxIds, ct);

            var nonCancelled = prescriptions
                .Where(p => AppointmentBookingRules.NormalizeStatusKey(p.Status) != "CANCELLED")
                .ToList();
            var latest = nonCancelled.FirstOrDefault() ?? prescriptions[0];
            var latestStatus = AppointmentBookingRules.NormalizeStatusKey(latest.Status);
            var latestItems = itemsByRxId.TryGetValue(latest.Id, out var foundLatestItems)
                ? foundLatestItems
                : Array.Empty<ConsultationPrescriptionItemDto>();

            var history = new List<ConsultationPrescriptionHistoryDto>(prescriptions.Count);
            foreach (var rx in prescriptions)
            {
                var rxItems = itemsByRxId.TryGetValue(rx.Id, out var foundItems)
                    ? foundItems
                    : Array.Empty<ConsultationPrescriptionItemDto>();
                var (paymentStatus, canModifyOrCancel, disabledReason) = EvaluatePrescriptionModificationState(
                    rx,
                    prescriptions,
                    lockedRxIdsByDispense,
                    paidRxIds,
                    medicineChargeStatusesByRx);

                history.Add(new ConsultationPrescriptionHistoryDto(
                    PrescriptionId: rx.Id,
                    PrescriptionCode: rx.PrescriptionCode,
                    Status: AppointmentBookingRules.NormalizeStatusKey(rx.Status),
                    FulfillmentChoice: rx.FulfillmentChoice,
                    CreatedAt: rx.CreatedAt,
                    IssuedAt: rx.IssuedAt,
                    ReplacesPrescriptionId: rx.ReplacesPrescriptionId,
                    ItemCount: rxItems.Count,
                    PaymentStatus: paymentStatus,
                    CanModifyOrCancel: canModifyOrCancel,
                    ModifyOrCancelDisabledReason: disabledReason,
                    Items: rxItems));
            }

            var latestEval = history.First(h => h.PrescriptionId == latest.Id);
            var exposedItems = latestStatus == "CANCELLED"
                ? Array.Empty<ConsultationPrescriptionItemDto>()
                : latestItems;

            return new ConsultationPrescriptionSummaryDto(
                TotalPrescriptions: prescriptions.Count,
                LatestPrescriptionCode: latest.PrescriptionCode,
                LatestPrescriptionStatus: latest.Status,
                LatestIssuedAt: latest.IssuedAt ?? latest.CreatedAt,
                ItemCount: exposedItems.Count,
                LatestPrescriptionId: latest.Id,
                LatestFulfillmentChoice: latest.FulfillmentChoice,
                LatestReplacesPrescriptionId: latest.ReplacesPrescriptionId,
                LatestPrescriptionPaymentStatus: latestEval.PaymentStatus,
                CanModifyOrCancelLatest: latestEval.CanModifyOrCancel,
                ModifyOrCancelDisabledReason: latestEval.ModifyOrCancelDisabledReason,
                LatestItems: exposedItems,
                PrescriptionHistory: history);
        }
        catch (NotSupportedException)
        {
            return new ConsultationPrescriptionSummaryDto(0, null, null, null, 0);
        }
    }

    private async Task<HashSet<long>> LoadDispenseLockedPrescriptionIdsAsync(
        IReadOnlyCollection<long> rxIds,
        CancellationToken ct)
    {
        var locked = new HashSet<long>();
        if (rxIds.Count == 0)
        {
            return locked;
        }

        try
        {
            var dispenses = await _db.MedicationDispenses
                .AsNoTracking()
                .Where(md => md.PrescriptionId.HasValue && rxIds.Contains(md.PrescriptionId.Value))
                .Select(md => new { md.PrescriptionId, md.Status })
                .ToListAsync(ct);

            foreach (var d in dispenses)
            {
                if (d.PrescriptionId.HasValue &&
                    AppointmentBookingRules.NormalizeStatusKey(d.Status) is "PREPARING" or "READY" or "DISPENSED" or "COMPLETED")
                {
                    locked.Add(d.PrescriptionId.Value);
                }
            }
        }
        catch (NotSupportedException)
        {
            // Minimal unit test DbContexts omit MedicationDispenses.
        }

        try
        {
            var reservedRxIds = await _db.MedicineStockReservations
                .AsNoTracking()
                .Where(r =>
                    rxIds.Contains(r.PrescriptionId) &&
                    r.Status != null &&
                    r.Status.ToUpper() == StockReservationStatuses.Active)
                .Select(r => r.PrescriptionId)
                .Distinct()
                .ToListAsync(ct);

            foreach (var id in reservedRxIds)
            {
                locked.Add(id);
            }
        }
        catch (NotSupportedException)
        {
            // Minimal unit test DbContexts omit MedicineStockReservations.
        }

        return locked;
    }

    private async Task<HashSet<long>> LoadPaidPrescriptionIdsAsync(
        long visitId,
        IReadOnlyCollection<long> rxIds,
        CancellationToken ct)
    {
        var paidRxIds = new HashSet<long>();
        if (rxIds.Count == 0)
        {
            return paidRxIds;
        }

        try
        {
            var charges = await _db.VisitCharges
                .AsNoTracking()
                .Where(c =>
                    c.VisitId == visitId &&
                    c.PrescriptionId.HasValue &&
                    rxIds.Contains(c.PrescriptionId.Value) &&
                    c.ChargeType == VisitChargeTypes.Medicine)
                .Select(c => new { c.Id, PrescriptionId = c.PrescriptionId!.Value })
                .ToListAsync(ct);

            if (charges.Count == 0)
            {
                return paidRxIds;
            }

            var chargeToRx = charges.ToDictionary(c => c.Id, c => c.PrescriptionId);
            var chargeIds = charges.Select(c => c.Id).ToList();

            try
            {
                var paidAllocChargeIds = await (
                    from pa in _db.PaymentAllocations.AsNoTracking()
                    join p in _db.Payments.AsNoTracking() on pa.PaymentId equals p.Id
                    where chargeIds.Contains(pa.VisitChargeId) &&
                          pa.Status != null &&
                          pa.Status.ToUpper() == PaymentAllocationStatuses.Paid &&
                          p.Status != null &&
                          p.Status.ToUpper() == PaymentStatuses.Paid
                    select pa.VisitChargeId)
                    .ToListAsync(ct);

                foreach (var cId in paidAllocChargeIds)
                {
                    if (chargeToRx.TryGetValue(cId, out var rxId))
                    {
                        paidRxIds.Add(rxId);
                    }
                }
            }
            catch (NotSupportedException)
            {
                // Minimal unit test DbContexts may omit PaymentAllocations.
            }

            try
            {
                var directPaidChargeIds = await _db.Payments
                    .AsNoTracking()
                    .Where(p =>
                        p.VisitChargeId.HasValue &&
                        chargeIds.Contains(p.VisitChargeId.Value) &&
                        p.Status != null &&
                        p.Status.ToUpper() == PaymentStatuses.Paid)
                    .Select(p => p.VisitChargeId!.Value)
                    .ToListAsync(ct);

                foreach (var cId in directPaidChargeIds)
                {
                    if (chargeToRx.TryGetValue(cId, out var rxId))
                    {
                        paidRxIds.Add(rxId);
                    }
                }
            }
            catch (NotSupportedException)
            {
                // Minimal unit test DbContexts may omit Payments.
            }
        }
        catch (NotSupportedException)
        {
            // Minimal unit test DbContexts may omit VisitCharges.
        }

        return paidRxIds;
    }

    private async Task<Dictionary<long, (bool HasActiveCharge, bool HasUnpricedCharge)>> LoadMedicineChargeStateByPrescriptionAsync(
        IReadOnlyCollection<long> rxIds,
        CancellationToken ct)
    {
        var map = new Dictionary<long, (bool HasActiveCharge, bool HasUnpricedCharge)>();
        if (rxIds.Count == 0)
        {
            return map;
        }

        try
        {
            var activeCharges = await _db.VisitCharges
                .AsNoTracking()
                .Where(c =>
                    c.PrescriptionId.HasValue &&
                    rxIds.Contains(c.PrescriptionId.Value) &&
                    c.ChargeType == VisitChargeTypes.Medicine &&
                    c.Status == VisitChargeStatuses.Active)
                .Select(c => new { PrescriptionId = c.PrescriptionId!.Value, c.UnitPrice })
                .ToListAsync(ct);

            foreach (var g in activeCharges.GroupBy(x => x.PrescriptionId))
            {
                map[g.Key] = (true, g.Any(x => !x.UnitPrice.HasValue));
            }
        }
        catch (NotSupportedException)
        {
            // Minimal unit test DbContexts omit VisitCharges.
        }

        return map;
    }

    private static (string PaymentStatus, bool CanModifyOrCancel, string? DisabledReason) EvaluatePrescriptionModificationState(
        Prescription rx,
        IReadOnlyList<Prescription> visitPrescriptions,
        HashSet<long> dispenseLockedRxIds,
        HashSet<long> paidRxIds,
        Dictionary<long, (bool HasActiveCharge, bool HasUnpricedCharge)> chargeStates)
    {
        var status = AppointmentBookingRules.NormalizeStatusKey(rx.Status);
        var isExternal = string.Equals(rx.FulfillmentChoice?.Trim(), "EXTERNAL_PHARMACY", StringComparison.OrdinalIgnoreCase);

        if (status is "DRAFT" or "PENDING" or "")
        {
            return ("UNPAID", true, null);
        }

        if (status == "CANCELLED")
        {
            return ("CANCELLED", false, "Đơn thuốc đã được hủy.");
        }

        if (status == "NOT_COLLECTED")
        {
            return ("NOT_COLLECTED", false, "Đơn thuốc đã ghi nhận bệnh nhân không lĩnh thuốc tại quầy.");
        }

        if (status is "PREPARING" or "READY" or "DISPENSED" || dispenseLockedRxIds.Contains(rx.Id))
        {
            var paymentStatus = paidRxIds.Contains(rx.Id)
                ? "PAID"
                : (isExternal ? "EXTERNAL" : "UNPAID");
            return (
                paymentStatus,
                false,
                "Đơn thuốc đã được nhà thuốc tiếp nhận chuẩn bị hoặc cấp phát, không thể điều chỉnh hay hủy.");
        }

        var isSuperseded = visitPrescriptions.Any(other =>
            other.Id != rx.Id &&
            other.ReplacesPrescriptionId == rx.Id &&
            AppointmentBookingRules.NormalizeStatusKey(other.Status) != "CANCELLED");
        if (isSuperseded)
        {
            return ("CANCELLED", false, "Đơn thuốc đã được thay thế bởi đơn mới hơn.");
        }

        if (paidRxIds.Contains(rx.Id))
        {
            return (
                "PAID",
                false,
                "Đơn thuốc đã có giao dịch thanh toán, không thể tự điều chỉnh hoặc hủy.");
        }

        if (isExternal)
        {
            return ("EXTERNAL", true, null);
        }

        var resolvedPayStatus = chargeStates.TryGetValue(rx.Id, out var cState) && cState.HasUnpricedCharge
            ? "UNPRICED"
            : "UNPAID";
        return (resolvedPayStatus, true, null);
    }

    private static ConsultationVitalSignsDto ParseVitalSigns(string? vitalSignsJson)
    {
        if (string.IsNullOrWhiteSpace(vitalSignsJson))
        {
            return new ConsultationVitalSignsDto(null, null, null, null, null, null, null, null, null);
        }

        try
        {
            using var doc = JsonDocument.Parse(vitalSignsJson);
            if (doc.RootElement.ValueKind != JsonValueKind.Object)
            {
                return new ConsultationVitalSignsDto(null, null, null, null, null, null, null, null, null);
            }

            var root = doc.RootElement;
            var sys = TryGetInt(root, "bp_systolic_mmhg");
            var dia = TryGetInt(root, "bp_diastolic_mmhg");
            var pulse = TryGetInt(root, "pulse_bpm");
            var temp = TryGetDecimal(root, "temperature_c");
            var spo2 = TryGetInt(root, "spo2_percent");
            var heightCm = TryGetDecimal(root, "height_cm");
            var weightKg = TryGetDecimal(root, "weight_kg");

            var bpLabel = sys.HasValue && dia.HasValue
                ? string.Create(CultureInfo.InvariantCulture, $"{sys.Value}/{dia.Value} mmHg")
                : null;

            decimal? bmi = null;
            if (heightCm is > 0 && weightKg is > 0)
            {
                var heightMeters = heightCm.Value / 100m;
                bmi = Math.Round(weightKg.Value / (heightMeters * heightMeters), 1, MidpointRounding.AwayFromZero);
            }

            return new ConsultationVitalSignsDto(
                BpSystolicMmhg: sys,
                BpDiastolicMmhg: dia,
                BloodPressureLabel: bpLabel,
                PulseBpm: pulse,
                TemperatureC: temp,
                Spo2Percent: spo2,
                HeightCm: heightCm,
                WeightKg: weightKg,
                Bmi: bmi);
        }
        catch (JsonException)
        {
            return new ConsultationVitalSignsDto(null, null, null, null, null, null, null, null, null);
        }
    }

    private static int? TryGetInt(JsonElement obj, string propertyName)
    {
        if (!obj.TryGetProperty(propertyName, out var prop))
        {
            return null;
        }

        if (prop.ValueKind == JsonValueKind.Number && prop.TryGetInt32(out var val))
        {
            return val;
        }

        if (prop.ValueKind == JsonValueKind.String &&
            int.TryParse(prop.GetString(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var parsed))
        {
            return parsed;
        }

        return null;
    }

    private static decimal? TryGetDecimal(JsonElement obj, string propertyName)
    {
        if (!obj.TryGetProperty(propertyName, out var prop))
        {
            return null;
        }

        if (prop.ValueKind == JsonValueKind.Number && prop.TryGetDecimal(out var val))
        {
            return val;
        }

        if (prop.ValueKind == JsonValueKind.String &&
            decimal.TryParse(prop.GetString(), NumberStyles.Number, CultureInfo.InvariantCulture, out var parsed))
        {
            return parsed;
        }

        return null;
    }

    private static ConsultationDiagnosticSummaryDto BuildDiagnosticSummary(
        Visit visit,
        IReadOnlyList<QueueEntry> allVisitQueueEntries,
        IReadOnlyList<DiagnosticOrder> visitDiagnosticOrders,
        bool finalResultRequired,
        DateTime nowLocal,
        DateOnly todayLocal,
        IReadOnlySet<long>? finalizedOrderIds = null,
        IReadOnlySet<long>? unfinalizedResultOrderIds = null,
        IReadOnlyList<VisitDiagnosis>? activeDiagnoses = null)
    {
        // #998/#1000: chỉ đếm việc còn phải làm khi bệnh nhân còn trong viện hôm nay và vé CLS
        // còn hiệu lực hôm nay. Vé DEFERRED/CANCELLED, vé ngày cũ (cross-day còn treo) hoặc
        // bệnh nhân presence LEFT không còn là "đang chờ" — journey/stepper phải phản ánh đúng.
        var isPresentToday = VisitPresenceEvaluator.IsPresentToday(
            visit,
            allVisitQueueEntries,
            todayLocal,
            nowLocal);

        var diagnosticEntries = allVisitQueueEntries
            .Where(q =>
                isPresentToday &&
                string.Equals(q.QueueType, "DIAGNOSTIC", StringComparison.OrdinalIgnoreCase) &&
                AppointmentBookingRules.NormalizeStatusKey(q.Status) is not ("CANCELLED" or "DEFERRED") &&
                NormalizeQueueStatus(q.Status) is not ("CANCELLED" or "DEFERRED") &&
                (q.QueueDate is null || q.QueueDate.Value >= todayLocal) &&
                NormalizeQueueStatus(q.PresenceStatus) != "LEFT")
            .ToList();

        var nonCancelledOrders = visitDiagnosticOrders
            .Where(o => AppointmentBookingRules.NormalizeStatusKey(o.Status) != "CANCELLED")
            .ToList();

        var ordersByQueueEntryId = nonCancelledOrders
            .Where(o => o.QueueEntryId.HasValue)
            .GroupBy(o => o.QueueEntryId!.Value)
            .ToDictionary(g => g.Key, g => g.OrderByDescending(x => x.Id).First());

        var pendingOrders = nonCancelledOrders
            .Select(o => new PendingDiagnosticOrder(
                o,
                ResolveDiagnosticOrderQueueForPending(o, allVisitQueueEntries, todayLocal)))
            .Where(x =>
                !IsOrderCompletedOrResultFinalized(x.Order, finalizedOrderIds, unfinalizedResultOrderIds) &&
                IsOrderStillPending(x.Order, x.Queue, todayLocal, isPresentToday))
            .ToList();

        var total = diagnosticEntries.Count;
        var completed = 0;
        var openMandatoryQueue = 0;

        foreach (var q in diagnosticEntries)
        {
            ordersByQueueEntryId.TryGetValue(q.Id, out var linkedOrder);
            var isCompleted = q.CompletedAt.HasValue ||
                NormalizeQueueStatus(q.Status) == "COMPLETED" ||
                (linkedOrder is not null &&
                 IsOrderCompletedOrResultFinalized(linkedOrder, finalizedOrderIds, unfinalizedResultOrderIds));

            if (isCompleted)
            {
                completed++;
            }
            else
            {
                var isMandatory = linkedOrder?.RequiredForConclusion ?? true;
                if (isMandatory)
                {
                    openMandatoryQueue++;
                }
            }
        }

        var open = total - completed;

        var reviewRequiredMandatoryCount = visitDiagnosticOrders.Count(o =>
            o.RequiredForConclusion == true &&
            string.Equals(o.SelectionStatus?.Trim(), DiagnosticSelectionStatuses.ReviewRequired, StringComparison.OrdinalIgnoreCase));

        var mandatoryPendingCount = pendingOrders.Count(x => x.Order.RequiredForConclusion == true) +
            visitDiagnosticOrders.Count(o =>
                o.RequiredForConclusion == true &&
                AppointmentBookingRules.NormalizeStatusKey(o.Status) == "CANCELLED" &&
                string.Equals(o.SelectionStatus?.Trim(), DiagnosticSelectionStatuses.ReviewRequired, StringComparison.OrdinalIgnoreCase));

        var optionalPendingCount = pendingOrders.Count(x => x.Order.RequiredForConclusion != true);

        var undecidedOptionalPendingCount = pendingOrders.Count(x =>
            x.Order.RequiredForConclusion == false &&
            string.Equals(x.Order.SelectionStatus?.Trim(), DiagnosticSelectionStatuses.Undecided, StringComparison.OrdinalIgnoreCase));

        var performedAwaitingResultCount = pendingOrders.Count(x =>
        {
            var ordStatus = AppointmentBookingRules.NormalizeStatusKey(x.Order.Status);
            var linkedQueue = x.Queue;
            return ordStatus == "COMPLETED" ||
                   (linkedQueue is not null &&
                    (linkedQueue.CompletedAt.HasValue || NormalizeQueueStatus(linkedQueue.Status) == "COMPLETED"));
        });

        var allReady = (!finalResultRequired || openMandatoryQueue == 0) && mandatoryPendingCount == 0;
        var allOrdersResolved = open == 0 && mandatoryPendingCount == 0 && optionalPendingCount == 0;
        var requiresDiagnosisReconfirmation = DoesVisitRequireDiagnosisReconfirmation(visitDiagnosticOrders, activeDiagnoses);

        // Tổng chỉ định CLS thực của lượt khám — độc lập với presence/ngày hiệu lực vé,
        // khác với TotalQueueEntries (queue semantics: chỉ vé DIAGNOSTIC còn hiệu lực hôm nay,
        // presence PRESENT, != LEFT). Không đếm chỉ định CANCELLED (đã huỷ = không còn là chỉ định thực).
        var totalDiagnosticOrders = visitDiagnosticOrders.Count(o =>
            AppointmentBookingRules.NormalizeStatusKey(o.Status) != "CANCELLED");

        return new ConsultationDiagnosticSummaryDto(
            TotalQueueEntries: total,
            TotalDiagnosticOrders: totalDiagnosticOrders,
            OpenQueueEntries: open,
            CompletedQueueEntries: completed,
            AllMandatoryResultsReady: allReady,
            FinalResultRequired: finalResultRequired,
            MandatoryPendingCount: mandatoryPendingCount,
            OptionalPendingCount: optionalPendingCount,
            PerformedAwaitingResultCount: performedAwaitingResultCount,
            AllOrdersResolvedForCompletion: allOrdersResolved,
            RequiresDiagnosisReconfirmation: requiresDiagnosisReconfirmation,
            UndecidedOptionalPendingCount: undecidedOptionalPendingCount,
            ReviewRequiredCount: reviewRequiredMandatoryCount);
    }

    private sealed record PendingDiagnosticOrder(DiagnosticOrder Order, QueueEntry? Queue);

    /// <summary>
    /// #1005/#1000: chọn vé CLS đại diện của một chỉ định. Ưu tiên vé còn hiệu lực, rồi vé hôm nay,
    /// rồi mới nhất theo (queue_date, id) — cùng thứ tự với journey để hai màn hình không lệch nhau.
    /// </summary>
    private static QueueEntry? ResolveDiagnosticOrderQueueForPending(
        DiagnosticOrder order,
        IReadOnlyList<QueueEntry> queues,
        DateOnly todayLocal)
    {
        QueueEntry? best = null;
        foreach (var q in queues)
        {
            if (q.DiagnosticOrderId != order.Id &&
                !(order.QueueEntryId.HasValue && q.Id == order.QueueEntryId.Value))
            {
                continue;
            }

            if (best is null)
            {
                best = q;
                continue;
            }

            var qActive = IsActivePendingQueueStatus(q.Status);
            var bestActive = IsActivePendingQueueStatus(best.Status);
            if (qActive != bestActive)
            {
                if (qActive)
                {
                    best = q;
                }

                continue;
            }

            var qToday = q.QueueDate is null || q.QueueDate.Value == todayLocal;
            var bestToday = best.QueueDate is null || best.QueueDate.Value == todayLocal;
            if (qToday != bestToday)
            {
                if (qToday)
                {
                    best = q;
                }

                continue;
            }

            var qDate = q.QueueDate ?? DateOnly.MinValue;
            var bestDate = best.QueueDate ?? DateOnly.MinValue;
            if (qDate > bestDate || (qDate == bestDate && q.Id > best.Id))
            {
                best = q;
            }
        }

        return best;
    }

    /// <summary>
    /// Chỉ đếm chỉ định là "còn phải làm" khi vé gắn với nó còn hiệu lực hôm nay. Vé đã đóng mà
    /// chưa phục vụ (DEFERRED/CANCELLED), vé của ngày cũ (cross-day còn treo) hoặc bệnh nhân đã rời
    /// viện (presence LEFT) không được giữ bước CLS mở. Chỉ định chưa từng có vé vẫn tính khi bệnh
    /// nhân có mặt hôm nay (regression guard cho CLS đã trả phí, chưa làm).
    /// </summary>
    private static bool IsOrderStillPending(
        DiagnosticOrder order,
        QueueEntry? queue,
        DateOnly todayLocal,
        bool isPresentToday)
    {
        if (!isPresentToday)
        {
            return false;
        }

        var orderStatus = AppointmentBookingRules.NormalizeStatusKey(order.Status);
        if (orderStatus is "DEFERRED" or "CANCELLED" or "SKIPPED_AFTER_PAID")
        {
            return false;
        }

        if (queue is not null)
        {
            var queueStatus = NormalizeQueueStatus(queue.Status);
            if (queueStatus is "DEFERRED" or "CANCELLED")
            {
                return false;
            }

            if (queue.QueueDate.HasValue && queue.QueueDate.Value < todayLocal)
            {
                return false;
            }

            if (AppointmentBookingRules.NormalizeStatusKey(queue.PresenceStatus) == "LEFT")
            {
                return false;
            }

            return true;
        }

        return isPresentToday;
    }

    private static bool IsActivePendingQueueStatus(string? status)
    {
        var normalized = NormalizeQueueStatus(status);
        return normalized is "WAITING" or "READY" or "CALLED" or "IN_PROGRESS" or "IN_CONSULTATION" or "SERVING";
    }

    private static bool IsOrderCompletedOrResultFinalized(
        DiagnosticOrder order,
        IReadOnlySet<long>? finalizedOrderIds,
        IReadOnlySet<long>? unfinalizedResultOrderIds)
    {
        if (finalizedOrderIds?.Contains(order.Id) == true)
        {
            return true;
        }

        if (unfinalizedResultOrderIds?.Contains(order.Id) == true)
        {
            return false;
        }

        var normalizedOrderStatus = AppointmentBookingRules.NormalizeStatusKey(order.Status);
        return normalizedOrderStatus is "FINALIZED" or "VERIFIED";
    }

    private async Task<List<DiagnosticOrder>> TryLoadVisitDiagnosticOrdersAsync(
        long visitId,
        CancellationToken ct)
    {
        try
        {
            return await _db.DiagnosticOrders
                .AsNoTracking()
                .Where(o => o.VisitId == visitId)
                .OrderByDescending(o => o.OrderedAt)
                .ThenByDescending(o => o.Id)
                .ToListAsync(ct);
        }
        catch (NotSupportedException)
        {
            return [];
        }
    }

    private async Task<MedicalRecord?> TryLoadLatestMedicalRecordAsync(
        long visitId,
        CancellationToken ct)
    {
        try
        {
            return await _db.MedicalRecords
                .AsNoTracking()
                .Where(m => m.VisitId == visitId)
                .OrderByDescending(m => m.Id)
                .FirstOrDefaultAsync(ct);
        }
        catch (NotSupportedException)
        {
            return null;
        }
    }

    private async Task<MedicalRecordRevision?> TryLoadLatestMedicalRecordRevisionAsync(
        long medicalRecordId,
        CancellationToken ct)
    {
        try
        {
            return await _db.MedicalRecordRevisions
                .AsNoTracking()
                .Where(r => r.MedicalRecordId == medicalRecordId)
                .OrderByDescending(r => r.RevisionNo)
                .ThenByDescending(r => r.Id)
                .FirstOrDefaultAsync(ct);
        }
        catch (NotSupportedException)
        {
            return null;
        }
    }

    private async Task<Dictionary<long, HospitalRoom>> TryLoadHospitalRoomsAsync(
        long hospitalId,
        CancellationToken ct)
    {
        try
        {
            return await _db.HospitalRooms
                .AsNoTracking()
                .Where(r => r.HospitalId == hospitalId)
                .ToDictionaryAsync(r => r.Id, ct);
        }
        catch (NotSupportedException)
        {
            return [];
        }
    }

    private async Task<Dictionary<long, Department>> TryLoadHospitalDepartmentsAsync(
        long hospitalId,
        CancellationToken ct)
    {
        try
        {
            return await _db.Departments
                .AsNoTracking()
                .Where(d => d.HospitalId == hospitalId)
                .ToDictionaryAsync(d => d.Id, ct);
        }
        catch (NotSupportedException)
        {
            return [];
        }
    }

    private async Task<IReadOnlyDictionary<long, HashSet<long>>> TryLoadDiagnosticDependenciesAsync(
        long hospitalId,
        IReadOnlyCollection<long> serviceIds,
        CancellationToken ct)
    {
        if (serviceIds.Count == 0)
        {
            return new Dictionary<long, HashSet<long>>();
        }

        try
        {
            var rows = await _db.DiagnosticServiceDependencies
                .AsNoTracking()
                .Where(d => d.HospitalId == null || d.HospitalId == hospitalId)
                .Where(d => serviceIds.Contains(d.ServiceId))
                .Select(d => new { d.ServiceId, d.PrerequisiteServiceId })
                .ToListAsync(ct);

            var map = new Dictionary<long, HashSet<long>>();
            foreach (var row in rows)
            {
                if (!map.TryGetValue(row.ServiceId, out var set))
                {
                    set = [];
                    map[row.ServiceId] = set;
                }

                set.Add(row.PrerequisiteServiceId);
            }

            return map;
        }
        catch (NotSupportedException)
        {
            return new Dictionary<long, HashSet<long>>();
        }
    }

    private async Task<List<QueueServicePoint>> TryLoadHospitalDiagnosticServicePointsAsync(
        long hospitalId,
        CancellationToken ct)
    {
        try
        {
            return await _db.QueueServicePoints
                .AsNoTracking()
                .Where(sp =>
                    sp.HospitalId == hospitalId &&
                    sp.PointType != null &&
                    sp.PointType.ToUpper() == "DIAGNOSTIC")
                .OrderBy(sp => sp.Id)
                .ToListAsync(ct);
        }
        catch (NotSupportedException)
        {
            return [];
        }
    }

    private static QueueServicePoint? ResolveDiagnosticServicePointForCatalog(
        long serviceId,
        IReadOnlyList<QueueServicePoint> hospitalDiagPoints)
        => MedFlow.Application.Services.Diagnostic.DiagnosticServicePointResolver
            .TryResolveCompatibleForCatalog(serviceId, null, hospitalDiagPoints);

    private static bool IsDiagnosticOrderActive(
        DiagnosticOrder order,
        IReadOnlyList<QueueEntry> allVisitQueueEntries,
        IReadOnlySet<long>? finalizedOrderIds = null,
        IReadOnlySet<long>? unfinalizedResultOrderIds = null)
    {
        var orderStatus = NormalizeQueueStatus(order.Status);
        if (orderStatus == "CANCELLED")
        {
            return false;
        }

        if (unfinalizedResultOrderIds?.Contains(order.Id) == true)
        {
            return true;
        }

        if (IsOrderCompletedOrResultFinalized(order, finalizedOrderIds, unfinalizedResultOrderIds))
        {
            return false;
        }

        return true;
    }

    private static bool HasRecordedVitalSigns(ConsultationVitalSignsDto vitals)
        => vitals.BpSystolicMmhg.HasValue ||
           vitals.BpDiastolicMmhg.HasValue ||
           vitals.PulseBpm.HasValue ||
           vitals.TemperatureC.HasValue ||
           vitals.Spo2Percent.HasValue ||
           vitals.HeightCm.HasValue ||
           vitals.WeightKg.HasValue;

    private static bool HasRecordedVitalSigns(MedicalRecordRevision? latestRevision)
        => latestRevision is not null && HasRecordedVitalSigns(ParseVitalSigns(latestRevision.VitalSigns));

    private static (bool CanCreate, string? DisabledReason) ResolveDiagnosticOrderAvailability(
        string workspaceState,
        bool isRecordFinalized,
        bool hasDiagnosticOrder,
        bool hasRecordedVitalSigns,
        string? clinicalDisabledReason)
    {
        var canCreate = workspaceState == "IN_PROGRESS" &&
            !isRecordFinalized &&
            hasDiagnosticOrder &&
            hasRecordedVitalSigns;

        if (canCreate)
        {
            return (true, null);
        }

        if (!hasDiagnosticOrder)
        {
            return (false, "Bác sĩ không có quyền chỉ định cận lâm sàng.");
        }

        if (workspaceState == "IN_PROGRESS" && !isRecordFinalized && !hasRecordedVitalSigns)
        {
            return (false, MissingVitalSignsForDiagnosticOrderMessage);
        }

        return (false, clinicalDisabledReason ?? "Chỉ có thể chỉ định cận lâm sàng khi ca khám đang diễn ra.");
    }

    private static bool HasRecordedClinicalProgress(MedicalRecordRevision? latestRevision)
    {
        if (latestRevision is null)
        {
            return false;
        }

        return latestRevision.RevisionNo >= 2 ||
               !string.IsNullOrWhiteSpace(latestRevision.ClinicalFindings) ||
               !string.IsNullOrWhiteSpace(latestRevision.ClinicalProgressionNote) ||
               !string.IsNullOrWhiteSpace(latestRevision.ClinicalInterpretation) ||
               !string.IsNullOrWhiteSpace(latestRevision.ClinicalConclusion) ||
               !string.IsNullOrWhiteSpace(latestRevision.VitalSigns) ||
               !string.IsNullOrWhiteSpace(latestRevision.SymptomHistory);
    }

    private static string FormatOrderCode(DiagnosticOrder order, DateOnly referenceDate)
        => !string.IsNullOrWhiteSpace(order.OrderCode)
            ? order.OrderCode.Trim()
            : $"DIA-{referenceDate:yyyyMM}-{order.Id:D4}";

    private async Task<bool> IsDoctorAuthorizedForServiceAsync(
        long doctorId,
        long serviceId,
        CancellationToken ct)
    {
        try
        {
            var anyConfigured = await _db.DoctorServiceAuthorizations
                .AsNoTracking()
                .AnyAsync(a => a.DoctorId == doctorId || a.ServiceId == serviceId, ct);

            if (!anyConfigured)
            {
                return true;
            }

            return await _db.DoctorServiceAuthorizations
                .AsNoTracking()
                .AnyAsync(
                    a => a.DoctorId == doctorId &&
                         a.ServiceId == serviceId &&
                         a.IsActive == true,
                    ct);
        }
        catch (NotSupportedException)
        {
            return true;
        }
    }

    private async Task<decimal> ResolveActiveServicePriceAsync(
        long serviceId,
        DateTime nowLocal,
        CancellationToken ct)
    {
        try
        {
            var price = await _db.ServicePrices
                .AsNoTracking()
                .Where(p =>
                    p.ServiceId == serviceId &&
                    (p.EffectiveFrom == null || p.EffectiveFrom <= nowLocal) &&
                    (p.EffectiveTo == null || p.EffectiveTo > nowLocal))
                .OrderByDescending(p => p.EffectiveFrom ?? DateTime.MinValue)
                .ThenByDescending(p => p.Id)
                .Select(p => p.PriceAmount)
                .FirstOrDefaultAsync(ct);

            return price is >= 0m ? price.Value : 0m;
        }
        catch (NotSupportedException)
        {
            return 0m;
        }
    }

    private async Task<decimal> ResolveRequiredEffectiveServicePriceAsync(
        Service service,
        DateTime refTimeLocal,
        CancellationToken ct)
    {
        List<ServicePrice> matchingPrices;
        try
        {
            matchingPrices = await _db.ServicePrices
                .AsNoTracking()
                .Where(p =>
                    p.ServiceId == service.Id &&
                    (p.EffectiveFrom == null || p.EffectiveFrom <= refTimeLocal) &&
                    (p.EffectiveTo == null || p.EffectiveTo > refTimeLocal))
                .OrderByDescending(p => p.EffectiveFrom ?? DateTime.MinValue)
                .ThenByDescending(p => p.Id)
                .ToListAsync(ct);
        }
        catch (NotSupportedException)
        {
            matchingPrices = [];
        }

        if (matchingPrices.Count == 0 || matchingPrices[0].PriceAmount is null or < 0m)
        {
            throw new ConflictException(
                $"Dịch vụ cận lâm sàng '{service.Name}' ({service.ServiceCode}) chưa có bảng giá hiệu lực hợp lệ, không thể tạo chỉ định.");
        }

        return matchingPrices[0].PriceAmount!.Value;
    }

    private async Task<IReadOnlyList<ConsultationDiagnosticOrderDto>> BuildDiagnosticOrderDtosAsync(
        Visit visit,
        string visitCode,
        DateOnly referenceDate,
        Doctor defaultOrderingDoctor,
        IReadOnlyList<QueueEntry> allVisitQueueEntries,
        IReadOnlyList<DiagnosticOrder> visitDiagnosticOrders,
        DateTime nowLocal,
        CancellationToken ct)
    {
        if (visitDiagnosticOrders.Count == 0)
        {
            return [];
        }

        var serviceIds = visitDiagnosticOrders
            .Where(o => o.ServiceId.HasValue)
            .Select(o => o.ServiceId!.Value)
            .Distinct()
            .ToList();

        var servicesById = serviceIds.Count > 0
            ? await _db.Services
                .AsNoTracking()
                .Where(s => serviceIds.Contains(s.Id))
                .ToDictionaryAsync(s => s.Id, ct)
            : new Dictionary<long, Service>();

        var specialtiesById = await _db.Specialties
            .AsNoTracking()
            .ToDictionaryAsync(s => s.Id, ct);

        var doctorIds = visitDiagnosticOrders
            .Where(o => o.OrderingDoctorId.HasValue)
            .Select(o => o.OrderingDoctorId!.Value)
            .Distinct()
            .ToList();

        var doctorsById = doctorIds.Count > 0
            ? await _db.Doctors
                .AsNoTracking()
                .Include(d => d.Staff)
                .Where(d => doctorIds.Contains(d.Id))
                .ToDictionaryAsync(d => d.Id, ct)
            : new Dictionary<long, Doctor>();

        var queueEntriesById = allVisitQueueEntries
            .GroupBy(q => q.Id)
            .ToDictionary(g => g.Key, g => g.First());

        var servicePointIds = allVisitQueueEntries
            .SelectMany(q => new[] { q.CurrentServicePointId, q.ServicePointId })
            .Where(id => id.HasValue)
            .Select(id => id!.Value)
            .Distinct()
            .ToList();

        Dictionary<long, QueueServicePoint> servicePointsById = [];
        if (servicePointIds.Count > 0)
        {
            try
            {
                servicePointsById = await _db.QueueServicePoints
                    .AsNoTracking()
                    .Where(sp => servicePointIds.Contains(sp.Id))
                    .ToDictionaryAsync(sp => sp.Id, ct);
            }
            catch (NotSupportedException)
            {
                servicePointsById = [];
            }
        }

        var roomIds = servicePointsById.Values
            .Where(sp => sp.RoomId.HasValue)
            .Select(sp => sp.RoomId!.Value)
            .Distinct()
            .ToList();

        var roomsById = roomIds.Count > 0
            ? await _db.HospitalRooms
                .AsNoTracking()
                .Where(r => roomIds.Contains(r.Id))
                .ToDictionaryAsync(r => r.Id, ct)
            : new Dictionary<long, HospitalRoom>();

        var resultsBundle = await LoadDiagnosticResultsBundleAsync(visitDiagnosticOrders, ct);

        var chronologicalNonCancelledOrders = visitDiagnosticOrders
            .Where(o => AppointmentBookingRules.NormalizeStatusKey(o.Status) != "CANCELLED")
            .OrderBy(o => o.OrderedAt ?? DateTime.MinValue)
            .ThenBy(o => o.Id)
            .ToList();

        var sequenceByOrderId = new Dictionary<long, int>(chronologicalNonCancelledOrders.Count);
        for (var i = 0; i < chronologicalNonCancelledOrders.Count; i++)
        {
            sequenceByOrderId[chronologicalNonCancelledOrders[i].Id] = i + 1;
        }

        var orderIdStrings = visitDiagnosticOrders
            .Select(o => o.Id.ToString(CultureInfo.InvariantCulture))
            .Distinct()
            .ToList();
        var auditMetadataByOrderId = await TryLoadDiagnosticOrderAuditMetadataAsync(orderIdStrings, ct);
        var chargeLookupByOrderId = await TryLoadOrderChargeStatusesAsync(visit.Id, ct);

        var dtos = new List<ConsultationDiagnosticOrderDto>(visitDiagnosticOrders.Count);
        foreach (var order in visitDiagnosticOrders)
        {
            var service = order.ServiceId.HasValue && servicesById.TryGetValue(order.ServiceId.Value, out var svc)
                ? svc
                : null;

            var orderingDoctor = order.OrderingDoctorId.HasValue &&
                                 doctorsById.TryGetValue(order.OrderingDoctorId.Value, out var doc)
                ? doc
                : defaultOrderingDoctor;

            var docTitle = string.IsNullOrWhiteSpace(orderingDoctor.ProfessionalTitle)
                ? "BS"
                : orderingDoctor.ProfessionalTitle.Trim();
            var docFullName = orderingDoctor.Staff?.FullName ?? orderingDoctor.DoctorCode;
            var formattedDocName = DoctorCatalogService.FormatDisplayName(docFullName, docTitle);

            var queueEntry = order.QueueEntryId.HasValue &&
                             queueEntriesById.TryGetValue(order.QueueEntryId.Value, out var qe)
                ? qe
                : null;

            var spId = queueEntry?.CurrentServicePointId ?? queueEntry?.ServicePointId;
            var sp = spId.HasValue && servicePointsById.TryGetValue(spId.Value, out var foundSp)
                ? foundSp
                : null;
            var room = sp?.RoomId.HasValue == true && roomsById.TryGetValue(sp.RoomId.Value, out var foundRoom)
                ? foundRoom
                : null;
            auditMetadataByOrderId.TryGetValue(order.Id, out var auditMeta);
            if (sp is null && service is not null && auditMeta?.DiagnosticServicePointId is long previewSpId)
            {
                try
                {
                    sp = await _db.QueueServicePoints.AsNoTracking().FirstOrDefaultAsync(x => x.Id == previewSpId, ct);
                    if (sp?.RoomId.HasValue == true)
                    {
                        room = await _db.HospitalRooms.AsNoTracking().FirstOrDefaultAsync(x => x.Id == sp.RoomId.Value, ct);
                    }
                }
                catch (NotSupportedException)
                {
                    sp = null;
                    room = null;
                }
            }

            var unitPrice = service is not null
                ? await ResolveActiveServicePriceAsync(service.Id, nowLocal, ct)
                : 0m;

            var category = service is not null
                ? ResolveDiagnosticCategory(service, specialtiesById)
                : "LABORATORY";

            var orderCode = FormatOrderCode(order, referenceDate);

            var queueNumber = queueEntry?.QueueNumber;
            var ticketNo = queueNumber is > 0 ? $"C{queueNumber.Value:D3}" : null;
            var queueStatus = queueEntry is not null ? NormalizeQueueStatus(queueEntry.Status) : null;
            var status = string.IsNullOrWhiteSpace(order.Status)
                ? "ORDERED"
                : order.Status.Trim().ToUpperInvariant();

            resultsBundle.ResultsByOrderId.TryGetValue(order.Id, out var result);
            DiagnosticResultVersion? latestVersion = null;
            if (result is not null &&
                resultsBundle.VersionsByResultId.TryGetValue(result.Id, out var versions) &&
                versions.Count > 0)
            {
                latestVersion = versions[0];
            }

            var resultState = ResolveDiagnosticOrderResultState(order, queueEntry, result, latestVersion);

            var confirmedStaff = order.ConfirmedByStaffId.HasValue &&
                                 resultsBundle.StaffById.TryGetValue(order.ConfirmedByStaffId.Value, out var cStaff)
                ? cStaff
                : null;
            var finalizedStaff = result?.FinalizedByStaffId.HasValue == true &&
                                 resultsBundle.StaffById.TryGetValue(result.FinalizedByStaffId.Value, out var fStaff)
                ? fStaff
                : null;
            var enteredStaff = latestVersion?.EnteredByStaffId.HasValue == true &&
                               resultsBundle.StaffById.TryGetValue(latestVersion.EnteredByStaffId.Value, out var eStaff)
                ? eStaff
                : null;
            var verifiedStaff = latestVersion?.VerifiedByStaffId.HasValue == true &&
                                resultsBundle.StaffById.TryGetValue(latestVersion.VerifiedByStaffId.Value, out var vStaff)
                ? vStaff
                : null;

            var orderSequenceNo = auditMeta?.OrderSequenceNo
                ?? (sequenceByOrderId.TryGetValue(order.Id, out var computedSeq) ? computedSeq : 1);
            var isAdditionalOrder = auditMeta is not null
                ? auditMeta.IsAdditionalOrder
                : orderSequenceNo > 1;

            resultsBundle.ResultFilesByOrderId.TryGetValue(order.Id, out var activeOrderFiles);
            var (effectiveOrderReportFileUrl, _) = DiagnosticOrderLifecycleHelper.ResolveEffectiveReportFile(
                latestVersion?.ReportFileUrl,
                activeOrderFiles);
            var orderResultFileDtos = DiagnosticOrderLifecycleHelper.MapResultFileDtos(activeOrderFiles, orderCode);

            dtos.Add(new ConsultationDiagnosticOrderDto(
                OrderId: order.Id,
                OrderCode: orderCode,
                VisitId: visit.Id,
                VisitCode: visitCode,
                OrderingDoctorId: orderingDoctor.Id,
                OrderingDoctorCode: orderingDoctor.DoctorCode,
                OrderingDoctorName: formattedDocName,
                ServiceId: order.ServiceId ?? 0,
                ServiceCode: service?.ServiceCode ?? string.Empty,
                ServiceName: service?.Name ?? string.Empty,
                Category: category,
                UnitPrice: unitPrice,
                RequiresResultVerification: false,
                QueueEntryId: order.QueueEntryId,
                FormattedQueueEntryId: order.QueueEntryId.HasValue ? $"q-{order.QueueEntryId.Value:D3}" : null,
                TicketNo: ticketNo,
                QueueNumber: queueNumber,
                QueueStatus: queueStatus,
                ServicePointId: sp?.Id ?? spId,
                ServicePointName: sp?.Name,
                RoomId: room?.Id ?? sp?.RoomId,
                RoomCode: room?.RoomCode,
                RoomName: room?.Name,
                Priority: string.IsNullOrWhiteSpace(order.Priority) ? "NORMAL" : order.Priority.Trim().ToUpperInvariant(),
                Status: status,
                RequiredForConclusion: order.RequiredForConclusion ?? true,
                Instruction: order.Instruction,
                OrderedAt: order.OrderedAt ?? nowLocal,
                ConfirmedAt: order.ConfirmedAt,
                IsResultFinalized: resultState.IsResultFinalized,
                ResultId: result?.Id,
                ResultStatus: resultState.ResultStatus,
                ResultFinalizedAt: resultState.ResultFinalizedAt,
                ResultVersionNo: latestVersion?.VersionNo ?? (resultState.IsResultFinalized ? 1 : null),
                ResultText: latestVersion?.ResultText,
                Conclusion: latestVersion?.Conclusion,
                ReportFileUrl: effectiveOrderReportFileUrl,
                PerformedByStaffName: enteredStaff?.FullName ?? confirmedStaff?.FullName,
                VerifiedByStaffName: verifiedStaff?.FullName ?? finalizedStaff?.FullName,
                IsAdditionalOrder: isAdditionalOrder,
                OrderSequenceNo: orderSequenceNo,
                FollowUpToOrderId: auditMeta?.FollowUpToOrderId,
                FollowUpToOrderCode: auditMeta?.FollowUpToOrderCode,
                AdditionalOrderReason: auditMeta?.AdditionalOrderReason,
                SelectionStatus: string.IsNullOrWhiteSpace(order.SelectionStatus)
                    ? DiagnosticSelectionStatuses.Accepted
                    : order.SelectionStatus.Trim().ToUpperInvariant(),
                VisitChargeId: chargeLookupByOrderId.TryGetValue(order.Id, out var cInfo) ? cInfo.ChargeId : null,
                ChargeStatus: chargeLookupByOrderId.TryGetValue(order.Id, out var cInfo2) ? cInfo2.ChargeStatus : null,
                PaymentStatus: chargeLookupByOrderId.TryGetValue(order.Id, out var cInfo3) ? cInfo3.PaymentStatus : null,
                DeferredUntilDate: order.DeferredUntilDate,
                IsExpiredForReview: MedFlow.Application.Services.Policies.CrossDayVisitPolicyReader.IsOrderExpiredForExecution(
                    order,
                    MedFlow.Application.Services.Policies.CrossDayVisitPolicySnapshot.Defaults.DiagnosticOrderValidityDays,
                    nowLocal),
                ValidityExpiresAt: MedFlow.Application.Services.Policies.CrossDayVisitPolicyReader.ComputeOrderValidityExpiresAt(
                    order,
                    MedFlow.Application.Services.Policies.CrossDayVisitPolicySnapshot.Defaults.DiagnosticOrderValidityDays),
                ValidityExtendedUntil: order.ValidityExtendedUntil,
                RevalidatedAt: order.RevalidatedAt,
                RevalidationNote: order.RevalidationNote,
                ResultFiles: orderResultFileDtos));
        }

        return dtos;
    }

    private async Task<Dictionary<long, (long ChargeId, string ChargeStatus, string PaymentStatus)>> TryLoadOrderChargeStatusesAsync(
        long visitId,
        CancellationToken ct)
    {
        var map = new Dictionary<long, (long ChargeId, string ChargeStatus, string PaymentStatus)>();
        try
        {
            var charges = await _db.VisitCharges.AsNoTracking()
                .Where(c => c.VisitId == visitId && c.DiagnosticOrderId != null)
                .ToListAsync(ct);
            if (charges.Count == 0)
                return map;

            var payments = await _db.Payments.AsNoTracking()
                .Where(p => p.VisitId == visitId)
                .OrderByDescending(p => p.Id)
                .ToListAsync(ct);

            var allocations = await MedFlow.Application.Services.Payments.PaymentAllocationLookup
                .TryLoadNoTrackingForVisitAsync(_db, visitId, ct);

            var (effectiveAllocs, _) = MedFlow.Application.Services.Payments.PaymentAllocationLookup
                .BuildEffectiveAllocations(visitId, payments, allocations);

            foreach (var charge in charges)
            {
                if (!charge.DiagnosticOrderId.HasValue)
                    continue;

                var cStatus = string.IsNullOrWhiteSpace(charge.Status)
                    ? VisitChargeStatuses.Active
                    : charge.Status.Trim().ToUpperInvariant();

                var req = charge.PaymentRequirement?.Trim().ToUpperInvariant();
                var lineAllocs = effectiveAllocs.Where(a => a.VisitChargeId == charge.Id).ToList();

                string pStatus;
                if (cStatus == VisitChargeStatuses.PaidNotPerformed)
                {
                    pStatus = VisitChargeStatuses.PaidNotPerformed;
                }
                else if (req == "WAIVED" || charge.UnitPrice == 0m)
                {
                    pStatus = "WAIVED";
                }
                else if (lineAllocs.Any(a => string.Equals(a.Status, PaymentAllocationStatuses.Paid, StringComparison.OrdinalIgnoreCase)))
                {
                    pStatus = "PAID";
                }
                else if (lineAllocs.Any(a => string.Equals(a.Status, PaymentAllocationStatuses.Pending, StringComparison.OrdinalIgnoreCase)))
                {
                    pStatus = "PENDING";
                }
                else if (lineAllocs.Any(a => string.Equals(a.Status, PaymentAllocationStatuses.Reconcile, StringComparison.OrdinalIgnoreCase)) ||
                         cStatus == VisitChargeStatuses.CancelledRefundPending)
                {
                    pStatus = "MISMATCH";
                }
                else
                {
                    pStatus = "UNPAID";
                }

                map[charge.DiagnosticOrderId.Value] = (charge.Id, cStatus, pStatus);
            }
        }
        catch (NotSupportedException)
        {
        }

        return map;
    }

    private async Task<IReadOnlyList<QueueEntry>> HandleUndecidedOptionalOrdersBeforeCompleteAsync(
        Visit visit,
        long hospitalId,
        long actorUserId,
        bool? closeUndecidedOptionalOrders,
        DateTime nowLocal,
        DateTime nowUtc,
        string? ipAddress,
        IReadOnlyList<QueueEntry> allVisitQueueEntries,
        CancellationToken ct)
    {
        List<DiagnosticOrder> orders;
        try
        {
            orders = await _db.DiagnosticOrders
                .Where(o => o.VisitId == visit.Id && o.RequiredForConclusion == false)
                .OrderBy(o => o.Id)
                .ToListAsync(ct);
        }
        catch (NotSupportedException)
        {
            return allVisitQueueEntries;
        }

        if (orders.Count == 0)
            return allVisitQueueEntries;

        var resultsBundle = await LoadDiagnosticResultsBundleAsync(orders, ct);
        var undecidedCandidates = orders
            .Where(o =>
                AppointmentBookingRules.NormalizeStatusKey(o.Status) is not ("CANCELLED" or "IN_PROGRESS" or "COMPLETED" or "DONE" or "FINALIZED" or "VERIFIED") &&
                string.Equals(o.SelectionStatus?.Trim(), DiagnosticSelectionStatuses.Undecided, StringComparison.OrdinalIgnoreCase) &&
                !IsOrderCompletedOrResultFinalized(o, resultsBundle.FinalizedOrderIds, resultsBundle.UnfinalizedResultOrderIds))
            .ToList();

        if (undecidedCandidates.Count == 0)
            return allVisitQueueEntries;

        List<VisitCharge> visitCharges = [];
        List<Payment> visitPayments = [];
        List<PaymentAllocation> visitAllocations = [];

        try
        {
            var preChargeIds = await _db.VisitCharges.AsNoTracking()
                .Where(c => c.VisitId == visit.Id)
                .OrderBy(c => c.Id)
                .Select(c => c.Id)
                .ToListAsync(ct);
            if (preChargeIds.Count > 0)
                await _db.TryLockVisitChargesForUpdateAsync(preChargeIds, ct);

            visitCharges = await _db.VisitCharges
                .Where(c => c.VisitId == visit.Id)
                .OrderBy(c => c.Id)
                .ToListAsync(ct);
        }
        catch (NotSupportedException)
        {
        }

        try
        {
            var prePaymentIds = await _db.Payments.AsNoTracking()
                .Where(p => p.VisitId == visit.Id)
                .OrderBy(p => p.Id)
                .Select(p => p.Id)
                .ToListAsync(ct);
            if (prePaymentIds.Count > 0)
                await _db.TryLockPaymentsForUpdateAsync(prePaymentIds, ct);

            visitPayments = await _db.Payments
                .Where(p => p.VisitId == visit.Id)
                .OrderBy(p => p.Id)
                .ToListAsync(ct);

            var preAllocIds = await _db.PaymentAllocations.AsNoTracking()
                .Where(pa => pa.VisitId == visit.Id)
                .OrderBy(pa => pa.Id)
                .Select(pa => pa.Id)
                .ToListAsync(ct);
            if (preAllocIds.Count > 0)
                await _db.TryLockPaymentAllocationsForUpdateAsync(preAllocIds, ct);

            visitAllocations = await _db.PaymentAllocations
                .Where(pa => pa.VisitId == visit.Id)
                .OrderBy(pa => pa.Id)
                .ToListAsync(ct);
        }
        catch (NotSupportedException)
        {
        }

        var (effectiveAllocations, _) = MedFlow.Application.Services.Payments.PaymentAllocationLookup
            .BuildEffectiveAllocations(visit.Id, visitPayments, visitAllocations);

        var unpaidUndecided = undecidedCandidates
            .Where(o =>
            {
                var ch = visitCharges.FirstOrDefault(c => c.DiagnosticOrderId == o.Id);
                if (ch is null)
                    return true;
                return !effectiveAllocations.Any(a =>
                    a.VisitChargeId == ch.Id &&
                    string.Equals(a.Status, PaymentAllocationStatuses.Paid, StringComparison.OrdinalIgnoreCase));
            })
            .ToList();

        if (unpaidUndecided.Count == 0)
            return allVisitQueueEntries;

        if (closeUndecidedOptionalOrders != true)
        {
            throw new ConflictException(
                "[UNDECIDED_OPTIONAL_ORDERS_OPEN] Lượt khám còn chỉ định cận lâm sàng tùy chọn chưa quyết định. Vui lòng xác nhận đóng các chỉ định tùy chọn chưa sử dụng hoặc hủy từng chỉ định trước khi hoàn tất khám.");
        }

        var closedQueueIds = new HashSet<long>();
        var closedChargeIds = new HashSet<long>();

        foreach (var order in unpaidUndecided)
        {
            order.Status = "CANCELLED";
            order.SelectionStatus = DiagnosticSelectionStatuses.Declined;

            if (order.QueueEntryId.HasValue)
            {
                var qe = await _db.QueueEntries.FirstOrDefaultAsync(q => q.Id == order.QueueEntryId.Value, ct);
                if (qe is not null && NormalizeQueueStatus(qe.Status) != "CANCELLED")
                {
                    var prevVer = qe.StateVersion is > 0 ? qe.StateVersion.Value : 1;
                    qe.Status = "CANCELLED";
                    qe.CompletedAt ??= nowLocal;
                    qe.StateVersion = prevVer + 1;
                    closedQueueIds.Add(qe.Id);
                }
            }

            var charge = visitCharges.FirstOrDefault(c => c.DiagnosticOrderId == order.Id);
            if (charge is not null)
            {
                charge.Status = VisitChargeStatuses.Cancelled;
                charge.CancelledAt = nowLocal;
                closedChargeIds.Add(charge.Id);
            }

            _db.AuditLogs.Add(new AuditLog
            {
                ActorUserId = actorUserId,
                HospitalId = hospitalId,
                Action = "DIAGNOSTIC_ORDER_CLOSED_UNDECIDED_AT_COMPLETION",
                EntityType = "DIAGNOSTIC_ORDER",
                EntityId = !string.IsNullOrWhiteSpace(order.OrderCode)
                    ? order.OrderCode.Trim()
                    : order.Id.ToString(CultureInfo.InvariantCulture),
                Reason = "Đóng chỉ định cận lâm sàng tùy chọn chưa thực hiện khi hoàn tất lượt khám.",
                ChangeData = JsonSerializer.Serialize(new
                {
                    visitId = visit.Id,
                    visitCode = visit.VisitCode,
                    diagnosticOrderId = order.Id,
                    orderCode = order.OrderCode,
                    selectionStatus = order.SelectionStatus,
                    visitChargeId = charge?.Id,
                    chargeStatus = charge?.Status,
                }, AuditJsonOptions),
                IpAddress = QueueEntryRequestParsing.ParseIpAddress(ipAddress),
                OccurredAt = nowUtc,
            });
        }

        if (closedChargeIds.Count > 0)
        {
            var pendingAllocsByPayment = visitAllocations
                .Where(pa => string.Equals(pa.Status, PaymentAllocationStatuses.Pending, StringComparison.OrdinalIgnoreCase))
                .GroupBy(pa => pa.PaymentId)
                .ToDictionary(g => g.Key, g => g.ToList());

            foreach (var p in visitPayments.Where(p =>
                         string.Equals(p.Status?.Trim(), MedFlow.Application.Services.Payments.PaymentStatuses.Pending, StringComparison.OrdinalIgnoreCase)))
            {
                var overlaps = pendingAllocsByPayment.TryGetValue(p.Id, out var pAllocs)
                    ? pAllocs.Any(pa => closedChargeIds.Contains(pa.VisitChargeId))
                    : (p.VisitChargeId.HasValue && closedChargeIds.Contains(p.VisitChargeId.Value));

                if (!overlaps)
                    continue;

                p.Status = MedFlow.Application.Services.Payments.PaymentStatuses.Cancelled;
                if (pendingAllocsByPayment.TryGetValue(p.Id, out var toCancel))
                {
                    foreach (var pa in toCancel)
                        pa.Status = PaymentAllocationStatuses.Cancelled;
                }
            }
        }

        await SaveChangesWithConcurrencyGuardAsync(ct);

        return allVisitQueueEntries
            .Select(q =>
            {
                if (!closedQueueIds.Contains(q.Id))
                    return q;
                q.Status = "CANCELLED";
                q.CompletedAt ??= nowLocal;
                return q;
            })
            .ToList();
    }

    private async Task<Dictionary<long, DiagnosticOrderAuditMetadata>> TryLoadDiagnosticOrderAuditMetadataAsync(
        IReadOnlyList<string> orderIdStrings,
        CancellationToken ct)
    {
        var result = new Dictionary<long, DiagnosticOrderAuditMetadata>();
        if (orderIdStrings.Count == 0)
        {
            return result;
        }

        try
        {
            var logs = await _db.AuditLogs
                .AsNoTracking()
                .Where(a =>
                    a.EntityType == "DIAGNOSTIC_ORDER" &&
                    a.EntityId != null &&
                    orderIdStrings.Contains(a.EntityId) &&
                    (a.Action == "ADDITIONAL_DIAGNOSTIC_ORDER_CREATED" || a.Action == "DIAGNOSTIC_ORDER_CREATED"))
                .OrderByDescending(a => a.OccurredAt)
                .ThenByDescending(a => a.Id)
                .ToListAsync(ct);

            foreach (var log in logs)
            {
                if (!long.TryParse(log.EntityId, NumberStyles.Integer, CultureInfo.InvariantCulture, out var orderId) ||
                    result.ContainsKey(orderId))
                {
                    continue;
                }

                var isAdditional = string.Equals(
                    log.Action,
                    "ADDITIONAL_DIAGNOSTIC_ORDER_CREATED",
                    StringComparison.OrdinalIgnoreCase);
                int? seqNo = null;
                long? followUpId = null;
                string? followUpCode = null;
                string? additionalReason = null;
                long? diagSpId = null;

                if (!string.IsNullOrWhiteSpace(log.ChangeData))
                {
                    try
                    {
                        using var doc = JsonDocument.Parse(log.ChangeData);
                        if (doc.RootElement.ValueKind == JsonValueKind.Object)
                        {
                            var root = doc.RootElement;
                            if (root.TryGetProperty("isAdditionalOrder", out var addProp) &&
                                addProp.ValueKind is JsonValueKind.True or JsonValueKind.False)
                            {
                                isAdditional = isAdditional || addProp.GetBoolean();
                            }

                            seqNo = TryGetInt(root, "orderSequenceNo");
                            if (root.TryGetProperty("followUpToOrderId", out var fIdProp) &&
                                fIdProp.ValueKind == JsonValueKind.Number &&
                                fIdProp.TryGetInt64(out var parsedFollowUpId) &&
                                parsedFollowUpId > 0)
                            {
                                followUpId = parsedFollowUpId;
                            }

                            if (root.TryGetProperty("followUpToOrderCode", out var fCodeProp) &&
                                fCodeProp.ValueKind == JsonValueKind.String)
                            {
                                var rawCode = fCodeProp.GetString();
                                if (!string.IsNullOrWhiteSpace(rawCode))
                                {
                                    followUpCode = rawCode.Trim();
                                }
                            }

                            if (root.TryGetProperty("additionalOrderReason", out var reasonProp) &&
                                reasonProp.ValueKind == JsonValueKind.String)
                            {
                                var rawReason = reasonProp.GetString();
                                if (!string.IsNullOrWhiteSpace(rawReason))
                                {
                                    additionalReason = rawReason.Trim();
                                }
                            }

                            if (root.TryGetProperty("diagnosticServicePointId", out var dspProp) &&
                                dspProp.ValueKind == JsonValueKind.Number &&
                                dspProp.TryGetInt64(out var parsedDspId) &&
                                parsedDspId > 0)
                            {
                                diagSpId = parsedDspId;
                            }
                        }
                    }
                    catch (JsonException)
                    {
                        // Ignore malformed JSON in historical audit logs
                    }
                }

                result[orderId] = new DiagnosticOrderAuditMetadata(
                    IsAdditionalOrder: isAdditional,
                    OrderSequenceNo: seqNo,
                    FollowUpToOrderId: followUpId,
                    FollowUpToOrderCode: followUpCode,
                    AdditionalOrderReason: additionalReason,
                    DiagnosticServicePointId: diagSpId);
            }
        }
        catch (NotSupportedException)
        {
            return result;
        }

        return result;
    }

    private async Task<IReadOnlyList<ConsultationDiagnosticResultItemDto>> BuildDiagnosticResultItemDtosAsync(
        Visit visit,
        string visitCode,
        DateOnly referenceDate,
        Doctor defaultOrderingDoctor,
        long hospitalId,
        IReadOnlyList<QueueEntry> allVisitQueueEntries,
        IReadOnlyList<DiagnosticOrder> visitDiagnosticOrders,
        DiagnosticResultsBundle resultsBundle,
        DateTime nowLocal,
        CancellationToken ct)
    {
        if (visitDiagnosticOrders.Count == 0)
        {
            return [];
        }

        var serviceIds = visitDiagnosticOrders
            .Where(o => o.ServiceId.HasValue)
            .Select(o => o.ServiceId!.Value)
            .Distinct()
            .ToList();

        var servicesById = serviceIds.Count > 0
            ? await _db.Services
                .AsNoTracking()
                .Where(s => serviceIds.Contains(s.Id))
                .ToDictionaryAsync(s => s.Id, ct)
            : new Dictionary<long, Service>();

        var departmentsById = await _db.Departments
            .AsNoTracking()
            .Where(d => d.HospitalId == hospitalId || d.HospitalId == null)
            .ToDictionaryAsync(d => d.Id, ct);

        var specialtiesById = await _db.Specialties
            .AsNoTracking()
            .ToDictionaryAsync(s => s.Id, ct);

        var doctorIds = visitDiagnosticOrders
            .Where(o => o.OrderingDoctorId.HasValue)
            .Select(o => o.OrderingDoctorId!.Value)
            .Distinct()
            .ToList();

        var doctorsById = doctorIds.Count > 0
            ? await _db.Doctors
                .AsNoTracking()
                .Include(d => d.Staff)
                .Where(d => doctorIds.Contains(d.Id))
                .ToDictionaryAsync(d => d.Id, ct)
            : new Dictionary<long, Doctor>();

        var queueEntriesById = allVisitQueueEntries
            .GroupBy(q => q.Id)
            .ToDictionary(g => g.Key, g => g.First());

        var servicePointIds = allVisitQueueEntries
            .SelectMany(q => new[] { q.CurrentServicePointId, q.ServicePointId })
            .Where(id => id.HasValue)
            .Select(id => id!.Value)
            .Distinct()
            .ToList();

        Dictionary<long, QueueServicePoint> servicePointsById = [];
        if (servicePointIds.Count > 0)
        {
            try
            {
                servicePointsById = await _db.QueueServicePoints
                    .AsNoTracking()
                    .Where(sp => servicePointIds.Contains(sp.Id))
                    .ToDictionaryAsync(sp => sp.Id, ct);
            }
            catch (NotSupportedException)
            {
                servicePointsById = [];
            }
        }

        var roomIds = servicePointsById.Values
            .Where(sp => sp.RoomId.HasValue)
            .Select(sp => sp.RoomId!.Value)
            .Distinct()
            .ToList();

        var roomsById = roomIds.Count > 0
            ? await _db.HospitalRooms
                .AsNoTracking()
                .Where(r => roomIds.Contains(r.Id))
                .ToDictionaryAsync(r => r.Id, ct)
            : new Dictionary<long, HospitalRoom>();

        var items = new List<ConsultationDiagnosticResultItemDto>(visitDiagnosticOrders.Count);
        foreach (var order in visitDiagnosticOrders)
        {
            var service = order.ServiceId.HasValue && servicesById.TryGetValue(order.ServiceId.Value, out var svc)
                ? svc
                : null;

            var dept = service?.DepartmentId.HasValue == true &&
                       departmentsById.TryGetValue(service.DepartmentId.Value, out var foundDept)
                ? foundDept
                : null;

            var spec = service?.SpecialtyId.HasValue == true &&
                       specialtiesById.TryGetValue(service.SpecialtyId.Value, out var foundSpec)
                ? foundSpec
                : null;

            var orderingDoctor = order.OrderingDoctorId.HasValue &&
                                 doctorsById.TryGetValue(order.OrderingDoctorId.Value, out var doc)
                ? doc
                : defaultOrderingDoctor;

            var docTitle = string.IsNullOrWhiteSpace(orderingDoctor.ProfessionalTitle)
                ? "BS"
                : orderingDoctor.ProfessionalTitle.Trim();
            var docFullName = orderingDoctor.Staff?.FullName ?? orderingDoctor.DoctorCode;
            var formattedDocName = DoctorCatalogService.FormatDisplayName(docFullName, docTitle);

            var queueEntry = order.QueueEntryId.HasValue &&
                             queueEntriesById.TryGetValue(order.QueueEntryId.Value, out var qe)
                ? qe
                : null;

            var spId = queueEntry?.CurrentServicePointId ?? queueEntry?.ServicePointId;
            var sp = spId.HasValue && servicePointsById.TryGetValue(spId.Value, out var foundSp)
                ? foundSp
                : null;
            var room = sp?.RoomId.HasValue == true && roomsById.TryGetValue(sp.RoomId.Value, out var foundRoom)
                ? foundRoom
                : null;

            var unitPrice = service is not null
                ? await ResolveActiveServicePriceAsync(service.Id, nowLocal, ct)
                : 0m;

            var category = service is not null
                ? ResolveDiagnosticCategory(service, specialtiesById)
                : "LABORATORY";

            var orderCode = !string.IsNullOrWhiteSpace(order.OrderCode)
                ? order.OrderCode.Trim()
                : $"DIA-{referenceDate:yyyyMM}-{order.Id:D4}";

            var queueNumber = queueEntry?.QueueNumber;
            var ticketNo = queueNumber is > 0 ? $"C{queueNumber.Value:D3}" : null;
            var queueStatus = queueEntry is not null ? NormalizeQueueStatus(queueEntry.Status) : null;
            var orderStatus = string.IsNullOrWhiteSpace(order.Status)
                ? "ORDERED"
                : order.Status.Trim().ToUpperInvariant();

            resultsBundle.ResultsByOrderId.TryGetValue(order.Id, out var result);
            IReadOnlyList<DiagnosticResultVersion> rawVersions = [];
            if (result is not null &&
                resultsBundle.VersionsByResultId.TryGetValue(result.Id, out var foundVersions))
            {
                rawVersions = foundVersions;
            }

            var latestVersion = rawVersions.Count > 0 ? rawVersions[0] : null;
            var resultState = ResolveDiagnosticOrderResultState(order, queueEntry, result, latestVersion);

            var confirmedStaff = order.ConfirmedByStaffId.HasValue &&
                                 resultsBundle.StaffById.TryGetValue(order.ConfirmedByStaffId.Value, out var cStaff)
                ? cStaff
                : null;
            var finalizedStaff = result?.FinalizedByStaffId.HasValue == true &&
                                 resultsBundle.StaffById.TryGetValue(result.FinalizedByStaffId.Value, out var fStaff)
                ? fStaff
                : null;
            var enteredStaff = latestVersion?.EnteredByStaffId.HasValue == true &&
                               resultsBundle.StaffById.TryGetValue(latestVersion.EnteredByStaffId.Value, out var eStaff)
                ? eStaff
                : null;
            var verifiedStaff = latestVersion?.VerifiedByStaffId.HasValue == true &&
                                resultsBundle.StaffById.TryGetValue(latestVersion.VerifiedByStaffId.Value, out var vStaff)
                ? vStaff
                : null;

            var versionDtos = rawVersions
                .Select(v =>
                {
                    var vEnteredStaff = v.EnteredByStaffId.HasValue &&
                                        resultsBundle.StaffById.TryGetValue(v.EnteredByStaffId.Value, out var ve)
                        ? ve
                        : null;
                    var vVerifiedStaff = v.VerifiedByStaffId.HasValue &&
                                         resultsBundle.StaffById.TryGetValue(v.VerifiedByStaffId.Value, out var vv)
                        ? vv
                        : null;

                    return new ConsultationDiagnosticResultVersionDto(
                        VersionId: v.Id,
                        ResultId: v.DiagnosticResultId ?? result?.Id ?? 0,
                        VersionNo: v.VersionNo ?? 1,
                        ResultText: v.ResultText,
                        Conclusion: v.Conclusion,
                        ReportFileUrl: v.ReportFileUrl,
                        IsFinalized: v.IsFinalized == true || v.VerifiedAt.HasValue,
                        EnteredByStaffId: v.EnteredByStaffId,
                        EnteredByStaffCode: vEnteredStaff?.StaffCode,
                        EnteredByStaffName: vEnteredStaff?.FullName,
                        EnteredAt: v.EnteredAt,
                        VerifiedByStaffId: v.VerifiedByStaffId,
                        VerifiedByStaffCode: vVerifiedStaff?.StaffCode,
                        VerifiedByStaffName: vVerifiedStaff?.FullName,
                        VerifiedAt: v.VerifiedAt,
                        CorrectionReason: v.CorrectionReason);
                })
                .ToList();

            resultsBundle.ResultFilesByOrderId.TryGetValue(order.Id, out var activeReviewFiles);
            var (effectiveReviewReportFileUrl, _) = DiagnosticOrderLifecycleHelper.ResolveEffectiveReportFile(
                latestVersion?.ReportFileUrl,
                activeReviewFiles);
            var reviewResultFileDtos = DiagnosticOrderLifecycleHelper.MapResultFileDtos(activeReviewFiles, orderCode);

            items.Add(new ConsultationDiagnosticResultItemDto(
                OrderId: order.Id,
                OrderCode: orderCode,
                VisitId: visit.Id,
                VisitCode: visitCode,
                OrderingDoctorId: orderingDoctor.Id,
                OrderingDoctorCode: orderingDoctor.DoctorCode,
                OrderingDoctorName: formattedDocName,
                ServiceId: order.ServiceId ?? 0,
                ServiceCode: service?.ServiceCode ?? string.Empty,
                ServiceName: service?.Name ?? string.Empty,
                Category: category,
                DepartmentId: dept?.Id ?? service?.DepartmentId,
                DepartmentCode: dept?.DepartmentCode,
                DepartmentName: dept?.Name ?? "Khoa Cận lâm sàng",
                SpecialtyId: spec?.Id ?? service?.SpecialtyId,
                SpecialtyCode: spec?.SpecialtyCode,
                SpecialtyName: spec?.Name ?? "Cận lâm sàng",
                UnitPrice: unitPrice,
                RequiresResultVerification: false,
                Priority: string.IsNullOrWhiteSpace(order.Priority) ? "NORMAL" : order.Priority.Trim().ToUpperInvariant(),
                OrderStatus: orderStatus,
                RequiredForConclusion: order.RequiredForConclusion ?? true,
                Instruction: order.Instruction,
                OrderedAt: order.OrderedAt ?? nowLocal,
                ConfirmedAt: order.ConfirmedAt,
                ConfirmedByStaffId: order.ConfirmedByStaffId,
                ConfirmedByStaffCode: confirmedStaff?.StaffCode,
                ConfirmedByStaffName: confirmedStaff?.FullName,
                QueueEntryId: order.QueueEntryId,
                FormattedQueueEntryId: order.QueueEntryId.HasValue ? $"q-{order.QueueEntryId.Value:D3}" : null,
                TicketNo: ticketNo,
                QueueNumber: queueNumber,
                QueueStatus: queueStatus,
                ServicePointId: sp?.Id ?? spId,
                ServicePointName: sp?.Name,
                RoomId: room?.Id ?? sp?.RoomId,
                RoomCode: room?.RoomCode,
                RoomName: room?.Name,
                RoomLocation: room?.Location,
                CompletedAt: queueEntry?.CompletedAt ?? resultState.ResultFinalizedAt,
                HasResult: resultState.HasResult,
                IsResultReady: resultState.IsResultReady,
                IsResultFinalized: resultState.IsResultFinalized,
                ResultId: result?.Id,
                ResultStatus: resultState.ResultStatus,
                ResultFinalizedAt: resultState.ResultFinalizedAt,
                FinalizedByStaffId: result?.FinalizedByStaffId ?? latestVersion?.VerifiedByStaffId,
                FinalizedByStaffCode: finalizedStaff?.StaffCode ?? verifiedStaff?.StaffCode,
                FinalizedByStaffName: finalizedStaff?.FullName ?? verifiedStaff?.FullName,
                LatestVersionNo: latestVersion?.VersionNo ?? (resultState.IsResultFinalized ? 1 : null),
                ResultText: latestVersion?.ResultText,
                Conclusion: latestVersion?.Conclusion,
                ReportFileUrl: effectiveReviewReportFileUrl,
                EnteredByStaffId: latestVersion?.EnteredByStaffId,
                EnteredByStaffCode: enteredStaff?.StaffCode,
                EnteredByStaffName: enteredStaff?.FullName,
                EnteredAt: latestVersion?.EnteredAt,
                VerifiedByStaffId: latestVersion?.VerifiedByStaffId ?? result?.FinalizedByStaffId,
                VerifiedByStaffCode: verifiedStaff?.StaffCode ?? finalizedStaff?.StaffCode,
                VerifiedByStaffName: verifiedStaff?.FullName ?? finalizedStaff?.FullName,
                VerifiedAt: latestVersion?.VerifiedAt ?? result?.FinalizedAt,
                CorrectionReason: latestVersion?.CorrectionReason,
                Versions: versionDtos,
                ResultFiles: reviewResultFileDtos));
        }

        return items;
    }

    private async Task<DiagnosticResultsBundle> LoadDiagnosticResultsBundleAsync(
        IReadOnlyList<DiagnosticOrder> orders,
        CancellationToken ct)
    {
        if (orders.Count == 0)
        {
            return new DiagnosticResultsBundle(
                ResultsByOrderId: new Dictionary<long, DiagnosticResult>(),
                VersionsByResultId: new Dictionary<long, IReadOnlyList<DiagnosticResultVersion>>(),
                StaffById: new Dictionary<long, Staff>(),
                FinalizedOrderIds: new HashSet<long>(),
                UnfinalizedResultOrderIds: new HashSet<long>(),
                ResultFilesByOrderId: new Dictionary<long, IReadOnlyList<DiagnosticResultFile>>());
        }

        var orderIds = orders.Select(o => o.Id).Distinct().ToList();
        List<DiagnosticResult> rawResults;
        try
        {
            rawResults = await _db.DiagnosticResults
                .AsNoTracking()
                .Where(r => r.DiagnosticOrderId.HasValue && orderIds.Contains(r.DiagnosticOrderId.Value))
                .ToListAsync(ct);
        }
        catch (NotSupportedException)
        {
            rawResults = [];
        }

        var resultsByOrderId = rawResults
            .Where(r => r.DiagnosticOrderId.HasValue)
            .GroupBy(r => r.DiagnosticOrderId!.Value)
            .ToDictionary(
                g => g.Key,
                g => g
                    .OrderByDescending(r =>
                        r.FinalizedAt.HasValue ||
                        AppointmentBookingRules.NormalizeStatusKey(r.Status) is "FINALIZED" or "VERIFIED"
                            ? 1
                            : 0)
                    .ThenByDescending(r => r.FinalizedAt ?? DateTime.MinValue)
                    .ThenByDescending(r => r.Id)
                    .First());

        var resultIds = resultsByOrderId.Values.Select(r => r.Id).Distinct().ToList();
        List<DiagnosticResultVersion> rawVersions = [];
        if (resultIds.Count > 0)
        {
            try
            {
                rawVersions = await _db.DiagnosticResultVersions
                    .AsNoTracking()
                    .Where(v => v.DiagnosticResultId.HasValue && resultIds.Contains(v.DiagnosticResultId.Value))
                    .ToListAsync(ct);
            }
            catch (NotSupportedException)
            {
                rawVersions = [];
            }
        }

        var versionsByResultId = rawVersions
            .Where(v => v.DiagnosticResultId.HasValue)
            .GroupBy(v => v.DiagnosticResultId!.Value)
            .ToDictionary(
                g => g.Key,
                g => (IReadOnlyList<DiagnosticResultVersion>)g
                    .OrderByDescending(v => v.VersionNo ?? 0)
                    .ThenByDescending(v => v.IsFinalized == true ? 1 : 0)
                    .ThenByDescending(v => v.VerifiedAt ?? v.EnteredAt ?? DateTime.MinValue)
                    .ThenByDescending(v => v.Id)
                    .ToList());

        var staffIds = orders
            .Where(o => o.ConfirmedByStaffId.HasValue)
            .Select(o => o.ConfirmedByStaffId!.Value)
            .Concat(resultsByOrderId.Values
                .Where(r => r.FinalizedByStaffId.HasValue)
                .Select(r => r.FinalizedByStaffId!.Value))
            .Concat(rawVersions
                .Where(v => v.EnteredByStaffId.HasValue)
                .Select(v => v.EnteredByStaffId!.Value))
            .Concat(rawVersions
                .Where(v => v.VerifiedByStaffId.HasValue)
                .Select(v => v.VerifiedByStaffId!.Value))
            .Distinct()
            .ToList();

        Dictionary<long, Staff> staffById = [];
        if (staffIds.Count > 0)
        {
            try
            {
                staffById = await _db.Staff
                    .AsNoTracking()
                    .Where(s => staffIds.Contains(s.Id))
                    .ToDictionaryAsync(s => s.Id, ct);
            }
            catch (NotSupportedException)
            {
                staffById = [];
            }
        }

        var finalizedOrderIds = new HashSet<long>();
        var unfinalizedResultOrderIds = new HashSet<long>();
        foreach (var (orderId, result) in resultsByOrderId)
        {
            versionsByResultId.TryGetValue(result.Id, out var versions);
            var latestVersion = versions is { Count: > 0 } ? versions[0] : null;
            var rawStatus = AppointmentBookingRules.NormalizeStatusKey(result.Status);
            var isFinalized = result.FinalizedAt.HasValue ||
                rawStatus is "FINALIZED" or "VERIFIED" ||
                latestVersion?.IsFinalized == true ||
                latestVersion?.VerifiedAt.HasValue == true;

            if (isFinalized)
            {
                finalizedOrderIds.Add(orderId);
            }
            else
            {
                unfinalizedResultOrderIds.Add(orderId);
            }
        }

        var resultFilesByOrderId = await DiagnosticOrderLifecycleHelper.LoadActiveResultFilesByOrderIdAsync(
            _db,
            orderIds,
            ct);

        return new DiagnosticResultsBundle(
            ResultsByOrderId: resultsByOrderId,
            VersionsByResultId: versionsByResultId,
            StaffById: staffById,
            FinalizedOrderIds: finalizedOrderIds,
            UnfinalizedResultOrderIds: unfinalizedResultOrderIds,
            ResultFilesByOrderId: resultFilesByOrderId);
    }

    private static DiagnosticOrderResultState ResolveDiagnosticOrderResultState(
        DiagnosticOrder order,
        QueueEntry? queueEntry,
        DiagnosticResult? result,
        DiagnosticResultVersion? latestVersion)
    {
        var orderStatus = string.IsNullOrWhiteSpace(order.Status)
            ? "ORDERED"
            : order.Status.Trim().ToUpperInvariant();
        var queueStatus = queueEntry is not null ? NormalizeQueueStatus(queueEntry.Status) : null;

        if (result is not null)
        {
            var rawResultStatus = AppointmentBookingRules.NormalizeStatusKey(result.Status);
            var isResultFinalized = result.FinalizedAt.HasValue ||
                rawResultStatus is "FINALIZED" or "VERIFIED" ||
                latestVersion?.IsFinalized == true ||
                latestVersion?.VerifiedAt.HasValue == true;
            var isResultReady = isResultFinalized && orderStatus != "CANCELLED";
            var resultStatus = orderStatus == "CANCELLED"
                ? "CANCELLED"
                : isResultFinalized
                    ? (rawResultStatus == "VERIFIED" ? "VERIFIED" : "FINALIZED")
                    : (string.IsNullOrEmpty(rawResultStatus) ? "DRAFT" : rawResultStatus);
            var finalizedAt = result.FinalizedAt
                ?? latestVersion?.VerifiedAt
                ?? (isResultFinalized ? (queueEntry?.CompletedAt ?? latestVersion?.EnteredAt) : null);

            return new DiagnosticOrderResultState(
                HasResult: true,
                IsResultReady: isResultReady,
                IsResultFinalized: isResultFinalized,
                ResultStatus: resultStatus,
                ResultFinalizedAt: finalizedAt);
        }
        else
        {
            if (orderStatus == "CANCELLED")
            {
                return new DiagnosticOrderResultState(
                    HasResult: false,
                    IsResultReady: false,
                    IsResultFinalized: false,
                    ResultStatus: "CANCELLED",
                    ResultFinalizedAt: null);
            }

            if (orderStatus is "FINALIZED" or "VERIFIED")
            {
                return new DiagnosticOrderResultState(
                    HasResult: true,
                    IsResultReady: true,
                    IsResultFinalized: true,
                    ResultStatus: orderStatus,
                    ResultFinalizedAt: queueEntry?.CompletedAt);
            }

            var isExecutionCompleted = orderStatus is "COMPLETED" or "DONE" ||
                queueEntry?.CompletedAt.HasValue == true ||
                queueStatus == "COMPLETED";

            return new DiagnosticOrderResultState(
                HasResult: false,
                IsResultReady: false,
                IsResultFinalized: false,
                ResultStatus: isExecutionCompleted ? "PERFORMED_AWAITING_RESULT" : "PENDING",
                ResultFinalizedAt: null);
        }
    }

    private static IReadOnlyList<ConsultationDiagnosticResultItemDto> ApplyDiagnosticResultFilters(
        IReadOnlyList<ConsultationDiagnosticResultItemDto> items,
        ValidatedGetDiagnosticResultsFilter filter)
    {
        IEnumerable<ConsultationDiagnosticResultItemDto> query = items;

        if (filter.Category is not null)
        {
            query = query.Where(i => string.Equals(i.Category, filter.Category, StringComparison.OrdinalIgnoreCase));
        }

        if (filter.Status is not null)
        {
            query = filter.Status switch
            {
                "READY" => query.Where(i => i.IsResultReady),
                "PENDING" => query.Where(i =>
                    !i.IsResultReady &&
                    !string.Equals(i.OrderStatus, "CANCELLED", StringComparison.OrdinalIgnoreCase)),
                "FINALIZED" or "VERIFIED" or "COMPLETED" => query.Where(i =>
                    i.IsResultFinalized ||
                    string.Equals(i.OrderStatus, filter.Status, StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(i.ResultStatus, filter.Status, StringComparison.OrdinalIgnoreCase)),
                _ => query.Where(i =>
                    string.Equals(i.OrderStatus, filter.Status, StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(i.ResultStatus, filter.Status, StringComparison.OrdinalIgnoreCase)),
            };
        }

        if (filter.ReadyOnly)
        {
            query = query.Where(i => i.IsResultReady);
        }

        if (filter.OrderId.HasValue)
        {
            query = query.Where(i => i.OrderId == filter.OrderId.Value);
        }

        if (filter.OrderCode is not null)
        {
            query = query.Where(i => string.Equals(i.OrderCode, filter.OrderCode, StringComparison.OrdinalIgnoreCase));
        }

        return query.ToList();
    }

    private static string ResolveDiagnosticCategory(
        Service service,
        IReadOnlyDictionary<long, Specialty> specialtiesById)
    {
        var specCode = service.SpecialtyId.HasValue &&
                       specialtiesById.TryGetValue(service.SpecialtyId.Value, out var spec)
            ? spec.SpecialtyCode
            : null;

        var code = service.ServiceCode ?? string.Empty;
        var name = service.Name ?? string.Empty;

        if (string.Equals(specCode, "IMG", StringComparison.OrdinalIgnoreCase) ||
            code.Contains("XRAY", StringComparison.OrdinalIgnoreCase) ||
            code.Contains("XQ", StringComparison.OrdinalIgnoreCase) ||
            code.Contains("US", StringComparison.OrdinalIgnoreCase) ||
            code.Contains("SA", StringComparison.OrdinalIgnoreCase) ||
            code.Contains("CT", StringComparison.OrdinalIgnoreCase) ||
            code.Contains("MRI", StringComparison.OrdinalIgnoreCase) ||
            name.Contains("X-quang", StringComparison.OrdinalIgnoreCase) ||
            name.Contains("Siêu âm", StringComparison.OrdinalIgnoreCase) ||
            name.Contains("Chụp", StringComparison.OrdinalIgnoreCase))
        {
            return "IMAGING";
        }

        if (string.Equals(specCode, "CARD", StringComparison.OrdinalIgnoreCase) ||
            code.Contains("ECG", StringComparison.OrdinalIgnoreCase) ||
            code.Contains("EEG", StringComparison.OrdinalIgnoreCase) ||
            code.Contains("TDCN", StringComparison.OrdinalIgnoreCase) ||
            code.Contains("ENDO", StringComparison.OrdinalIgnoreCase) ||
            name.Contains("Điện tâm", StringComparison.OrdinalIgnoreCase) ||
            name.Contains("Nội soi", StringComparison.OrdinalIgnoreCase) ||
            name.Contains("Thăm dò", StringComparison.OrdinalIgnoreCase))
        {
            return "FUNCTIONAL";
        }

        return "LABORATORY";
    }

    private static int CountOpenDiagnosticEntries(IReadOnlyList<QueueEntry> allVisitQueueEntries)
        => allVisitQueueEntries.Count(q =>
            string.Equals(q.QueueType, "DIAGNOSTIC", StringComparison.OrdinalIgnoreCase) &&
            !q.CompletedAt.HasValue &&
            AppointmentBookingRules.NormalizeStatusKey(q.Status) is not ("COMPLETED" or "CANCELLED" or "DEFERRED") &&
            NormalizeQueueStatus(q.Status) is not ("COMPLETED" or "CANCELLED" or "DEFERRED"));

    private async Task<int> CountOpenMandatoryOrUnlinkedDiagnosticEntriesAsync(
        long visitId,
        IReadOnlyList<QueueEntry> allVisitQueueEntries,
        CancellationToken ct)
    {
        var openEntries = allVisitQueueEntries
            .Where(q =>
                string.Equals(q.QueueType, "DIAGNOSTIC", StringComparison.OrdinalIgnoreCase) &&
                !q.CompletedAt.HasValue &&
                AppointmentBookingRules.NormalizeStatusKey(q.Status) is not ("COMPLETED" or "CANCELLED" or "DEFERRED") &&
                NormalizeQueueStatus(q.Status) is not ("COMPLETED" or "CANCELLED" or "DEFERRED"))
            .ToList();

        if (openEntries.Count == 0)
            return 0;

        try
        {
            var optionalQueueEntryIds = await _db.DiagnosticOrders
                .AsNoTracking()
                .Where(o => o.VisitId == visitId && o.RequiredForConclusion == false && o.QueueEntryId.HasValue)
                .Select(o => o.QueueEntryId!.Value)
                .ToListAsync(ct);

            if (optionalQueueEntryIds.Count == 0)
                return openEntries.Count;

            var optionalSet = optionalQueueEntryIds.ToHashSet();
            return openEntries.Count(q => !optionalSet.Contains(q.Id));
        }
        catch (NotSupportedException)
        {
            return openEntries.Count;
        }
    }

    private async Task<bool> HasPendingMandatoryDiagnosticOrdersAsync(
        long visitId,
        CancellationToken ct)
    {
        try
        {
            var mandatoryOrders = await _db.DiagnosticOrders
                .AsNoTracking()
                .Where(o => o.VisitId == visitId && o.RequiredForConclusion == true)
                .ToListAsync(ct);

            if (mandatoryOrders.Count == 0)
            {
                return false;
            }

            var resultsBundle = await LoadDiagnosticResultsBundleAsync(mandatoryOrders, ct);
            return mandatoryOrders.Any(o =>
                string.Equals(o.SelectionStatus?.Trim(), DiagnosticSelectionStatuses.ReviewRequired, StringComparison.OrdinalIgnoreCase) ||
                (AppointmentBookingRules.NormalizeStatusKey(o.Status) != "CANCELLED" &&
                 !IsOrderCompletedOrResultFinalized(
                     o,
                     resultsBundle.FinalizedOrderIds,
                     resultsBundle.UnfinalizedResultOrderIds)));
        }
        catch (NotSupportedException)
        {
            return false;
        }
    }

    private async Task<bool> HasAnyOpenDiagnosticOrdersAsync(
        long visitId,
        CancellationToken ct)
    {
        try
        {
            var orders = await _db.DiagnosticOrders
                .AsNoTracking()
                .Where(o => o.VisitId == visitId)
                .ToListAsync(ct);

            if (orders.Count == 0)
            {
                return false;
            }

            var resultsBundle = await LoadDiagnosticResultsBundleAsync(orders, ct);
            return orders.Any(o =>
                AppointmentBookingRules.NormalizeStatusKey(o.Status) != "CANCELLED" &&
                !IsOrderCompletedOrResultFinalized(
                    o,
                    resultsBundle.FinalizedOrderIds,
                    resultsBundle.UnfinalizedResultOrderIds));
        }
        catch (NotSupportedException)
        {
            return false;
        }
    }

    private static string ResolveWorkspaceState(
        Visit visit,
        QueueEntry? activeEntry,
        int openDiagnosticCount)
    {
        var visitStatus = AppointmentBookingRules.NormalizeStatusKey(visit.Status);
        var queueStatus = NormalizeQueueStatus(activeEntry?.Status);

        if (visitStatus is "COMPLETED" or "DONE")
        {
            return "COMPLETED";
        }

        if (visitStatus is "AWAITING_DIAGNOSTIC" or "AWAITING_RESULTS")
        {
            return "AWAITING_RESULTS";
        }

        if (visitStatus == "RETURN_CONSULTATION" && queueStatus is not ("IN_PROGRESS" or "CALLED"))
        {
            return "RETURN_CONSULTATION";
        }

        if (queueStatus == "COMPLETED")
        {
            return "COMPLETED";
        }

        if (queueStatus == "IN_PROGRESS" || visitStatus is "IN_PROGRESS" or "IN_CONSULTATION" or "SERVING")
        {
            return "IN_PROGRESS";
        }

        if (openDiagnosticCount > 0)
        {
            return "AWAITING_RESULTS";
        }

        if (queueStatus == "CALLED" || visitStatus == "CALLED")
        {
            return "CALLED";
        }

        var resolvedQueueType = ClinicalQueueRules.ResolveQueueType(activeEntry?.QueueType, visit.Status);
        if (resolvedQueueType == ClinicalQueueRules.QueueTypeReturnConsultation)
        {
            return "RETURN_CONSULTATION";
        }

        return "WAITING";
    }

    private static string? ResolveReadOnlyReason(
        bool canEditClinical,
        string workspaceState,
        bool isRecordFinalized,
        bool hasMedicalRecordWrite)
    {
        if (canEditClinical)
        {
            return null;
        }

        if (isRecordFinalized)
        {
            return "Hồ sơ bệnh án đã được khóa hoàn tất.";
        }

        if (workspaceState == "COMPLETED")
        {
            return "Lượt khám đã hoàn tất.";
        }

        if (!hasMedicalRecordWrite)
        {
            return "Bác sĩ không có quyền ghi hồ sơ bệnh án.";
        }

        if (workspaceState == "AWAITING_RESULTS")
        {
            return "Bệnh nhân đang chờ kết quả cận lâm sàng. Vui lòng gọi bệnh nhân vào khám lại sau khi có kết quả.";
        }

        return "Bệnh nhân đang ở trạng thái chờ/đã gọi. Vui lòng bấm Bắt đầu khám để ghi nhận lâm sàng.";
    }

    private static IReadOnlyList<ConsultationWorkspaceActionDto> BuildAllowedActions(
        string workspaceState,
        bool canEditClinical,
        bool isRecordFinalized,
        bool hasMedicalRecordWrite,
        bool hasDiagnosticOrder,
        bool hasPrescriptionIssue,
        ConsultationDiagnosticSummaryDto diagnosticSummary,
        bool hasDiagnosticOrders = false,
        bool hasReadyDiagnosticResults = false,
        bool hasRecordedClinicalProgress = false,
        bool hasRecordedVitalSigns = true)
    {
        var canOpenConsultation = workspaceState == "CALLED" &&
            hasMedicalRecordWrite &&
            diagnosticSummary.AllMandatoryResultsReady;

        string? openDisabledReason = null;
        if (!canOpenConsultation)
        {
            if (workspaceState == "IN_PROGRESS")
            {
                openDisabledReason = "Phiên khám lâm sàng đang diễn ra.";
            }
            else if (workspaceState == "COMPLETED")
            {
                openDisabledReason = "Lượt khám đã hoàn tất.";
            }
            else if (!hasMedicalRecordWrite)
            {
                openDisabledReason = "Bác sĩ không có quyền mở hồ sơ bệnh án.";
            }
            else if (!diagnosticSummary.AllMandatoryResultsReady)
            {
                openDisabledReason = "Chưa có đủ kết quả cận lâm sàng bắt buộc để mở phiên khám lại.";
            }
            else
            {
                openDisabledReason = "Vui lòng gọi bệnh nhân vào phòng trước khi bắt đầu khám.";
            }
        }

        var clinicalDisabledReason = canEditClinical
            ? null
            : ResolveReadOnlyReason(canEditClinical, workspaceState, isRecordFinalized, hasMedicalRecordWrite);

        var (canCreateDiagnosticOrder, diagnosticOrderDisabledReason) = ResolveDiagnosticOrderAvailability(
            workspaceState,
            isRecordFinalized,
            hasDiagnosticOrder,
            hasRecordedVitalSigns,
            clinicalDisabledReason);

        var canCreateAdditionalDiagnosticOrder = canCreateDiagnosticOrder &&
            (hasDiagnosticOrders || hasRecordedClinicalProgress);
        var additionalDiagnosticOrderDisabledReason = canCreateAdditionalDiagnosticOrder
            ? null
            : diagnosticOrderDisabledReason ??
              "Chưa thể chỉ định bổ sung cận lâm sàng khi lượt khám chưa có chỉ định trước đó hoặc chưa ghi nhận diễn biến khám lâm sàng.";

        var canReviewDiagnosticResults = canEditClinical && hasReadyDiagnosticResults;
        var reviewDiagnosticResultsDisabledReason = canReviewDiagnosticResults
            ? null
            : clinicalDisabledReason
                ?? (!hasDiagnosticOrders
                    ? "Lượt khám hiện chưa có phiếu chỉ định cận lâm sàng nào."
                    : "Chưa có kết quả cận lâm sàng nào sẵn sàng để bác sĩ xem xét.");
        var canRecordDiagnosis = canEditClinical;
        var diagnosisDisabledReason = canRecordDiagnosis ? null : clinicalDisabledReason;

        var canCreatePrescription = canEditClinical && hasPrescriptionIssue;
        var prescriptionDisabledReason = canCreatePrescription
            ? null
            : !hasPrescriptionIssue
                ? "Bác sĩ không có quyền kê đơn thuốc."
                : clinicalDisabledReason;

        var canCompleteVisit = canEditClinical &&
            diagnosticSummary.AllMandatoryResultsReady &&
            diagnosticSummary.AllOrdersResolvedForCompletion &&
            !diagnosticSummary.RequiresDiagnosisReconfirmation;
        var completeVisitDisabledReason = canCompleteVisit
            ? null
            : !diagnosticSummary.AllMandatoryResultsReady
                ? "Chưa thể hoàn tất lượt khám khi kết quả cận lâm sàng bắt buộc chưa hoàn tất."
                : !diagnosticSummary.AllOrdersResolvedForCompletion
                    ? "Chưa thể hoàn tất lượt khám khi còn chỉ định cận lâm sàng tùy chọn chưa có kết quả hoàn tất hoặc chưa được hủy."
                    : diagnosticSummary.RequiresDiagnosisReconfirmation
                        ? "Chưa thể hoàn tất lượt khám khi chưa xác nhận lại chẩn đoán cuối cùng sau chỉ định cận lâm sàng bắt buộc mới."
                        : clinicalDisabledReason;

        return
        [
            new ConsultationWorkspaceActionDto(
                Id: "open-consultation",
                Label: "Bắt đầu khám lâm sàng",
                UcCode: "UC31",
                Enabled: canOpenConsultation,
                DisabledReason: openDisabledReason),
            new ConsultationWorkspaceActionDto(
                Id: "view-medical-history",
                Label: "Xem tiền sử & lịch sử khám",
                UcCode: "UC32",
                Enabled: true,
                DisabledReason: null),
            new ConsultationWorkspaceActionDto(
                Id: "record-clinical-examination",
                Label: "Ghi nhận sinh hiệu & khám lâm sàng",
                UcCode: "UC33",
                Enabled: canEditClinical,
                DisabledReason: clinicalDisabledReason),
            new ConsultationWorkspaceActionDto(
                Id: "create-diagnostic-order",
                Label: "Chỉ định cận lâm sàng",
                UcCode: "UC34",
                Enabled: canCreateDiagnosticOrder,
                DisabledReason: diagnosticOrderDisabledReason),
            new ConsultationWorkspaceActionDto(
                Id: "create-additional-diagnostic-order",
                Label: "Chỉ định bổ sung cận lâm sàng",
                UcCode: "UC34",
                Enabled: canCreateAdditionalDiagnosticOrder,
                DisabledReason: additionalDiagnosticOrderDisabledReason),
            new ConsultationWorkspaceActionDto(
                Id: "review-diagnostic-results",
                Label: "Xem & đánh giá kết quả cận lâm sàng",
                UcCode: "UC35",
                Enabled: canReviewDiagnosticResults,
                DisabledReason: reviewDiagnosticResultsDisabledReason),
            new ConsultationWorkspaceActionDto(
                Id: "record-diagnosis",
                Label: "Ghi nhận chẩn đoán & kết luận",
                UcCode: "UC36",
                Enabled: canRecordDiagnosis,
                DisabledReason: diagnosisDisabledReason),
            new ConsultationWorkspaceActionDto(
                Id: "create-prescription",
                Label: "Kê đơn thuốc ngoại trú",
                UcCode: "UC37",
                Enabled: canCreatePrescription,
                DisabledReason: prescriptionDisabledReason),
            new ConsultationWorkspaceActionDto(
                Id: "complete-visit",
                Label: "Hoàn tất lượt khám",
                UcCode: "UC38",
                Enabled: canCompleteVisit,
                DisabledReason: completeVisitDisabledReason),
        ];
    }

    private static string NormalizeQueueStatus(string? status)
    {
        if (string.IsNullOrWhiteSpace(status))
        {
            return "WAITING";
        }

        var normalized = status.Trim().ToUpperInvariant();
        return normalized switch
        {
            "IN_CONSULTATION" or "SERVING" => "IN_PROGRESS",
            "DONE" => "COMPLETED",
            _ => normalized,
        };
    }

    private static string NormalizeVisitDisplayStatus(string? visitStatus, string? queueStatus)
    {
        var normalizedQueue = NormalizeQueueStatus(queueStatus);
        var normalizedVisit = AppointmentBookingRules.NormalizeStatusKey(visitStatus);

        if (normalizedVisit is "COMPLETED" or "DONE")
        {
            return "COMPLETED";
        }

        if (normalizedVisit is "AWAITING_DIAGNOSTIC" or "AWAITING_RESULTS")
        {
            return "AWAITING_RESULTS";
        }

        if (normalizedVisit == "RETURN_CONSULTATION" && normalizedQueue is not ("IN_PROGRESS" or "CALLED"))
        {
            return "RETURN_CONSULTATION";
        }

        if (normalizedQueue == "COMPLETED")
        {
            return "COMPLETED";
        }

        if (normalizedQueue == "IN_PROGRESS" || normalizedVisit is "IN_PROGRESS" or "IN_CONSULTATION" or "SERVING")
        {
            return "IN_PROGRESS";
        }

        if (normalizedQueue == "CALLED" || normalizedVisit == "CALLED")
        {
            return "CALLED";
        }

        return string.IsNullOrWhiteSpace(normalizedVisit) ? "WAITING" : normalizedVisit;
    }

    private static string FormatVisitStatusLabel(string normalizedStatus)
        => normalizedStatus switch
        {
            "IN_PROGRESS" => "Đang khám lâm sàng",
            "CALLED" => "Đã gọi vào phòng",
            "AWAITING_RESULTS" => "Chờ kết quả cận lâm sàng",
            "RETURN_CONSULTATION" => "Chờ khám lại đọc kết quả",
            "COMPLETED" => "Đã hoàn tất khám",
            "SKIPPED" => "Tạm qua lượt",
            _ => "Đang chờ khám",
        };

    private static string? FormatTime(DateTime? value)
        => value?.ToString("HH:mm", CultureInfo.InvariantCulture);

    private sealed record DoctorAccessContext(
        Hospital Hospital,
        Staff Staff,
        Doctor Doctor,
        IReadOnlySet<string> Permissions);

    private sealed record ResolvedVisitWorkspaceContext(
        Visit Visit,
        Patient Patient,
        Appointment? Appointment,
        HospitalRoom? Room,
        Department? Department,
        Specialty? Specialty,
        Service? Service,
        QueueServicePoint? ServicePoint,
        Doctor AssignedDoctor,
        QueueEntry? ActiveClinicalEntry,
        IReadOnlyList<QueueEntry> AllVisitQueueEntries);

    private sealed record ValidatedClinicalExaminationInput(
        string? PresentingComplaint,
        string? SymptomHistory,
        string? RelevantHistoryAllergies,
        int? BpSystolicMmhg,
        int? BpDiastolicMmhg,
        int? PulseBpm,
        decimal? TemperatureC,
        int? Spo2Percent,
        decimal? HeightCm,
        decimal? WeightKg,
        string? ClinicalFindings,
        string? ClinicalConclusion,
        string? AmendmentReason,
        string? TreatmentPlan = null,
        string? ClinicalProgressionNote = null);

    private sealed record ValidatedCreateDiagnosticOrderInput(
        IReadOnlyList<ValidatedDiagnosticOrderItemInput> Items,
        int? ExpectedStateVersion,
        int? ExpectedRevisionNo,
        bool TransitionToAwaitingResults,
        string? ClinicalNote,
        bool IsAdditionalOrder,
        string? AdditionalOrderReason,
        string? ClinicalProgressionNote,
        long? FollowUpToOrderId,
        string? FollowUpToOrderCode);

    private sealed record ValidatedDiagnosticOrderItemInput(
        long? ServiceId,
        string? ServiceCode,
        string? Instruction,
        string Priority,
        bool RequiredForConclusion,
        long? FollowUpToOrderId,
        string? FollowUpToOrderCode,
        string? AdditionalOrderReason,
        bool? PatientAccepted = null);

    private sealed record ResolvedDiagnosticOrderCreationItem(
        ValidatedDiagnosticOrderItemInput Item,
        Service Service,
        string Category,
        decimal UnitPrice,
        QueueServicePoint? ServicePoint,
        HospitalRoom? Room,
        DiagnosticOrder? FollowUpOrder);

    private sealed record DiagnosticOrderAuditMetadata(
        bool IsAdditionalOrder,
        int? OrderSequenceNo,
        long? FollowUpToOrderId,
        string? FollowUpToOrderCode,
        string? AdditionalOrderReason,
        long? DiagnosticServicePointId = null);
    private sealed record ValidatedDiagnosisInput(
        IReadOnlyList<ValidatedDiagnosisItemInput> Items,
        string? PrimaryClinicalDiagnosis,
        string? ClinicalConclusion,
        string? ClinicalFindings,
        string? DifferentialNotes,
        string? LifestyleInstructions,
        string? WarningSigns,
        string? AmendmentReason,
        string? TreatmentPlan = null);

    private sealed record ValidatedDiagnosisItemInput(
        long? Icd10CodeId,
        string? Code,
        string? Name,
        bool IsPrimary,
        string? ClinicalDiagnosis,
        string Status);

    private sealed record ResolvedDiagnosisItem(
        long? Icd10CodeId,
        string CodeSnapshot,
        string NameSnapshot,
        string CatalogVersion,
        bool IsPrimary,
        string? ClinicalDiagnosis,
        string Status);

    private sealed record ValidatedCompleteVisitInput(
        string? ClinicalConclusion,
        string? DischargeInstructions,
        string? FollowUpInstructions,
        DateOnly? FollowUpDate,
        string? WarningSigns,
        string? CompletionNote,
        bool? ConfirmNoPrescription,
        int? ExpectedStateVersion,
        int? ExpectedRevisionNo,
        bool? CloseUndecidedOptionalOrders = null,
        string? OverdueReturnApprovalNote = null,
        string? ExpectedResultSnapshot = null);

    private sealed record ValidatedGetDiagnosticResultsFilter(
        string? Category,
        string? Status,
        bool ReadyOnly,
        long? OrderId,
        string? OrderCode);

    private sealed record ValidatedReviewDiagnosticResultsInput(
        IReadOnlyList<long> OrderIds,
        IReadOnlyList<string> OrderCodes,
        string? ClinicalInterpretation,
        string? ClinicalConclusion,
        string? AmendmentReason,
        int? ExpectedStateVersion,
        int? ExpectedRevisionNo);

    private sealed record DiagnosticResultsBundle(
        IReadOnlyDictionary<long, DiagnosticResult> ResultsByOrderId,
        IReadOnlyDictionary<long, IReadOnlyList<DiagnosticResultVersion>> VersionsByResultId,
        IReadOnlyDictionary<long, Staff> StaffById,
        IReadOnlySet<long> FinalizedOrderIds,
        IReadOnlySet<long> UnfinalizedResultOrderIds,
        IReadOnlyDictionary<long, IReadOnlyList<DiagnosticResultFile>> ResultFilesByOrderId);

    private sealed record DiagnosticOrderResultState(
        bool HasResult,
        bool IsResultReady,
        bool IsResultFinalized,
        string ResultStatus,
        DateTime? ResultFinalizedAt);
}
