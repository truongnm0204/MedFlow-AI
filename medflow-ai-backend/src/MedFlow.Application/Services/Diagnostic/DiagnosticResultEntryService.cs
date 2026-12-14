using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using MedFlow.Application.Common.Persistence;
using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Diagnostic;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Appointments;
using MedFlow.Application.Services.Doctors;
using MedFlow.Application.Services.Visits;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Enums;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Microsoft.Extensions.Logging;

namespace MedFlow.Application.Services.Diagnostic;

public sealed class DiagnosticResultEntryService : IDiagnosticResultEntryService
{
    public const string DiagnosticResultEnteredAction = "DIAGNOSTIC_RESULT_ENTERED";
    public const string DiagnosticResultFinalizedAction = "DIAGNOSTIC_RESULT_FINALIZED";
    public const string DiagnosticResultVerifiedAction = "DIAGNOSTIC_RESULT_VERIFIED";
    public const string DiagnosticResultAmendedAction = "DIAGNOSTIC_RESULT_AMENDED";
    public const string DiagnosticResultApprovedAction = "DIAGNOSTIC_RESULT_APPROVED";
    public const string DiagnosticResultApprovalsResetAction = "RESULT_APPROVALS_RESET";
    public const string DiagnosticReportFileViewedAction = "DIAGNOSTIC_REPORT_FILE_VIEWED";
    public const string DiagnosticResultEntityType = "DIAGNOSTIC_RESULT";
    public const string DiagnosticOrderEntityType = "DIAGNOSTIC_ORDER";
    public const string DiagnosticResultWritePermissionCode = PermissionCodes.DiagnosticResultWrite;

    private const string DiagnosticStaffRoleCode = RoleNames.DiagnosticStaff;
    private const string DefaultDepartmentName = "Khoa Cận lâm sàng";

    private static readonly string[] AllowedReadPermissions =
    [
        PermissionCodes.DiagnosticResultWrite,
        PermissionCodes.QueueManage,
        PermissionCodes.DiagnosticOrder,
    ];

    private static readonly HashSet<string> ValidCategories = new(StringComparer.OrdinalIgnoreCase)
    {
        "LABORATORY",
        "IMAGING",
        "FUNCTIONAL",
    };

    private static readonly HashSet<string> ValidListStatuses = new(StringComparer.OrdinalIgnoreCase)
    {
        "ORDERED",
        "PENDING",
        "PENDING_CONFIRMATION",
        "CONFIRMED",
        "IN_PROGRESS",
        "COMPLETED",
        "CANCELLED",
    };

    private static readonly HashSet<string> ValidResultStatuses = new(StringComparer.OrdinalIgnoreCase)
    {
        "PENDING",
        "PERFORMED_AWAITING_RESULT",
        "DRAFT",
        "PRELIMINARY",
        "PENDING_VERIFY",
        "FINALIZED",
        "VERIFIED",
        "COMPLETED",
        "CANCELLED",
    };

    private static readonly HashSet<string> ValidWriteResultStatuses = new(StringComparer.OrdinalIgnoreCase)
    {
        "DRAFT",
        "PRELIMINARY",
        "PENDING_VERIFY",
        "FINALIZED",
        "VERIFIED",
        "COMPLETED",
    };

    private static readonly HashSet<string> ValidQueueStatuses = new(StringComparer.OrdinalIgnoreCase)
    {
        "WAITING",
        "RESERVED",
        "READY",
        "CALLED",
        "IN_PROGRESS",
        "COMPLETED",
        "SKIPPED",
        "CANCELLED",
    };

    private static readonly HashSet<string> ValidPriorities = new(StringComparer.OrdinalIgnoreCase)
    {
        "NORMAL",
        "STANDARD",
        "ROUTINE",
        "URGENT",
        "STAT",
    };

    private static readonly JsonSerializerOptions AuditJsonOptions = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
    };

    private readonly IApplicationDbContext _db;
    private readonly TimeProvider _timeProvider;
    private readonly IRealtimeNotificationPublisher _realtimePublisher;
    private readonly IReturnAutoEnrollmentService? _returnAutoEnrollmentService;
    private readonly IDiagnosticResultFileStorage? _fileStorage;
    private readonly ILogger<DiagnosticResultEntryService>? _logger;

    public DiagnosticResultEntryService(
        IApplicationDbContext dbContext,
        TimeProvider? timeProvider = null,
        IRealtimeNotificationPublisher? realtimePublisher = null,
        IReturnAutoEnrollmentService? returnAutoEnrollmentService = null,
        IDiagnosticResultFileStorage? fileStorage = null,
        ILogger<DiagnosticResultEntryService>? logger = null)
    {
        _db = dbContext;
        _timeProvider = timeProvider ?? TimeProvider.System;
        _realtimePublisher = realtimePublisher ?? MedFlow.Application.Services.Realtime.NullRealtimeNotificationPublisher.Instance;
        _returnAutoEnrollmentService = returnAutoEnrollmentService;
        _fileStorage = fileStorage;
        _logger = logger;
    }

    public async Task<DiagnosticResultEntryListResponseDto> GetOrdersForResultEntryAsync(
        long actorUserId,
        GetDiagnosticOrdersForResultEntryRequest? request = null,
        CancellationToken ct = default)
    {
        var effectiveRequest = request ?? new GetDiagnosticOrdersForResultEntryRequest();
        var filter = ValidateListFilter(effectiveRequest);

        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var nowLocal = AppointmentBookingRules.GetVietnamNow(_timeProvider);
        var referenceDate = DateOnly.FromDateTime(nowLocal);

        var staffAccess = await EnsureDiagnosticStaffAccessAsync(
            actorUserId,
            nowUtc,
            requireResultWritePermission: false,
            ct);
        var hospitalId = staffAccess.Hospital.Id;
        var roomScope = await DiagnosticRoomScopeReader.LoadAsync(_db, actorUserId, nowLocal, ct);

        var allOrders = await TryLoadHospitalScopedDiagnosticOrdersAsync(hospitalId, ct);
        var lookupBundle = await LoadOrderLookupBundleAsync(allOrders, hospitalId, nowLocal, ct);

        var hospitalOrders = allOrders
            .Where(o => IsOrderInHospitalScope(o, hospitalId, lookupBundle))
            .OrderByDescending(o => o.OrderedAt ?? DateTime.MinValue)
            .ThenByDescending(o => o.Id)
            .ToList();

        var allHospitalItems = new List<DiagnosticResultEntryItemDto>(hospitalOrders.Count);
        foreach (var order in hospitalOrders)
        {
            var item = BuildResultEntryItemDto(
                order,
                staffAccess,
                lookupBundle,
                referenceDate,
                nowLocal);
            allHospitalItems.Add(item);
        }

        if (!roomScope.IsUnrestricted)
        {
            allHospitalItems = allHospitalItems
                .Where(item => roomScope.Allows(item.ServicePointId))
                .ToList();
        }

        var summary = BuildSummaryStats(allHospitalItems);
        var filteredItems = ApplyListFilters(allHospitalItems, filter);
        var availableServicePoints = BuildServicePointOptions(
            lookupBundle.HospitalDiagnosticServicePoints
                .Where(sp => roomScope.IsUnrestricted || roomScope.ServicePointIds.Contains(sp.Id))
                .ToList(),
            lookupBundle.RoomsById);

        return new DiagnosticResultEntryListResponseDto(
            HospitalId: staffAccess.Hospital.Id,
            HospitalCode: staffAccess.Hospital.HospitalCode,
            HospitalName: staffAccess.Hospital.Name,
            DepartmentId: staffAccess.Staff.DepartmentId,
            DepartmentName: staffAccess.DepartmentName,
            GeneratedAtUtc: nowUtc,
            StaffProfile: staffAccess.Profile,
            Summary: summary,
            AvailableServicePoints: availableServicePoints,
            Items: filteredItems,
            ScopeMessage: roomScope.Message);
    }

    public async Task<DiagnosticResultEntryDetailResponseDto> GetOrderResultByIdOrCodeAsync(
        long actorUserId,
        string orderIdOrCode,
        CancellationToken ct = default)
    {
        var parsedId = ParseOrderIdentifier(orderIdOrCode);

        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var nowLocal = AppointmentBookingRules.GetVietnamNow(_timeProvider);
        var referenceDate = DateOnly.FromDateTime(nowLocal);

        var staffAccess = await EnsureDiagnosticStaffAccessAsync(
            actorUserId,
            nowUtc,
            requireResultWritePermission: false,
            ct);
        var hospitalId = staffAccess.Hospital.Id;
        var roomScope = await DiagnosticRoomScopeReader.LoadAsync(_db, actorUserId, nowLocal, ct);

        var order = await ResolveDiagnosticOrderAsync(parsedId, hospitalId, referenceDate, asTracking: false, ct);
        var visitOrders = order.VisitId.HasValue
            ? await TryLoadVisitDiagnosticOrdersAsync(order.VisitId.Value, ct)
            : [order];
        if (visitOrders.All(o => o.Id != order.Id))
        {
            visitOrders.Add(order);
        }

        var lookupBundle = await LoadOrderLookupBundleAsync(visitOrders, hospitalId, nowLocal, ct);
        EnsureOrderHospitalOwnership(order, hospitalId, lookupBundle);

        var itemDto = BuildResultEntryItemDto(
            order,
            staffAccess,
            lookupBundle,
            referenceDate,
            nowLocal);
        roomScope.EnsureAllows(
            itemDto.ServicePointId,
            "Phiếu chỉ định cận lâm sàng không thuộc phòng CLS được phân công của bạn.");

        var visit = order.VisitId.HasValue && lookupBundle.VisitsById.TryGetValue(order.VisitId.Value, out var foundVisit)
            ? foundVisit
            : null;
        var clinicalContext = await BuildClinicalSummaryAsync(
            visit,
            itemDto.VisitId,
            itemDto.VisitCode,
            itemDto.VisitStatus,
            lookupBundle,
            ct);

        var statusHistory = await BuildResultHistoryAsync(order, itemDto, lookupBundle, ct);
        var availableServicePoints = BuildServicePointOptions(
            lookupBundle.HospitalDiagnosticServicePoints
                .Where(sp => (roomScope.IsUnrestricted || roomScope.ServicePointIds.Contains(sp.Id)) &&
                             (!sp.ServiceId.HasValue || sp.ServiceId.Value == itemDto.ServiceId))
                .ToList(),
            lookupBundle.RoomsById);

        return new DiagnosticResultEntryDetailResponseDto(
            HospitalId: staffAccess.Hospital.Id,
            HospitalCode: staffAccess.Hospital.HospitalCode,
            HospitalName: staffAccess.Hospital.Name,
            GeneratedAtUtc: nowUtc,
            StaffProfile: staffAccess.Profile,
            Order: itemDto,
            ClinicalContext: clinicalContext,
            Versions: itemDto.Versions,
            StatusHistory: statusHistory,
            AvailableServicePoints: availableServicePoints);
    }

    public async Task<DiagnosticResultViewListResponseDto> GetDiagnosticResultViewsAsync(
        long actorUserId,
        GetDiagnosticResultViewsRequest? request = null,
        CancellationToken ct = default)
    {
        var effectiveRequest = request ?? new GetDiagnosticResultViewsRequest();
        var filter = ValidateViewListFilter(effectiveRequest);

        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var nowLocal = AppointmentBookingRules.GetVietnamNow(_timeProvider);
        var referenceDate = DateOnly.FromDateTime(nowLocal);

        var staffAccess = await EnsureDiagnosticStaffAccessAsync(
            actorUserId,
            nowUtc,
            requireResultWritePermission: false,
            ct);
        var hospitalId = staffAccess.Hospital.Id;
        var roomScope = await DiagnosticRoomScopeReader.LoadAsync(_db, actorUserId, nowLocal, ct);

        var allOrders = await TryLoadHospitalScopedDiagnosticOrdersAsync(hospitalId, ct);
        var lookupBundle = await LoadOrderLookupBundleAsync(allOrders, hospitalId, nowLocal, ct);

        var hospitalOrders = allOrders
            .Where(o => IsOrderInHospitalScope(o, hospitalId, lookupBundle))
            .ToList();

        var viewable = new List<DiagnosticResultViewItemDto>(hospitalOrders.Count);
        foreach (var order in hospitalOrders)
        {
            var item = BuildResultEntryItemDto(
                order,
                staffAccess,
                lookupBundle,
                referenceDate,
                nowLocal);
            if (!item.HasResult)
            {
                continue;
            }

            if (!roomScope.IsUnrestricted && !roomScope.Allows(item.ServicePointId))
            {
                continue;
            }

            viewable.Add(ProjectViewItem(item));
        }

        return new DiagnosticResultViewListResponseDto(
            HospitalId: staffAccess.Hospital.Id,
            HospitalCode: staffAccess.Hospital.HospitalCode,
            HospitalName: staffAccess.Hospital.Name,
            DepartmentId: staffAccess.Staff.DepartmentId,
            DepartmentName: staffAccess.DepartmentName,
            GeneratedAtUtc: nowUtc,
            StaffProfile: staffAccess.Profile,
            Summary: BuildViewSummary(viewable),
            Items: ApplyViewFilters(viewable, filter),
            ScopeMessage: roomScope.Message);
    }

    public async Task<DiagnosticResultViewDetailResponseDto> GetDiagnosticResultViewByIdOrCodeAsync(
        long actorUserId,
        string orderIdOrCode,
        CancellationToken ct = default)
    {
        var detail = await GetOrderResultByIdOrCodeAsync(actorUserId, orderIdOrCode, ct);
        if (!detail.Order.HasResult)
        {
            throw new NotFoundException("Phiếu chỉ định chưa có kết quả cận lâm sàng.");
        }

        var versions = detail.Versions
            .OrderBy(v => v.VersionNo)
            .ThenBy(v => v.VersionId)
            .ToList();

        return new DiagnosticResultViewDetailResponseDto(
            HospitalId: detail.HospitalId,
            HospitalCode: detail.HospitalCode,
            HospitalName: detail.HospitalName,
            GeneratedAtUtc: detail.GeneratedAtUtc,
            StaffProfile: detail.StaffProfile,
            Item: ProjectViewItem(detail.Order),
            ClinicalContext: detail.ClinicalContext,
            Versions: versions,
            StatusHistory: detail.StatusHistory);
    }

    public async Task<EnterDiagnosticResultResponseDto> EnterDiagnosticResultAsync(
        long actorUserId,
        string? orderIdOrCode,
        EnterDiagnosticResultRequest? request = null,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        if (request is null)
        {
            throw new ValidationException("Dữ liệu nhập kết quả cận lâm sàng không được để trống.");
        }

        var parsedId = ResolveTargetIdentifier(orderIdOrCode, request.OrderId, request.OrderCode);
        var validated = ValidateEnterResultRequest(request);

        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var nowLocal = AppointmentBookingRules.GetVietnamNow(_timeProvider);
        var referenceDate = DateOnly.FromDateTime(nowLocal);

        var staffAccess = await EnsureDiagnosticStaffAccessAsync(
            actorUserId,
            nowUtc,
            requireResultWritePermission: true,
            ct);
        var hospitalId = staffAccess.Hospital.Id;

        var trackedOrder = await ResolveDiagnosticOrderAsync(
            parsedId,
            hospitalId,
            referenceDate,
            asTracking: true,
            ct);

        var visitOrders = trackedOrder.VisitId.HasValue
            ? await TryLoadVisitDiagnosticOrdersAsync(trackedOrder.VisitId.Value, ct)
            : [trackedOrder];
        if (visitOrders.All(o => o.Id != trackedOrder.Id))
        {
            visitOrders.Add(trackedOrder);
        }

        var lookupBundle = await LoadOrderLookupBundleAsync(visitOrders, hospitalId, nowLocal, ct);
        EnsureOrderHospitalOwnership(trackedOrder, hospitalId, lookupBundle);

        var orderCode = FormatOrderCode(trackedOrder, referenceDate);
        var rawOrderStatus = NormalizeOrderStatus(trackedOrder.Status);

        QueueEntry? trackedQueueEntry = null;
        if (trackedOrder.QueueEntryId.HasValue)
        {
            try
            {
                trackedQueueEntry = await _db.QueueEntries
                    .FirstOrDefaultAsync(q => q.Id == trackedOrder.QueueEntryId.Value, ct);
            }
            catch (NotSupportedException)
            {
                lookupBundle.QueueEntriesById.TryGetValue(trackedOrder.QueueEntryId.Value, out trackedQueueEntry);
            }
        }

        var roomScope = await DiagnosticRoomScopeReader.LoadAsync(_db, actorUserId, nowLocal, ct);
        roomScope.EnsureAllows(
            DiagnosticRoomScope.ResolveEffectiveServicePointId(trackedOrder, trackedQueueEntry),
            "Phiếu chỉ định cận lâm sàng không thuộc phòng CLS được phân công của bạn.");

        var normalizedQueueStatus = trackedQueueEntry is not null
            ? NormalizeQueueStatus(trackedQueueEntry.Status)
            : null;
        var previousStateVersion = trackedQueueEntry?.StateVersion is > 0
            ? trackedQueueEntry.StateVersion.Value
            : 1;

        if (validated.ExpectedStateVersion.HasValue &&
            validated.ExpectedStateVersion.Value != previousStateVersion)
        {
            throw new ConflictException(
                "Dữ liệu phiếu chỉ định hoặc hàng đợi cận lâm sàng đã thay đổi bởi thao tác khác. Vui lòng tải lại dữ liệu.");
        }

        lookupBundle.ResultsByOrderId.TryGetValue(trackedOrder.Id, out var existingResultSnapshot);
        var existingVersions = existingResultSnapshot is not null &&
            lookupBundle.VersionsByResultId.TryGetValue(existingResultSnapshot.Id, out var loadedVersions)
            ? loadedVersions
            : [];
        var latestExistingVersion = existingVersions.Count > 0 ? existingVersions[0] : null;

        var isResultAlreadyFinalized = IsDiagnosticResultRowFinalized(existingResultSnapshot, latestExistingVersion);
        if (isResultAlreadyFinalized)
        {
            throw new ConflictException(
                "Phiếu chỉ định cận lâm sàng đã có kết quả được xác nhận/khóa cuối, không thể nhập mới kết quả.");
        }

        if (rawOrderStatus == "CANCELLED" || normalizedQueueStatus == "CANCELLED")
        {
            throw new ConflictException(
                "Phiếu chỉ định cận lâm sàng đã bị hủy, không thể nhập kết quả.");
        }

        var visit = trackedOrder.VisitId.HasValue &&
                    lookupBundle.VisitsById.TryGetValue(trackedOrder.VisitId.Value, out var foundVisit)
            ? foundVisit
            : null;
        if (visit is null)
        {
            throw new ConflictException("Phiếu chỉ định cận lâm sàng không gắn với lượt khám hợp lệ.");
        }

        var normalizedVisitStatus = AppointmentBookingRules.NormalizeStatusKey(visit.Status);
        if (normalizedVisitStatus is "CANCELLED" or "NO_SHOW")
        {
            throw new ConflictException(
                "Không thể nhập kết quả cận lâm sàng cho lượt khám đã hủy hoặc vắng mặt.");
        }

        if (normalizedVisitStatus is "COMPLETED" or "DONE")
        {
            throw new ConflictException(
                "Lượt khám đã hoàn tất, không thể nhập kết quả cận lâm sàng mới.");
        }

        lookupBundle.MedicalRecordsByVisitId.TryGetValue(visit.Id, out var medicalRecord);
        var medicalRecordStatus = medicalRecord is not null
            ? AppointmentBookingRules.NormalizeStatusKey(medicalRecord.Status)
            : string.Empty;
        if (medicalRecordStatus is "FINALIZED" or "LOCKED" or "CLOSED")
        {
            throw new ConflictException(
                "Hồ sơ bệnh án của lượt khám đã được khóa, không thể nhập kết quả cận lâm sàng.");
        }

        var patient = visit.PatientId.HasValue &&
                      lookupBundle.PatientsById.TryGetValue(visit.PatientId.Value, out var foundPatient)
            ? foundPatient
            : null;
        if (patient is not null &&
            !string.IsNullOrWhiteSpace(patient.Status) &&
            !string.Equals(patient.Status.Trim(), "ACTIVE", StringComparison.OrdinalIgnoreCase))
        {
            throw new ConflictException("Hồ sơ bệnh nhân hiện không ở trạng thái hoạt động.");
        }

        var service = trackedOrder.ServiceId.HasValue &&
                      lookupBundle.ServicesById.TryGetValue(trackedOrder.ServiceId.Value, out var foundService)
            ? foundService
            : null;
        if (service is null)
        {
            throw new NotFoundException("Service", trackedOrder.ServiceId ?? 0);
        }

        if (!string.Equals(service.ServiceType?.Trim(), "DIAGNOSTIC", StringComparison.OrdinalIgnoreCase))
        {
            throw new ConflictException(
                $"Dịch vụ '{service.Name}' ({service.ServiceCode}) không phải là dịch vụ cận lâm sàng.");
        }

        if (service.IsActive == false)
        {
            throw new ConflictException(
                $"Dịch vụ cận lâm sàng '{service.Name}' ({service.ServiceCode}) hiện đang ngừng hoạt động.");
        }

        var serviceDept = service.DepartmentId.HasValue &&
                          lookupBundle.DepartmentsById.TryGetValue(service.DepartmentId.Value, out var foundDept)
            ? foundDept
            : null;
        if (serviceDept is not null && serviceDept.IsActive == false)
        {
            throw new ConflictException(
                $"Khoa thực hiện dịch vụ '{service.Name}' hiện đang ngừng hoạt động.");
        }

        var spId = trackedQueueEntry?.CurrentServicePointId ?? trackedQueueEntry?.ServicePointId;
        var resolvedSp = spId.HasValue && lookupBundle.ServicePointsById.TryGetValue(spId.Value, out var foundSp)
            ? foundSp
            : null;

        var resolvedRoom = resolvedSp?.RoomId.HasValue == true &&
                           lookupBundle.RoomsById.TryGetValue(resolvedSp.RoomId.Value, out var foundRoom)
            ? foundRoom
            : null;

        DiagnosticDepartmentScopeGuard.EnsureStaffInDepartmentScopeOrThrow(
            staffAccess.Staff,
            service.DepartmentId,
            resolvedRoom?.DepartmentId);

        var isExecutionStartedOrCompleted = IsOrderExecutionStartedOrCompleted(
            rawOrderStatus,
            normalizedQueueStatus,
            trackedQueueEntry,
            existingResultSnapshot);

        if (!isExecutionStartedOrCompleted)
        {
            if (resolvedSp is not null && resolvedSp.IsActive == false)
            {
                throw new ConflictException(
                    $"Điểm phục vụ cận lâm sàng '{resolvedSp.Name}' hiện đang ngừng hoạt động.");
            }

            if (resolvedRoom is not null &&
                !string.Equals(resolvedRoom.Status?.Trim(), "ACTIVE", StringComparison.OrdinalIgnoreCase))
            {
                throw new ConflictException(
                    $"Phòng thực hiện cận lâm sàng '{resolvedRoom.RoomCode}' hiện đang bảo trì hoặc ngừng hoạt động.");
            }

            if (rawOrderStatus == "ORDERED")
            {
                throw new ConflictException(
                    "Phiếu chỉ định cận lâm sàng chưa được xác nhận. Vui lòng xác nhận chỉ định và thực hiện kỹ thuật trước khi nhập kết quả.");
            }

            throw new ConflictException(
                "Dịch vụ cận lâm sàng chưa được bắt đầu hoặc hoàn tất thực hiện kỹ thuật. Vui lòng chuyển trạng thái thực hiện sang Đang thực hiện hoặc Hoàn tất trước khi nhập kết quả.");
        }

        // Quy tắc mới: một chữ ký, người nhập tự chốt; không còn thẩm định/duyệt 2 người.
        const bool requiresResultVerification = false;
        var (targetResultStatus, isFinalized, isVerified) = ResolveTargetResultStatus(validated, requiresResultVerification);


        var previousOrderStatus = ResolveEffectiveOrderStatus(
            trackedOrder,
            rawOrderStatus,
            normalizedQueueStatus,
            normalizedVisitStatus,
            isResultAlreadyFinalized,
            existingResultSnapshot is not null);
        var previousQueueStatus = normalizedQueueStatus;

        IDbContextTransaction? tx = null;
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

        DiagnosticResult trackedResult;
        DiagnosticResultVersion newVersion;
        List<DiagnosticResultVersion> postLockExistingVersions;
        int nextVersionNo;
        int finalStateVersion = previousStateVersion;
        string actionCode;
        long? returnConsultationServicePointId = null;

        try
        {
            await DiagnosticOrderLifecycleHelper.AcquireVisitAndDiagnosticLocksAsync(
                _db,
                new[] { visit.Id },
                resolvedSp is not null ? new[] { resolvedSp.Id } : Array.Empty<long>(),
                trackedQueueEntry is not null ? new[] { trackedQueueEntry.Id } : Array.Empty<long>(),
                new[] { trackedOrder.Id },
                includeChargeAndPaymentLocks: false,
                ct,
                // P0 lock-order fix: level 02 patients before level 09 visits. The UC43 finalize enqueues a
                // VISIT_RETURN_READY notification whose patient_id FK takes an implicit KEY SHARE on the
                // patient; without the explicit level-02 lock that KEY SHARE lands after the visit lock and
                // inverts the global order against execution-start (patient -> visit) -> 40P01 deadlock.
                extraPatientIds: visit.PatientId is > 0 ? new[] { visit.PatientId.Value } : null);

            trackedOrder = await _db.DiagnosticOrders.FirstOrDefaultAsync(o => o.Id == trackedOrder.Id, ct)
                ?? throw new NotFoundException("DiagnosticOrder", orderCode);
            var postLockResultService = trackedOrder.ServiceId.HasValue
                ? await _db.Services.AsNoTracking().FirstOrDefaultAsync(s => s.Id == trackedOrder.ServiceId.Value, ct) ?? service
                : service;
            await DiagnosticDepartmentScopeGuard.ReloadLiveStaffAndEnsureDepartmentScopeAsync(
                _db,
                actorUserId,
                staffAccess.Staff,
                postLockResultService.DepartmentId,
                resolvedRoom?.DepartmentId,
                ct);
            visit = await _db.Visits.FirstOrDefaultAsync(v => v.Id == visit.Id, ct)
                ?? throw new ConflictException("Phiếu chỉ định cận lâm sàng không gắn với lượt khám hợp lệ.");
            trackedQueueEntry = trackedOrder.QueueEntryId.HasValue
                ? await _db.QueueEntries.FirstOrDefaultAsync(q => q.Id == trackedOrder.QueueEntryId.Value, ct)
                : null;

            var postLockStateVersion = trackedQueueEntry?.StateVersion is > 0
                ? trackedQueueEntry.StateVersion.Value
                : 1;
            if (validated.ExpectedStateVersion.HasValue &&
                validated.ExpectedStateVersion.Value != postLockStateVersion)
            {
                throw new ConflictException(
                    "Dữ liệu phiếu chỉ định hoặc hàng đợi cận lâm sàng đã thay đổi bởi thao tác khác. Vui lòng tải lại dữ liệu.");
            }
            previousStateVersion = postLockStateVersion;

            var postLockExistingResult = await _db.DiagnosticResults
                .FirstOrDefaultAsync(r => r.DiagnosticOrderId == trackedOrder.Id, ct);
            postLockExistingVersions = postLockExistingResult is not null
                ? await _db.DiagnosticResultVersions
                    .AsNoTracking()
                    .Where(v => v.DiagnosticResultId == postLockExistingResult.Id)
                    .OrderByDescending(v => v.VersionNo)
                    .ThenByDescending(v => v.Id)
                    .ToListAsync(ct)
                : [];
            var postLockLatestVersion = postLockExistingVersions.Count > 0 ? postLockExistingVersions[0] : null;

            if (IsDiagnosticResultRowFinalized(postLockExistingResult, postLockLatestVersion))
            {
                throw new ConflictException(
                    "Phiếu chỉ định cận lâm sàng đã có kết quả được xác nhận/khóa cuối, không thể nhập mới kết quả.");
            }

            if (NormalizeOrderStatus(trackedOrder.Status) == "CANCELLED" ||
                (trackedQueueEntry is not null && NormalizeQueueStatus(trackedQueueEntry.Status) == "CANCELLED"))
            {
                throw new ConflictException(
                    "Phiếu chỉ định cận lâm sàng đã bị hủy, không thể nhập kết quả.");
            }

            var approvalsReset = await ResetResultApprovalsOnEditAsync(
                postLockExistingResult,
                orderCode,
                actorUserId,
                hospitalId,
                nowUtc,
                ipAddress,
                ct);

            if (postLockExistingResult is null)
            {
                trackedResult = new DiagnosticResult
                {
                    DiagnosticOrderId = trackedOrder.Id,
                    Status = targetResultStatus,
                    FinalizedAt = isFinalized ? nowLocal : null,
                    FinalizedByStaffId = isFinalized ? staffAccess.Staff.Id : null,
                };
                _db.DiagnosticResults.Add(trackedResult);
                await SaveChangesWithConcurrencyGuardAsync(ct);
            }
            else
            {
                trackedResult = postLockExistingResult;
                trackedResult.Status = isFinalized ? targetResultStatus : (approvalsReset ? "DRAFT" : targetResultStatus);
                if (isFinalized)
                {
                    trackedResult.FinalizedAt = nowLocal;
                    trackedResult.FinalizedByStaffId = staffAccess.Staff.Id;
                }
            }

            nextVersionNo = (postLockExistingVersions.Count > 0 ? postLockExistingVersions.Max(v => v.VersionNo ?? 0) : 0) + 1;
            var isTwoPersonVerifyStep = isFinalized && requiresResultVerification && postLockLatestVersion is not null;

            await DiagnosticOrderLifecycleHelper.AttachPendingResultFilesToResultAsync(
                _db,
                trackedOrder.Id,
                trackedResult.Id,
                ct);
            var activeFilesMap = await DiagnosticOrderLifecycleHelper.LoadActiveResultFilesByOrderIdAsync(
                _db,
                [trackedOrder.Id],
                ct);
            activeFilesMap.TryGetValue(trackedOrder.Id, out var activeOrderFiles);
            var (resolvedVersionFileUrl, _) = DiagnosticOrderLifecycleHelper.ResolveEffectiveReportFile(
                validated.ReportFileUrl ?? postLockLatestVersion?.ReportFileUrl,
                activeOrderFiles);

            newVersion = new DiagnosticResultVersion
            {
                DiagnosticResultId = trackedResult.Id,
                VersionNo = nextVersionNo,
                ResultText = validated.ResultText,
                Conclusion = validated.Conclusion,
                ReportFileUrl = resolvedVersionFileUrl,
                EnteredByStaffId = isTwoPersonVerifyStep
                    ? (postLockLatestVersion!.EnteredByStaffId ?? staffAccess.Staff.Id)
                    : staffAccess.Staff.Id,
                EnteredAt = isTwoPersonVerifyStep
                    ? (postLockLatestVersion!.EnteredAt ?? nowLocal)
                    : nowLocal,
                IsFinalized = isFinalized,
                VerifiedByStaffId = isFinalized && (isVerified || !requiresResultVerification) ? staffAccess.Staff.Id : null,
                VerifiedAt = isFinalized && (isVerified || !requiresResultVerification) ? nowLocal : null,
                CorrectionReason = validated.CorrectionReason,
            };
            _db.DiagnosticResultVersions.Add(newVersion);

            trackedOrder.OrderCode = orderCode;
            trackedOrder.ConfirmedByStaffId ??= staffAccess.Staff.Id;
            trackedOrder.ConfirmedAt ??= nowLocal;

            if (isFinalized)
            {
                trackedOrder.Status = "COMPLETED";

                if (trackedQueueEntry is not null)
                {
                    trackedQueueEntry.ArrivedAt ??= nowLocal;
                    trackedQueueEntry.ReadyAt ??= nowLocal;
                    trackedQueueEntry.CalledAt ??= nowLocal;
                    trackedQueueEntry.StartedAt ??= nowLocal;
                    trackedQueueEntry.CompletedAt ??= nowLocal;
                    trackedQueueEntry.Status = "COMPLETED";
                    trackedQueueEntry.PresenceStatus = string.IsNullOrWhiteSpace(trackedQueueEntry.PresenceStatus)
                        ? "PRESENT"
                        : trackedQueueEntry.PresenceStatus;
                    trackedQueueEntry.BlockedReason = null;
                    finalStateVersion = previousStateVersion + 1;
                    trackedQueueEntry.StateVersion = finalStateVersion;
                }
            }
            else
            {
                if (NormalizeOrderStatus(trackedOrder.Status) != "COMPLETED")
                {
                    trackedOrder.Status = "IN_PROGRESS";
                }

                if (trackedQueueEntry is not null)
                {
                    trackedQueueEntry.ArrivedAt ??= nowLocal;
                    trackedQueueEntry.ReadyAt ??= nowLocal;
                    trackedQueueEntry.CalledAt ??= nowLocal;
                    trackedQueueEntry.StartedAt ??= nowLocal;
                    if (NormalizeQueueStatus(trackedQueueEntry.Status) != "COMPLETED")
                    {
                        trackedQueueEntry.Status = "IN_PROGRESS";
                    }
                    trackedQueueEntry.BlockedReason = null;
                    finalStateVersion = previousStateVersion + 1;
                    trackedQueueEntry.StateVersion = finalStateVersion;
                }
            }

            // Invalidate any prior overdue return consultation result snapshot whenever a diagnostic result version is entered/updated/verified
            visit.OverdueReturnResultSnapshot = null;

            actionCode = isTwoPersonVerifyStep
                ? DiagnosticResultVerifiedAction
                : (isFinalized ? DiagnosticResultFinalizedAction : DiagnosticResultEnteredAction);
            var effectiveReason = validated.CorrectionReason
                ?? (isTwoPersonVerifyStep
                    ? $"Thẩm định độc lập và xác nhận hoàn tất kết quả cận lâm sàng cho phiếu {orderCode}."
                    : (isFinalized
                        ? $"Nhập và xác nhận hoàn tất kết quả cận lâm sàng cho phiếu {orderCode}."
                        : $"Lưu bản kết quả cận lâm sàng tạm thời cho phiếu {orderCode}."));

            var changePayload = new
            {
                orderId = trackedOrder.Id,
                orderCode,
                visitId = visit.Id,
                visitCode = FormatVisitCode(visit, referenceDate),
                resultId = trackedResult.Id,
                versionNo = nextVersionNo,
                resultStatus = targetResultStatus,
                isFinalized,
                resultText = validated.ResultText,
                conclusion = validated.Conclusion,
                reportFileUrl = newVersion.ReportFileUrl,
                correctionReason = validated.CorrectionReason,
                previousOrderStatus,
                orderStatus = trackedOrder.Status,
                previousQueueStatus,
                queueStatus = trackedQueueEntry?.Status,
                previousStateVersion,
                stateVersion = finalStateVersion,
                enteredByStaffId = newVersion.EnteredByStaffId,
                enteredByStaffCode = staffAccess.Staff.StaffCode,
                enteredByStaffName = staffAccess.Profile.FullName,
                verifiedByStaffId = newVersion.VerifiedByStaffId,
                enteredAt = newVersion.EnteredAt,
                finalizedAt = trackedResult.FinalizedAt,
            };

            _db.AuditLogs.Add(new AuditLog
            {
                ActorUserId = actorUserId,
                HospitalId = staffAccess.Hospital.Id,
                Action = actionCode,
                EntityType = DiagnosticResultEntityType,
                EntityId = trackedResult.Id.ToString(CultureInfo.InvariantCulture),
                Reason = effectiveReason,
                ChangeData = JsonSerializer.Serialize(changePayload, AuditJsonOptions),
                IpAddress = QueueEntryRequestParsing.ParseIpAddress(ipAddress),
                OccurredAt = nowUtc,
            });

            await SaveChangesWithConcurrencyGuardAsync(ct);

            if (isFinalized)
            {
                var (transitioned, returnQueueEntry) = await DiagnosticOrderLifecycleHelper.TryTransitionVisitToReturnConsultationAsync(
                    _db,
                    visit,
                    staffAccess.Hospital.Id,
                    actorUserId,
                    ipAddress,
                    nowUtc,
                    nowLocal,
                    referenceDate,
                    ct);
                await SaveChangesWithConcurrencyGuardAsync(ct);
                if (transitioned)
                {
                    returnConsultationServicePointId = returnQueueEntry?.ServicePointId;
                }
            }
            else
            {
                // Unfinalized/draft/pending-verify update on a mandatory or accepted optional order may clear ReadyForReturnAt.
                await DiagnosticOrderLifecycleHelper.TryTransitionVisitToReturnConsultationAsync(
                    _db,
                    visit,
                    staffAccess.Hospital.Id,
                    actorUserId,
                    ipAddress,
                    nowUtc,
                    nowLocal,
                    referenceDate,
                    ct);
                await SaveChangesWithConcurrencyGuardAsync(ct);
            }

            if (tx is not null)
            {
                await tx.CommitAsync(ct);
            }
        }
        finally
        {
            if (tx is not null)
            {
                await tx.DisposeAsync();
            }
        }

        if (isFinalized)
        {
            await TryAutoEnrollReturnSafeAsync(visit.Id, ipAddress, ct);
        }

        await MedFlow.Application.Services.Realtime.RealtimePublishSafeExtensions.TryPublishQueueChangedSafeAsync(
            _realtimePublisher,
            new MedFlow.Application.DTOs.Realtime.QueueChangedNotification(
                HospitalId: staffAccess.Hospital.Id,
                ServicePointId: trackedQueueEntry?.CurrentServicePointId ?? trackedQueueEntry?.ServicePointId),
            ct);

        if (returnConsultationServicePointId.HasValue)
        {
            await MedFlow.Application.Services.Realtime.RealtimePublishSafeExtensions.TryPublishQueueChangedSafeAsync(
                _realtimePublisher,
                new MedFlow.Application.DTOs.Realtime.QueueChangedNotification(
                    HospitalId: staffAccess.Hospital.Id,
                    ServicePointId: returnConsultationServicePointId.Value),
                ct);
        }

        lookupBundle.VisitsById[visit.Id] = visit;
        lookupBundle.StaffById[staffAccess.Staff.Id] = staffAccess.Staff;
        lookupBundle.ResultsByOrderId[trackedOrder.Id] = trackedResult;
        var updatedVersions = new List<DiagnosticResultVersion>(postLockExistingVersions.Count + 1)
        {
            newVersion,
        };
        updatedVersions.AddRange(postLockExistingVersions);
        lookupBundle.VersionsByResultId[trackedResult.Id] = updatedVersions;
        if (trackedQueueEntry is not null)
        {
            lookupBundle.QueueEntriesById[trackedQueueEntry.Id] = trackedQueueEntry;
        }

        var updatedItemDto = BuildResultEntryItemDto(
            trackedOrder,
            staffAccess,
            lookupBundle,
            referenceDate,
            nowLocal);

        var latestVersionDto = updatedItemDto.Versions.Count > 0
            ? updatedItemDto.Versions[0]
            : MapVersionItemDto(newVersion, trackedResult.Id, lookupBundle.StaffById);

        var actionOutcome = actionCode;
        var message = isFinalized
            ? $"Đã nhập và xác nhận hoàn tất kết quả cận lâm sàng cho phiếu '{orderCode}' (phiên bản v{nextVersionNo})."
            : $"Đã lưu kết quả cận lâm sàng cho phiếu '{orderCode}' (phiên bản v{nextVersionNo}).";

        return new EnterDiagnosticResultResponseDto(
            ActionOutcome: actionOutcome,
            Message: message,
            OrderId: trackedOrder.Id,
            OrderCode: orderCode,
            ResultId: trackedResult.Id,
            VersionNo: nextVersionNo,
            ResultStatus: updatedItemDto.ResultStatus,
            IsFinalized: isFinalized,
            PreviousOrderStatus: previousOrderStatus,
            OrderStatus: updatedItemDto.Status,
            PreviousQueueStatus: previousQueueStatus,
            QueueStatus: updatedItemDto.QueueStatus,
            PreviousStateVersion: previousStateVersion,
            StateVersion: updatedItemDto.StateVersion,
            EnteredAt: nowLocal,
            FinalizedAt: trackedResult.FinalizedAt,
            EnteredByStaff: staffAccess.Profile,
            Order: updatedItemDto,
            LatestVersion: latestVersionDto,
            Versions: updatedItemDto.Versions);
    }

    public async Task<EnterDiagnosticResultResponseDto> VerifyDiagnosticResultAsync(
        long actorUserId,
        string? idOrCode,
        VerifyDiagnosticResultRequest? request = null,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        var effectiveRequest = request ?? new VerifyDiagnosticResultRequest();
        if (effectiveRequest.ExpectedStateVersion is <= 0)
        {
            throw new ValidationException("ExpectedStateVersion phải lớn hơn hoặc bằng 1.");
        }

        var rawNote = FirstNonEmpty(effectiveRequest.VerificationNote, effectiveRequest.Notes);
        string? verificationNote = null;
        if (!string.IsNullOrWhiteSpace(rawNote))
        {
            verificationNote = rawNote.Trim();
            if (verificationNote.Length > 500 || verificationNote.Contains('<') || verificationNote.Contains('>'))
            {
                throw new ValidationException("Ghi chú thẩm định kết quả cận lâm sàng không hợp lệ (tối đa 500 ký tự, không chứa ký tự HTML).");
            }
        }

        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var nowLocal = AppointmentBookingRules.GetVietnamNow(_timeProvider);
        var referenceDate = DateOnly.FromDateTime(nowLocal);

        var staffAccess = await EnsureDiagnosticStaffAccessAsync(
            actorUserId,
            nowUtc,
            requireResultWritePermission: true,
            ct);
        var hospitalId = staffAccess.Hospital.Id;

        var parsedId = ParseResultEndpointIdentifier(idOrCode);
        var targetOrder = await ResolveDiagnosticOrderForResultEndpointAsync(parsedId, hospitalId, referenceDate, ct);

        var visitOrders = targetOrder.VisitId.HasValue
            ? await TryLoadVisitDiagnosticOrdersAsync(targetOrder.VisitId.Value, ct)
            : [targetOrder];
        if (visitOrders.All(o => o.Id != targetOrder.Id))
        {
            visitOrders.Add(targetOrder);
        }

        var lookupBundle = await LoadOrderLookupBundleAsync(visitOrders, hospitalId, nowLocal, ct);
        EnsureOrderHospitalOwnership(targetOrder, hospitalId, lookupBundle);
        var roomScope = await DiagnosticRoomScopeReader.LoadAsync(_db, actorUserId, nowLocal, ct);
        lookupBundle.QueueEntriesById.TryGetValue(targetOrder.QueueEntryId ?? 0, out var verifyQueueEntry);
        roomScope.EnsureAllows(
            DiagnosticRoomScope.ResolveEffectiveServicePointId(targetOrder, verifyQueueEntry),
            "Phiếu chỉ định cận lâm sàng không thuộc phòng CLS được phân công của bạn.");
        var verifyService = targetOrder.ServiceId.HasValue && lookupBundle.ServicesById.TryGetValue(targetOrder.ServiceId.Value, out var foundVerifySvc)
            ? foundVerifySvc
            : null;
        DiagnosticDepartmentScopeGuard.EnsureStaffInDepartmentScopeOrThrow(
            staffAccess.Staff,
            verifyService?.DepartmentId);

        lookupBundle.ResultsByOrderId.TryGetValue(targetOrder.Id, out var preResult);
        var preVersions = preResult is not null && lookupBundle.VersionsByResultId.TryGetValue(preResult.Id, out var loadedPreVers)
            ? loadedPreVers
            : [];
        var preLatestVersion = preVersions.Count > 0 ? preVersions[0] : null;
        var orderCode = FormatOrderCode(targetOrder, referenceDate);

        if (preResult is null || preLatestVersion is null)
        {
            throw new ConflictException($"Phiếu chỉ định cận lâm sàng '{orderCode}' chưa có bản kết quả chờ thẩm định.");
        }

        if (IsDiagnosticResultRowFinalized(preResult, preLatestVersion))
        {
            throw new ConflictException($"Phiếu chỉ định cận lâm sàng '{orderCode}' đã được xác nhận/khóa cuối trước đó.");
        }

        var effectiveResultText = !string.IsNullOrWhiteSpace(effectiveRequest.ResultText)
            ? effectiveRequest.ResultText.Trim()
            : preLatestVersion.ResultText?.Trim();
        var effectiveConclusion = !string.IsNullOrWhiteSpace(effectiveRequest.Conclusion)
            ? effectiveRequest.Conclusion.Trim()
            : preLatestVersion.Conclusion?.Trim();

        if (string.IsNullOrWhiteSpace(effectiveResultText) || effectiveResultText.Length < 3 || effectiveResultText.Length > 5000 ||
            effectiveResultText.Contains('<') || effectiveResultText.Contains('>'))
        {
            throw new ValidationException("Nội dung kết quả cận lâm sàng (ResultText) khi thẩm định phải từ 3 đến 5000 ký tự.");
        }

        if (string.IsNullOrWhiteSpace(effectiveConclusion) || effectiveConclusion.Length < 3 || effectiveConclusion.Length > 500 ||
            effectiveConclusion.Contains('<') || effectiveConclusion.Contains('>'))
        {
            throw new ValidationException("Kết luận cận lâm sàng (Conclusion) bắt buộc từ 3 đến 500 ký tự khi xác nhận duyệt kết quả.");
        }

        var effectiveReportUrl = effectiveRequest.ReportFileUrl is not null
            ? DiagnosticOrderLifecycleHelper.ValidateInternalReportFileUrl(effectiveRequest.ReportFileUrl)
            : DiagnosticOrderLifecycleHelper.ValidateInternalReportFileUrl(preLatestVersion.ReportFileUrl);

        var verifiedResponse = await EnterDiagnosticResultAsync(
            actorUserId,
            orderCode,
            new EnterDiagnosticResultRequest(
                ResultText: effectiveResultText,
                Conclusion: effectiveConclusion,
                ReportFileUrl: effectiveReportUrl,
                Status: "VERIFIED",
                IsFinalized: true,
                IsVerified: true,
                CorrectionReason: verificationNote,
                ExpectedStateVersion: effectiveRequest.ExpectedStateVersion),
            ipAddress,
            ct);

        // Một người (không bật 2-person): vẫn ghi nhận lần duyệt VERIFY của flow hiện có.
        await TryRecordSingleApprovalAsync(
            actorUserId,
            verifiedResponse.OrderId,
            verifiedResponse.ResultId,
            "VERIFY",
            verificationNote,
            nowLocal,
            ct);

        return verifiedResponse;
    }

    public async Task<DiagnosticResultApprovalStatusDto> ApproveDiagnosticResultAsync(
        long actorUserId,
        string idOrCode,
        ApproveDiagnosticResultRequest? request = null,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        if (actorUserId <= 0)
        {
            throw new UnauthorizedAccessException("Thông tin định danh người dùng không hợp lệ.");
        }

        var effectiveRequest = request ?? new ApproveDiagnosticResultRequest();
        if (effectiveRequest.ExpectedStateVersion is < 1)
        {
            throw new ValidationException("Phiên bản trạng thái (ExpectedStateVersion) phải lớn hơn hoặc bằng 1.");
        }

        // Một chữ ký duy nhất: mọi lượt duyệt đều chốt (FINALIZE); Role client gửi (nếu có) bị bỏ qua.
        const string role = "FINALIZE";
        var note = NormalizeApprovalNote(effectiveRequest.Note);

        var target = await LoadApprovalTargetAsync(actorUserId, idOrCode, requireResultWritePermission: true, ct);
        var nowUtc = target.NowUtc;
        var nowLocal = target.NowLocal;
        var referenceDate = target.ReferenceDate;
        var staffAccess = target.StaffAccess;
        var hospitalId = staffAccess.Hospital.Id;
        var orderCode = target.OrderCode;

        IDbContextTransaction? tx = null;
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

        DiagnosticResult trackedResult;
        DiagnosticResultVersion latestVersion;
        List<DiagnosticResultApproval> approvals;
        long? returnConsultationServicePointId = null;

        try
        {
            var spId = DiagnosticRoomScope.ResolveEffectiveServicePointId(target.Order, target.QueueEntry);
            await DiagnosticOrderLifecycleHelper.AcquireVisitAndDiagnosticLocksAsync(
                _db,
                target.Visit is not null ? new[] { target.Visit.Id } : Array.Empty<long>(),
                spId.HasValue ? new[] { spId.Value } : Array.Empty<long>(),
                target.QueueEntry is not null ? new[] { target.QueueEntry.Id } : Array.Empty<long>(),
                new[] { target.Order.Id },
                includeChargeAndPaymentLocks: false,
                ct,
                extraPatientIds: target.Visit?.PatientId is > 0 ? new[] { target.Visit.PatientId.Value } : null);

            var trackedOrder = await _db.DiagnosticOrders.FirstOrDefaultAsync(o => o.Id == target.Order.Id, ct)
                ?? throw new NotFoundException("DiagnosticOrder", orderCode);
            var trackedQueueEntry = trackedOrder.QueueEntryId.HasValue
                ? await _db.QueueEntries.FirstOrDefaultAsync(q => q.Id == trackedOrder.QueueEntryId.Value, ct)
                : null;
            var trackedVisitForGuard = trackedOrder.VisitId.HasValue
                ? await _db.Visits.FirstOrDefaultAsync(v => v.Id == trackedOrder.VisitId.Value, ct)
                : null;
            var trackedMedicalRecordForGuard = trackedVisitForGuard is not null
                ? await _db.MedicalRecords.AsNoTracking()
                    .Where(m => m.VisitId == trackedVisitForGuard.Id)
                    .OrderByDescending(m => m.Id)
                    .FirstOrDefaultAsync(ct)
                : null;
            EnsureOrderAndVisitMutableForResultApproval(
                trackedOrder,
                trackedQueueEntry,
                trackedVisitForGuard,
                trackedMedicalRecordForGuard,
                orderCode);

            var postLockStateVersion = trackedQueueEntry?.StateVersion is > 0
                ? trackedQueueEntry.StateVersion.Value
                : 1;
            if (effectiveRequest.ExpectedStateVersion.HasValue &&
                effectiveRequest.ExpectedStateVersion.Value != postLockStateVersion)
            {
                throw new ConflictException(
                    "Dữ liệu phiếu chỉ định hoặc hàng đợi cận lâm sàng đã thay đổi bởi thao tác khác. Vui lòng tải lại dữ liệu.");
            }
            var liveService = trackedOrder.ServiceId.HasValue
                ? await _db.Services.AsNoTracking().FirstOrDefaultAsync(s => s.Id == trackedOrder.ServiceId.Value, ct) ?? target.Service
                : target.Service;
            var currentRoomDepartmentId = target.QueueEntry?.CurrentServicePointId is { } currentSpId &&
                                          target.LookupBundle.ServicePointsById.TryGetValue(currentSpId, out var currentSp) &&
                                          currentSp.RoomId is { } currentRoomId &&
                                          target.LookupBundle.RoomsById.TryGetValue(currentRoomId, out var currentRoom)
                ? currentRoom.DepartmentId
                : null;
            await DiagnosticDepartmentScopeGuard.ReloadLiveStaffAndEnsureDepartmentScopeAsync(
                _db,
                actorUserId,
                staffAccess.Staff,
                liveService.DepartmentId,
                currentRoomDepartmentId,
                ct);

            trackedResult = await _db.DiagnosticResults.FirstOrDefaultAsync(r => r.DiagnosticOrderId == trackedOrder.Id, ct)
                ?? throw new ConflictException(
                    $"[NOT_PENDING] Phiếu chỉ định cận lâm sàng '{orderCode}' chưa có bản kết quả chờ duyệt.");

            var trackedVersions = await _db.DiagnosticResultVersions
                .Where(v => v.DiagnosticResultId == trackedResult.Id)
                .OrderByDescending(v => v.VersionNo)
                .ThenByDescending(v => v.Id)
                .ToListAsync(ct);
            latestVersion = trackedVersions.Count > 0
                ? trackedVersions[0]
                : throw new ConflictException(
                    $"[NOT_PENDING] Phiếu chỉ định cận lâm sàng '{orderCode}' chưa có bản kết quả chờ duyệt.");

            approvals = await _db.DiagnosticResultApprovals
                .Where(a => a.DiagnosticResultId == trackedResult.Id)
                .OrderBy(a => a.ApprovedAt)
                .ThenBy(a => a.Id)
                .ToListAsync(ct);

            if (IsDiagnosticResultRowFinalized(trackedResult, latestVersion))
            {
                throw new ConflictException(
                    $"[NOT_PENDING] Phiếu chỉ định cận lâm sàng '{orderCode}' đã được duyệt đủ và khóa cuối trước đó.");
            }

            if (approvals.Any(a => string.Equals(a.Role, role, StringComparison.Ordinal)))
            {
                throw new ConflictException(
                    $"[ALREADY_APPROVED] Kết quả đã được duyệt ở bước {role} trước đó.");
            }

            var approval = new DiagnosticResultApproval
            {
                DiagnosticResultId = trackedResult.Id,
                DiagnosticOrderId = trackedOrder.Id,
                ApproverUserId = actorUserId,
                Role = role,
                ApprovedAt = nowLocal,
                Note = note,
            };
            _db.DiagnosticResultApprovals.Add(approval);
            approvals.Add(approval);

            {
                trackedResult.Status = "FINALIZED";
                trackedResult.FinalizedAt = nowLocal;
                trackedResult.FinalizedByStaffId = staffAccess.Staff.Id;
                latestVersion.IsFinalized = true;
                latestVersion.VerifiedByStaffId = staffAccess.Staff.Id;
                latestVersion.VerifiedAt = nowLocal;
                trackedOrder.Status = "COMPLETED";
                if (trackedQueueEntry is not null)
                {
                    trackedQueueEntry.ArrivedAt ??= nowLocal;
                    trackedQueueEntry.ReadyAt ??= nowLocal;
                    trackedQueueEntry.CalledAt ??= nowLocal;
                    trackedQueueEntry.StartedAt ??= nowLocal;
                    trackedQueueEntry.CompletedAt ??= nowLocal;
                    trackedQueueEntry.Status = "COMPLETED";
                    trackedQueueEntry.PresenceStatus = string.IsNullOrWhiteSpace(trackedQueueEntry.PresenceStatus)
                        ? "PRESENT"
                        : trackedQueueEntry.PresenceStatus;
                    trackedQueueEntry.BlockedReason = null;
                    trackedQueueEntry.StateVersion = (trackedQueueEntry.StateVersion is > 0 ? trackedQueueEntry.StateVersion.Value : 1) + 1;
                }

                if (target.Visit is not null)
                {
                    var trackedVisit = await _db.Visits.FirstOrDefaultAsync(v => v.Id == target.Visit.Id, ct);
                    if (trackedVisit is not null)
                    {
                        trackedVisit.OverdueReturnResultSnapshot = null;
                    }
                }
            }

            var changePayload = new
            {
                orderId = trackedOrder.Id,
                orderCode,
                resultId = trackedResult.Id,
                role,
                approvalId = approval.Id,
                approverUserId = actorUserId,
                approverStaffId = staffAccess.Staff.Id,
                approvedAt = nowLocal,
                note,
                resultStatus = trackedResult.Status,
                finalizedAt = trackedResult.FinalizedAt,
            };

            _db.AuditLogs.Add(new AuditLog
            {
                ActorUserId = actorUserId,
                HospitalId = hospitalId,
                Action = DiagnosticResultApprovedAction,
                EntityType = DiagnosticResultEntityType,
                EntityId = trackedResult.Id.ToString(CultureInfo.InvariantCulture),
                Reason = note,
                ChangeData = JsonSerializer.Serialize(changePayload, AuditJsonOptions),
                IpAddress = QueueEntryRequestParsing.ParseIpAddress(ipAddress),
                OccurredAt = nowUtc,
            });

            await SaveChangesWithConcurrencyGuardAsync(ct);

            if (role == "FINALIZE" && target.Visit is not null)
            {
                var trackedVisit = await _db.Visits.FirstOrDefaultAsync(v => v.Id == target.Visit.Id, ct);
                if (trackedVisit is not null)
                {
                    var (transitioned, returnQueueEntry) = await DiagnosticOrderLifecycleHelper.TryTransitionVisitToReturnConsultationAsync(
                        _db,
                        trackedVisit,
                        hospitalId,
                        actorUserId,
                        ipAddress,
                        nowUtc,
                        nowLocal,
                        referenceDate,
                        ct);
                    await SaveChangesWithConcurrencyGuardAsync(ct);
                    if (transitioned)
                    {
                        returnConsultationServicePointId = returnQueueEntry?.ServicePointId;
                    }
                }
            }

            if (tx is not null)
            {
                await tx.CommitAsync(ct);
            }
        }
        finally
        {
            if (tx is not null)
            {
                await tx.DisposeAsync();
            }
        }

        if (role == "FINALIZE" && target.Visit is not null)
        {
            await TryAutoEnrollReturnSafeAsync(target.Visit.Id, ipAddress, ct);
        }

        await MedFlow.Application.Services.Realtime.RealtimePublishSafeExtensions.TryPublishQueueChangedSafeAsync(
            _realtimePublisher,
            new MedFlow.Application.DTOs.Realtime.QueueChangedNotification(
                HospitalId: hospitalId,
                ServicePointId: target.QueueEntry?.CurrentServicePointId ?? target.QueueEntry?.ServicePointId ?? target.Order.AssignedServicePointId),
            ct);

        if (returnConsultationServicePointId.HasValue)
        {
            await MedFlow.Application.Services.Realtime.RealtimePublishSafeExtensions.TryPublishQueueChangedSafeAsync(
                _realtimePublisher,
                new MedFlow.Application.DTOs.Realtime.QueueChangedNotification(
                    HospitalId: hospitalId,
                    ServicePointId: returnConsultationServicePointId.Value),
                ct);
        }

        return await BuildApprovalStatusDtoAsync(
            trackedResult,
            target.Order,
            orderCode,
            target.Service,
            approvals,
            staffAccess,
            latestVersion,
            ct);
    }

    public async Task<DiagnosticResultApprovalStatusDto> GetDiagnosticResultApprovalsAsync(
        long actorUserId,
        string idOrCode,
        CancellationToken ct = default)
    {
        if (actorUserId <= 0)
        {
            throw new UnauthorizedAccessException("Thông tin định danh người dùng không hợp lệ.");
        }

        var target = await LoadApprovalTargetAsync(actorUserId, idOrCode, requireResultWritePermission: false, ct);
        List<DiagnosticResultApproval> approvals;
        try
        {
            approvals = await _db.DiagnosticResultApprovals
                .AsNoTracking()
                .Where(a => a.DiagnosticResultId == target.Result.Id)
                .OrderBy(a => a.ApprovedAt)
                .ThenBy(a => a.Id)
                .ToListAsync(ct);
        }
        catch (NotSupportedException)
        {
            approvals = [];
        }

        return await BuildApprovalStatusDtoAsync(
            target.Result,
            target.Order,
            target.OrderCode,
            target.Service,
            approvals,
            target.StaffAccess,
            target.LatestVersion,
            ct);
    }

    private async Task<ApprovalTargetContext> LoadApprovalTargetAsync(
        long actorUserId,
        string idOrCode,
        bool requireResultWritePermission,
        CancellationToken ct)
    {
        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var nowLocal = AppointmentBookingRules.GetVietnamNow(_timeProvider);
        var referenceDate = DateOnly.FromDateTime(nowLocal);

        var staffAccess = await EnsureDiagnosticStaffAccessAsync(
            actorUserId,
            nowUtc,
            requireResultWritePermission,
            ct);
        var hospitalId = staffAccess.Hospital.Id;

        var parsedId = ParseResultEndpointIdentifier(idOrCode);
        var targetOrder = await ResolveDiagnosticOrderForResultEndpointAsync(parsedId, hospitalId, referenceDate, ct);

        var visitOrders = targetOrder.VisitId.HasValue
            ? await TryLoadVisitDiagnosticOrdersAsync(targetOrder.VisitId.Value, ct)
            : [targetOrder];
        if (visitOrders.All(o => o.Id != targetOrder.Id))
        {
            visitOrders.Add(targetOrder);
        }

        var lookupBundle = await LoadOrderLookupBundleAsync(visitOrders, hospitalId, nowLocal, ct);
        EnsureOrderHospitalOwnership(targetOrder, hospitalId, lookupBundle);
        var roomScope = await DiagnosticRoomScopeReader.LoadAsync(_db, actorUserId, nowLocal, ct);
        lookupBundle.QueueEntriesById.TryGetValue(targetOrder.QueueEntryId ?? 0, out var queueEntry);
        roomScope.EnsureAllows(
            DiagnosticRoomScope.ResolveEffectiveServicePointId(targetOrder, queueEntry),
            "Phiếu chỉ định cận lâm sàng không thuộc phòng CLS được phân công của bạn.");

        var service = targetOrder.ServiceId.HasValue &&
                      lookupBundle.ServicesById.TryGetValue(targetOrder.ServiceId.Value, out var foundService)
            ? foundService
            : throw new NotFoundException("Service", targetOrder.ServiceId ?? 0);
        DiagnosticDepartmentScopeGuard.EnsureStaffInDepartmentScopeOrThrow(
            staffAccess.Staff,
            service.DepartmentId);

        var orderCode = FormatOrderCode(targetOrder, referenceDate);
        lookupBundle.ResultsByOrderId.TryGetValue(targetOrder.Id, out var result);
        var versions = result is not null && lookupBundle.VersionsByResultId.TryGetValue(result.Id, out var loadedVersions)
            ? loadedVersions
            : [];
        var latestVersion = versions.Count > 0 ? versions[0] : null;
        if (result is null)
        {
            throw new NotFoundException("DiagnosticResult", idOrCode);
        }

        if (latestVersion is null)
        {
            throw new ConflictException(
                $"[NOT_PENDING] Phiếu chỉ định cận lâm sàng '{orderCode}' chưa có bản kết quả chờ duyệt.");
        }

        var visit = targetOrder.VisitId.HasValue &&
                    lookupBundle.VisitsById.TryGetValue(targetOrder.VisitId.Value, out var foundVisit)
            ? foundVisit
            : null;
        MedicalRecord? medicalRecord = null;
        if (visit is not null)
        {
            lookupBundle.MedicalRecordsByVisitId.TryGetValue(visit.Id, out medicalRecord);
        }

        if (requireResultWritePermission)
        {
            EnsureOrderAndVisitMutableForResultApproval(
                targetOrder,
                queueEntry,
                visit,
                medicalRecord,
                orderCode);
        }

        return new ApprovalTargetContext(
            staffAccess,
            targetOrder,
            visit,
            queueEntry,
            service,
            result,
            latestVersion,
            lookupBundle,
            orderCode,
            nowUtc,
            nowLocal,
            referenceDate);
    }

    private async Task<DiagnosticResultApprovalStatusDto> BuildApprovalStatusDtoAsync(
        DiagnosticResult result,
        DiagnosticOrder order,
        string orderCode,
        Service service,
        IReadOnlyList<DiagnosticResultApproval> approvals,
        DiagnosticStaffAccessContext staffAccess,
        DiagnosticResultVersion? latestVersion,
        CancellationToken ct)
    {
        // Một chữ ký: người nhập cũng được tự chốt; chỉ cần kết quả chưa khóa.
        const int required = 1;
        var isFinalized = IsDiagnosticResultRowFinalized(result, latestVersion);
        var canApprove = !isFinalized;
        var canFinalize = !isFinalized;

        var approverUserIds = approvals.Select(a => a.ApproverUserId).Distinct().ToList();
        Dictionary<long, Staff> staffByUserId;
        try
        {
            staffByUserId = approverUserIds.Count > 0
                ? await _db.Staff.AsNoTracking()
                    .Where(s => s.UserId.HasValue && approverUserIds.Contains(s.UserId.Value))
                    .ToDictionaryAsync(s => s.UserId!.Value, ct)
                : new Dictionary<long, Staff>();
        }
        catch (NotSupportedException)
        {
            staffByUserId = new Dictionary<long, Staff>();
        }

        var items = approvals
            .OrderBy(a => a.ApprovedAt)
            .ThenBy(a => a.Id)
            .Select(a =>
            {
                staffByUserId.TryGetValue(a.ApproverUserId, out var approverStaff);
                return new DiagnosticResultApprovalItemDto(
                    ApprovalId: a.Id,
                    Role: a.Role,
                    ApproverUserId: a.ApproverUserId,
                    ApproverStaffId: approverStaff?.Id,
                    ApproverStaffCode: approverStaff?.StaffCode,
                    ApproverStaffName: approverStaff?.FullName,
                    ApprovedAt: a.ApprovedAt,
                    Note: a.Note);
            })
            .ToList();

        return new DiagnosticResultApprovalStatusDto(
            ResultId: result.Id,
            OrderId: order.Id,
            OrderCode: orderCode,
            Status: AppointmentBookingRules.NormalizeStatusKey(result.Status),
            RequiresTwoPersonApproval: false,
            IsFinalized: isFinalized,
            CanFinalize: canFinalize,
            RequiredApprovals: required,
            DoneApprovals: approvals.Count,
            Approvals: items,
            ApprovalProgress: new DiagnosticResultApprovalProgressDto(
                Required: required,
                Done: approvals.Count,
                CanApprove: canApprove));
    }

    private static void EnsureOrderAndVisitMutableForResultApproval(
        DiagnosticOrder order,
        QueueEntry? queueEntry,
        Visit? visit,
        MedicalRecord? medicalRecord,
        string orderCode)
    {
        if (NormalizeOrderStatus(order.Status) == "CANCELLED")
        {
            throw new ConflictException(
                $"Phiếu chỉ định cận lâm sàng '{orderCode}' đã bị hủy, không thể duyệt kết quả.");
        }

        var queueStatus = queueEntry is not null ? NormalizeQueueStatus(queueEntry.Status) : null;
        if (queueStatus is "CANCELLED" or "SKIPPED")
        {
            throw new ConflictException(
                $"Lượt hàng đợi cận lâm sàng của phiếu '{orderCode}' đã bị hủy hoặc qua lượt, không thể duyệt kết quả.");
        }

        if (visit is null)
        {
            throw new ConflictException("Phiếu chỉ định cận lâm sàng không gắn với lượt khám hợp lệ.");
        }

        var visitStatus = AppointmentBookingRules.NormalizeStatusKey(visit.Status);
        if (visitStatus is "CANCELLED" or "NO_SHOW")
        {
            throw new ConflictException(
                "Không thể duyệt kết quả cận lâm sàng cho lượt khám đã hủy hoặc vắng mặt.");
        }

        if (visitStatus is "COMPLETED" or "DONE")
        {
            throw new ConflictException(
                "Lượt khám đã hoàn tất, không thể duyệt kết quả cận lâm sàng.");
        }

        var medicalRecordStatus = medicalRecord is not null
            ? AppointmentBookingRules.NormalizeStatusKey(medicalRecord.Status)
            : string.Empty;
        if (medicalRecordStatus is "FINALIZED" or "LOCKED" or "CLOSED")
        {
            throw new ConflictException(
                "Hồ sơ bệnh án của lượt khám đã được khóa, không thể duyệt kết quả cận lâm sàng.");
        }
    }

    private async Task<bool> ResetResultApprovalsOnEditAsync(
        DiagnosticResult? result,
        string orderCode,
        long actorUserId,
        long hospitalId,
        DateTime nowUtc,
        string? ipAddress,
        CancellationToken ct)
    {
        if (result is null)
        {
            return false;
        }

        List<DiagnosticResultApproval> approvals;
        try
        {
            approvals = await _db.DiagnosticResultApprovals
                .Where(a => a.DiagnosticResultId == result.Id)
                .ToListAsync(ct);
        }
        catch (NotSupportedException)
        {
            return false;
        }

        if (approvals.Count == 0)
        {
            return false;
        }

        _db.DiagnosticResultApprovals.RemoveRange(approvals);
        result.Status = "DRAFT";
        result.FinalizedAt = null;
        result.FinalizedByStaffId = null;

        _db.AuditLogs.Add(new AuditLog
        {
            ActorUserId = actorUserId,
            HospitalId = hospitalId,
            Action = DiagnosticResultApprovalsResetAction,
            EntityType = DiagnosticResultEntityType,
            EntityId = result.Id.ToString(CultureInfo.InvariantCulture),
            Reason = $"Sửa kết quả cận lâm sàng '{orderCode}' sau khi đã duyệt; hủy toàn bộ lượt duyệt để duyệt lại.",
            ChangeData = JsonSerializer.Serialize(new
            {
                resultId = result.Id,
                orderCode,
                removedApprovals = approvals.Select(a => new { a.Id, a.Role, a.ApproverUserId, a.ApprovedAt }).ToList(),
            }, AuditJsonOptions),
            IpAddress = QueueEntryRequestParsing.ParseIpAddress(ipAddress),
            OccurredAt = nowUtc,
        });

        return true;
    }

    private async Task TryRecordSingleApprovalAsync(
        long actorUserId,
        long diagnosticOrderId,
        long diagnosticResultId,
        string role,
        string? note,
        DateTime approvedAt,
        CancellationToken ct)
    {
        try
        {
            var exists = await _db.DiagnosticResultApprovals
                .AnyAsync(a => a.DiagnosticResultId == diagnosticResultId && a.Role == role, ct);
            if (exists)
            {
                return;
            }

            _db.DiagnosticResultApprovals.Add(new DiagnosticResultApproval
            {
                DiagnosticResultId = diagnosticResultId,
                DiagnosticOrderId = diagnosticOrderId,
                ApproverUserId = actorUserId,
                Role = role,
                ApprovedAt = approvedAt,
                Note = note,
            });
            await _db.SaveChangesAsync(ct);
        }
        catch (NotSupportedException)
        {
            // Minimal unit-test DbContext does not configure DiagnosticResultApprovals.
        }
        catch (Exception ex) when (PostgresConcurrencyException.IsUniqueViolation(ex))
        {
            // A concurrent verify already recorded the same role; the approval is equivalent.
        }
    }

    private static string? NormalizeApprovalNote(string? rawNote)
    {
        if (string.IsNullOrWhiteSpace(rawNote))
        {
            return null;
        }

        var note = rawNote.Trim();
        if (note.Length > 500 || note.Contains('<') || note.Contains('>'))
        {
            throw new ValidationException("Ghi chú duyệt kết quả cận lâm sàng không hợp lệ (tối đa 500 ký tự, không chứa ký tự HTML).");
        }

        return note;
    }

    private sealed record ApprovalTargetContext(
        DiagnosticStaffAccessContext StaffAccess,
        DiagnosticOrder Order,
        Visit? Visit,
        QueueEntry? QueueEntry,
        Service Service,
        DiagnosticResult Result,
        DiagnosticResultVersion LatestVersion,
        OrderLookupBundle LookupBundle,
        string OrderCode,
        DateTime NowUtc,
        DateTime NowLocal,
        DateOnly ReferenceDate);

    public async Task<DiagnosticReportFileDownloadDto> DownloadDiagnosticReportFileAsync(
        long actorUserId,
        string idOrCode,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        if (actorUserId <= 0)
        {
            throw new UnauthorizedAccessException("Thông tin định danh người dùng không hợp lệ.");
        }

        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var nowLocal = AppointmentBookingRules.GetVietnamNow(_timeProvider);
        var referenceDate = DateOnly.FromDateTime(nowLocal);

        var actorUser = await _db.Users
            .AsNoTracking()
            .FirstOrDefaultAsync(u => u.Id == actorUserId, ct)
            ?? throw new NotFoundException("User", actorUserId);

        if (actorUser.AccountStatus != AccountStatus.ACTIVE ||
            (actorUser.LockedUntil.HasValue && actorUser.LockedUntil.Value > nowUtc))
        {
            throw new ForbiddenException("Tài khoản người dùng hiện không ở trạng thái hoạt động hợp lệ.");
        }

        var allRoles = await _db.Roles.AsNoTracking().ToListAsync(ct);
        var actorRoleIds = (await _db.UserRoles.AsNoTracking()
            .Where(ur => ur.UserId == actorUserId)
            .Select(ur => ur.RoleId)
            .ToListAsync(ct)).ToHashSet();
        var actorRoleCodes = allRoles
            .Where(r => actorRoleIds.Contains(r.Id))
            .Select(r => r.Code)
            .ToHashSet(StringComparer.OrdinalIgnoreCase);

        var parsedId = ParseResultEndpointIdentifier(idOrCode);
        var order = await ResolveDiagnosticOrderForResultEndpointAsync(parsedId, hospitalId: 0, referenceDate, ct);
        var lookupBundle = await LoadOrderLookupBundleAsync([order], hospitalId: 0, nowLocal, ct);
        var orderHospitalId = ResolveOrderHospitalId(order, lookupBundle);

        var visit = order.VisitId.HasValue && lookupBundle.VisitsById.TryGetValue(order.VisitId.Value, out var foundVisit)
            ? foundVisit
            : null;

        // Layer-2 PHI Authorization: PATIENT (own published visit only), DOCTOR (same hospital), DIAGNOSTIC_STAFF (same hospital)
        long? auditHospitalId = orderHospitalId;
        if (actorRoleCodes.Contains(RoleNames.Patient))
        {
            var patient = await _db.Patients
                .AsNoTracking()
                .FirstOrDefaultAsync(p => p.UserId == actorUserId, ct);
            if (patient is null || !string.Equals(patient.Status?.Trim(), "ACTIVE", StringComparison.OrdinalIgnoreCase))
            {
                throw new ForbiddenException("Hồ sơ bệnh nhân không hợp lệ hoặc đã ngừng hoạt động.");
            }

            if (visit is null || !visit.PatientId.HasValue || visit.PatientId.Value != patient.Id)
            {
                throw new ForbiddenException("Bệnh nhân không có quyền truy cập tệp kết quả cận lâm sàng của hồ sơ khác.");
            }
        }
        else if (actorRoleCodes.Contains(RoleNames.Doctor))
        {
            var doctorStaff = await _db.Staff.AsNoTracking().FirstOrDefaultAsync(s => s.UserId == actorUserId, ct);
            var doctor = doctorStaff is not null
                ? await _db.Doctors.AsNoTracking().FirstOrDefaultAsync(d => d.StaffId == doctorStaff.Id, ct)
                : null;
            var doctorHospitalId = doctor?.HospitalId ?? doctorStaff?.HospitalId;
            if (doctorStaff is null ||
                !string.Equals(doctorStaff.Status?.Trim(), "ACTIVE", StringComparison.OrdinalIgnoreCase) ||
                doctor?.IsActive == false ||
                !doctorHospitalId.HasValue)
            {
                throw new ForbiddenException("Tài khoản bác sĩ không hợp lệ hoặc chưa được gán cơ sở y tế.");
            }

            if (orderHospitalId.HasValue && orderHospitalId.Value != doctorHospitalId.Value)
            {
                throw new ForbiddenException("Bác sĩ không có quyền truy cập tệp kết quả cận lâm sàng thuộc cơ sở y tế khác.");
            }
            auditHospitalId = doctorHospitalId.Value;
        }
        else if (actorRoleCodes.Contains(RoleNames.DiagnosticStaff))
        {
            var staffAccess = await EnsureDiagnosticStaffAccessAsync(
                actorUserId,
                nowUtc,
                requireResultWritePermission: false,
                ct);
            EnsureOrderHospitalOwnership(order, staffAccess.Hospital.Id, lookupBundle);
            var roomScope = await DiagnosticRoomScopeReader.LoadAsync(_db, actorUserId, nowLocal, ct);
            lookupBundle.QueueEntriesById.TryGetValue(order.QueueEntryId ?? 0, out var downloadQueueEntry);
            roomScope.EnsureAllows(
                DiagnosticRoomScope.ResolveEffectiveServicePointId(order, downloadQueueEntry),
                "Phiếu chỉ định cận lâm sàng không thuộc phòng CLS được phân công của bạn.");
            auditHospitalId = staffAccess.Hospital.Id;
        }
        else
        {
            throw new ForbiddenException("Người dùng không có quyền xem tệp báo cáo kết quả cận lâm sàng.");
        }

        lookupBundle.ResultsByOrderId.TryGetValue(order.Id, out var result);
        var versions = result is not null && lookupBundle.VersionsByResultId.TryGetValue(result.Id, out var loadedVers)
            ? loadedVers
            : [];
        var latestVersion = versions.Count > 0 ? versions[0] : null;

        if (result is null || latestVersion is null)
        {
            throw new NotFoundException("DiagnosticResult", idOrCode);
        }

        if (actorRoleCodes.Contains(RoleNames.Patient) && !IsDiagnosticResultRowFinalized(result, latestVersion))
        {
            throw new ForbiddenException("Kết quả cận lâm sàng đang chờ thẩm định/hoàn tất, chưa phát hành cho bệnh nhân.");
        }

        var activeFilesByOrder = await DiagnosticOrderLifecycleHelper.LoadActiveResultFilesByOrderIdAsync(
            _db,
            [order.Id],
            ct);
        activeFilesByOrder.TryGetValue(order.Id, out var activeFiles);

        var (effectiveReportUrl, effectiveFileName) = DiagnosticOrderLifecycleHelper.ResolveEffectiveReportFile(
            latestVersion.ReportFileUrl,
            activeFiles);
        var referencedFileId = DiagnosticOrderLifecycleHelper.TryParseResultFileId(effectiveReportUrl);
        var matchedUploadedFile = referencedFileId.HasValue
            ? activeFiles?.FirstOrDefault(f => f.Id == referencedFileId.Value)
            : activeFiles?.FirstOrDefault();

        if (matchedUploadedFile is not null &&
            _fileStorage is not null &&
            await _fileStorage.ExistsAsync(matchedUploadedFile.StorageKey, ct))
        {
            var orderCodeForFile = FormatOrderCode(order, referenceDate);
            var visitCodeForFile = visit is not null ? FormatVisitCode(visit, referenceDate) : string.Empty;
            var versionNoForFile = latestVersion.VersionNo ?? 1;

            _db.AuditLogs.Add(new AuditLog
            {
                ActorUserId = actorUserId,
                HospitalId = auditHospitalId,
                Action = DiagnosticReportFileViewedAction,
                EntityType = DiagnosticResultEntityType,
                EntityId = result.Id.ToString(CultureInfo.InvariantCulture),
                Reason = $"Truy xuất tệp báo cáo cận lâm sàng có xác thực cho phiếu {orderCodeForFile} (v{versionNoForFile}).",
                ChangeData = JsonSerializer.Serialize(new
                {
                    orderId = order.Id,
                    orderCode = orderCodeForFile,
                    visitId = visit?.Id,
                    visitCode = visitCodeForFile,
                    resultId = result.Id,
                    versionNo = versionNoForFile,
                    fileId = matchedUploadedFile.Id,
                    reportFileUrl = effectiveReportUrl,
                    fileName = matchedUploadedFile.FileName,
                }, AuditJsonOptions),
                IpAddress = QueueEntryRequestParsing.ParseIpAddress(ipAddress),
                OccurredAt = nowUtc,
            });
            await SaveChangesWithConcurrencyGuardAsync(ct);

            await using var fileStream = await _fileStorage.OpenReadAsync(matchedUploadedFile.StorageKey, ct);
            using var buffer = new MemoryStream();
            await fileStream.CopyToAsync(buffer, ct);
            return new DiagnosticReportFileDownloadDto(
                Content: buffer.ToArray(),
                ContentType: matchedUploadedFile.MimeType,
                FileName: matchedUploadedFile.FileName,
                ResultId: result.Id,
                OrderId: order.Id,
                OrderCode: orderCodeForFile);
        }

        var validatedUrl = DiagnosticOrderLifecycleHelper.ValidateInternalReportFileUrl(latestVersion.ReportFileUrl);
        if (string.IsNullOrWhiteSpace(validatedUrl))
        {
            throw new NotFoundException("DiagnosticReportFile", idOrCode);
        }

        var orderCode = FormatOrderCode(order, referenceDate);
        var visitCode = visit is not null ? FormatVisitCode(visit, referenceDate) : string.Empty;
        var versionNo = latestVersion.VersionNo ?? 1;
        var safeOrderToken = new string(orderCode.Where(ch => char.IsLetterOrDigit(ch) || ch is '-' or '_').ToArray());
        var fileName = string.IsNullOrWhiteSpace(safeOrderToken)
            ? $"diagnostic-report-{result.Id}-v{versionNo}.pdf"
            : $"{safeOrderToken}-v{versionNo}.pdf";

        _db.AuditLogs.Add(new AuditLog
        {
            ActorUserId = actorUserId,
            HospitalId = auditHospitalId,
            Action = DiagnosticReportFileViewedAction,
            EntityType = DiagnosticResultEntityType,
            EntityId = result.Id.ToString(CultureInfo.InvariantCulture),
            Reason = $"Truy xuất tệp báo cáo cận lâm sàng có xác thực cho phiếu {orderCode} (v{versionNo}).",
            ChangeData = JsonSerializer.Serialize(new
            {
                orderId = order.Id,
                orderCode,
                visitId = visit?.Id,
                visitCode,
                resultId = result.Id,
                versionNo,
                reportFileUrl = validatedUrl,
                fileName,
            }, AuditJsonOptions),
            IpAddress = QueueEntryRequestParsing.ParseIpAddress(ipAddress),
            OccurredAt = nowUtc,
        });
        await SaveChangesWithConcurrencyGuardAsync(ct);

        var pdfBytes = BuildMinimalAuthenticatedReportPdf(orderCode, visitCode, versionNo, latestVersion.Conclusion ?? latestVersion.ResultText);
        return new DiagnosticReportFileDownloadDto(
            Content: pdfBytes,
            ContentType: "application/pdf",
            FileName: fileName,
            ResultId: result.Id,
            OrderId: order.Id,
            OrderCode: orderCode);
    }

    private static ParsedOrderIdentifier ParseResultEndpointIdentifier(string? rawIdOrCode)
    {
        var parsed = ParseOrderIdentifier(rawIdOrCode);
        return parsed;
    }

    private async Task<DiagnosticOrder> ResolveDiagnosticOrderForResultEndpointAsync(
        ParsedOrderIdentifier identifier,
        long hospitalId,
        DateOnly referenceDate,
        CancellationToken ct)
    {
        if (identifier.OrderId.HasValue && !identifier.ResultId.HasValue)
        {
            var directOrder = await _db.DiagnosticOrders
                .FirstOrDefaultAsync(o => o.Id == identifier.OrderId.Value, ct);
            if (directOrder is not null)
            {
                return directOrder;
            }

            try
            {
                var byResultId = await _db.DiagnosticResults
                    .AsNoTracking()
                    .FirstOrDefaultAsync(r => r.Id == identifier.OrderId.Value, ct);
                if (byResultId?.DiagnosticOrderId.HasValue == true)
                {
                    var linkedOrder = await _db.DiagnosticOrders
                        .FirstOrDefaultAsync(o => o.Id == byResultId.DiagnosticOrderId.Value, ct);
                    if (linkedOrder is not null)
                    {
                        return linkedOrder;
                    }
                }
            }
            catch (NotSupportedException)
            {
            }
        }

        return await ResolveDiagnosticOrderAsync(identifier, hospitalId, referenceDate, asTracking: true, ct);
    }

    private static byte[] BuildMinimalAuthenticatedReportPdf(
        string orderCode,
        string visitCode,
        int versionNo,
        string? summaryText)
    {
        var asciiSummary = string.IsNullOrWhiteSpace(summaryText)
            ? "Authenticated MedFlow Diagnostic Report"
            : new string(summaryText.Where(c => c >= 32 && c <= 126 && c is not '(' and not ')' and not '\\').Take(80).ToArray());
        if (string.IsNullOrWhiteSpace(asciiSummary))
        {
            asciiSummary = "Authenticated MedFlow Diagnostic Report";
        }

        var content = $"%PDF-1.4\n1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj\n2 0 obj<< /Type /Pages /Kids [3 0 R] /Count 1 >>endobj\n3 0 obj<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >>endobj\n4 0 obj<< /Length 120 >>stream\nBT /F1 12 Tf 72 720 Td (MedFlow Diagnostic Report {orderCode} {visitCode} v{versionNo}: {asciiSummary}) Tj ET\nendstream\nendobj\ntrailer<< /Root 1 0 R >>\n%%EOF\n";
        return Encoding.ASCII.GetBytes(content);
    }

    public async Task<EnterDiagnosticResultResponseDto> UpdateDiagnosticResultAsync(
        long actorUserId,
        string? orderIdOrCode,
        UpdateDiagnosticResultRequest? request = null,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        if (request is null)
        {
            throw new ValidationException("Dữ liệu sửa kết quả cận lâm sàng không được để trống.");
        }

        var parsedId = ResolveTargetIdentifier(orderIdOrCode, request.OrderId, request.OrderCode);
        var validated = ValidateUpdateResultRequest(request);

        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var nowLocal = AppointmentBookingRules.GetVietnamNow(_timeProvider);
        var referenceDate = DateOnly.FromDateTime(nowLocal);

        var staffAccess = await EnsureDiagnosticStaffAccessAsync(
            actorUserId,
            nowUtc,
            requireResultWritePermission: true,
            ct);
        var hospitalId = staffAccess.Hospital.Id;

        var trackedOrder = await ResolveDiagnosticOrderAsync(
            parsedId,
            hospitalId,
            referenceDate,
            asTracking: true,
            ct);

        var visitOrders = trackedOrder.VisitId.HasValue
            ? await TryLoadVisitDiagnosticOrdersAsync(trackedOrder.VisitId.Value, ct)
            : [trackedOrder];
        if (visitOrders.All(o => o.Id != trackedOrder.Id))
        {
            visitOrders.Add(trackedOrder);
        }

        var lookupBundle = await LoadOrderLookupBundleAsync(visitOrders, hospitalId, nowLocal, ct);
        EnsureOrderHospitalOwnership(trackedOrder, hospitalId, lookupBundle);

        var orderCode = FormatOrderCode(trackedOrder, referenceDate);
        var rawOrderStatus = NormalizeOrderStatus(trackedOrder.Status);

        QueueEntry? trackedQueueEntry = null;
        if (trackedOrder.QueueEntryId.HasValue)
        {
            try
            {
                trackedQueueEntry = await _db.QueueEntries
                    .FirstOrDefaultAsync(q => q.Id == trackedOrder.QueueEntryId.Value, ct);
            }
            catch (NotSupportedException)
            {
                lookupBundle.QueueEntriesById.TryGetValue(trackedOrder.QueueEntryId.Value, out trackedQueueEntry);
            }
        }

        var roomScope = await DiagnosticRoomScopeReader.LoadAsync(_db, actorUserId, nowLocal, ct);
        roomScope.EnsureAllows(
            DiagnosticRoomScope.ResolveEffectiveServicePointId(trackedOrder, trackedQueueEntry),
            "Phiếu chỉ định cận lâm sàng không thuộc phòng CLS được phân công của bạn.");

        var normalizedQueueStatus = trackedQueueEntry is not null
            ? NormalizeQueueStatus(trackedQueueEntry.Status)
            : null;
        var previousStateVersion = trackedQueueEntry?.StateVersion is > 0
            ? trackedQueueEntry.StateVersion.Value
            : 1;

        if (validated.ExpectedStateVersion.HasValue &&
            validated.ExpectedStateVersion.Value != previousStateVersion)
        {
            throw new ConflictException(
                "Dữ liệu phiếu chỉ định hoặc hàng đợi cận lâm sàng đã thay đổi bởi thao tác khác. Vui lòng tải lại dữ liệu.");
        }

        lookupBundle.ResultsByOrderId.TryGetValue(trackedOrder.Id, out var existingResultSnapshot);
        var existingVersions = existingResultSnapshot is not null &&
            lookupBundle.VersionsByResultId.TryGetValue(existingResultSnapshot.Id, out var loadedVersions)
            ? loadedVersions
            : [];
        var latestExistingVersion = existingVersions.Count > 0 ? existingVersions[0] : null;
        var isResultAlreadyFinalized = IsDiagnosticResultRowFinalized(existingResultSnapshot, latestExistingVersion);

        var visit = trackedOrder.VisitId.HasValue &&
                    lookupBundle.VisitsById.TryGetValue(trackedOrder.VisitId.Value, out var foundVisit)
            ? foundVisit
            : null;
        var normalizedVisitStatus = visit is not null
            ? AppointmentBookingRules.NormalizeStatusKey(visit.Status)
            : string.Empty;
        lookupBundle.MedicalRecordsByVisitId.TryGetValue(visit?.Id ?? 0, out var medicalRecord);
        var patient = visit?.PatientId.HasValue == true &&
                      lookupBundle.PatientsById.TryGetValue(visit.PatientId.Value, out var foundPatient)
            ? foundPatient
            : null;
        var service = trackedOrder.ServiceId.HasValue &&
                      lookupBundle.ServicesById.TryGetValue(trackedOrder.ServiceId.Value, out var foundService)
            ? foundService
            : null;
        var serviceDept = service?.DepartmentId.HasValue == true &&
                          lookupBundle.DepartmentsById.TryGetValue(service.DepartmentId.Value, out var foundDept)
            ? foundDept
            : null;
        var spId = trackedQueueEntry?.CurrentServicePointId ?? trackedQueueEntry?.ServicePointId;
        var resolvedSp = spId.HasValue && lookupBundle.ServicePointsById.TryGetValue(spId.Value, out var foundSp)
            ? foundSp
            : null;
        var resolvedRoom = resolvedSp?.RoomId.HasValue == true &&
                           lookupBundle.RoomsById.TryGetValue(resolvedSp.RoomId.Value, out var foundRoom)
            ? foundRoom
            : null;

        DiagnosticDepartmentScopeGuard.EnsureStaffInDepartmentScopeOrThrow(
            staffAccess.Staff,
            service?.DepartmentId,
            resolvedRoom?.DepartmentId);

        var resultState = ResolveResultState(
            rawOrderStatus,
            normalizedQueueStatus,
            trackedQueueEntry,
            existingResultSnapshot,
            latestExistingVersion,
            false);
        var eligibility = EvaluateResultEntryEligibility(
            trackedOrder,
            orderCode,
            rawOrderStatus,
            normalizedQueueStatus,
            trackedQueueEntry,
            existingResultSnapshot,
            latestExistingVersion,
            resultState,
            visit,
            medicalRecord,
            patient,
            service,
            serviceDept,
            resolvedSp,
            resolvedRoom,
            staffAccess.HasResultWritePermission,
            staffAccess.Staff.Id);
        if (!eligibility.CanAmendResult)
        {
            throw new ConflictException(
                eligibility.AmendDisabledReason
                ?? "Không thể sửa kết quả cận lâm sàng đã khóa.");
        }

        var effectiveReportFileUrl = validated.ReportFileUrlSpecified
            ? validated.ReportFileUrl
            : NormalizeOptionalUrl(latestExistingVersion?.ReportFileUrl);
        if (string.Equals(validated.ResultText, latestExistingVersion?.ResultText?.Trim(), StringComparison.Ordinal) &&
            string.Equals(validated.Conclusion, latestExistingVersion?.Conclusion?.Trim(), StringComparison.Ordinal) &&
            string.Equals(effectiveReportFileUrl, NormalizeOptionalUrl(latestExistingVersion?.ReportFileUrl), StringComparison.Ordinal))
        {
            throw new ConflictException("Không có thay đổi nội dung kết quả cận lâm sàng.");
        }

        var previousOrderStatus = ResolveEffectiveOrderStatus(
            trackedOrder,
            rawOrderStatus,
            normalizedQueueStatus,
            normalizedVisitStatus,
            isResultAlreadyFinalized,
            existingResultSnapshot is not null);
        var previousQueueStatus = normalizedQueueStatus;

        IDbContextTransaction? tx = null;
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

        DiagnosticResult trackedResult;
        DiagnosticResultVersion newVersion;
        List<DiagnosticResultVersion> postLockExistingVersions;
        int nextVersionNo;
        var finalStateVersion = previousStateVersion;
        var isAmendFinalized = true;

        try
        {
            await DiagnosticOrderLifecycleHelper.AcquireVisitAndDiagnosticLocksAsync(
                _db,
                visit is not null ? new[] { visit.Id } : Array.Empty<long>(),
                resolvedSp is not null ? new[] { resolvedSp.Id } : Array.Empty<long>(),
                trackedQueueEntry is not null ? new[] { trackedQueueEntry.Id } : Array.Empty<long>(),
                new[] { trackedOrder.Id },
                includeChargeAndPaymentLocks: false,
                ct,
                // P0 lock-order fix: lock level 02 patient before level 09 visit (VISIT_RETURN_READY notification FK).
                extraPatientIds: visit?.PatientId is > 0 ? new[] { visit.PatientId!.Value } : null);

            trackedOrder = await _db.DiagnosticOrders.FirstOrDefaultAsync(o => o.Id == trackedOrder.Id, ct)
                ?? throw new NotFoundException("DiagnosticOrder", orderCode);
            var postLockAmendService = trackedOrder.ServiceId.HasValue
                ? await _db.Services.AsNoTracking().FirstOrDefaultAsync(s => s.Id == trackedOrder.ServiceId.Value, ct) ?? service
                : service;
            await DiagnosticDepartmentScopeGuard.ReloadLiveStaffAndEnsureDepartmentScopeAsync(
                _db,
                actorUserId,
                staffAccess.Staff,
                postLockAmendService?.DepartmentId,
                resolvedRoom?.DepartmentId,
                ct);
            trackedQueueEntry = trackedOrder.QueueEntryId.HasValue
                ? await _db.QueueEntries.FirstOrDefaultAsync(q => q.Id == trackedOrder.QueueEntryId.Value, ct)
                : null;

            var postLockStateVersion = trackedQueueEntry?.StateVersion is > 0
                ? trackedQueueEntry.StateVersion.Value
                : 1;
            if (validated.ExpectedStateVersion.HasValue &&
                validated.ExpectedStateVersion.Value != postLockStateVersion)
            {
                throw new ConflictException(
                    "Dữ liệu phiếu chỉ định hoặc hàng đợi cận lâm sàng đã thay đổi bởi thao tác khác. Vui lòng tải lại dữ liệu.");
            }
            previousStateVersion = postLockStateVersion;

            trackedResult = await _db.DiagnosticResults
                .FirstOrDefaultAsync(r => r.Id == existingResultSnapshot!.Id, ct)
                ?? throw new ConflictException(
                    $"Phiếu chỉ định cận lâm sàng '{orderCode}' chưa có kết quả được xác nhận/khóa cuối. Vui lòng nhập kết quả trước khi sửa.");

            postLockExistingVersions = await _db.DiagnosticResultVersions
                .AsNoTracking()
                .Where(v => v.DiagnosticResultId == trackedResult.Id)
                .OrderByDescending(v => v.VersionNo)
                .ThenByDescending(v => v.Id)
                .ToListAsync(ct);

            isAmendFinalized = true;

            await DiagnosticOrderLifecycleHelper.AttachPendingResultFilesToResultAsync(
                _db,
                trackedOrder.Id,
                trackedResult.Id,
                ct);
            if (!validated.ReportFileUrlSpecified || !string.IsNullOrWhiteSpace(effectiveReportFileUrl))
            {
                var amendFilesMap = await DiagnosticOrderLifecycleHelper.LoadActiveResultFilesByOrderIdAsync(
                    _db,
                    [trackedOrder.Id],
                    ct);
                amendFilesMap.TryGetValue(trackedOrder.Id, out var amendActiveFiles);
                var (resolvedAmendUrl, _) = DiagnosticOrderLifecycleHelper.ResolveEffectiveReportFile(
                    effectiveReportFileUrl,
                    amendActiveFiles);
                effectiveReportFileUrl = resolvedAmendUrl;
            }

            nextVersionNo = (postLockExistingVersions.Count > 0 ? postLockExistingVersions.Max(v => v.VersionNo ?? 0) : 0) + 1;
            newVersion = new DiagnosticResultVersion
            {
                DiagnosticResultId = trackedResult.Id,
                VersionNo = nextVersionNo,
                ResultText = validated.ResultText,
                Conclusion = validated.Conclusion,
                ReportFileUrl = effectiveReportFileUrl,
                EnteredByStaffId = staffAccess.Staff.Id,
                EnteredAt = nowLocal,
                IsFinalized = isAmendFinalized,
                VerifiedByStaffId = isAmendFinalized ? staffAccess.Staff.Id : null,
                VerifiedAt = isAmendFinalized ? nowLocal : null,
                CorrectionReason = validated.CorrectionReason,
            };
            _db.DiagnosticResultVersions.Add(newVersion);

            if (trackedQueueEntry is not null)
            {
                finalStateVersion = previousStateVersion + 1;
                trackedQueueEntry.StateVersion = finalStateVersion;
            }

            var changePayload = new
            {
                orderId = trackedOrder.Id,
                orderCode,
                visitId = visit!.Id,
                visitCode = FormatVisitCode(visit, referenceDate),
                resultId = trackedResult.Id,
                versionNo = nextVersionNo,
                resultStatus = trackedResult.Status,
                isFinalized = isAmendFinalized,
                resultText = validated.ResultText,
                conclusion = validated.Conclusion,
                reportFileUrl = effectiveReportFileUrl,
                correctionReason = validated.CorrectionReason,
                previousOrderStatus,
                orderStatus = trackedOrder.Status,
                previousQueueStatus,
                queueStatus = trackedQueueEntry?.Status,
                previousStateVersion,
                stateVersion = finalStateVersion,
                enteredByStaffId = staffAccess.Staff.Id,
                enteredByStaffCode = staffAccess.Staff.StaffCode,
                enteredByStaffName = staffAccess.Profile.FullName,
                enteredAt = nowLocal,
                finalizedAt = trackedResult.FinalizedAt,
            };

            _db.AuditLogs.Add(new AuditLog
            {
                ActorUserId = actorUserId,
                HospitalId = staffAccess.Hospital.Id,
                Action = DiagnosticResultAmendedAction,
                EntityType = DiagnosticResultEntityType,
                EntityId = trackedResult.Id.ToString(CultureInfo.InvariantCulture),
                Reason = validated.CorrectionReason,
                ChangeData = JsonSerializer.Serialize(changePayload, AuditJsonOptions),
                IpAddress = QueueEntryRequestParsing.ParseIpAddress(ipAddress),
                OccurredAt = nowUtc,
            });

            await SaveChangesWithConcurrencyGuardAsync(ct);

            if (!isAmendFinalized && visit is not null)
            {
                // Reset duyệt 2 người: kết quả về DRAFT nên phải thu hồi trạng thái sẵn sàng trả bác sĩ.
                var trackedVisit = await _db.Visits.FirstOrDefaultAsync(v => v.Id == visit.Id, ct);
                if (trackedVisit is not null)
                {
                    await DiagnosticOrderLifecycleHelper.TryTransitionVisitToReturnConsultationAsync(
                        _db,
                        trackedVisit,
                        staffAccess.Hospital.Id,
                        actorUserId,
                        ipAddress,
                        nowUtc,
                        nowLocal,
                        referenceDate,
                        ct);
                    await SaveChangesWithConcurrencyGuardAsync(ct);
                }
            }

            if (tx is not null)
            {
                await tx.CommitAsync(ct);
            }
        }
        finally
        {
            if (tx is not null)
            {
                await tx.DisposeAsync();
            }
        }

        await MedFlow.Application.Services.Realtime.RealtimePublishSafeExtensions.TryPublishQueueChangedSafeAsync(
            _realtimePublisher,
            new MedFlow.Application.DTOs.Realtime.QueueChangedNotification(
                HospitalId: staffAccess.Hospital.Id,
                ServicePointId: trackedQueueEntry?.CurrentServicePointId ?? trackedQueueEntry?.ServicePointId),
            ct);

        lookupBundle.StaffById[staffAccess.Staff.Id] = staffAccess.Staff;
        lookupBundle.ResultsByOrderId[trackedOrder.Id] = trackedResult;
        var updatedVersions = new List<DiagnosticResultVersion>(postLockExistingVersions.Count + 1)
        {
            newVersion,
        };
        updatedVersions.AddRange(postLockExistingVersions);
        lookupBundle.VersionsByResultId[trackedResult.Id] = updatedVersions;
        if (trackedQueueEntry is not null)
        {
            lookupBundle.QueueEntriesById[trackedQueueEntry.Id] = trackedQueueEntry;
        }

        var updatedItemDto = BuildResultEntryItemDto(
            trackedOrder,
            staffAccess,
            lookupBundle,
            referenceDate,
            nowLocal);
        var latestVersionDto = updatedItemDto.Versions.Count > 0
            ? updatedItemDto.Versions[0]
            : MapVersionItemDto(newVersion, trackedResult.Id, lookupBundle.StaffById);

        return new EnterDiagnosticResultResponseDto(
            ActionOutcome: DiagnosticResultAmendedAction,
            Message: $"Đã cập nhật kết quả cận lâm sàng đã khóa cho phiếu '{orderCode}' (phiên bản v{nextVersionNo}).",
            OrderId: trackedOrder.Id,
            OrderCode: orderCode,
            ResultId: trackedResult.Id,
            VersionNo: nextVersionNo,
            ResultStatus: updatedItemDto.ResultStatus,
            IsFinalized: isAmendFinalized,
            PreviousOrderStatus: previousOrderStatus,
            OrderStatus: updatedItemDto.Status,
            PreviousQueueStatus: previousQueueStatus,
            QueueStatus: updatedItemDto.QueueStatus,
            PreviousStateVersion: previousStateVersion,
            StateVersion: updatedItemDto.StateVersion,
            EnteredAt: nowLocal,
            FinalizedAt: trackedResult.FinalizedAt,
            EnteredByStaff: staffAccess.Profile,
            Order: updatedItemDto,
            LatestVersion: latestVersionDto,
            Versions: updatedItemDto.Versions);
    }

    private DiagnosticResultEntryItemDto BuildResultEntryItemDto(
        DiagnosticOrder order,
        DiagnosticStaffAccessContext staffAccess,
        OrderLookupBundle lookupBundle,
        DateOnly referenceDate,
        DateTime nowLocal)
    {
        var visit = order.VisitId.HasValue && lookupBundle.VisitsById.TryGetValue(order.VisitId.Value, out var foundVisit)
            ? foundVisit
            : null;
        var visitId = visit?.Id ?? order.VisitId ?? 0;
        var visitCode = visit is not null
            ? FormatVisitCode(visit, referenceDate)
            : (visitId > 0 ? $"VIS-{referenceDate:yyyyMM}-{visitId:D4}" : string.Empty);
        var visitStatus = visit is not null
            ? NormalizeVisitStatus(visit.Status)
            : "UNKNOWN";

        var patient = visit?.PatientId.HasValue == true &&
                      lookupBundle.PatientsById.TryGetValue(visit.PatientId.Value, out var foundPatient)
            ? foundPatient
            : null;

        lookupBundle.LatestRevisionByVisitId.TryGetValue(visitId, out var latestRevision);
        lookupBundle.MedicalRecordsByVisitId.TryGetValue(visitId, out var medicalRecord);

        var patientSummary = new DiagnosticOrderPatientSummaryDto(
            PatientId: patient?.Id ?? visit?.PatientId ?? 0,
            PatientCode: patient?.PatientCode ?? string.Empty,
            FullName: patient?.FullName ?? string.Empty,
            DateOfBirth: patient?.DateOfBirth,
            Age: CalculatePatientAge(patient?.DateOfBirth, referenceDate),
            Gender: patient?.Gender,
            Phone: patient?.Phone,
            BloodType: patient?.BloodType,
            Allergies: latestRevision?.RelevantHistoryAllergies);

        var service = order.ServiceId.HasValue && lookupBundle.ServicesById.TryGetValue(order.ServiceId.Value, out var foundService)
            ? foundService
            : null;
        var dept = service?.DepartmentId.HasValue == true &&
                   lookupBundle.DepartmentsById.TryGetValue(service.DepartmentId.Value, out var foundDept)
            ? foundDept
            : null;
        var spec = service?.SpecialtyId.HasValue == true &&
                   lookupBundle.SpecialtiesById.TryGetValue(service.SpecialtyId.Value, out var foundSpec)
            ? foundSpec
            : null;

        var orderingDoctor = order.OrderingDoctorId.HasValue &&
                             lookupBundle.DoctorsById.TryGetValue(order.OrderingDoctorId.Value, out var foundDoc)
            ? foundDoc
            : (visit?.AssignedDoctorId.HasValue == true && lookupBundle.DoctorsById.TryGetValue(visit.AssignedDoctorId.Value, out var visitDoc)
                ? visitDoc
                : null);

        var formattedDocName = FormatDoctorName(orderingDoctor);

        var queueEntry = order.QueueEntryId.HasValue &&
                         lookupBundle.QueueEntriesById.TryGetValue(order.QueueEntryId.Value, out var foundQe)
            ? foundQe
            : null;

        var spId = queueEntry?.CurrentServicePointId ?? queueEntry?.ServicePointId;
        var sp = spId.HasValue && lookupBundle.ServicePointsById.TryGetValue(spId.Value, out var foundSp)
            ? foundSp
            : (service is not null
                ? ResolveDiagnosticServicePointForCatalog(service.Id, lookupBundle.HospitalDiagnosticServicePoints)
                : null);

        var room = sp?.RoomId.HasValue == true && lookupBundle.RoomsById.TryGetValue(sp.RoomId.Value, out var foundRoom)
            ? foundRoom
            : null;

        var unitPrice = service is not null && lookupBundle.ServicePricesByServiceId.TryGetValue(service.Id, out var price)
            ? price
            : 0m;

        var category = service is not null
            ? ResolveDiagnosticCategory(service, lookupBundle.SpecialtiesById)
            : "LABORATORY";

        var requiresResultVerification = false;
        var orderCode = FormatOrderCode(order, referenceDate);
        var rawOrderStatus = NormalizeOrderStatus(order.Status);
        var priority = NormalizePriority(order.Priority);

        var confirmedStaff = order.ConfirmedByStaffId.HasValue &&
                             lookupBundle.StaffById.TryGetValue(order.ConfirmedByStaffId.Value, out var foundConfirmedStaff)
            ? foundConfirmedStaff
            : null;

        var queueNumber = queueEntry?.QueueNumber;
        var ticketNo = queueNumber is > 0 ? $"C{queueNumber.Value:D3}" : null;
        var queueStatus = queueEntry is not null ? NormalizeQueueStatus(queueEntry.Status) : null;
        var presenceStatus = queueEntry is not null
            ? (string.IsNullOrWhiteSpace(queueEntry.PresenceStatus) ? "PRESENT" : queueEntry.PresenceStatus.Trim().ToUpperInvariant())
            : null;
        var stateVersion = queueEntry?.StateVersion is > 0 ? queueEntry.StateVersion.Value : 1;

        lookupBundle.ResultsByOrderId.TryGetValue(order.Id, out var diagnosticResult);
        var rawVersions = diagnosticResult is not null &&
                          lookupBundle.VersionsByResultId.TryGetValue(diagnosticResult.Id, out var loadedVersions)
            ? loadedVersions
            : [];
        var latestVersion = rawVersions.Count > 0 ? rawVersions[0] : null;

        var resultState = ResolveResultState(
            rawOrderStatus,
            queueStatus,
            queueEntry,
            diagnosticResult,
            latestVersion,
            requiresResultVerification);

        var effectiveStatus = ResolveEffectiveOrderStatus(
            order,
            rawOrderStatus,
            queueStatus,
            visitStatus,
            resultState.IsResultFinalized,
            resultState.HasResult);

        var finalizedStaffId = diagnosticResult?.FinalizedByStaffId ?? latestVersion?.VerifiedByStaffId;
        var finalizedStaff = finalizedStaffId.HasValue &&
                             lookupBundle.StaffById.TryGetValue(finalizedStaffId.Value, out var foundFinalizedStaff)
            ? foundFinalizedStaff
            : null;

        var enteredStaffId = latestVersion?.EnteredByStaffId;
        var enteredStaff = enteredStaffId.HasValue &&
                           lookupBundle.StaffById.TryGetValue(enteredStaffId.Value, out var foundEnteredStaff)
            ? foundEnteredStaff
            : null;

        var verifiedStaffId = latestVersion?.VerifiedByStaffId ?? (resultState.IsResultFinalized ? diagnosticResult?.FinalizedByStaffId : null);
        var verifiedStaff = verifiedStaffId.HasValue &&
                            lookupBundle.StaffById.TryGetValue(verifiedStaffId.Value, out var foundVerifiedStaff)
            ? foundVerifiedStaff
            : null;

        var versionDtos = rawVersions
            .Select(v => MapVersionItemDto(v, diagnosticResult?.Id ?? 0, lookupBundle.StaffById))
            .ToList();

        lookupBundle.AuditMetadataByOrderId.TryGetValue(order.Id, out var auditMeta);
        var sequenceNo = auditMeta?.OrderSequenceNo
            ?? (lookupBundle.SequenceByOrderId.TryGetValue(order.Id, out var computedSeq) ? computedSeq : 1);
        var isAdditionalOrder = auditMeta is not null
            ? auditMeta.IsAdditionalOrder
            : sequenceNo > 1;

        var eligibility = EvaluateResultEntryEligibility(
            order,
            orderCode,
            rawOrderStatus,
            queueStatus,
            queueEntry,
            diagnosticResult,
            latestVersion,
            resultState,
            visit,
            medicalRecord,
            patient,
            service,
            dept,
            sp,
            room,
            staffAccess.HasResultWritePermission,
            staffAccess.Staff.Id);

        lookupBundle.ApprovalsByResultId.TryGetValue(diagnosticResult?.Id ?? 0, out var resultApprovals);
        var approvalProgress = new DiagnosticResultApprovalProgressDto(
            Required: 1,
            Done: resultState.IsResultFinalized ? Math.Max(1, resultApprovals?.Count ?? 0) : 0,
            CanApprove: diagnosticResult is not null &&
                        !resultState.IsResultFinalized &&
                        staffAccess.HasResultWritePermission);

        lookupBundle.ResultFilesByOrderId.TryGetValue(order.Id, out var activeOrderFiles);
        var (effectiveReportFileUrl, _) = DiagnosticOrderLifecycleHelper.ResolveEffectiveReportFile(
            latestVersion?.ReportFileUrl,
            activeOrderFiles);
        var resultFileDtos = DiagnosticOrderLifecycleHelper.MapResultFileDtos(activeOrderFiles, orderCode);

        return new DiagnosticResultEntryItemDto(
            OrderId: order.Id,
            OrderCode: orderCode,
            VisitId: visitId,
            VisitCode: visitCode,
            VisitStatus: visitStatus,
            Patient: patientSummary,
            OrderingDoctorId: orderingDoctor?.Id ?? order.OrderingDoctorId,
            OrderingDoctorCode: orderingDoctor?.DoctorCode,
            OrderingDoctorName: formattedDocName,
            ServiceId: service?.Id ?? order.ServiceId ?? 0,
            ServiceCode: service?.ServiceCode ?? string.Empty,
            ServiceName: service?.Name ?? string.Empty,
            Category: category,
            DepartmentId: dept?.Id ?? service?.DepartmentId,
            DepartmentCode: dept?.DepartmentCode,
            DepartmentName: dept?.Name ?? DefaultDepartmentName,
            SpecialtyId: spec?.Id ?? service?.SpecialtyId,
            SpecialtyCode: spec?.SpecialtyCode,
            SpecialtyName: spec?.Name ?? "Cận lâm sàng",
            UnitPrice: unitPrice,
            RequiresResultVerification: requiresResultVerification,
            Priority: priority,
            Status: effectiveStatus,
            OrderStatus: rawOrderStatus,
            RequiredForConclusion: order.RequiredForConclusion ?? true,
            Instruction: order.Instruction,
            OrderedAt: order.OrderedAt ?? nowLocal,
            ConfirmedAt: order.ConfirmedAt,
            ConfirmedByStaffId: order.ConfirmedByStaffId,
            ConfirmedByStaffCode: confirmedStaff?.StaffCode,
            ConfirmedByStaffName: confirmedStaff?.FullName,
            StartedAt: queueEntry?.StartedAt,
            CompletedAt: queueEntry?.CompletedAt ?? resultState.ResultFinalizedAt,
            QueueEntryId: order.QueueEntryId,
            FormattedQueueEntryId: order.QueueEntryId.HasValue ? $"q-{order.QueueEntryId.Value:D3}" : null,
            TicketNo: ticketNo,
            QueueNumber: queueNumber,
            QueueDate: queueEntry?.QueueDate,
            QueueStatus: queueStatus,
            PresenceStatus: presenceStatus,
            StateVersion: stateVersion,
            ServicePointId: sp?.Id ?? spId,
            ServicePointName: sp?.Name,
            RoomId: room?.Id ?? sp?.RoomId,
            RoomCode: room?.RoomCode,
            RoomName: room?.Name,
            RoomLocation: room?.Location,
            HasResult: resultState.HasResult,
            IsResultReady: resultState.IsResultReady,
            IsResultFinalized: resultState.IsResultFinalized,
            ResultId: diagnosticResult?.Id,
            ResultStatus: resultState.ResultStatus,
            ResultFinalizedAt: resultState.ResultFinalizedAt,
            FinalizedByStaffId: finalizedStaffId,
            FinalizedByStaffCode: finalizedStaff?.StaffCode,
            FinalizedByStaffName: finalizedStaff?.FullName,
            LatestVersionNo: latestVersion?.VersionNo,
            ResultText: latestVersion?.ResultText,
            Conclusion: latestVersion?.Conclusion,
            ReportFileUrl: effectiveReportFileUrl,
            EnteredByStaffId: enteredStaffId,
            EnteredByStaffCode: enteredStaff?.StaffCode,
            EnteredByStaffName: enteredStaff?.FullName,
            EnteredAt: latestVersion?.EnteredAt,
            VerifiedByStaffId: verifiedStaffId,
            VerifiedByStaffCode: verifiedStaff?.StaffCode,
            VerifiedByStaffName: verifiedStaff?.FullName,
            VerifiedAt: latestVersion?.VerifiedAt ?? diagnosticResult?.FinalizedAt,
            CorrectionReason: latestVersion?.CorrectionReason,
            IsAdditionalOrder: isAdditionalOrder,
            OrderSequenceNo: sequenceNo,
            FollowUpToOrderId: auditMeta?.FollowUpToOrderId,
            FollowUpToOrderCode: auditMeta?.FollowUpToOrderCode,
            AdditionalOrderReason: auditMeta?.AdditionalOrderReason,
            CanEnterResult: eligibility.CanEnterResult,
            CanFinalizeResult: eligibility.CanFinalizeResult,
            DisabledReason: eligibility.DisabledReason,
            Eligibility: eligibility,
            Versions: versionDtos,
            CanAmendResult: eligibility.CanAmendResult,
            AmendDisabledReason: eligibility.AmendDisabledReason,
            ApprovalProgress: approvalProgress,
            RequiresTwoPersonApproval: false,
            ResultFiles: resultFileDtos);
    }

    private static DiagnosticResultVersionItemDto MapVersionItemDto(
        DiagnosticResultVersion version,
        long fallbackResultId,
        IReadOnlyDictionary<long, Staff> staffById)
    {
        var enteredStaff = version.EnteredByStaffId.HasValue &&
                           staffById.TryGetValue(version.EnteredByStaffId.Value, out var foundEntered)
            ? foundEntered
            : null;
        var verifiedStaff = version.VerifiedByStaffId.HasValue &&
                            staffById.TryGetValue(version.VerifiedByStaffId.Value, out var foundVerified)
            ? foundVerified
            : null;

        return new DiagnosticResultVersionItemDto(
            VersionId: version.Id,
            ResultId: version.DiagnosticResultId ?? fallbackResultId,
            VersionNo: version.VersionNo ?? 1,
            ResultText: version.ResultText,
            Conclusion: version.Conclusion,
            ReportFileUrl: version.ReportFileUrl,
            IsFinalized: version.IsFinalized == true || version.VerifiedAt.HasValue,
            EnteredByStaffId: version.EnteredByStaffId,
            EnteredByStaffCode: enteredStaff?.StaffCode,
            EnteredByStaffName: enteredStaff?.FullName,
            EnteredAt: version.EnteredAt,
            VerifiedByStaffId: version.VerifiedByStaffId,
            VerifiedByStaffCode: verifiedStaff?.StaffCode,
            VerifiedByStaffName: verifiedStaff?.FullName,
            VerifiedAt: version.VerifiedAt,
            CorrectionReason: version.CorrectionReason);
    }

    private static DiagnosticResultEntryEligibilityDto EvaluateResultEntryEligibility(
        DiagnosticOrder order,
        string orderCode,
        string rawOrderStatus,
        string? normalizedQueueStatus,
        QueueEntry? queueEntry,
        DiagnosticResult? existingResult,
        DiagnosticResultVersion? latestVersion,
        ResolvedResultState resultState,
        Visit? visit,
        MedicalRecord? medicalRecord,
        Patient? patient,
        Service? service,
        Department? serviceDept,
        QueueServicePoint? servicePoint,
        HospitalRoom? room,
        bool hasResultWritePermission,
        long? actorStaffId = null)
    {
        var isResultAlreadyFinalized = resultState.IsResultFinalized;
        var isExecutionStartedOrCompleted = IsOrderExecutionStartedOrCompleted(
            rawOrderStatus,
            normalizedQueueStatus,
            queueEntry,
            existingResult);

        var visitStatus = visit is not null
            ? AppointmentBookingRules.NormalizeStatusKey(visit.Status)
            : string.Empty;
        var isVisitEligible = visit is not null &&
            visitStatus is not ("CANCELLED" or "NO_SHOW" or "COMPLETED" or "DONE");

        var medicalRecordStatus = medicalRecord is not null
            ? AppointmentBookingRules.NormalizeStatusKey(medicalRecord.Status)
            : string.Empty;
        var isMedicalRecordOpen = medicalRecordStatus is not ("FINALIZED" or "LOCKED" or "CLOSED");

        var isPatientActive = patient is null ||
            string.IsNullOrWhiteSpace(patient.Status) ||
            string.Equals(patient.Status.Trim(), "ACTIVE", StringComparison.OrdinalIgnoreCase);

        var isServiceActive = service is not null &&
            string.Equals(service.ServiceType?.Trim(), "DIAGNOSTIC", StringComparison.OrdinalIgnoreCase) &&
            service.IsActive != false;

        var isDepartmentActive = serviceDept is null || serviceDept.IsActive != false;
        var isServicePointActive = servicePoint is null || servicePoint.IsActive != false;
        var isRoomActive = room is null ||
            string.Equals(room.Status?.Trim(), "ACTIVE", StringComparison.OrdinalIgnoreCase);

        string? disabledReason = null;
        if (isResultAlreadyFinalized)
        {
            disabledReason = $"Phiếu chỉ định cận lâm sàng '{orderCode}' đã có kết quả được xác nhận/khóa cuối, không thể nhập mới kết quả.";
        }
        else if (rawOrderStatus == "CANCELLED" || normalizedQueueStatus == "CANCELLED")
        {
            disabledReason = $"Phiếu chỉ định cận lâm sàng '{orderCode}' đã bị hủy, không thể nhập kết quả.";
        }
        else if (!isExecutionStartedOrCompleted)
        {
            disabledReason = rawOrderStatus == "ORDERED"
                ? $"Phiếu chỉ định cận lâm sàng '{orderCode}' chưa được xác nhận. Vui lòng xác nhận chỉ định và thực hiện kỹ thuật trước khi nhập kết quả."
                : $"Dịch vụ cận lâm sàng '{orderCode}' chưa được bắt đầu hoặc hoàn tất thực hiện kỹ thuật. Vui lòng chuyển trạng thái thực hiện sang Đang thực hiện hoặc Hoàn tất trước khi nhập kết quả.";
        }
        else if (visit is null)
        {
            disabledReason = "Phiếu chỉ định cận lâm sàng không gắn với lượt khám hợp lệ.";
        }
        else if (visitStatus is "CANCELLED" or "NO_SHOW")
        {
            disabledReason = "Không thể nhập kết quả cận lâm sàng cho lượt khám đã hủy hoặc vắng mặt.";
        }
        else if (visitStatus is "COMPLETED" or "DONE")
        {
            disabledReason = "Lượt khám đã hoàn tất, không thể nhập kết quả cận lâm sàng mới.";
        }
        else if (!isMedicalRecordOpen)
        {
            disabledReason = "Hồ sơ bệnh án của lượt khám đã được khóa, không thể nhập kết quả cận lâm sàng.";
        }
        else if (!isPatientActive)
        {
            disabledReason = "Hồ sơ bệnh nhân hiện không ở trạng thái hoạt động.";
        }
        else if (service is null)
        {
            disabledReason = $"Không tìm thấy dịch vụ cận lâm sàng (ID: {order.ServiceId ?? 0}).";
        }
        else if (!string.Equals(service.ServiceType?.Trim(), "DIAGNOSTIC", StringComparison.OrdinalIgnoreCase))
        {
            disabledReason = $"Dịch vụ '{service.Name}' ({service.ServiceCode}) không phải là dịch vụ cận lâm sàng.";
        }
        else if (service.IsActive == false)
        {
            disabledReason = $"Dịch vụ cận lâm sàng '{service.Name}' ({service.ServiceCode}) hiện đang ngừng hoạt động.";
        }
        else if (!isDepartmentActive)
        {
            disabledReason = $"Khoa thực hiện dịch vụ '{service.Name}' hiện đang ngừng hoạt động.";
        }
        else if (!isExecutionStartedOrCompleted && !isServicePointActive)
        {
            disabledReason = $"Điểm phục vụ cận lâm sàng cho dịch vụ '{service.Name}' hiện đang ngừng hoạt động.";
        }
        else if (!isExecutionStartedOrCompleted && !isRoomActive)
        {
            disabledReason = $"Phòng thực hiện cận lâm sàng '{room?.RoomCode}' cho dịch vụ '{service.Name}' hiện đang bảo trì hoặc ngừng hoạt động.";
        }
        else if (!hasResultWritePermission)
        {
            disabledReason = "Nhân viên cận lâm sàng không có quyền nhập và trả kết quả cận lâm sàng.";
        }

        var canEnter = disabledReason is null;
        var requiresVerification = false;
        var canFinalize = canEnter &&
            (!requiresVerification ||
             (string.Equals(resultState.ResultStatus, "PENDING_VERIFY", StringComparison.OrdinalIgnoreCase) &&
              latestVersion is not null &&
              (!actorStaffId.HasValue || !latestVersion.EnteredByStaffId.HasValue || latestVersion.EnteredByStaffId.Value != actorStaffId.Value)));
        var amendDisabledReason = ResolveAmendDisabledReason(
            orderCode,
            rawOrderStatus,
            normalizedQueueStatus,
            isResultAlreadyFinalized,
            visit,
            visitStatus,
            isMedicalRecordOpen,
            isPatientActive,
            service,
            isDepartmentActive,
            isServicePointActive,
            isRoomActive,
            room,
            hasResultWritePermission);

        return new DiagnosticResultEntryEligibilityDto(
            IsEligible: canEnter,
            CanEnterResult: canEnter,
            CanFinalizeResult: canFinalize,
            DisabledReason: disabledReason,
            IsOrderExecutionStartedOrCompleted: isExecutionStartedOrCompleted,
            IsResultAlreadyFinalized: isResultAlreadyFinalized,
            IsVisitEligible: isVisitEligible,
            IsMedicalRecordOpen: isMedicalRecordOpen,
            IsPatientActive: isPatientActive,
            IsServiceActive: isServiceActive,
            IsDepartmentActive: isDepartmentActive,
            IsServicePointActive: isServicePointActive,
            IsRoomActive: isRoomActive,
            HasResultWritePermission: hasResultWritePermission,
            CanAmendResult: amendDisabledReason is null,
            AmendDisabledReason: amendDisabledReason);
    }

    private static string? ResolveAmendDisabledReason(
        string orderCode,
        string rawOrderStatus,
        string? normalizedQueueStatus,
        bool isResultAlreadyFinalized,
        Visit? visit,
        string visitStatus,
        bool isMedicalRecordOpen,
        bool isPatientActive,
        Service? service,
        bool isDepartmentActive,
        bool isServicePointActive,
        bool isRoomActive,
        HospitalRoom? room,
        bool hasResultWritePermission)
    {
        if (!isResultAlreadyFinalized)
        {
            return $"Phiếu chỉ định cận lâm sàng '{orderCode}' chưa có kết quả được xác nhận/khóa cuối. Vui lòng nhập kết quả trước khi sửa.";
        }

        if (rawOrderStatus == "CANCELLED" || normalizedQueueStatus == "CANCELLED")
        {
            return $"Phiếu chỉ định cận lâm sàng '{orderCode}' đã bị hủy, không thể sửa kết quả.";
        }

        if (normalizedQueueStatus == "SKIPPED")
        {
            return "Lượt xếp hàng cận lâm sàng đã bị qua lượt. Vui lòng khôi phục lượt trước khi sửa kết quả.";
        }

        if (visit is null)
        {
            return "Phiếu chỉ định cận lâm sàng không gắn với lượt khám hợp lệ.";
        }

        if (visitStatus is "CANCELLED" or "NO_SHOW")
        {
            return "Không thể sửa kết quả cận lâm sàng đã khóa cho lượt khám đã hủy hoặc vắng mặt.";
        }

        if (visitStatus is "COMPLETED" or "DONE")
        {
            return "Lượt khám đã hoàn tất, không thể sửa kết quả cận lâm sàng đã khóa.";
        }

        if (!isMedicalRecordOpen)
        {
            return "Hồ sơ bệnh án của lượt khám đã được khóa, không thể sửa kết quả cận lâm sàng đã khóa.";
        }

        if (!isPatientActive)
        {
            return "Hồ sơ bệnh nhân hiện không ở trạng thái hoạt động.";
        }

        if (service is null)
        {
            return "Không tìm thấy dịch vụ cận lâm sàng của phiếu chỉ định.";
        }

        if (!string.Equals(service.ServiceType?.Trim(), "DIAGNOSTIC", StringComparison.OrdinalIgnoreCase))
        {
            return $"Dịch vụ '{service.Name}' ({service.ServiceCode}) không phải là dịch vụ cận lâm sàng.";
        }

        if (service.IsActive == false)
        {
            return $"Dịch vụ cận lâm sàng '{service.Name}' ({service.ServiceCode}) hiện đang ngừng hoạt động.";
        }

        if (!isDepartmentActive)
        {
            return $"Khoa thực hiện dịch vụ '{service.Name}' hiện đang ngừng hoạt động.";
        }

        if (!hasResultWritePermission)
        {
            return "Nhân viên cận lâm sàng không có quyền nhập và trả kết quả cận lâm sàng.";
        }

        return null;
    }

    private static bool IsOrderExecutionStartedOrCompleted(
        string rawOrderStatus,
        string? normalizedQueueStatus,
        QueueEntry? queueEntry,
        DiagnosticResult? existingResult)
    {
        // #1004: vé DEFERRED/CANCELLED bị job đóng (CompletedAt được set khi đóng ngày/hoãn) KHÔNG
        // chứng minh kỹ thuật đã thực hiện — chỉ StartedAt / trạng thái IN_PROGRESS-COMPLETED mới tính.
        return rawOrderStatus is "IN_PROGRESS" or "COMPLETED" or "DONE" ||
               normalizedQueueStatus is "IN_PROGRESS" or "COMPLETED" ||
               queueEntry?.StartedAt.HasValue == true ||
               existingResult is not null;
    }

    private static bool IsDiagnosticResultRowFinalized(
        DiagnosticResult? result,
        DiagnosticResultVersion? latestVersion)
    {
        if (result is null)
        {
            return false;
        }

        var rawResultStatus = AppointmentBookingRules.NormalizeStatusKey(result.Status);
        return result.FinalizedAt.HasValue ||
               rawResultStatus is "FINALIZED" or "VERIFIED" or "COMPLETED" ||
               latestVersion?.IsFinalized == true ||
               latestVersion?.VerifiedAt.HasValue == true;
    }

    private static ResolvedResultState ResolveResultState(
        string rawOrderStatus,
        string? normalizedQueueStatus,
        QueueEntry? queueEntry,
        DiagnosticResult? result,
        DiagnosticResultVersion? latestVersion,
        bool requiresResultVerification)
    {
        if (result is not null)
        {
            var rawResultStatus = AppointmentBookingRules.NormalizeStatusKey(result.Status);
            var isResultFinalized = IsDiagnosticResultRowFinalized(result, latestVersion);
            var isCancelled = rawOrderStatus == "CANCELLED" ||
                              normalizedQueueStatus == "CANCELLED" ||
                              rawResultStatus == "CANCELLED";
            var isResultReady = isResultFinalized && !isCancelled;

            string resultStatus;
            if (isCancelled)
            {
                resultStatus = "CANCELLED";
            }
            else if (isResultFinalized)
            {
                resultStatus = rawResultStatus == "VERIFIED" ? "VERIFIED" : "FINALIZED";
            }
            else if (!string.IsNullOrEmpty(rawResultStatus))
            {
                resultStatus = rawResultStatus;
            }
            else
            {
                resultStatus = requiresResultVerification ? "PENDING_VERIFY" : "DRAFT";
            }

            var finalizedAt = result.FinalizedAt
                ?? latestVersion?.VerifiedAt
                ?? (isResultFinalized ? (queueEntry?.CompletedAt ?? latestVersion?.EnteredAt) : null);

            return new ResolvedResultState(
                HasResult: true,
                IsResultReady: isResultReady,
                IsResultFinalized: isResultFinalized,
                ResultStatus: resultStatus,
                ResultFinalizedAt: finalizedAt);
        }

        var isOrderOrQueueCancelled = rawOrderStatus == "CANCELLED" || normalizedQueueStatus == "CANCELLED";
        var isExecutionCompletedWithoutResult = !isOrderOrQueueCancelled &&
            (rawOrderStatus == "COMPLETED" || normalizedQueueStatus == "COMPLETED");
        return new ResolvedResultState(
            HasResult: false,
            IsResultReady: false,
            IsResultFinalized: false,
            ResultStatus: isOrderOrQueueCancelled
                ? "CANCELLED"
                : (isExecutionCompletedWithoutResult ? "PERFORMED_AWAITING_RESULT" : "PENDING"),
            ResultFinalizedAt: null);
    }

    private static string ResolveEffectiveOrderStatus(
        DiagnosticOrder order,
        string rawOrderStatus,
        string? normalizedQueueStatus,
        string normalizedVisitStatus,
        bool isResultFinalized,
        bool hasResult)
    {
        if (rawOrderStatus == "CANCELLED" ||
            normalizedQueueStatus == "CANCELLED" ||
            normalizedVisitStatus == "CANCELLED")
        {
            return "CANCELLED";
        }

        if (isResultFinalized ||
            rawOrderStatus is "COMPLETED" or "DONE" or "FINALIZED" or "VERIFIED" ||
            normalizedQueueStatus == "COMPLETED")
        {
            return "COMPLETED";
        }

        if (rawOrderStatus == "IN_PROGRESS" ||
            normalizedQueueStatus == "IN_PROGRESS" ||
            hasResult)
        {
            return "IN_PROGRESS";
        }

        if (rawOrderStatus == "CONFIRMED" ||
            order.ConfirmedAt.HasValue ||
            order.ConfirmedByStaffId.HasValue ||
            normalizedQueueStatus is "READY" or "CALLED")
        {
            return "CONFIRMED";
        }

        return "ORDERED";
    }

    private async Task<IReadOnlyList<DiagnosticResultHistoryItemDto>> BuildResultHistoryAsync(
        DiagnosticOrder order,
        DiagnosticResultEntryItemDto itemDto,
        OrderLookupBundle lookupBundle,
        CancellationToken ct)
    {
        var historyItems = new List<DiagnosticResultHistoryItemDto>();
        var orderIdString = order.Id.ToString(CultureInfo.InvariantCulture);
        var resultIdString = itemDto.ResultId?.ToString(CultureInfo.InvariantCulture);

        try
        {
            var logs = await _db.AuditLogs
                .AsNoTracking()
                .Where(a =>
                    (a.EntityType == DiagnosticResultEntityType &&
                     resultIdString != null &&
                     a.EntityId == resultIdString) ||
                    (a.EntityType == DiagnosticOrderEntityType &&
                     a.EntityId == orderIdString &&
                     (a.Action == DiagnosticResultEnteredAction ||
                      a.Action == DiagnosticResultFinalizedAction ||
                      a.Action == DiagnosticResultVerifiedAction ||
                      a.Action == DiagnosticResultAmendedAction)))
                .OrderByDescending(a => a.OccurredAt)
                .ThenByDescending(a => a.Id)
                .ToListAsync(ct);

            foreach (var log in logs)
            {
                int? versionNo = null;
                string? resultStatus = null;
                bool? isFinalized = null;
                string? resultText = null;
                string? conclusion = null;
                string? reportFileUrl = null;
                string? actorStaffCode = null;
                string? actorStaffName = null;
                long? parsedResultId = itemDto.ResultId;

                if (!string.IsNullOrWhiteSpace(log.ChangeData))
                {
                    try
                    {
                        using var doc = JsonDocument.Parse(log.ChangeData);
                        if (doc.RootElement.ValueKind == JsonValueKind.Object)
                        {
                            var root = doc.RootElement;
                            if (root.TryGetProperty("resultId", out var rIdProp) &&
                                rIdProp.ValueKind == JsonValueKind.Number &&
                                rIdProp.TryGetInt64(out var rIdVal))
                            {
                                parsedResultId = rIdVal;
                            }

                            if (root.TryGetProperty("versionNo", out var vProp) &&
                                vProp.ValueKind == JsonValueKind.Number &&
                                vProp.TryGetInt32(out var vVal))
                            {
                                versionNo = vVal;
                            }

                            if (root.TryGetProperty("resultStatus", out var rsProp) &&
                                rsProp.ValueKind == JsonValueKind.String)
                            {
                                resultStatus = rsProp.GetString();
                            }

                            if (root.TryGetProperty("isFinalized", out var finProp) &&
                                finProp.ValueKind is JsonValueKind.True or JsonValueKind.False)
                            {
                                isFinalized = finProp.GetBoolean();
                            }

                            if (root.TryGetProperty("resultText", out var rtProp) &&
                                rtProp.ValueKind == JsonValueKind.String)
                            {
                                resultText = rtProp.GetString();
                            }

                            if (root.TryGetProperty("conclusion", out var concProp) &&
                                concProp.ValueKind == JsonValueKind.String)
                            {
                                conclusion = concProp.GetString();
                            }

                            if (root.TryGetProperty("reportFileUrl", out var urlProp) &&
                                urlProp.ValueKind == JsonValueKind.String)
                            {
                                reportFileUrl = urlProp.GetString();
                            }

                            if (root.TryGetProperty("enteredByStaffCode", out var scProp) &&
                                scProp.ValueKind == JsonValueKind.String)
                            {
                                actorStaffCode = scProp.GetString();
                            }

                            if (root.TryGetProperty("enteredByStaffName", out var snProp) &&
                                snProp.ValueKind == JsonValueKind.String)
                            {
                                actorStaffName = snProp.GetString();
                            }
                        }
                    }
                    catch (JsonException)
                    {
                        // Ignore malformed audit JSON
                    }
                }

                var effectiveIsFinalized = isFinalized
                    ?? string.Equals(log.Action, DiagnosticResultFinalizedAction, StringComparison.OrdinalIgnoreCase);
                var effectiveResultStatus = !string.IsNullOrWhiteSpace(resultStatus)
                    ? resultStatus!
                    : (effectiveIsFinalized ? "FINALIZED" : "DRAFT");

                historyItems.Add(new DiagnosticResultHistoryItemDto(
                    AuditLogId: log.Id,
                    OrderId: order.Id,
                    OrderCode: itemDto.OrderCode,
                    ResultId: parsedResultId,
                    VersionNo: versionNo,
                    Action: log.Action,
                    ResultStatus: effectiveResultStatus,
                    IsFinalized: effectiveIsFinalized,
                    ResultText: resultText,
                    Conclusion: conclusion,
                    ReportFileUrl: reportFileUrl,
                    Reason: log.Reason,
                    ActorUserId: log.ActorUserId,
                    ActorStaffCode: actorStaffCode,
                    ActorStaffName: actorStaffName,
                    OccurredAtUtc: log.OccurredAt));
            }
        }
        catch (NotSupportedException)
        {
            // Ignore when AuditLogs DbSet is not configured
        }

        var loggedVersions = historyItems
            .Where(h => h.VersionNo.HasValue)
            .Select(h => h.VersionNo!.Value)
            .ToHashSet();

        foreach (var v in itemDto.Versions)
        {
            if (loggedVersions.Contains(v.VersionNo))
            {
                continue;
            }

            var isFin = v.IsFinalized;
            var status = isFin ? itemDto.ResultStatus : (itemDto.RequiresResultVerification ? "PENDING_VERIFY" : "DRAFT");
            var occurredLocal = v.VerifiedAt ?? v.EnteredAt ?? itemDto.OrderedAt;
            var occurredUtc = HospitalClock.ConvertHospitalLocalToUtc(occurredLocal);

            historyItems.Add(new DiagnosticResultHistoryItemDto(
                AuditLogId: v.VersionId,
                OrderId: order.Id,
                OrderCode: itemDto.OrderCode,
                ResultId: v.ResultId,
                VersionNo: v.VersionNo,
                Action: isFin ? DiagnosticResultFinalizedAction : DiagnosticResultEnteredAction,
                ResultStatus: status,
                IsFinalized: isFin,
                ResultText: v.ResultText,
                Conclusion: v.Conclusion,
                ReportFileUrl: v.ReportFileUrl,
                Reason: v.CorrectionReason,
                ActorUserId: null,
                ActorStaffCode: v.VerifiedByStaffCode ?? v.EnteredByStaffCode,
                ActorStaffName: v.VerifiedByStaffName ?? v.EnteredByStaffName,
                OccurredAtUtc: occurredUtc));
        }

        return historyItems
            .OrderByDescending(h => h.VersionNo ?? 0)
            .ThenByDescending(h => h.OccurredAtUtc)
            .ThenByDescending(h => h.AuditLogId)
            .ToList();
    }

    private async Task<DiagnosticOrderClinicalSummaryDto> BuildClinicalSummaryAsync(
        Visit? visit,
        long visitId,
        string visitCode,
        string visitStatus,
        OrderLookupBundle lookupBundle,
        CancellationToken ct)
    {
        if (visit is null || visitId <= 0)
        {
            return new DiagnosticOrderClinicalSummaryDto(
                VisitId: visitId,
                VisitCode: visitCode,
                VisitStatus: visitStatus,
                ReasonForVisit: null,
                PresentingComplaint: null,
                ClinicalFindings: null,
                PrimaryDiagnosisCode: null,
                PrimaryDiagnosisName: null,
                ClinicalDiagnosis: null);
        }

        lookupBundle.LatestRevisionByVisitId.TryGetValue(visit.Id, out var latestRevision);

        VisitDiagnosis? primaryDx = null;
        try
        {
            primaryDx = await _db.VisitDiagnoses
                .AsNoTracking()
                .Where(d => d.VisitId == visit.Id)
                .OrderByDescending(d => d.IsPrimary == true)
                .ThenByDescending(d => d.RecordedAt)
                .ThenByDescending(d => d.Id)
                .FirstOrDefaultAsync(ct);
        }
        catch (NotSupportedException)
        {
            primaryDx = null;
        }

        return new DiagnosticOrderClinicalSummaryDto(
            VisitId: visit.Id,
            VisitCode: visitCode,
            VisitStatus: visitStatus,
            ReasonForVisit: visit.ReasonForVisit,
            PresentingComplaint: latestRevision?.PresentingComplaint ?? visit.ReasonForVisit,
            ClinicalFindings: latestRevision?.ClinicalFindings,
            PrimaryDiagnosisCode: primaryDx?.CodeSnapshot,
            PrimaryDiagnosisName: primaryDx?.NameSnapshot,
            ClinicalDiagnosis: primaryDx?.ClinicalDiagnosis ?? latestRevision?.ClinicalConclusion);
    }

    private async Task<DiagnosticStaffAccessContext> EnsureDiagnosticStaffAccessAsync(
        long actorUserId,
        DateTime nowUtc,
        bool requireResultWritePermission,
        CancellationToken ct)
    {
        if (actorUserId <= 0)
        {
            throw new UnauthorizedAccessException("Thông tin định danh người dùng không hợp lệ.");
        }

        var actorUser = await _db.Users
            .AsNoTracking()
            .FirstOrDefaultAsync(u => u.Id == actorUserId, ct)
            ?? throw new NotFoundException("User", actorUserId);

        if (actorUser.AccountStatus != AccountStatus.ACTIVE)
        {
            throw new ForbiddenException("Tài khoản nhân viên cận lâm sàng không ở trạng thái hoạt động.");
        }

        if (actorUser.LockedUntil.HasValue && actorUser.LockedUntil.Value > nowUtc)
        {
            throw new ForbiddenException("Tài khoản nhân viên cận lâm sàng đang bị tạm khóa.");
        }

        var allRoles = await _db.Roles
            .AsNoTracking()
            .OrderBy(r => r.Id)
            .ToListAsync(ct);

        var actorRoleIds = (await _db.UserRoles
            .AsNoTracking()
            .Where(ur => ur.UserId == actorUserId)
            .Select(ur => ur.RoleId)
            .ToListAsync(ct))
            .ToHashSet();

        var actorRoleCodes = allRoles
            .Where(r => actorRoleIds.Contains(r.Id))
            .Select(r => r.Code)
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .OrderBy(c => c, StringComparer.Ordinal)
            .ToList();

        if (!actorRoleCodes.Any(c => string.Equals(c, DiagnosticStaffRoleCode, StringComparison.OrdinalIgnoreCase)))
        {
            throw new ForbiddenException("Người dùng không có quyền thực hiện nghiệp vụ Cận lâm sàng.");
        }

        var actorStaff = await _db.Staff
            .AsNoTracking()
            .FirstOrDefaultAsync(s => s.UserId == actorUserId, ct);

        if (actorStaff is null || !actorStaff.HospitalId.HasValue)
        {
            throw new ForbiddenException("Tài khoản nhân viên cận lâm sàng chưa được gán cơ sở y tế.");
        }

        if (!string.Equals(actorStaff.Status, "ACTIVE", StringComparison.OrdinalIgnoreCase))
        {
            throw new ForbiddenException("Hồ sơ nhân sự của nhân viên cận lâm sàng đã ngừng hoạt động.");
        }

        var hospitalId = actorStaff.HospitalId.Value;
        var hospital = await _db.Hospitals
            .AsNoTracking()
            .FirstOrDefaultAsync(h => h.Id == hospitalId, ct)
            ?? throw new NotFoundException("Hospital", hospitalId);

        if (hospital.IsActive == false)
        {
            throw new ForbiddenException("Cơ sở y tế được gán cho nhân viên cận lâm sàng hiện đang ngừng hoạt động.");
        }

        var departments = await _db.Departments
            .AsNoTracking()
            .Where(d => d.HospitalId == hospitalId)
            .OrderBy(d => d.Id)
            .ToListAsync(ct);

        var departmentsById = departments.ToDictionary(d => d.Id);

        Department? staffDept = null;
        if (actorStaff.DepartmentId.HasValue &&
            departmentsById.TryGetValue(actorStaff.DepartmentId.Value, out staffDept) &&
            staffDept.IsActive == false)
        {
            throw new ForbiddenException("Khoa cận lâm sàng được phân công hiện đang ngừng hoạt động.");
        }

        var departmentName = !string.IsNullOrWhiteSpace(staffDept?.Name)
            ? staffDept.Name
            : departments
                .FirstOrDefault(d => string.Equals(d.DepartmentCode, "DIA", StringComparison.OrdinalIgnoreCase))
                ?.Name ?? DefaultDepartmentName;

        var allPermissions = await _db.Permissions
            .AsNoTracking()
            .ToListAsync(ct);

        var allRolePermissions = await _db.RolePermissions
            .AsNoTracking()
            .ToListAsync(ct);

        var permissionsById = allPermissions.ToDictionary(p => p.Id, p => p.Code);

        var actorPermissionCodes = allRolePermissions
            .Where(rp => actorRoleIds.Contains(rp.RoleId) && permissionsById.ContainsKey(rp.PermissionId))
            .Select(rp => permissionsById[rp.PermissionId])
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .OrderBy(code => code, StringComparer.Ordinal)
            .ToList();

        var hasAnyDiagnosticPermission = actorPermissionCodes.Any(code =>
            AllowedReadPermissions.Any(allowed => string.Equals(code, allowed, StringComparison.OrdinalIgnoreCase)));

        if (!hasAnyDiagnosticPermission)
        {
            throw new ForbiddenException("Nhân viên cận lâm sàng không có quyền truy cập danh sách kết quả cận lâm sàng.");
        }

        var hasResultWritePermission = actorPermissionCodes.Any(code =>
            string.Equals(code, DiagnosticResultWritePermissionCode, StringComparison.OrdinalIgnoreCase));

        if (requireResultWritePermission && !hasResultWritePermission)
        {
            throw new ForbiddenException(
                "Nhân viên cận lâm sàng không có quyền nhập và trả kết quả cận lâm sàng.");
        }

        var fullName = !string.IsNullOrWhiteSpace(actorStaff.FullName)
            ? actorStaff.FullName
            : actorUser.Email;

        var staffProfile = new DiagnosticStaffProfileDto(
            UserId: actorUser.Id,
            Email: actorUser.Email,
            FullName: fullName,
            StaffCode: actorStaff.StaffCode,
            HospitalId: hospital.Id,
            HospitalCode: hospital.HospitalCode,
            HospitalName: hospital.Name,
            DepartmentId: actorStaff.DepartmentId,
            DepartmentName: departmentName,
            Roles: actorRoleCodes,
            Permissions: actorPermissionCodes);

        return new DiagnosticStaffAccessContext(
            Hospital: hospital,
            Staff: actorStaff,
            DepartmentName: departmentName,
            HasResultWritePermission: hasResultWritePermission,
            Profile: staffProfile);
    }

    private static ParsedOrderIdentifier ResolveTargetIdentifier(
        string? orderIdOrCode,
        long? orderId,
        string? orderCode)
    {
        if (orderId is <= 0)
        {
            throw new ValidationException("ID phiếu chỉ định cận lâm sàng phải lớn hơn 0.");
        }

        if (!string.IsNullOrWhiteSpace(orderIdOrCode))
        {
            return ParseOrderIdentifier(orderIdOrCode);
        }

        if (!string.IsNullOrWhiteSpace(orderCode))
        {
            return ParseOrderIdentifier(orderCode);
        }

        if (orderId.HasValue)
        {
            return new ParsedOrderIdentifier(
                OrderId: orderId.Value,
                ResultId: null,
                QueueEntryId: null,
                VisitId: null,
                Code: null,
                RawInput: orderId.Value.ToString(CultureInfo.InvariantCulture));
        }

        throw new ValidationException("Vui lòng cung cấp mã hoặc ID phiếu chỉ định cận lâm sàng cần nhập kết quả.");
    }

    private static ParsedOrderIdentifier ParseOrderIdentifier(string? rawIdOrCode)
    {
        if (string.IsNullOrWhiteSpace(rawIdOrCode))
        {
            throw new ValidationException("Mã định danh phiếu chỉ định cận lâm sàng không hợp lệ.");
        }

        var trimmed = rawIdOrCode.Trim();
        if (trimmed.StartsWith('#'))
        {
            trimmed = trimmed[1..].Trim();
        }

        if (string.IsNullOrWhiteSpace(trimmed) ||
            trimmed.Length > 40 ||
            trimmed.Contains('<') ||
            trimmed.Contains('>'))
        {
            throw new ValidationException("Mã định danh phiếu chỉ định cận lâm sàng không hợp lệ.");
        }

        if (trimmed.StartsWith("do-", StringComparison.OrdinalIgnoreCase) ||
            trimmed.StartsWith("do_", StringComparison.OrdinalIgnoreCase) ||
            trimmed.StartsWith("pr-", StringComparison.OrdinalIgnoreCase) ||
            trimmed.StartsWith("pr_", StringComparison.OrdinalIgnoreCase))
        {
            var numPart = trimmed[3..];
            if (long.TryParse(numPart, NumberStyles.Integer, CultureInfo.InvariantCulture, out var doId))
            {
                if (doId <= 0)
                {
                    throw new ValidationException("ID phiếu chỉ định cận lâm sàng phải lớn hơn 0.");
                }

                return new ParsedOrderIdentifier(
                    OrderId: doId,
                    ResultId: null,
                    QueueEntryId: null,
                    VisitId: null,
                    Code: null,
                    RawInput: rawIdOrCode.Trim());
            }

            throw new ValidationException("Mã định danh phiếu chỉ định cận lâm sàng không hợp lệ.");
        }

        if (trimmed.StartsWith("dr-", StringComparison.OrdinalIgnoreCase) ||
            trimmed.StartsWith("dr_", StringComparison.OrdinalIgnoreCase))
        {
            var numPart = trimmed[3..];
            if (long.TryParse(numPart, NumberStyles.Integer, CultureInfo.InvariantCulture, out var drId))
            {
                if (drId <= 0)
                {
                    throw new ValidationException("ID kết quả cận lâm sàng phải lớn hơn 0.");
                }

                return new ParsedOrderIdentifier(
                    OrderId: null,
                    ResultId: drId,
                    QueueEntryId: null,
                    VisitId: null,
                    Code: null,
                    RawInput: rawIdOrCode.Trim());
            }

            throw new ValidationException("Mã định danh kết quả cận lâm sàng không hợp lệ.");
        }

        if (trimmed.StartsWith("q-", StringComparison.OrdinalIgnoreCase) ||
            trimmed.StartsWith("q_", StringComparison.OrdinalIgnoreCase))
        {
            var numPart = trimmed[2..];
            if (long.TryParse(numPart, NumberStyles.Integer, CultureInfo.InvariantCulture, out var qId))
            {
                if (qId <= 0)
                {
                    throw new ValidationException("ID hàng đợi cận lâm sàng phải lớn hơn 0.");
                }

                return new ParsedOrderIdentifier(
                    OrderId: null,
                    ResultId: null,
                    QueueEntryId: qId,
                    VisitId: null,
                    Code: null,
                    RawInput: rawIdOrCode.Trim());
            }

            throw new ValidationException("Mã định danh phiếu chỉ định cận lâm sàng không hợp lệ.");
        }

        if ((trimmed.StartsWith("vis-", StringComparison.OrdinalIgnoreCase) ||
             trimmed.StartsWith("vis_", StringComparison.OrdinalIgnoreCase)) &&
            !trimmed[4..].Contains('-') &&
            !trimmed[4..].Contains('_'))
        {
            var numPart = trimmed[4..];
            if (long.TryParse(numPart, NumberStyles.Integer, CultureInfo.InvariantCulture, out var vId))
            {
                if (vId <= 0)
                {
                    throw new ValidationException("ID lượt khám phải lớn hơn 0.");
                }

                return new ParsedOrderIdentifier(
                    OrderId: null,
                    ResultId: null,
                    QueueEntryId: null,
                    VisitId: vId,
                    Code: null,
                    RawInput: rawIdOrCode.Trim());
            }

            throw new ValidationException("Mã định danh phiếu chỉ định cận lâm sàng không hợp lệ.");
        }

        var isNumericCandidate = trimmed.All(char.IsDigit) ||
            (trimmed.StartsWith('-') && trimmed.Length > 1 && trimmed[1..].All(char.IsDigit));

        if (isNumericCandidate)
        {
            if (!long.TryParse(trimmed, NumberStyles.Integer, CultureInfo.InvariantCulture, out var parsedId) ||
                parsedId <= 0)
            {
                throw new ValidationException("ID phiếu chỉ định cận lâm sàng phải lớn hơn 0.");
            }

            return new ParsedOrderIdentifier(
                OrderId: parsedId,
                ResultId: null,
                QueueEntryId: null,
                VisitId: null,
                Code: null,
                RawInput: rawIdOrCode.Trim());
        }

        foreach (var ch in trimmed)
        {
            var isValidChar = (ch >= 'a' && ch <= 'z') ||
                              (ch >= 'A' && ch <= 'Z') ||
                              (ch >= '0' && ch <= '9') ||
                              ch is '-' or '_';
            if (!isValidChar)
            {
                throw new ValidationException("Mã định danh phiếu chỉ định cận lâm sàng không hợp lệ.");
            }
        }

        return new ParsedOrderIdentifier(
            OrderId: null,
            ResultId: null,
            QueueEntryId: null,
            VisitId: null,
            Code: trimmed.ToUpperInvariant(),
            RawInput: rawIdOrCode.Trim());
    }

    private async Task<DiagnosticOrder> ResolveDiagnosticOrderAsync(
        ParsedOrderIdentifier identifier,
        long hospitalId,
        DateOnly referenceDate,
        bool asTracking,
        CancellationToken ct)
    {
        IQueryable<DiagnosticOrder> query;
        try
        {
            query = asTracking
                ? _db.DiagnosticOrders
                : _db.DiagnosticOrders.AsNoTracking();
        }
        catch (NotSupportedException)
        {
            throw new NotFoundException("DiagnosticOrder", identifier.RawInput);
        }

        if (identifier.OrderId.HasValue)
        {
            var byId = await query.FirstOrDefaultAsync(o => o.Id == identifier.OrderId.Value, ct);
            return byId ?? throw new NotFoundException("DiagnosticOrder", identifier.RawInput);
        }

        if (identifier.ResultId.HasValue)
        {
            long? orderIdFromResult = null;
            try
            {
                var foundResult = await _db.DiagnosticResults
                    .AsNoTracking()
                    .FirstOrDefaultAsync(r => r.Id == identifier.ResultId.Value, ct);
                orderIdFromResult = foundResult?.DiagnosticOrderId;
            }
            catch (NotSupportedException)
            {
                orderIdFromResult = null;
            }

            var targetOrderId = orderIdFromResult ?? identifier.ResultId.Value;
            var byResult = await query.FirstOrDefaultAsync(o => o.Id == targetOrderId, ct);
            return byResult ?? throw new NotFoundException("DiagnosticOrder", identifier.RawInput);
        }

        if (identifier.QueueEntryId.HasValue)
        {
            var byQueueId = await query
                .Where(o => o.QueueEntryId == identifier.QueueEntryId.Value)
                .OrderByDescending(o => o.Id)
                .FirstOrDefaultAsync(ct);

            return byQueueId ?? throw new NotFoundException("DiagnosticOrder", identifier.RawInput);
        }

        if (identifier.VisitId.HasValue)
        {
            return await ResolveBestOrderForVisitAsync(identifier.VisitId.Value, identifier.RawInput, query, ct);
        }

        var code = identifier.Code!;
        var byExactCode = await query
            .FirstOrDefaultAsync(o => o.OrderCode != null && o.OrderCode.ToUpper() == code, ct);
        if (byExactCode is not null)
        {
            return byExactCode;
        }

        if (code.StartsWith("DIA-", StringComparison.OrdinalIgnoreCase) ||
            code.StartsWith("CLS-", StringComparison.OrdinalIgnoreCase))
        {
            var lastDash = code.LastIndexOf('-');
            if (lastDash > 0 &&
                lastDash < code.Length - 1 &&
                long.TryParse(code[(lastDash + 1)..], NumberStyles.Integer, CultureInfo.InvariantCulture, out var candidateId) &&
                candidateId > 0)
            {
                var candidate = await query.FirstOrDefaultAsync(o => o.Id == candidateId, ct);
                if (candidate is not null)
                {
                    var orderDate = candidate.OrderedAt.HasValue
                        ? DateOnly.FromDateTime(candidate.OrderedAt.Value)
                        : referenceDate;
                    var formattedByRef = FormatOrderCode(candidate, referenceDate);
                    var formattedByOrderedAt = $"DIA-{orderDate:yyyyMM}-{candidate.Id:D4}";
                    var formattedClsByRef = $"CLS-{referenceDate:yyyy}-{candidate.Id:D4}";
                    var formattedClsByOrderedAt = $"CLS-{orderDate:yyyy}-{candidate.Id:D4}";

                    if (string.Equals(formattedByRef, code, StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(formattedByOrderedAt, code, StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(formattedClsByRef, code, StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(formattedClsByOrderedAt, code, StringComparison.OrdinalIgnoreCase))
                    {
                        return candidate;
                    }
                }
            }
        }

        if (code.StartsWith("VIS-", StringComparison.OrdinalIgnoreCase))
        {
            var resolvedVisit = await ResolveVisitByCodeAsync(code, referenceDate, ct);
            if (resolvedVisit is not null)
            {
                return await ResolveBestOrderForVisitAsync(resolvedVisit.Id, identifier.RawInput, query, ct);
            }
        }

        if (code.Length >= 2 &&
            code[0] == 'C' &&
            code[1..].All(char.IsDigit) &&
            int.TryParse(code[1..], NumberStyles.Integer, CultureInfo.InvariantCulture, out var ticketNum) &&
            ticketNum > 0)
        {
            var hospitalDiagServicePointIds = (await TryLoadHospitalDiagnosticServicePointsAsync(hospitalId, ct))
                .Select(sp => sp.Id)
                .ToHashSet();

            var candidateQueueEntries = await _db.QueueEntries
                .AsNoTracking()
                .Where(q =>
                    q.QueueNumber == ticketNum &&
                    q.QueueType != null &&
                    q.QueueType.ToUpper() == "DIAGNOSTIC")
                .OrderByDescending(q => q.QueueDate)
                .ThenByDescending(q => q.Id)
                .ToListAsync(ct);

            var matchingQueueIds = candidateQueueEntries
                .Where(q =>
                    hospitalDiagServicePointIds.Count == 0 ||
                    (q.CurrentServicePointId.HasValue && hospitalDiagServicePointIds.Contains(q.CurrentServicePointId.Value)) ||
                    (q.ServicePointId.HasValue && hospitalDiagServicePointIds.Contains(q.ServicePointId.Value)))
                .Select(q => q.Id)
                .ToList();

            if (matchingQueueIds.Count > 0)
            {
                var ticketCandidates = await query
                    .Where(o => o.QueueEntryId.HasValue && matchingQueueIds.Contains(o.QueueEntryId.Value))
                    .ToListAsync(ct);

                var byTicket = ticketCandidates
                    .OrderBy(o => matchingQueueIds.IndexOf(o.QueueEntryId!.Value))
                    .ThenByDescending(o => o.OrderedAt ?? DateTime.MinValue)
                    .ThenByDescending(o => o.Id)
                    .FirstOrDefault();

                if (byTicket is not null)
                {
                    return byTicket;
                }
            }
        }

        throw new NotFoundException("DiagnosticOrder", identifier.RawInput);
    }

    private async Task<Visit?> ResolveVisitByCodeAsync(
        string visitCode,
        DateOnly referenceDate,
        CancellationToken ct)
    {
        var normalized = visitCode.Trim().ToUpperInvariant();
        var byExact = await _db.Visits
            .AsNoTracking()
            .FirstOrDefaultAsync(v => v.VisitCode != null && v.VisitCode.ToUpper() == normalized, ct);
        if (byExact is not null)
        {
            return byExact;
        }

        var lastDash = normalized.LastIndexOf('-');
        if (lastDash > 0 &&
            lastDash < normalized.Length - 1 &&
            long.TryParse(normalized[(lastDash + 1)..], NumberStyles.Integer, CultureInfo.InvariantCulture, out var candidateVisitId) &&
            candidateVisitId > 0)
        {
            var candidateVisit = await _db.Visits
                .AsNoTracking()
                .FirstOrDefaultAsync(v => v.Id == candidateVisitId, ct);
            if (candidateVisit is not null)
            {
                var formattedByRef = FormatVisitCode(candidateVisit, referenceDate);
                var visitDate = candidateVisit.CheckedInAt.HasValue
                    ? DateOnly.FromDateTime(candidateVisit.CheckedInAt.Value)
                    : referenceDate;
                var formattedByCheckedIn = $"VIS-{visitDate:yyyyMM}-{candidateVisit.Id:D4}";
                if (string.Equals(formattedByRef, normalized, StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(formattedByCheckedIn, normalized, StringComparison.OrdinalIgnoreCase))
                {
                    return candidateVisit;
                }
            }
        }

        return null;
    }

    private async Task<DiagnosticOrder> ResolveBestOrderForVisitAsync(
        long visitId,
        string rawInput,
        IQueryable<DiagnosticOrder> query,
        CancellationToken ct)
    {
        var visitOrders = await query
            .Where(o => o.VisitId == visitId)
            .ToListAsync(ct);

        if (visitOrders.Count == 0)
        {
            throw new NotFoundException("DiagnosticOrder", rawInput);
        }

        var queueEntryIds = visitOrders
            .Where(o => o.QueueEntryId.HasValue)
            .Select(o => o.QueueEntryId!.Value)
            .Distinct()
            .ToList();

        var queueEntriesById = queueEntryIds.Count > 0
            ? await _db.QueueEntries
                .AsNoTracking()
                .Where(q => queueEntryIds.Contains(q.Id))
                .ToDictionaryAsync(q => q.Id, ct)
            : new Dictionary<long, QueueEntry>();

        var (resultsByOrderId, versionsByResultId) = await TryLoadResultsAndVersionsAsync(visitOrders, ct);

        var eligibleForEntry = visitOrders
            .Where(o =>
            {
                var rawStatus = NormalizeOrderStatus(o.Status);
                if (rawStatus == "CANCELLED")
                {
                    return false;
                }

                var qe = o.QueueEntryId.HasValue && queueEntriesById.TryGetValue(o.QueueEntryId.Value, out var foundQe)
                    ? foundQe
                    : null;
                var qStatus = qe is not null ? NormalizeQueueStatus(qe.Status) : null;
                if (qStatus == "CANCELLED")
                {
                    return false;
                }

                resultsByOrderId.TryGetValue(o.Id, out var res);
                var latestVer = res is not null &&
                                versionsByResultId.TryGetValue(res.Id, out var vers) &&
                                vers.Count > 0
                    ? vers[0]
                    : null;

                if (IsDiagnosticResultRowFinalized(res, latestVer))
                {
                    return false;
                }

                return IsOrderExecutionStartedOrCompleted(rawStatus, qStatus, qe, res);
            })
            .OrderByDescending(o => GetPriorityRank(o.Priority))
            .ThenBy(o => o.OrderedAt ?? DateTime.MinValue)
            .ThenBy(o => o.Id)
            .FirstOrDefault();

        if (eligibleForEntry is not null)
        {
            return eligibleForEntry;
        }

        return visitOrders
            .OrderByDescending(o => GetPriorityRank(o.Priority))
            .ThenByDescending(o => o.OrderedAt ?? DateTime.MinValue)
            .ThenByDescending(o => o.Id)
            .First();
    }

    private static ValidatedListFilter ValidateListFilter(GetDiagnosticOrdersForResultEntryRequest request)
    {
        if (request.Limit is < 1 or > 100)
        {
            throw new ValidationException("Số lượng phiếu chỉ định cận lâm sàng hiển thị phải từ 1 đến 100.");
        }

        string? normalizedCategory = null;
        if (!string.IsNullOrWhiteSpace(request.Category) &&
            !string.Equals(request.Category.Trim(), "ALL", StringComparison.OrdinalIgnoreCase))
        {
            var trimmedCategory = request.Category.Trim();
            if (!ValidCategories.Contains(trimmedCategory))
            {
                throw new ValidationException("Nhóm cận lâm sàng lọc không hợp lệ.");
            }

            normalizedCategory = trimmedCategory.ToUpperInvariant();
        }

        string? normalizedStatus = null;
        if (!string.IsNullOrWhiteSpace(request.Status) &&
            !string.Equals(request.Status.Trim(), "ALL", StringComparison.OrdinalIgnoreCase))
        {
            var trimmedStatus = request.Status.Trim();
            if (!ValidListStatuses.Contains(trimmedStatus))
            {
                throw new ValidationException("Trạng thái phiếu chỉ định cận lâm sàng lọc không hợp lệ.");
            }

            var upperStatus = trimmedStatus.ToUpperInvariant();
            normalizedStatus = upperStatus is "PENDING" or "PENDING_CONFIRMATION"
                ? "ORDERED"
                : upperStatus;
        }

        string? normalizedResultStatus = null;
        if (!string.IsNullOrWhiteSpace(request.ResultStatus) &&
            !string.Equals(request.ResultStatus.Trim(), "ALL", StringComparison.OrdinalIgnoreCase))
        {
            var trimmedResultStatus = request.ResultStatus.Trim();
            if (!ValidResultStatuses.Contains(trimmedResultStatus))
            {
                throw new ValidationException("Trạng thái kết quả cận lâm sàng lọc không hợp lệ.");
            }

            normalizedResultStatus = trimmedResultStatus.ToUpperInvariant();
        }

        string? normalizedQueueStatus = null;
        if (!string.IsNullOrWhiteSpace(request.QueueStatus) &&
            !string.Equals(request.QueueStatus.Trim(), "ALL", StringComparison.OrdinalIgnoreCase))
        {
            var trimmedQueueStatus = request.QueueStatus.Trim();
            if (!ValidQueueStatuses.Contains(trimmedQueueStatus))
            {
                throw new ValidationException("Trạng thái hàng đợi cận lâm sàng lọc không hợp lệ.");
            }

            normalizedQueueStatus = trimmedQueueStatus.ToUpperInvariant();
        }

        string? normalizedPriority = null;
        if (!string.IsNullOrWhiteSpace(request.Priority) &&
            !string.Equals(request.Priority.Trim(), "ALL", StringComparison.OrdinalIgnoreCase))
        {
            var trimmedPriority = request.Priority.Trim();
            if (!ValidPriorities.Contains(trimmedPriority))
            {
                throw new ValidationException("Mức độ ưu tiên lọc không hợp lệ.");
            }

            var upperPriority = trimmedPriority.ToUpperInvariant();
            normalizedPriority = upperPriority is "STANDARD" or "ROUTINE"
                ? "NORMAL"
                : upperPriority;
        }

        if (request.VisitId is <= 0)
        {
            throw new ValidationException("ID lượt khám (VisitId) phải lớn hơn 0.");
        }

        if (request.ServiceId is <= 0)
        {
            throw new ValidationException("ID dịch vụ cận lâm sàng (ServiceId) phải lớn hơn 0.");
        }

        if (request.RoomId is <= 0)
        {
            throw new ValidationException("ID phòng thực hiện (RoomId) phải lớn hơn 0.");
        }

        if (request.ServicePointId is <= 0)
        {
            throw new ValidationException("ID điểm phục vụ (ServicePointId) phải lớn hơn 0.");
        }

        string? normalizedVisitCode = null;
        if (!string.IsNullOrWhiteSpace(request.VisitCode))
        {
            normalizedVisitCode = request.VisitCode.Trim();
            if (normalizedVisitCode.Length > 40 ||
                normalizedVisitCode.Contains('<') ||
                normalizedVisitCode.Contains('>'))
            {
                throw new ValidationException("Mã lượt khám lọc không hợp lệ.");
            }
        }

        string? normalizedKeyword = null;
        if (!string.IsNullOrWhiteSpace(request.Keyword))
        {
            normalizedKeyword = request.Keyword.Trim();
            if (normalizedKeyword.Length > 100 ||
                normalizedKeyword.Contains('<') ||
                normalizedKeyword.Contains('>'))
            {
                throw new ValidationException("Từ khóa tìm kiếm phiếu chỉ định cận lâm sàng không hợp lệ.");
            }
        }

        return new ValidatedListFilter(
            Status: normalizedStatus,
            ResultStatus: normalizedResultStatus,
            QueueStatus: normalizedQueueStatus,
            Category: normalizedCategory,
            Priority: normalizedPriority,
            VisitId: request.VisitId,
            VisitCode: normalizedVisitCode,
            ServiceId: request.ServiceId,
            RoomId: request.RoomId,
            ServicePointId: request.ServicePointId,
            ReadyForResultEntryOnly: request.ReadyForResultEntryOnly,
            PendingFinalizationOnly: request.PendingFinalizationOnly,
            Keyword: normalizedKeyword,
            Limit: request.Limit);
    }

    private static ValidatedUpdateDiagnosticResultInput ValidateUpdateResultRequest(UpdateDiagnosticResultRequest request)
    {
        if (request.ExpectedStateVersion is <= 0)
        {
            throw new ValidationException("ExpectedStateVersion phải lớn hơn hoặc bằng 1.");
        }

        if (string.IsNullOrWhiteSpace(request.ResultText))
        {
            throw new ValidationException("Nội dung kết quả cận lâm sàng (ResultText) không được để trống.");
        }

        var trimmedResultText = request.ResultText.Trim();
        if (trimmedResultText.Length < 3)
        {
            throw new ValidationException("Nội dung kết quả cận lâm sàng (ResultText) phải có ít nhất 3 ký tự.");
        }

        if (trimmedResultText.Length > 5000)
        {
            throw new ValidationException("Nội dung kết quả cận lâm sàng (ResultText) không được vượt quá 5000 ký tự.");
        }

        if (trimmedResultText.Contains('<') || trimmedResultText.Contains('>'))
        {
            throw new ValidationException("Nội dung kết quả cận lâm sàng chứa ký tự không hợp lệ.");
        }

        if (string.IsNullOrWhiteSpace(request.Conclusion))
        {
            throw new ValidationException("Kết luận cận lâm sàng (Conclusion) không được để trống.");
        }

        var trimmedConclusion = request.Conclusion.Trim();
        if (trimmedConclusion.Length < 3)
        {
            throw new ValidationException("Kết luận cận lâm sàng (Conclusion) phải có ít nhất 3 ký tự.");
        }

        if (trimmedConclusion.Length > 500)
        {
            throw new ValidationException("Kết luận cận lâm sàng (Conclusion) không được vượt quá 500 ký tự.");
        }

        if (trimmedConclusion.Contains('<') || trimmedConclusion.Contains('>'))
        {
            throw new ValidationException("Kết luận cận lâm sàng chứa ký tự không hợp lệ.");
        }

        var reportFileUrlSpecified = request.ReportFileUrl is not null;
        var normalizedReportFileUrl = reportFileUrlSpecified
            ? DiagnosticOrderLifecycleHelper.ValidateInternalReportFileUrl(request.ReportFileUrl)
            : null;

        var rawCorrectionReason = FirstNonEmpty(request.CorrectionReason, request.AmendmentReason);
        if (string.IsNullOrWhiteSpace(rawCorrectionReason))
        {
            throw new ValidationException("Lý do sửa kết quả cận lâm sàng (CorrectionReason) không được để trống.");
        }

        var normalizedCorrectionReason = rawCorrectionReason.Trim();
        if (normalizedCorrectionReason.Length < 5)
        {
            throw new ValidationException("Lý do sửa kết quả cận lâm sàng (CorrectionReason) phải có ít nhất 5 ký tự.");
        }

        if (normalizedCorrectionReason.Length > 500)
        {
            throw new ValidationException("Lý do sửa kết quả cận lâm sàng (CorrectionReason) không được vượt quá 500 ký tự.");
        }

        if (normalizedCorrectionReason.Contains('<') || normalizedCorrectionReason.Contains('>'))
        {
            throw new ValidationException("Lý do sửa kết quả cận lâm sàng chứa ký tự không hợp lệ.");
        }

        return new ValidatedUpdateDiagnosticResultInput(
            ResultText: trimmedResultText,
            Conclusion: trimmedConclusion,
            ReportFileUrlSpecified: reportFileUrlSpecified,
            ReportFileUrl: normalizedReportFileUrl,
            CorrectionReason: normalizedCorrectionReason,
            ExpectedStateVersion: request.ExpectedStateVersion);
    }

    private static string? NormalizeOptionalUrl(string? url)
        => string.IsNullOrWhiteSpace(url) ? null : url.Trim();

    private static ValidatedEnterDiagnosticResultInput ValidateEnterResultRequest(EnterDiagnosticResultRequest request)
    {
        if (request is null)
        {
            throw new ValidationException("Dữ liệu nhập kết quả cận lâm sàng không được để trống.");
        }

        if (request.ExpectedStateVersion is <= 0)
        {
            throw new ValidationException("ExpectedStateVersion phải lớn hơn hoặc bằng 1.");
        }

        var rawResultText = FirstNonEmpty(
            request.ResultText,
            request.Findings,
            request.Description,
            request.ResultSummary);
        if (string.IsNullOrWhiteSpace(rawResultText))
        {
            throw new ValidationException("Nội dung kết quả cận lâm sàng (ResultText) không được để trống.");
        }

        var trimmedResultText = rawResultText.Trim();
        if (trimmedResultText.Length < 3)
        {
            throw new ValidationException("Nội dung kết quả cận lâm sàng (ResultText) phải có ít nhất 3 ký tự.");
        }

        if (trimmedResultText.Length > 5000)
        {
            throw new ValidationException("Nội dung kết quả cận lâm sàng (ResultText) không được vượt quá 5000 ký tự.");
        }

        if (trimmedResultText.Contains('<') || trimmedResultText.Contains('>'))
        {
            throw new ValidationException("Nội dung kết quả cận lâm sàng chứa ký tự không hợp lệ.");
        }

        var rawStatus = FirstNonEmpty(request.ResultStatus, request.Status);
        var normalizedStatusKey = string.IsNullOrWhiteSpace(rawStatus)
            ? string.Empty
            : AppointmentBookingRules.NormalizeStatusKey(rawStatus);

        if (!string.IsNullOrEmpty(normalizedStatusKey))
        {
            if (!ValidWriteResultStatuses.Contains(normalizedStatusKey))
            {
                throw new ValidationException(
                    "Trạng thái kết quả cận lâm sàng không hợp lệ. Chỉ chấp nhận DRAFT, PRELIMINARY, PENDING_VERIFY, FINALIZED hoặc VERIFIED.");
            }

            if (normalizedStatusKey == "COMPLETED")
            {
                normalizedStatusKey = "FINALIZED";
            }
        }

        var explicitFinalize = request.IsFinalized ?? request.Finalize;
        var explicitVerify = request.IsVerified ?? request.Verify;

        if (explicitVerify == true && explicitFinalize == false)
        {
            throw new ValidationException(
                "Không thể đánh dấu đã thẩm định (IsVerified = true) khi kết quả chưa được hoàn tất (IsFinalized = false).");
        }

        if (normalizedStatusKey is "DRAFT" or "PRELIMINARY" or "PENDING_VERIFY" &&
            (explicitFinalize == true || explicitVerify == true))
        {
            throw new ValidationException(
                "Trạng thái kết quả nháp/sơ bộ không tương thích với cờ khóa kết quả cuối (IsFinalized = true).");
        }

        if (normalizedStatusKey is "FINALIZED" or "VERIFIED" && explicitFinalize == false)
        {
            throw new ValidationException(
                "Trạng thái kết quả hoàn tất/đã duyệt không tương thích với cờ IsFinalized = false.");
        }

        var isFinalizingRequest = normalizedStatusKey is "FINALIZED" or "VERIFIED" ||
                                  explicitFinalize == true ||
                                  explicitVerify == true;

        var rawConclusion = FirstNonEmpty(
            request.Conclusion,
            request.Impression,
            request.DiagnosticConclusion);
        string? trimmedConclusion = null;
        if (string.IsNullOrWhiteSpace(rawConclusion))
        {
            if (isFinalizingRequest)
            {
                throw new ValidationException("Kết luận cận lâm sàng (Conclusion) không được để trống khi xác nhận hoàn tất kết quả.");
            }
        }
        else
        {
            trimmedConclusion = rawConclusion.Trim();
            if (trimmedConclusion.Length < 3)
            {
                throw new ValidationException("Kết luận cận lâm sàng (Conclusion) phải có ít nhất 3 ký tự.");
            }

            if (trimmedConclusion.Length > 500)
            {
                throw new ValidationException("Kết luận cận lâm sàng (Conclusion) không được vượt quá 500 ký tự.");
            }

            if (trimmedConclusion.Contains('<') || trimmedConclusion.Contains('>'))
            {
                throw new ValidationException("Kết luận cận lâm sàng chứa ký tự không hợp lệ.");
            }
        }

        var rawReportFileUrl = FirstNonEmpty(
            request.ReportFileUrl,
            request.AttachmentUrl,
            request.FileUrl);
        var normalizedReportFileUrl = DiagnosticOrderLifecycleHelper.ValidateInternalReportFileUrl(rawReportFileUrl);

        var rawCorrectionReason = FirstNonEmpty(
            request.CorrectionReason,
            request.AmendmentReason,
            request.Notes);
        string? normalizedCorrectionReason = null;
        if (!string.IsNullOrWhiteSpace(rawCorrectionReason))
        {
            normalizedCorrectionReason = rawCorrectionReason.Trim();
            if (normalizedCorrectionReason.Length > 500)
            {
                throw new ValidationException("Ghi chú hoặc lý do hiệu chỉnh kết quả không được vượt quá 500 ký tự.");
            }

            if (normalizedCorrectionReason.Contains('<') || normalizedCorrectionReason.Contains('>'))
            {
                throw new ValidationException("Ghi chú hoặc lý do hiệu chỉnh kết quả chứa ký tự không hợp lệ.");
            }
        }

        return new ValidatedEnterDiagnosticResultInput(
            ResultText: trimmedResultText,
            Conclusion: trimmedConclusion,
            ReportFileUrl: normalizedReportFileUrl,
            CorrectionReason: normalizedCorrectionReason,
            StatusKey: normalizedStatusKey,
            ExplicitFinalize: explicitFinalize,
            ExplicitVerify: explicitVerify,
            ExpectedStateVersion: request.ExpectedStateVersion);
    }

    private static (string TargetResultStatus, bool IsFinalized, bool IsVerified) ResolveTargetResultStatus(
        ValidatedEnterDiagnosticResultInput validated,
        bool requiresResultVerification)
    {
        var status = validated.StatusKey;
        var explicitFinalize = validated.ExplicitFinalize;
        var explicitVerify = validated.ExplicitVerify;

        if (status is "DRAFT" or "PRELIMINARY" or "PENDING_VERIFY")
        {
            return (status, false, false);
        }

        if (status == "VERIFIED" || explicitVerify == true)
        {
            return ("VERIFIED", true, true);
        }

        if (status == "FINALIZED" || explicitFinalize == true)
        {
            return ("FINALIZED", true, !requiresResultVerification);
        }

        return ("DRAFT", false, false);
    }

    private static IReadOnlyList<DiagnosticResultEntryItemDto> ApplyListFilters(
        IReadOnlyList<DiagnosticResultEntryItemDto> items,
        ValidatedListFilter filter)
    {
        IEnumerable<DiagnosticResultEntryItemDto> query = items;

        if (filter.ReadyForResultEntryOnly)
        {
            query = query.Where(i => i.CanEnterResult);
        }

        if (filter.PendingFinalizationOnly)
        {
            query = query.Where(i => i.HasResult && !i.IsResultFinalized && i.Status != "CANCELLED");
        }

        if (filter.Status is not null)
        {
            query = query.Where(i =>
                string.Equals(i.Status, filter.Status, StringComparison.OrdinalIgnoreCase) ||
                string.Equals(i.OrderStatus, filter.Status, StringComparison.OrdinalIgnoreCase));
        }

        if (filter.ResultStatus is not null)
        {
            if (string.Equals(filter.ResultStatus, "COMPLETED", StringComparison.OrdinalIgnoreCase))
            {
                query = query.Where(i => i.IsResultFinalized);
            }
            else
            {
                query = query.Where(i =>
                    string.Equals(i.ResultStatus, filter.ResultStatus, StringComparison.OrdinalIgnoreCase));
            }
        }

        if (filter.QueueStatus is not null)
        {
            query = query.Where(i => string.Equals(i.QueueStatus, filter.QueueStatus, StringComparison.OrdinalIgnoreCase));
        }

        if (filter.Category is not null)
        {
            query = query.Where(i => string.Equals(i.Category, filter.Category, StringComparison.OrdinalIgnoreCase));
        }

        if (filter.Priority is not null)
        {
            query = query.Where(i => string.Equals(i.Priority, filter.Priority, StringComparison.OrdinalIgnoreCase));
        }

        if (filter.VisitId.HasValue)
        {
            query = query.Where(i => i.VisitId == filter.VisitId.Value);
        }

        if (filter.VisitCode is not null)
        {
            query = query.Where(i => string.Equals(i.VisitCode, filter.VisitCode, StringComparison.OrdinalIgnoreCase));
        }

        if (filter.ServiceId.HasValue)
        {
            query = query.Where(i => i.ServiceId == filter.ServiceId.Value);
        }

        if (filter.RoomId.HasValue)
        {
            query = query.Where(i => i.RoomId == filter.RoomId.Value);
        }

        if (filter.ServicePointId.HasValue)
        {
            query = query.Where(i => i.ServicePointId == filter.ServicePointId.Value);
        }

        if (filter.Keyword is not null)
        {
            var kw = filter.Keyword;
            query = query.Where(i =>
                i.OrderCode.Contains(kw, StringComparison.OrdinalIgnoreCase) ||
                i.VisitCode.Contains(kw, StringComparison.OrdinalIgnoreCase) ||
                i.Patient.FullName.Contains(kw, StringComparison.OrdinalIgnoreCase) ||
                i.Patient.PatientCode.Contains(kw, StringComparison.OrdinalIgnoreCase) ||
                (i.Patient.Phone is not null && i.Patient.Phone.Contains(kw, StringComparison.OrdinalIgnoreCase)) ||
                i.ServiceName.Contains(kw, StringComparison.OrdinalIgnoreCase) ||
                i.ServiceCode.Contains(kw, StringComparison.OrdinalIgnoreCase) ||
                i.OrderingDoctorName.Contains(kw, StringComparison.OrdinalIgnoreCase) ||
                (i.TicketNo is not null && i.TicketNo.Contains(kw, StringComparison.OrdinalIgnoreCase)) ||
                (i.ResultText is not null && i.ResultText.Contains(kw, StringComparison.OrdinalIgnoreCase)) ||
                (i.Conclusion is not null && i.Conclusion.Contains(kw, StringComparison.OrdinalIgnoreCase)));
        }

        return query
            .OrderByDescending(i => i.CanEnterResult ? 2 : (!i.IsResultFinalized && i.Status != "CANCELLED" ? 1 : 0))
            .ThenByDescending(i => GetPriorityRank(i.Priority))
            .ThenBy(i => i.OrderedAt)
            .ThenByDescending(i => i.OrderId)
            .Take(filter.Limit)
            .ToList();
    }

    private static DiagnosticResultEntrySummaryStatsDto BuildSummaryStats(
        IReadOnlyList<DiagnosticResultEntryItemDto> items)
    {
        var total = items.Count;
        var readyForResultEntry = 0;
        var inProgressExecution = 0;
        var draftOrPreliminary = 0;
        var pendingVerification = 0;
        var finalized = 0;
        var cancelled = 0;
        var urgentOrStatPendingResult = 0;

        foreach (var item in items)
        {
            if (item.Status == "CANCELLED" || item.ResultStatus == "CANCELLED")
            {
                cancelled++;
                continue;
            }

            if (item.CanEnterResult)
            {
                readyForResultEntry++;
            }

            if (item.IsResultFinalized)
            {
                finalized++;
                continue;
            }

            if (item.Eligibility.IsOrderExecutionStartedOrCompleted)
            {
                inProgressExecution++;
            }

            if (item.ResultStatus is "DRAFT" or "PRELIMINARY")
            {
                draftOrPreliminary++;
            }
            else if (item.ResultStatus == "PENDING_VERIFY")
            {
                pendingVerification++;
            }

            if (item.Priority is "URGENT" or "STAT")
            {
                urgentOrStatPendingResult++;
            }
        }

        return new DiagnosticResultEntrySummaryStatsDto(
            TotalOrders: total,
            ReadyForResultEntryCount: readyForResultEntry,
            InProgressExecutionCount: inProgressExecution,
            DraftOrPreliminaryCount: draftOrPreliminary,
            PendingVerificationCount: pendingVerification,
            FinalizedCount: finalized,
            CancelledCount: cancelled,
            UrgentOrStatPendingResultCount: urgentOrStatPendingResult);
    }

    private static IReadOnlyList<DiagnosticServicePointOptionDto> BuildServicePointOptions(
        IReadOnlyList<QueueServicePoint> servicePoints,
        IReadOnlyDictionary<long, HospitalRoom> roomsById)
    {
        return servicePoints
            .OrderBy(sp => sp.IsActive == false ? 1 : 0)
            .ThenBy(sp => sp.Id)
            .Select(sp =>
            {
                var room = sp.RoomId.HasValue && roomsById.TryGetValue(sp.RoomId.Value, out var foundRoom)
                    ? foundRoom
                    : null;
                var isRoomActive = room is null ||
                    string.Equals(room.Status?.Trim(), "ACTIVE", StringComparison.OrdinalIgnoreCase);

                return new DiagnosticServicePointOptionDto(
                    ServicePointId: sp.Id,
                    Name: sp.Name,
                    ServiceId: sp.ServiceId,
                    RoomId: room?.Id ?? sp.RoomId,
                    RoomCode: room?.RoomCode,
                    RoomName: room?.Name,
                    RoomLocation: room?.Location,
                    IsActive: sp.IsActive != false,
                    IsRoomActive: isRoomActive);
            })
            .ToList();
    }

    private static long? ResolveOrderHospitalId(DiagnosticOrder order, OrderLookupBundle bundle)
    {
        if (order.ServiceId.HasValue &&
            bundle.ServicesById.TryGetValue(order.ServiceId.Value, out var service))
        {
            if (service.HospitalId.HasValue)
            {
                return service.HospitalId.Value;
            }

            if (service.DepartmentId.HasValue &&
                bundle.DepartmentsById.TryGetValue(service.DepartmentId.Value, out var dept) &&
                dept.HospitalId.HasValue)
            {
                return dept.HospitalId.Value;
            }
        }

        if (order.OrderingDoctorId.HasValue &&
            bundle.DoctorsById.TryGetValue(order.OrderingDoctorId.Value, out var doctor))
        {
            if (doctor.HospitalId.HasValue)
            {
                return doctor.HospitalId.Value;
            }

            if (doctor.Staff?.HospitalId.HasValue == true)
            {
                return doctor.Staff.HospitalId.Value;
            }
        }

        if (order.QueueEntryId.HasValue &&
            bundle.QueueEntriesById.TryGetValue(order.QueueEntryId.Value, out var qe))
        {
            var spId = qe.CurrentServicePointId ?? qe.ServicePointId;
            if (spId.HasValue &&
                bundle.ServicePointsById.TryGetValue(spId.Value, out var sp))
            {
                if (sp.HospitalId.HasValue)
                {
                    return sp.HospitalId.Value;
                }

                if (sp.RoomId.HasValue &&
                    bundle.RoomsById.TryGetValue(sp.RoomId.Value, out var spRoom) &&
                    spRoom.HospitalId.HasValue)
                {
                    return spRoom.HospitalId.Value;
                }
            }
        }

        if (order.VisitId.HasValue &&
            bundle.VisitsById.TryGetValue(order.VisitId.Value, out var visit))
        {
            if (visit.ExaminationRoomId.HasValue &&
                bundle.RoomsById.TryGetValue(visit.ExaminationRoomId.Value, out var room) &&
                room.HospitalId.HasValue)
            {
                return room.HospitalId.Value;
            }

            if (visit.AssignedDoctorId.HasValue &&
                bundle.DoctorsById.TryGetValue(visit.AssignedDoctorId.Value, out var visitDoc))
            {
                if (visitDoc.HospitalId.HasValue)
                {
                    return visitDoc.HospitalId.Value;
                }

                if (visitDoc.Staff?.HospitalId.HasValue == true)
                {
                    return visitDoc.Staff.HospitalId.Value;
                }
            }
        }

        return null;
    }

    private static bool IsOrderInHospitalScope(DiagnosticOrder order, long hospitalId, OrderLookupBundle bundle)
    {
        var orderHospitalId = ResolveOrderHospitalId(order, bundle);
        return !orderHospitalId.HasValue || orderHospitalId.Value == hospitalId;
    }

    private static void EnsureOrderHospitalOwnership(DiagnosticOrder order, long hospitalId, OrderLookupBundle bundle)
    {
        var orderHospitalId = ResolveOrderHospitalId(order, bundle);
        if (orderHospitalId.HasValue && orderHospitalId.Value != hospitalId)
        {
            throw new ForbiddenException(
                "Phiếu chỉ định cận lâm sàng không thuộc cơ sở y tế của nhân viên cận lâm sàng.");
        }
    }

    private async Task<OrderLookupBundle> LoadOrderLookupBundleAsync(
        IReadOnlyList<DiagnosticOrder> orders,
        long hospitalId,
        DateTime nowLocal,
        CancellationToken ct)
    {
        var hospitalDiagPoints = await TryLoadHospitalDiagnosticServicePointsAsync(hospitalId, ct);

        var serviceIds = orders
            .Where(o => o.ServiceId.HasValue)
            .Select(o => o.ServiceId!.Value)
            .Concat(hospitalDiagPoints.Where(sp => sp.ServiceId.HasValue).Select(sp => sp.ServiceId!.Value))
            .Distinct()
            .ToList();

        var servicesById = serviceIds.Count > 0
            ? await _db.Services
                .AsNoTracking()
                .Where(s => serviceIds.Contains(s.Id))
                .ToDictionaryAsync(s => s.Id, ct)
            : new Dictionary<long, Service>();

        var servicePricesByServiceId = new Dictionary<long, decimal>();
        if (serviceIds.Count > 0)
        {
            try
            {
                var prices = await _db.ServicePrices
                    .AsNoTracking()
                    .Where(p =>
                        p.ServiceId.HasValue &&
                        serviceIds.Contains(p.ServiceId.Value) &&
                        (p.EffectiveFrom == null || p.EffectiveFrom <= nowLocal) &&
                        (p.EffectiveTo == null || p.EffectiveTo >= nowLocal))
                    .OrderByDescending(p => p.EffectiveFrom)
                    .ThenByDescending(p => p.Id)
                    .ToListAsync(ct);

                foreach (var price in prices)
                {
                    if (price.ServiceId.HasValue && !servicePricesByServiceId.ContainsKey(price.ServiceId.Value))
                    {
                        servicePricesByServiceId[price.ServiceId.Value] = price.PriceAmount ?? 0m;
                    }
                }
            }
            catch (NotSupportedException)
            {
                // Ignore if ServicePrices not configured in minimal unit test
            }
        }

        var departmentsById = await _db.Departments
            .AsNoTracking()
            .ToDictionaryAsync(d => d.Id, ct);

        var specialtiesById = await _db.Specialties
            .AsNoTracking()
            .ToDictionaryAsync(s => s.Id, ct);

        var visitIds = orders
            .Where(o => o.VisitId.HasValue)
            .Select(o => o.VisitId!.Value)
            .Distinct()
            .ToList();

        var visitsById = visitIds.Count > 0
            ? await _db.Visits
                .AsNoTracking()
                .Where(v => visitIds.Contains(v.Id))
                .ToDictionaryAsync(v => v.Id, ct)
            : new Dictionary<long, Visit>();

        var patientIds = visitsById.Values
            .Where(v => v.PatientId.HasValue)
            .Select(v => v.PatientId!.Value)
            .Distinct()
            .ToList();

        var patientsById = patientIds.Count > 0
            ? await _db.Patients
                .AsNoTracking()
                .Where(p => patientIds.Contains(p.Id))
                .ToDictionaryAsync(p => p.Id, ct)
            : new Dictionary<long, Patient>();

        var doctorIds = orders
            .Where(o => o.OrderingDoctorId.HasValue)
            .Select(o => o.OrderingDoctorId!.Value)
            .Concat(visitsById.Values.Where(v => v.AssignedDoctorId.HasValue).Select(v => v.AssignedDoctorId!.Value))
            .Distinct()
            .ToList();

        var doctorsById = doctorIds.Count > 0
            ? await _db.Doctors
                .AsNoTracking()
                .Include(d => d.Staff)
                .Where(d => doctorIds.Contains(d.Id))
                .ToDictionaryAsync(d => d.Id, ct)
            : new Dictionary<long, Doctor>();

        var queueEntryIds = orders
            .Where(o => o.QueueEntryId.HasValue)
            .Select(o => o.QueueEntryId!.Value)
            .Distinct()
            .ToList();

        var queueEntriesById = queueEntryIds.Count > 0
            ? await _db.QueueEntries
                .AsNoTracking()
                .Where(q => queueEntryIds.Contains(q.Id))
                .ToDictionaryAsync(q => q.Id, ct)
            : new Dictionary<long, QueueEntry>();

        var referencedSpIds = queueEntriesById.Values
            .SelectMany(q => new[] { q.CurrentServicePointId, q.ServicePointId })
            .Where(id => id.HasValue)
            .Select(id => id!.Value)
            .Concat(hospitalDiagPoints.Select(sp => sp.Id))
            .Distinct()
            .ToList();

        var servicePointsById = new Dictionary<long, QueueServicePoint>();
        foreach (var sp in hospitalDiagPoints)
        {
            servicePointsById[sp.Id] = sp;
        }

        if (referencedSpIds.Count > 0)
        {
            try
            {
                var loadedPoints = await _db.QueueServicePoints
                    .AsNoTracking()
                    .Where(sp => referencedSpIds.Contains(sp.Id))
                    .ToListAsync(ct);

                foreach (var sp in loadedPoints)
                {
                    servicePointsById[sp.Id] = sp;
                }
            }
            catch (NotSupportedException)
            {
                // Ignore if QueueServicePoints not configured
            }
        }

        var roomIds = servicePointsById.Values
            .Where(sp => sp.RoomId.HasValue)
            .Select(sp => sp.RoomId!.Value)
            .Concat(visitsById.Values.Where(v => v.ExaminationRoomId.HasValue).Select(v => v.ExaminationRoomId!.Value))
            .Distinct()
            .ToList();

        var roomsById = await _db.HospitalRooms
            .AsNoTracking()
            .Where(r => r.HospitalId == hospitalId || roomIds.Contains(r.Id))
            .ToDictionaryAsync(r => r.Id, ct);

        var (resultsByOrderId, versionsByResultId) = await TryLoadResultsAndVersionsAsync(orders, ct);
        var resultFilesByOrderId = await DiagnosticOrderLifecycleHelper.LoadActiveResultFilesByOrderIdAsync(
            _db,
            orders.Select(o => o.Id).ToList(),
            ct);

        var orderIdStrings = orders
            .Select(o => o.Id.ToString(CultureInfo.InvariantCulture))
            .Distinct()
            .ToList();
        var auditMetadataByOrderId = await TryLoadDiagnosticOrderAuditMetadataAsync(orderIdStrings, ct);

        var staffIds = orders
            .Where(o => o.ConfirmedByStaffId.HasValue)
            .Select(o => o.ConfirmedByStaffId!.Value)
            .Concat(resultsByOrderId.Values
                .Where(r => r.FinalizedByStaffId.HasValue)
                .Select(r => r.FinalizedByStaffId!.Value))
            .Concat(versionsByResultId.Values
                .SelectMany(list => list)
                .SelectMany(v => new[] { v.EnteredByStaffId, v.VerifiedByStaffId })
                .Where(id => id.HasValue)
                .Select(id => id!.Value))
            .Distinct()
            .ToList();

        var staffById = staffIds.Count > 0
            ? await _db.Staff
                .AsNoTracking()
                .Where(s => staffIds.Contains(s.Id))
                .ToDictionaryAsync(s => s.Id, ct)
            : new Dictionary<long, Staff>();

        var (medicalRecordsByVisitId, latestRevisionByVisitId) = await TryLoadMedicalRecordsAndRevisionsByVisitIdAsync(visitIds, ct);

        var sequenceByOrderId = new Dictionary<long, int>();
        foreach (var group in orders
                     .Where(o => o.VisitId.HasValue && AppointmentBookingRules.NormalizeStatusKey(o.Status) != "CANCELLED")
                     .GroupBy(o => o.VisitId!.Value))
        {
            var orderedVisitItems = group
                .OrderBy(o => o.OrderedAt ?? DateTime.MinValue)
                .ThenBy(o => o.Id)
                .ToList();

            for (var i = 0; i < orderedVisitItems.Count; i++)
            {
                sequenceByOrderId[orderedVisitItems[i].Id] = i + 1;
            }
        }

        return new OrderLookupBundle(
            ServicesById: servicesById,
            ServicePricesByServiceId: servicePricesByServiceId,
            DepartmentsById: departmentsById,
            SpecialtiesById: specialtiesById,
            VisitsById: visitsById,
            PatientsById: patientsById,
            DoctorsById: doctorsById,
            QueueEntriesById: queueEntriesById,
            ServicePointsById: servicePointsById,
            HospitalDiagnosticServicePoints: hospitalDiagPoints,
            RoomsById: roomsById,
            StaffById: staffById,
            ResultsByOrderId: resultsByOrderId,
            VersionsByResultId: versionsByResultId,
            ApprovalsByResultId: await TryLoadResultApprovalsAsync(resultsByOrderId.Values, ct),
            MedicalRecordsByVisitId: medicalRecordsByVisitId,
            LatestRevisionByVisitId: latestRevisionByVisitId,
            SequenceByOrderId: sequenceByOrderId,
            AuditMetadataByOrderId: auditMetadataByOrderId,
            ResultFilesByOrderId: resultFilesByOrderId);
    }

    private async Task<List<DiagnosticOrder>> TryLoadHospitalScopedDiagnosticOrdersAsync(
        long hospitalId,
        CancellationToken ct)
    {
        try
        {
            var deptIds = await _db.Departments
                .AsNoTracking()
                .Where(d => d.HospitalId == hospitalId)
                .Select(d => d.Id)
                .ToListAsync(ct);

            var serviceIds = await _db.Services
                .AsNoTracking()
                .Where(s =>
                    s.HospitalId == hospitalId ||
                    (s.DepartmentId.HasValue && deptIds.Contains(s.DepartmentId.Value)))
                .Select(s => s.Id)
                .ToListAsync(ct);

            var roomIds = await _db.HospitalRooms
                .AsNoTracking()
                .Where(r => r.HospitalId == hospitalId)
                .Select(r => r.Id)
                .ToListAsync(ct);

            var servicePointIds = await _db.QueueServicePoints
                .AsNoTracking()
                .Where(sp =>
                    sp.HospitalId == hospitalId ||
                    (sp.RoomId.HasValue && roomIds.Contains(sp.RoomId.Value)))
                .Select(sp => sp.Id)
                .ToListAsync(ct);

            var doctorIds = await _db.Doctors
                .AsNoTracking()
                .Where(d =>
                    d.HospitalId == hospitalId ||
                    (d.Staff != null && d.Staff.HospitalId == hospitalId))
                .Select(d => d.Id)
                .ToListAsync(ct);

            var queueEntryIds = servicePointIds.Count > 0
                ? await _db.QueueEntries
                    .AsNoTracking()
                    .Where(q =>
                        (q.CurrentServicePointId.HasValue && servicePointIds.Contains(q.CurrentServicePointId.Value)) ||
                        (q.ServicePointId.HasValue && servicePointIds.Contains(q.ServicePointId.Value)))
                    .Select(q => q.Id)
                    .ToListAsync(ct)
                : [];

            var visitIds = (roomIds.Count > 0 || doctorIds.Count > 0)
                ? await _db.Visits
                    .AsNoTracking()
                    .Where(v =>
                        (v.ExaminationRoomId.HasValue && roomIds.Contains(v.ExaminationRoomId.Value)) ||
                        (v.AssignedDoctorId.HasValue && doctorIds.Contains(v.AssignedDoctorId.Value)))
                    .Select(v => v.Id)
                    .ToListAsync(ct)
                : [];

            return await _db.DiagnosticOrders
                .AsNoTracking()
                .Where(o =>
                    (o.ServiceId.HasValue && serviceIds.Contains(o.ServiceId.Value)) ||
                    (o.AssignedServicePointId.HasValue && servicePointIds.Contains(o.AssignedServicePointId.Value)) ||
                    (o.OrderingDoctorId.HasValue && doctorIds.Contains(o.OrderingDoctorId.Value)) ||
                    (o.QueueEntryId.HasValue && queueEntryIds.Contains(o.QueueEntryId.Value)) ||
                    (o.VisitId.HasValue && visitIds.Contains(o.VisitId.Value)))
                .OrderByDescending(o => o.OrderedAt)
                .ThenByDescending(o => o.Id)
                .ToListAsync(ct);
        }
        catch (NotSupportedException)
        {
            return [];
        }
    }

    private async Task<List<DiagnosticOrder>> TryLoadVisitDiagnosticOrdersAsync(long visitId, CancellationToken ct)
    {
        try
        {
            return await _db.DiagnosticOrders
                .AsNoTracking()
                .Where(o => o.VisitId == visitId)
                .OrderBy(o => o.OrderedAt)
                .ThenBy(o => o.Id)
                .ToListAsync(ct);
        }
        catch (NotSupportedException)
        {
            return [];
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

    private async Task<Dictionary<long, IReadOnlyList<DiagnosticResultApproval>>> TryLoadResultApprovalsAsync(
        IEnumerable<DiagnosticResult> results,
        CancellationToken ct)
    {
        var resultIds = results.Select(r => r.Id).Distinct().ToList();
        if (resultIds.Count == 0)
        {
            return new Dictionary<long, IReadOnlyList<DiagnosticResultApproval>>();
        }

        try
        {
            var rows = await _db.DiagnosticResultApprovals
                .AsNoTracking()
                .Where(a => resultIds.Contains(a.DiagnosticResultId))
                .ToListAsync(ct);
            return rows
                .GroupBy(a => a.DiagnosticResultId)
                .ToDictionary(
                    g => g.Key,
                    g => (IReadOnlyList<DiagnosticResultApproval>)g
                        .OrderBy(a => a.ApprovedAt)
                        .ThenBy(a => a.Id)
                        .ToList());
        }
        catch (NotSupportedException)
        {
            return new Dictionary<long, IReadOnlyList<DiagnosticResultApproval>>();
        }
    }

    private async Task<(Dictionary<long, DiagnosticResult> ResultsByOrderId, Dictionary<long, IReadOnlyList<DiagnosticResultVersion>> VersionsByResultId)> TryLoadResultsAndVersionsAsync(
        IReadOnlyList<DiagnosticOrder> orders,
        CancellationToken ct)
    {
        var resultsByOrderId = new Dictionary<long, DiagnosticResult>();
        var versionsByResultId = new Dictionary<long, IReadOnlyList<DiagnosticResultVersion>>();

        if (orders.Count == 0)
        {
            return (resultsByOrderId, versionsByResultId);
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

        resultsByOrderId = rawResults
            .Where(r => r.DiagnosticOrderId.HasValue)
            .GroupBy(r => r.DiagnosticOrderId!.Value)
            .ToDictionary(
                g => g.Key,
                g => g
                    .OrderByDescending(r =>
                        r.FinalizedAt.HasValue ||
                        AppointmentBookingRules.NormalizeStatusKey(r.Status) is "FINALIZED" or "VERIFIED" or "COMPLETED"
                            ? 1
                            : 0)
                    .ThenByDescending(r => r.FinalizedAt ?? DateTime.MinValue)
                    .ThenByDescending(r => r.Id)
                    .First());

        var resultIds = resultsByOrderId.Values.Select(r => r.Id).Distinct().ToList();
        if (resultIds.Count > 0)
        {
            try
            {
                var rawVersions = await _db.DiagnosticResultVersions
                    .AsNoTracking()
                    .Where(v => v.DiagnosticResultId.HasValue && resultIds.Contains(v.DiagnosticResultId.Value))
                    .ToListAsync(ct);

                versionsByResultId = rawVersions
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
            }
            catch (NotSupportedException)
            {
                // Ignore when DiagnosticResultVersions DbSet not configured
            }
        }

        return (resultsByOrderId, versionsByResultId);
    }

    private async Task<(Dictionary<long, MedicalRecord> RecordsByVisitId, Dictionary<long, MedicalRecordRevision> LatestRevisionByVisitId)> TryLoadMedicalRecordsAndRevisionsByVisitIdAsync(
        IReadOnlyList<long> visitIds,
        CancellationToken ct)
    {
        var recordsByVisitId = new Dictionary<long, MedicalRecord>();
        var latestRevisionByVisitId = new Dictionary<long, MedicalRecordRevision>();

        if (visitIds.Count == 0)
        {
            return (recordsByVisitId, latestRevisionByVisitId);
        }

        try
        {
            var records = await _db.MedicalRecords
                .AsNoTracking()
                .Where(m => m.VisitId.HasValue && visitIds.Contains(m.VisitId.Value))
                .OrderByDescending(m => m.Id)
                .ToListAsync(ct);

            if (records.Count == 0)
            {
                return (recordsByVisitId, latestRevisionByVisitId);
            }

            foreach (var rec in records)
            {
                if (rec.VisitId.HasValue && !recordsByVisitId.ContainsKey(rec.VisitId.Value))
                {
                    recordsByVisitId[rec.VisitId.Value] = rec;
                }
            }

            var recordIds = records.Select(m => m.Id).Distinct().ToList();
            var revisions = await _db.MedicalRecordRevisions
                .AsNoTracking()
                .Where(r => r.MedicalRecordId.HasValue && recordIds.Contains(r.MedicalRecordId.Value))
                .OrderByDescending(r => r.RevisionNo)
                .ThenByDescending(r => r.Id)
                .ToListAsync(ct);

            var latestRevByRecordId = revisions
                .Where(r => r.MedicalRecordId.HasValue)
                .GroupBy(r => r.MedicalRecordId!.Value)
                .ToDictionary(g => g.Key, g => g.First());

            foreach (var record in records)
            {
                if (record.VisitId.HasValue &&
                    !latestRevisionByVisitId.ContainsKey(record.VisitId.Value) &&
                    latestRevByRecordId.TryGetValue(record.Id, out var rev))
                {
                    latestRevisionByVisitId[record.VisitId.Value] = rev;
                }
            }
        }
        catch (NotSupportedException)
        {
            return (recordsByVisitId, latestRevisionByVisitId);
        }

        return (recordsByVisitId, latestRevisionByVisitId);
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
                    a.EntityType == DiagnosticOrderEntityType &&
                    a.EntityId != null &&
                    orderIdStrings.Contains(a.EntityId) &&
                    (a.Action == "ADDITIONAL_DIAGNOSTIC_ORDER_CREATED" ||
                     a.Action == "DIAGNOSTIC_ORDER_CREATED"))
                .OrderByDescending(a => a.OccurredAt)
                .ThenByDescending(a => a.Id)
                .ToListAsync(ct);

            foreach (var log in logs)
            {
                if (!long.TryParse(log.EntityId, NumberStyles.Integer, CultureInfo.InvariantCulture, out var orderId))
                {
                    continue;
                }

                result.TryGetValue(orderId, out var existing);
                var isAdditional = existing?.IsAdditionalOrder ?? false;
                var seqNo = existing?.OrderSequenceNo;
                var followUpId = existing?.FollowUpToOrderId;
                var followUpCode = existing?.FollowUpToOrderCode;
                var additionalReason = existing?.AdditionalOrderReason;

                if (string.Equals(log.Action, "ADDITIONAL_DIAGNOSTIC_ORDER_CREATED", StringComparison.OrdinalIgnoreCase))
                {
                    isAdditional = true;
                }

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

                            if (!seqNo.HasValue &&
                                root.TryGetProperty("orderSequenceNo", out var seqProp) &&
                                seqProp.ValueKind == JsonValueKind.Number &&
                                seqProp.TryGetInt32(out var parsedSeq))
                            {
                                seqNo = parsedSeq;
                            }

                            if (!followUpId.HasValue &&
                                root.TryGetProperty("followUpToOrderId", out var fIdProp) &&
                                fIdProp.ValueKind == JsonValueKind.Number &&
                                fIdProp.TryGetInt64(out var parsedFollowUpId) &&
                                parsedFollowUpId > 0)
                            {
                                followUpId = parsedFollowUpId;
                            }

                            if (followUpCode is null &&
                                root.TryGetProperty("followUpToOrderCode", out var fCodeProp) &&
                                fCodeProp.ValueKind == JsonValueKind.String)
                            {
                                var rawCode = fCodeProp.GetString();
                                if (!string.IsNullOrWhiteSpace(rawCode))
                                {
                                    followUpCode = rawCode.Trim();
                                }
                            }

                            if (additionalReason is null &&
                                root.TryGetProperty("additionalOrderReason", out var reasonProp) &&
                                reasonProp.ValueKind == JsonValueKind.String)
                            {
                                var rawReason = reasonProp.GetString();
                                if (!string.IsNullOrWhiteSpace(rawReason))
                                {
                                    additionalReason = rawReason.Trim();
                                }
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
                    AdditionalOrderReason: additionalReason);
            }
        }
        catch (NotSupportedException)
        {
            return result;
        }

        return result;
    }

    private async Task SaveChangesWithConcurrencyGuardAsync(CancellationToken ct)
    {
        try
        {
            await _db.SaveChangesAsync(ct);
        }
        catch (DbUpdateConcurrencyException)
        {
            throw new ConflictException(
                "Dữ liệu phiếu chỉ định hoặc hàng đợi cận lâm sàng vừa được cập nhật bởi thao tác khác. Vui lòng tải lại và thử lại.");
        }
        catch (Exception ex) when (PostgresConcurrencyException.IsUniqueViolation(ex) || PostgresConcurrencyException.IsTransientConcurrencyConflict(ex))
        {
            throw new ConflictException(
                "Dữ liệu phiếu chỉ định hoặc kết quả cận lâm sàng vừa được cập nhật đồng thời bởi thao tác khác. Vui lòng tải lại và thử lại.");
        }
    }

    private static QueueServicePoint? ResolveDiagnosticServicePointForCatalog(
        long serviceId,
        IReadOnlyList<QueueServicePoint> hospitalDiagPoints)
        => DiagnosticServicePointResolver.TryResolveCompatibleForCatalog(serviceId, null, hospitalDiagPoints);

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

    private static string FormatDoctorName(Doctor? doctor)
    {
        if (doctor is null)
        {
            return "BS. Chỉ định CLS";
        }

        var docTitle = string.IsNullOrWhiteSpace(doctor.ProfessionalTitle)
            ? "BS"
            : doctor.ProfessionalTitle.Trim();
        var docFullName = doctor.Staff?.FullName ?? doctor.DoctorCode;
        if (!string.IsNullOrWhiteSpace(docFullName))
        {
            return DoctorCatalogService.FormatDisplayName(docFullName, docTitle);
        }

        return $"BS #{doctor.Id}";
    }

    private static string FormatOrderCode(DiagnosticOrder order, DateOnly referenceDate)
    {
        if (!string.IsNullOrWhiteSpace(order.OrderCode))
        {
            return order.OrderCode.Trim();
        }

        var date = order.OrderedAt.HasValue
            ? DateOnly.FromDateTime(order.OrderedAt.Value)
            : referenceDate;
        return $"DIA-{date:yyyyMM}-{order.Id:D4}";
    }

    private static string FormatVisitCode(Visit visit, DateOnly referenceDate)
    {
        if (!string.IsNullOrWhiteSpace(visit.VisitCode))
        {
            return visit.VisitCode.Trim();
        }

        var date = visit.CheckedInAt.HasValue
            ? DateOnly.FromDateTime(visit.CheckedInAt.Value)
            : referenceDate;
        return $"VIS-{date:yyyyMM}-{visit.Id:D4}";
    }

    private static string NormalizeOrderStatus(string? status)
    {
        if (string.IsNullOrWhiteSpace(status))
        {
            return "ORDERED";
        }

        var normalized = status.Trim().ToUpperInvariant();
        return normalized switch
        {
            "PENDING" or "WAITING" or "PENDING_CONFIRMATION" => "ORDERED",
            "SERVING" => "IN_PROGRESS",
            "DONE" or "FINALIZED" or "VERIFIED" => "COMPLETED",
            _ => normalized,
        };
    }

    private static string NormalizePriority(string? priority)
    {
        if (string.IsNullOrWhiteSpace(priority))
        {
            return "NORMAL";
        }

        var normalized = priority.Trim().ToUpperInvariant();
        return normalized switch
        {
            "URGENT" => "URGENT",
            "STAT" => "STAT",
            _ => "NORMAL",
        };
    }

    private static int GetPriorityRank(string? priority)
        => NormalizePriority(priority) switch
        {
            "STAT" => 3,
            "URGENT" => 2,
            _ => 1,
        };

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

    private static string NormalizeVisitStatus(string? status)
    {
        var normalized = AppointmentBookingRules.NormalizeStatusKey(status);
        return string.IsNullOrWhiteSpace(normalized) ? "WAITING" : normalized;
    }

    private static int? CalculatePatientAge(DateOnly? dateOfBirth, DateOnly referenceDate)
    {
        if (!dateOfBirth.HasValue)
        {
            return null;
        }

        var age = referenceDate.Year - dateOfBirth.Value.Year;
        if (referenceDate < dateOfBirth.Value.AddYears(age))
        {
            age--;
        }

        return Math.Max(0, age);
    }

    private static string? FirstNonEmpty(params string?[] candidates)
    {
        foreach (var candidate in candidates)
        {
            if (!string.IsNullOrWhiteSpace(candidate))
            {
                return candidate;
            }
        }

        return null;
    }

    private static readonly HashSet<string> ValidViewResultStatuses = new(StringComparer.OrdinalIgnoreCase)
    {
        "PERFORMED_AWAITING_RESULT",
        "DRAFT",
        "PRELIMINARY",
        "PENDING_VERIFY",
        "FINALIZED",
        "VERIFIED",
        "COMPLETED",
        "CANCELLED",
    };

    private static ValidatedViewListFilter ValidateViewListFilter(GetDiagnosticResultViewsRequest request)
    {
        if (request.Limit is < 1 or > 100)
        {
            throw new ValidationException("Số lượng phiếu chỉ định cận lâm sàng hiển thị phải từ 1 đến 100.");
        }

        string? normalizedCategory = null;
        if (!string.IsNullOrWhiteSpace(request.Category) &&
            !string.Equals(request.Category.Trim(), "ALL", StringComparison.OrdinalIgnoreCase))
        {
            var trimmedCategory = request.Category.Trim();
            if (!ValidCategories.Contains(trimmedCategory))
            {
                throw new ValidationException("Nhóm cận lâm sàng lọc không hợp lệ.");
            }

            normalizedCategory = trimmedCategory.ToUpperInvariant();
        }

        string? normalizedResultStatus = null;
        if (!string.IsNullOrWhiteSpace(request.ResultStatus) &&
            !string.Equals(request.ResultStatus.Trim(), "ALL", StringComparison.OrdinalIgnoreCase))
        {
            var trimmedResultStatus = request.ResultStatus.Trim();
            if (!ValidViewResultStatuses.Contains(trimmedResultStatus))
            {
                throw new ValidationException("Trạng thái kết quả cận lâm sàng lọc không hợp lệ.");
            }

            normalizedResultStatus = trimmedResultStatus.ToUpperInvariant();
        }

        if (request.VisitId is <= 0)
        {
            throw new ValidationException("ID lượt khám (VisitId) phải lớn hơn 0.");
        }

        string? normalizedVisitCode = null;
        if (!string.IsNullOrWhiteSpace(request.VisitCode))
        {
            normalizedVisitCode = request.VisitCode.Trim();
            if (normalizedVisitCode.Length > 40 ||
                normalizedVisitCode.Contains('<') ||
                normalizedVisitCode.Contains('>'))
            {
                throw new ValidationException("Mã lượt khám lọc không hợp lệ.");
            }
        }

        string? normalizedKeyword = null;
        if (!string.IsNullOrWhiteSpace(request.Keyword))
        {
            normalizedKeyword = request.Keyword.Trim();
            if (normalizedKeyword.Length > 100 ||
                normalizedKeyword.Contains('<') ||
                normalizedKeyword.Contains('>'))
            {
                throw new ValidationException("Từ khóa tìm kiếm phiếu chỉ định cận lâm sàng không hợp lệ.");
            }
        }

        return new ValidatedViewListFilter(
            ResultStatus: normalizedResultStatus,
            Category: normalizedCategory,
            Keyword: normalizedKeyword,
            VisitId: request.VisitId,
            VisitCode: normalizedVisitCode,
            Limit: request.Limit);
    }

    private static DiagnosticResultViewItemDto ProjectViewItem(DiagnosticResultEntryItemDto item)
        => new(
            OrderId: item.OrderId,
            OrderCode: item.OrderCode,
            VisitId: item.VisitId,
            VisitCode: item.VisitCode,
            VisitStatus: item.VisitStatus,
            Patient: item.Patient,
            OrderingDoctorId: item.OrderingDoctorId,
            OrderingDoctorCode: item.OrderingDoctorCode,
            OrderingDoctorName: item.OrderingDoctorName,
            ServiceId: item.ServiceId,
            ServiceCode: item.ServiceCode,
            ServiceName: item.ServiceName,
            Category: item.Category,
            UnitPrice: item.UnitPrice,
            Priority: item.Priority,
            OrderStatus: item.OrderStatus,
            DepartmentName: item.DepartmentName,
            RoomCode: item.RoomCode,
            RoomName: item.RoomName,
            ServicePointName: item.ServicePointName,
            Instruction: item.Instruction,
            OrderedAt: item.OrderedAt,
            CompletedAt: item.CompletedAt,
            ResultId: item.ResultId,
            ResultStatus: item.ResultStatus,
            IsResultFinalized: item.IsResultFinalized,
            ResultFinalizedAt: item.ResultFinalizedAt,
            FinalizedByStaffId: item.FinalizedByStaffId,
            FinalizedByStaffCode: item.FinalizedByStaffCode,
            FinalizedByStaffName: item.FinalizedByStaffName,
            LatestVersionNo: item.LatestVersionNo,
            ResultText: item.ResultText,
            Conclusion: item.Conclusion,
            Document: BuildDocument(item.ReportFileUrl, item.ResultFiles),
            EnteredByStaffId: item.EnteredByStaffId,
            EnteredByStaffCode: item.EnteredByStaffCode,
            EnteredByStaffName: item.EnteredByStaffName,
            EnteredAt: item.EnteredAt,
            VerifiedByStaffId: item.VerifiedByStaffId,
            VerifiedByStaffCode: item.VerifiedByStaffCode,
            VerifiedByStaffName: item.VerifiedByStaffName,
            VerifiedAt: item.VerifiedAt,
            CorrectionReason: item.CorrectionReason,
            ResultFiles: item.ResultFiles);

    private static DiagnosticResultDocumentDto BuildDocument(
        string? reportFileUrl,
        IReadOnlyList<DiagnosticResultFileDto>? resultFiles = null)
    {
        if (string.IsNullOrWhiteSpace(reportFileUrl))
        {
            if (resultFiles is { Count: > 0 })
            {
                var first = resultFiles[0];
                return new DiagnosticResultDocumentDto(
                    DiagnosticOrderLifecycleHelper.BuildResultFileContentUrl(first.FileId),
                    true,
                    first.FileName);
            }

            return new DiagnosticResultDocumentDto(null, false, null);
        }

        var trimmed = reportFileUrl.Trim();
        string? fileName = null;
        var referencedFileId = DiagnosticOrderLifecycleHelper.TryParseResultFileId(trimmed);
        if (referencedFileId.HasValue && resultFiles is { Count: > 0 })
        {
            fileName = resultFiles.FirstOrDefault(f => f.FileId == referencedFileId.Value)?.FileName
                ?? resultFiles[0].FileName;
        }
        else if (Uri.TryCreate(trimmed, UriKind.Absolute, out var uri) &&
            (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps))
        {
            var name = Path.GetFileName(uri.AbsolutePath);
            if (!string.IsNullOrEmpty(name))
            {
                fileName = Uri.UnescapeDataString(name);
            }
        }
        else if (trimmed.StartsWith('/'))
        {
            var qIdx = trimmed.IndexOf('?');
            var cleanPath = qIdx >= 0 ? trimmed[..qIdx] : trimmed;
            var name = Path.GetFileName(cleanPath);
            if (!string.IsNullOrEmpty(name) &&
                !string.Equals(name, "report-file", StringComparison.OrdinalIgnoreCase) &&
                !string.Equals(name, "content", StringComparison.OrdinalIgnoreCase))
            {
                fileName = Uri.UnescapeDataString(name);
            }
        }

        return new DiagnosticResultDocumentDto(trimmed, true, fileName);
    }

    private static DiagnosticResultViewSummaryDto BuildViewSummary(IReadOnlyList<DiagnosticResultViewItemDto> items)
    {
        var draftOrPreliminary = 0;
        var pendingVerification = 0;
        var finalizedOrVerified = 0;
        var cancelled = 0;

        foreach (var item in items)
        {
            if (item.ResultStatus is "DRAFT" or "PRELIMINARY")
            {
                draftOrPreliminary++;
            }
            else if (item.ResultStatus == "PENDING_VERIFY")
            {
                pendingVerification++;
            }
            else if (item.ResultStatus is "FINALIZED" or "VERIFIED")
            {
                finalizedOrVerified++;
            }
            else if (item.ResultStatus == "CANCELLED")
            {
                cancelled++;
            }
        }

        return new DiagnosticResultViewSummaryDto(
            TotalWithResult: items.Count,
            DraftOrPreliminaryCount: draftOrPreliminary,
            PendingVerificationCount: pendingVerification,
            FinalizedOrVerifiedCount: finalizedOrVerified,
            CancelledCount: cancelled);
    }

    private static IReadOnlyList<DiagnosticResultViewItemDto> ApplyViewFilters(
        IReadOnlyList<DiagnosticResultViewItemDto> items,
        ValidatedViewListFilter filter)
    {
        IEnumerable<DiagnosticResultViewItemDto> query = items;

        if (filter.ResultStatus is not null)
        {
            query = string.Equals(filter.ResultStatus, "COMPLETED", StringComparison.OrdinalIgnoreCase)
                ? query.Where(i => i.IsResultFinalized)
                : query.Where(i => string.Equals(i.ResultStatus, filter.ResultStatus, StringComparison.OrdinalIgnoreCase));
        }

        if (filter.Category is not null)
        {
            query = query.Where(i => string.Equals(i.Category, filter.Category, StringComparison.OrdinalIgnoreCase));
        }

        if (filter.VisitId.HasValue)
        {
            query = query.Where(i => i.VisitId == filter.VisitId.Value);
        }

        if (filter.VisitCode is not null)
        {
            query = query.Where(i => string.Equals(i.VisitCode, filter.VisitCode, StringComparison.OrdinalIgnoreCase));
        }

        if (filter.Keyword is not null)
        {
            var kw = filter.Keyword;
            query = query.Where(i =>
                i.OrderCode.Contains(kw, StringComparison.OrdinalIgnoreCase) ||
                i.VisitCode.Contains(kw, StringComparison.OrdinalIgnoreCase) ||
                i.Patient.FullName.Contains(kw, StringComparison.OrdinalIgnoreCase) ||
                i.Patient.PatientCode.Contains(kw, StringComparison.OrdinalIgnoreCase) ||
                (i.Patient.Phone is not null && i.Patient.Phone.Contains(kw, StringComparison.OrdinalIgnoreCase)) ||
                i.ServiceName.Contains(kw, StringComparison.OrdinalIgnoreCase) ||
                i.ServiceCode.Contains(kw, StringComparison.OrdinalIgnoreCase) ||
                i.OrderingDoctorName.Contains(kw, StringComparison.OrdinalIgnoreCase) ||
                (i.ResultText is not null && i.ResultText.Contains(kw, StringComparison.OrdinalIgnoreCase)) ||
                (i.Conclusion is not null && i.Conclusion.Contains(kw, StringComparison.OrdinalIgnoreCase)));
        }

        return query
            .OrderByDescending(i => i.EnteredAt.HasValue)
            .ThenByDescending(i => i.EnteredAt)
            .ThenByDescending(i => i.OrderId)
            .Take(filter.Limit)
            .ToList();
    }

    private sealed record DiagnosticStaffAccessContext(
        Hospital Hospital,
        Staff Staff,
        string DepartmentName,
        bool HasResultWritePermission,
        DiagnosticStaffProfileDto Profile);

    private sealed record ParsedOrderIdentifier(
        long? OrderId,
        long? ResultId,
        long? QueueEntryId,
        long? VisitId,
        string? Code,
        string RawInput);

    private sealed record ValidatedViewListFilter(
        string? ResultStatus,
        string? Category,
        string? Keyword,
        long? VisitId,
        string? VisitCode,
        int Limit);

    private sealed record ValidatedListFilter(
        string? Status,
        string? ResultStatus,
        string? QueueStatus,
        string? Category,
        string? Priority,
        long? VisitId,
        string? VisitCode,
        long? ServiceId,
        long? RoomId,
        long? ServicePointId,
        bool ReadyForResultEntryOnly,
        bool PendingFinalizationOnly,
        string? Keyword,
        int Limit);

    private sealed record ValidatedUpdateDiagnosticResultInput(
        string ResultText,
        string Conclusion,
        bool ReportFileUrlSpecified,
        string? ReportFileUrl,
        string CorrectionReason,
        int? ExpectedStateVersion);

    private sealed record ValidatedEnterDiagnosticResultInput(
        string ResultText,
        string? Conclusion,
        string? ReportFileUrl,
        string? CorrectionReason,
        string StatusKey,
        bool? ExplicitFinalize,
        bool? ExplicitVerify,
        int? ExpectedStateVersion);

    private sealed record ResolvedResultState(
        bool HasResult,
        bool IsResultReady,
        bool IsResultFinalized,
        string ResultStatus,
        DateTime? ResultFinalizedAt);

    /// <summary>
    /// Post-commit auto-return trigger. A failure here must never roll back the already-committed
    /// diagnostic result finalization; the sweeper endpoint repairs missed tickets later.
    /// </summary>
    private async Task TryAutoEnrollReturnSafeAsync(long visitId, string? ipAddress, CancellationToken ct)
    {
        try
        {
            var service = _returnAutoEnrollmentService ??
                          new ReturnAutoEnrollmentService(_db, _timeProvider, _realtimePublisher);
            await service.TryAutoEnrollAsync(visitId, ipAddress, ct);
        }
        catch (OperationCanceledException)
        {
            throw;
        }
        catch (Exception ex)
        {
            // Non-fatal per ADR-0075: committed result finalization stays durable; sweeper can recover later.
            _logger?.LogWarning(ex, "Post-commit ReturnAutoEnrollment failed for VisitId={VisitId}.", visitId);
        }
    }

    private sealed record DiagnosticOrderAuditMetadata(
        bool IsAdditionalOrder,
        int? OrderSequenceNo,
        long? FollowUpToOrderId,
        string? FollowUpToOrderCode,
        string? AdditionalOrderReason);

    private sealed record OrderLookupBundle(
        Dictionary<long, Service> ServicesById,
        Dictionary<long, decimal> ServicePricesByServiceId,
        Dictionary<long, Department> DepartmentsById,
        Dictionary<long, Specialty> SpecialtiesById,
        Dictionary<long, Visit> VisitsById,
        Dictionary<long, Patient> PatientsById,
        Dictionary<long, Doctor> DoctorsById,
        Dictionary<long, QueueEntry> QueueEntriesById,
        Dictionary<long, QueueServicePoint> ServicePointsById,
        IReadOnlyList<QueueServicePoint> HospitalDiagnosticServicePoints,
        Dictionary<long, HospitalRoom> RoomsById,
        Dictionary<long, Staff> StaffById,
        Dictionary<long, DiagnosticResult> ResultsByOrderId,
        Dictionary<long, IReadOnlyList<DiagnosticResultVersion>> VersionsByResultId,
        Dictionary<long, IReadOnlyList<DiagnosticResultApproval>> ApprovalsByResultId,
        Dictionary<long, MedicalRecord> MedicalRecordsByVisitId,
        Dictionary<long, MedicalRecordRevision> LatestRevisionByVisitId,
        Dictionary<long, int> SequenceByOrderId,
        Dictionary<long, DiagnosticOrderAuditMetadata> AuditMetadataByOrderId,
        Dictionary<long, IReadOnlyList<DiagnosticResultFile>> ResultFilesByOrderId);
}
