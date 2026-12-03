using System.Globalization;
using System.Net;
using System.Text.Json;
using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Appointments;
using MedFlow.Application.Services.Capacity;
using MedFlow.Application.Services.Policies;
using MedFlow.Application.Services.Pricing;
using MedFlow.Application.Services.Reception;
using MedFlow.Application.Services.Visits.Queueing;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Enums;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Visits;

public sealed class VisitDoctorAssignmentService : IVisitDoctorAssignmentService
{
    public const string VisitDoctorAssignedAction = "VISIT_DOCTOR_ASSIGNED";
    public const string VisitAssignPermissionCode = "VISIT_ASSIGN";
    public const string WorkloadLow = "LOW";
    public const string WorkloadMedium = "MEDIUM";
    public const string WorkloadHigh = "HIGH";

    private const int DefaultExpectedDurationMinutes = 15;
    private const int LowWorkloadMaxWaiting = 3;
    private const int MediumWorkloadMaxWaiting = 6;

    private static readonly HashSet<string> ActiveConsultationStatuses = new(StringComparer.OrdinalIgnoreCase)
    {
        "IN_CONSULTATION",
        "IN_PROGRESS",
        "SERVING",
    };

    private static readonly string[] HospitalAdminAllowedPermissions =
    [
        PermissionCodes.VisitAssign,
        PermissionCodes.PatientCheckin,
        PermissionCodes.QueueManage,
        PermissionCodes.HospitalConfig,
    ];

    private static readonly string[] SystemAdminAllowedPermissions =
    [
        PermissionCodes.VisitAssign,
        PermissionCodes.PatientCheckin,
        PermissionCodes.QueueManage,
        PermissionCodes.HospitalConfig,
        PermissionCodes.UserManage,
    ];

    private readonly IApplicationDbContext _db;
    private readonly TimeProvider _timeProvider;
    private readonly IRealtimeNotificationPublisher _realtimePublisher;
    private readonly IRealtimeAccessRevoker _accessRevoker;
    private readonly IDoctorCapacityGuard? _capacityGuard;

    public VisitDoctorAssignmentService(
        IApplicationDbContext db,
        TimeProvider? timeProvider = null,
        IRealtimeNotificationPublisher? realtimePublisher = null,
        IRealtimeAccessRevoker? accessRevoker = null,
        IDoctorCapacityGuard? capacityGuard = null)
    {
        _db = db;
        _timeProvider = timeProvider ?? TimeProvider.System;
        _realtimePublisher = realtimePublisher ?? MedFlow.Application.Services.Realtime.NullRealtimeNotificationPublisher.Instance;
        _accessRevoker = accessRevoker ?? MedFlow.Application.Services.Realtime.NullRealtimeAccessRevoker.Instance;
        _capacityGuard = capacityGuard;
    }

    public Task<AssignDoctorToVisitResponseDto> AssignDoctorAsync(
        long actorUserId,
        long visitId,
        AssignDoctorToVisitRequest request,
        string? ipAddress = null,
        CancellationToken ct = default)
        => AssignDoctorAsync(
            actorUserId,
            visitId.ToString(CultureInfo.InvariantCulture),
            request,
            ipAddress,
            ct);

    public async Task<AssignableDoctorListResponseDto> GetAssignableDoctorsAsync(
        long actorUserId,
        string visitIdOrCode,
        long? serviceId = null,
        string? serviceCode = null,
        long? departmentId = null,
        CancellationToken ct = default)
    {
        var parsedVisit = ParseVisitIdentifier(visitIdOrCode);

        if (serviceId.HasValue && serviceId.Value <= 0)
        {
            throw new ValidationException("ID dịch vụ khám phải lớn hơn 0.");
        }

        string? normalizedServiceCode = null;
        if (serviceCode is not null)
        {
            if (string.IsNullOrWhiteSpace(serviceCode))
            {
                throw new ValidationException("Mã dịch vụ khám không được để trống.");
            }

            normalizedServiceCode = NormalizeCodeOrThrow(serviceCode, "Mã dịch vụ khám không hợp lệ.");
        }

        if (departmentId.HasValue && departmentId.Value <= 0)
        {
            throw new ValidationException("ID khoa phòng phải lớn hơn 0.");
        }

        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var nowLocal = AppointmentBookingRules.GetVietnamNow(_timeProvider);
        var today = DateOnly.FromDateTime(nowLocal);

        var actor = await EnsureRoutingActorAccessAsync(actorUserId, nowUtc, ct);

        var visit = await LoadVisitAsync(parsedVisit, asNoTracking: true, ct)
            ?? throw new NotFoundException("Visit", visitIdOrCode.Trim());

        var appointment = await LoadAppointmentWithSlotAsync(visit.AppointmentId, ct);

        Doctor? currentDoctor = null;
        var currentDoctorId = visit.AssignedDoctorId ?? appointment?.Slot?.DoctorId;
        if (currentDoctorId.HasValue)
        {
            currentDoctor = await _db.Doctors
                .AsNoTracking()
                .Include(d => d.Staff)
                    .ThenInclude(s => s!.Department)
                .Include(d => d.Specialty)
                .FirstOrDefaultAsync(d => d.Id == currentDoctorId.Value, ct);
        }

        HospitalRoom? currentRoom = null;
        if (visit.ExaminationRoomId.HasValue)
        {
            currentRoom = await _db.HospitalRooms
                .AsNoTracking()
                .Include(r => r.Department)
                .FirstOrDefaultAsync(r => r.Id == visit.ExaminationRoomId.Value, ct);
        }

        var visitHospitalId = await ResolveVisitHospitalIdAsync(
            visit,
            appointment,
            currentDoctor,
            currentRoom,
            ct);

        if (!actor.IsSystemAdmin &&
            visitHospitalId.HasValue &&
            visitHospitalId.Value != actor.ActorHospitalId!.Value)
        {
            throw new ForbiddenException("Bạn không có quyền thao tác trên lượt khám thuộc cơ sở y tế khác.");
        }

        var effectiveHospitalId = visitHospitalId
            ?? actor.ActorHospitalId
            ?? throw new ValidationException("Không xác định được cơ sở y tế của lượt khám.");

        var existingQueueEntry = await FindExistingExaminationQueueEntryAsync(visit, asNoTracking: true, ct);

        var walkInMetadata = visit.AppointmentId.HasValue
            ? null
            : await CreateWalkInVisitService.LoadWalkInAuditMetadataStaticAsync(_db, visit.Id, ct);

        var requiredService = await ResolveRequiredServiceAsync(
            serviceId ?? walkInMetadata?.ServiceId,
            normalizedServiceCode,
            appointment,
            existingQueueEntry,
            effectiveHospitalId,
            visit.Id,
            ct);

        Department? explicitDepartment = null;
        if (departmentId.HasValue)
        {
            explicitDepartment = await _db.Departments
                .AsNoTracking()
                .FirstOrDefaultAsync(d => d.Id == departmentId.Value, ct)
                ?? throw new NotFoundException("Department", departmentId.Value);

            if (explicitDepartment.HospitalId.HasValue &&
                explicitDepartment.HospitalId.Value != effectiveHospitalId)
            {
                throw new ValidationException("Khoa phòng được chọn không thuộc cùng cơ sở y tế với lượt khám.");
            }
        }

        var requiredDepartmentId = explicitDepartment?.Id
            ?? requiredService?.DepartmentId
            ?? walkInMetadata?.DepartmentId
            ?? currentRoom?.DepartmentId
            ?? currentDoctor?.Staff?.DepartmentId;

        string? requiredDepartmentName = explicitDepartment?.Name
            ?? requiredService?.Department?.Name
            ?? currentRoom?.Department?.Name
            ?? (currentDoctor?.Staff?.Department?.Id == requiredDepartmentId
                ? currentDoctor?.Staff?.Department?.Name
                : null);

        if (requiredDepartmentId.HasValue && string.IsNullOrWhiteSpace(requiredDepartmentName))
        {
            requiredDepartmentName = await _db.Departments
                .AsNoTracking()
                .Where(d => d.Id == requiredDepartmentId.Value)
                .Select(d => d.Name)
                .FirstOrDefaultAsync(ct);
        }

        var patientSummary = await BuildVisitPatientSummaryAsync(
            visit,
            appointment,
            requiredService,
            today,
            nowLocal,
            ct);

        var candidateDoctors = await LoadHospitalDoctorsAsync(effectiveHospitalId, ct);
        var authorizedDoctorIds = requiredService is null
            ? null
            : await DoctorServiceEligibility.LoadActiveAuthorizedDoctorIdsAsync(
                _db,
                candidateDoctors.Select(d => d.Id).ToList(),
                requiredService.Id,
                ct);
        var roomsInHospital = await _db.HospitalRooms
            .AsNoTracking()
            .Include(r => r.Department)
            .Where(r =>
                r.RoomType != null &&
                r.RoomType.ToUpper() == "EXAMINATION" &&
                (!r.HospitalId.HasValue || r.HospitalId == effectiveHospitalId))
            .OrderBy(r => r.RoomCode)
            .ToListAsync(ct);

        var servicePoints = await LoadHospitalServicePointsAsync(effectiveHospitalId, ct);
        var todaySlots = await LoadTodayDoctorSlotsAsync(
            candidateDoctors.Select(d => d.Id).ToList(),
            today,
            ct);

        var expectedDurationMinutes = await ResolveExpectedDurationMinutesAsync(effectiveHospitalId, nowUtc, ct);
        var workloadByDoctorId = await ComputeDoctorWorkloadsAsync(
            candidateDoctors,
            servicePoints,
            visit.Id,
            today,
            expectedDurationMinutes,
            ct);

        var items = new List<AssignableDoctorItemDto>(candidateDoctors.Count);
        foreach (var doctor in candidateDoctors)
        {
            var staff = doctor.Staff;
            var dept = staff?.Department;
            var isServiceAuthorized = authorizedDoctorIds is null || authorizedDoctorIds.Contains(doctor.Id);
            var eligibility = DoctorServiceEligibility.Evaluate(
                doctor,
                department: dept,
                isServiceAuthorized: isServiceAuthorized);
            var isDoctorActive = eligibility.IsDoctorAndStaffActive;
            var isDeptActive = eligibility.IsDepartmentActive;

            var isDepartmentCompatible = !requiredDepartmentId.HasValue ||
                                         staff?.DepartmentId is null ||
                                         staff.DepartmentId.Value == requiredDepartmentId.Value;
            var isRoomDepartmentCompatible = currentRoom?.DepartmentId is null ||
                                             staff?.DepartmentId is null ||
                                             staff.DepartmentId.Value == currentRoom.DepartmentId.Value;

            var isCompatible = eligibility.IsEligible &&
                               isDepartmentCompatible &&
                               isRoomDepartmentCompatible;

            string? unavailableReason = null;
            if (!isDoctorActive)
            {
                unavailableReason = "Bác sĩ hiện đang tạm ngưng hoạt động.";
            }
            else if (!isDeptActive)
            {
                unavailableReason = $"Khoa phòng '{dept!.Name}' đang tạm ngưng hoạt động.";
            }
            else if (!isServiceAuthorized && requiredService is not null)
            {
                unavailableReason = $"Bác sĩ chưa được phân quyền thực hiện dịch vụ '{requiredService.Name}'.";
            }
            else if (!isRoomDepartmentCompatible && currentRoom is not null)
            {
                unavailableReason = $"Bác sĩ không thuộc cùng khoa phòng với buồng khám hiện tại '{currentRoom.RoomCode}'.";
            }
            else if (!isDepartmentCompatible)
            {
                unavailableReason = "Bác sĩ không thuộc khoa phòng yêu cầu của lượt khám.";
            }

            var isAvailable = isCompatible;

            var (resolvedRoom, resolvedServicePoint) = ResolveDoctorRoomAndServicePoint(
                doctor,
                currentRoom,
                roomsInHospital,
                servicePoints,
                todaySlots);

            var workload = workloadByDoctorId.GetValueOrDefault(
                doctor.Id,
                new DoctorWorkloadMetrics(0, 0, "---", 0, "Khám ngay", WorkloadLow));

            var fullName = FormatDoctorDisplayName(doctor);
            var departmentLabel = dept?.Name
                ?? doctor.Specialty?.Name
                ?? requiredDepartmentName
                ?? "Khoa Khám bệnh";
            var roomName = resolvedRoom?.Name ?? "Chưa gán phòng";
            var roomLocation = resolvedRoom?.Location ?? "Khu khám ngoại trú";

            items.Add(new AssignableDoctorItemDto(
                Id: !string.IsNullOrWhiteSpace(doctor.DoctorCode)
                    ? doctor.DoctorCode
                    : doctor.Id.ToString(CultureInfo.InvariantCulture),
                DoctorId: doctor.Id,
                DoctorCode: doctor.DoctorCode,
                FullName: fullName,
                ProfessionalTitle: doctor.ProfessionalTitle,
                SpecialtyId: doctor.SpecialtyId,
                SpecialtyCode: doctor.Specialty?.SpecialtyCode,
                SpecialtyName: doctor.Specialty?.Name,
                DepartmentId: staff?.DepartmentId ?? dept?.Id,
                DepartmentCode: dept?.DepartmentCode,
                DepartmentName: dept?.Name,
                Department: departmentLabel,
                RoomId: resolvedRoom?.Id,
                RoomCode: resolvedRoom?.RoomCode,
                RoomName: roomName,
                RoomLocation: roomLocation,
                ServicePointId: resolvedServicePoint?.Id,
                ServicePointName: resolvedServicePoint?.Name,
                WaitingCount: workload.WaitingCount,
                ActiveVisitCount: workload.ActiveVisitCount,
                CurrentTicket: workload.CurrentTicket,
                EstimatedWaitMinutes: workload.EstimatedWaitMinutes,
                EstimatedWait: workload.EstimatedWaitLabel,
                WorkloadLevel: workload.WorkloadLevel,
                IsActive: isDoctorActive && isDeptActive,
                IsServiceAuthorized: isServiceAuthorized,
                IsCompatible: isCompatible,
                IsAvailable: isAvailable,
                IsCurrentDoctor: visit.AssignedDoctorId.HasValue && visit.AssignedDoctorId.Value == doctor.Id,
                UnavailableReason: unavailableReason));
        }

        var sortedItems = items
            .OrderByDescending(i => i.IsAvailable)
            .ThenByDescending(i => i.IsCompatible)
            .ThenBy(i => i.WaitingCount)
            .ThenBy(i => i.DoctorCode, StringComparer.OrdinalIgnoreCase)
            .ThenBy(i => i.DoctorId)
            .ToList();

        var visitCode = !string.IsNullOrWhiteSpace(visit.VisitCode)
            ? visit.VisitCode
            : $"VIS-{visit.Id:D4}";

        return new AssignableDoctorListResponseDto(
            VisitId: visit.Id,
            VisitCode: visitCode,
            VisitStatus: visit.Status ?? "CHECKED_IN",
            HospitalId: effectiveHospitalId,
            AssignedDoctorId: currentDoctor?.Id ?? visit.AssignedDoctorId,
            AssignedDoctorCode: currentDoctor?.DoctorCode,
            AssignedDoctorName: currentDoctor is not null ? FormatDoctorDisplayName(currentDoctor) : null,
            CurrentExaminationRoomId: currentRoom?.Id ?? visit.ExaminationRoomId,
            CurrentExaminationRoomCode: currentRoom?.RoomCode,
            CurrentExaminationRoomName: currentRoom?.Name,
            RequiredServiceId: requiredService?.Id,
            RequiredServiceCode: requiredService?.ServiceCode,
            RequiredServiceName: requiredService?.Name,
            RequiredDepartmentId: requiredDepartmentId,
            RequiredDepartmentName: requiredDepartmentName,
            Patient: patientSummary,
            Doctors: sortedItems);
    }

    public async Task<AssignDoctorToVisitResponseDto> AssignDoctorAsync(
        long actorUserId,
        string visitIdOrCode,
        AssignDoctorToVisitRequest request,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(request);

        var parsedVisit = ParseVisitIdentifier(visitIdOrCode);

        var targetDoctorId = request.DoctorId;
        var rawDoctorCode = request.DoctorCode;

        if (targetDoctorId.HasValue && targetDoctorId.Value <= 0)
        {
            throw new ValidationException("ID bác sĩ phải lớn hơn 0.");
        }

        if (rawDoctorCode is not null && string.IsNullOrWhiteSpace(rawDoctorCode) && !targetDoctorId.HasValue)
        {
            throw new ValidationException("Mã bác sĩ không được để trống.");
        }

        if (!targetDoctorId.HasValue && string.IsNullOrWhiteSpace(rawDoctorCode))
        {
            throw new ValidationException("Vui lòng chọn bác sĩ phụ trách cần gán (DoctorId hoặc DoctorCode).");
        }

        string? targetDoctorCode = null;
        if (!string.IsNullOrWhiteSpace(rawDoctorCode))
        {
            targetDoctorCode = NormalizeCodeOrThrow(rawDoctorCode, "Mã bác sĩ không hợp lệ.");
        }

        var targetRoomId = request.ExaminationRoomId ?? request.RoomId;
        var rawRoomCode = request.RoomCode;

        if (targetRoomId.HasValue && targetRoomId.Value <= 0)
        {
            throw new ValidationException("ID buồng khám phải lớn hơn 0.");
        }

        if (rawRoomCode is not null && string.IsNullOrWhiteSpace(rawRoomCode) && !targetRoomId.HasValue)
        {
            throw new ValidationException("Mã buồng khám không được để trống.");
        }

        string? targetRoomCode = null;
        if (!string.IsNullOrWhiteSpace(rawRoomCode))
        {
            targetRoomCode = NormalizeCodeOrThrow(rawRoomCode, "Mã buồng khám không hợp lệ.");
        }

        if (request.ServiceId.HasValue && request.ServiceId.Value <= 0)
        {
            throw new ValidationException("ID dịch vụ khám phải lớn hơn 0.");
        }

        string? targetServiceCode = null;
        if (request.ServiceCode is not null)
        {
            if (string.IsNullOrWhiteSpace(request.ServiceCode))
            {
                throw new ValidationException("Mã dịch vụ khám không được để trống.");
            }

            targetServiceCode = NormalizeCodeOrThrow(request.ServiceCode, "Mã dịch vụ khám không hợp lệ.");
        }

        string? normalizedPriority = null;
        if (request.Priority is not null)
        {
            if (string.IsNullOrWhiteSpace(request.Priority))
            {
                throw new ValidationException("Mức độ ưu tiên không được để trống.");
            }

            normalizedPriority = ClinicalQueueRules.NormalizePriorityOrThrow(request.Priority);
        }

        var rawReason = request.Reason ?? request.Note;
        var trimmedReason = string.IsNullOrWhiteSpace(rawReason) ? null : rawReason.Trim();
        if (trimmedReason is not null && trimmedReason.Length > 500)
        {
            throw new ValidationException("Lý do / ghi chú phân công bác sĩ không được vượt quá 500 ký tự.");
        }

        var normalizedChangeSource = NormalizeDoctorChangeSource(request.ChangeSource);

        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var nowLocal = AppointmentBookingRules.GetVietnamNow(_timeProvider);
        var today = DateOnly.FromDateTime(nowLocal);

        var actor = await EnsureRoutingActorAccessAsync(actorUserId, nowUtc, ct);

        var visit = await LoadVisitAsync(parsedVisit, asNoTracking: false, ct)
            ?? throw new NotFoundException("Visit", visitIdOrCode.Trim());

        var appointment = await LoadAppointmentWithSlotAsync(visit.AppointmentId, ct);
        var existingQueueEntry = await FindExistingExaminationQueueEntryAsync(visit, asNoTracking: false, ct);

        var normalizedVisitStatus = AppointmentBookingRules.NormalizeStatusKey(visit.Status);
        EnsureVisitCanBeAssignedDoctor(visit, normalizedVisitStatus, existingQueueEntry);

        Doctor? previousDoctor = null;
        if (visit.AssignedDoctorId.HasValue)
        {
            previousDoctor = await _db.Doctors
                .AsNoTracking()
                .Include(d => d.Staff)
                    .ThenInclude(s => s!.Department)
                .Include(d => d.Specialty)
                .FirstOrDefaultAsync(d => d.Id == visit.AssignedDoctorId.Value, ct);
        }

        HospitalRoom? currentRoom = null;
        if (visit.ExaminationRoomId.HasValue)
        {
            currentRoom = await _db.HospitalRooms
                .AsNoTracking()
                .Include(r => r.Department)
                .FirstOrDefaultAsync(r => r.Id == visit.ExaminationRoomId.Value, ct);
        }

        var visitHospitalId = await ResolveVisitHospitalIdAsync(
            visit,
            appointment,
            previousDoctor,
            currentRoom,
            ct);

        if (!actor.IsSystemAdmin &&
            visitHospitalId.HasValue &&
            visitHospitalId.Value != actor.ActorHospitalId!.Value)
        {
            throw new ForbiddenException("Bạn không có quyền thao tác trên lượt khám thuộc cơ sở y tế khác.");
        }

        var effectiveHospitalId = visitHospitalId
            ?? actor.ActorHospitalId
            ?? throw new ValidationException("Không xác định được cơ sở y tế của lượt khám.");

        var targetDoctor = await ResolveTargetDoctorAsync(
            targetDoctorId,
            targetDoctorCode,
            effectiveHospitalId,
            ct)
            ?? throw new NotFoundException(
                "Doctor",
                targetDoctorId?.ToString(CultureInfo.InvariantCulture) ?? targetDoctorCode!);

        if (targetDoctor.Staff is not null &&
            targetDoctor.Staff.Department is null &&
            targetDoctor.Staff.DepartmentId.HasValue)
        {
            targetDoctor.Staff.Department = await _db.Departments
                .AsNoTracking()
                .FirstOrDefaultAsync(d => d.Id == targetDoctor.Staff.DepartmentId.Value, ct);
        }

        var doctorHospitalId = targetDoctor.HospitalId ?? targetDoctor.Staff?.HospitalId;
        if (!actor.IsSystemAdmin &&
            doctorHospitalId.HasValue &&
            doctorHospitalId.Value != actor.ActorHospitalId!.Value)
        {
            throw new ForbiddenException("Bạn không có quyền phân công bác sĩ thuộc cơ sở y tế khác.");
        }

        if (visitHospitalId.HasValue &&
            doctorHospitalId.HasValue &&
            doctorHospitalId.Value != visitHospitalId.Value)
        {
            throw new ValidationException("Bác sĩ được chọn không thuộc cùng cơ sở y tế với lượt khám.");
        }

        var requiredService = await ResolveRequiredServiceAsync(
            request.ServiceId,
            targetServiceCode,
            appointment,
            existingQueueEntry,
            effectiveHospitalId,
            visit.Id,
            ct);

        var eligibility = await DoctorServiceEligibility.EvaluateAsync(
            _db,
            targetDoctor,
            requiredService?.Id,
            ct: ct);

        switch (eligibility.Status)
        {
            case DoctorServiceEligibilityStatus.DoctorInactive:
            case DoctorServiceEligibilityStatus.StaffInactive:
                throw new ConflictException($"Bác sĩ '{targetDoctor.DoctorCode}' hiện đang tạm ngưng hoạt động.");
            case DoctorServiceEligibilityStatus.DepartmentInactive:
                throw new ConflictException(
                    $"Khoa phòng '{targetDoctor.Staff?.Department?.Name ?? "của bác sĩ"}' của bác sĩ '{targetDoctor.DoctorCode}' đang tạm ngưng hoạt động.");
            case DoctorServiceEligibilityStatus.RoomInactive:
                throw new ConflictException($"Buồng khám của bác sĩ '{targetDoctor.DoctorCode}' hiện đang tạm ngưng hoạt động.");
            case DoctorServiceEligibilityStatus.ServiceNotAuthorized:
                throw new ValidationException(
                    $"Bác sĩ '{targetDoctor.DoctorCode}' chưa được phân quyền thực hiện dịch vụ '{requiredService!.Name}'.");
        }

        if (requiredService is not null &&
            requiredService.DepartmentId.HasValue &&
            targetDoctor.Staff?.DepartmentId.HasValue == true &&
            targetDoctor.Staff.DepartmentId.Value != requiredService.DepartmentId.Value)
        {
            throw new ValidationException(
                $"Bác sĩ '{targetDoctor.DoctorCode}' không thuộc cùng khoa phòng với dịch vụ khám '{requiredService.Name}'.");
        }

        HospitalRoom? effectiveRoom = currentRoom;
        if (targetRoomId.HasValue || !string.IsNullOrWhiteSpace(targetRoomCode))
        {
            var requestedRoom = await ResolveTargetRoomAsync(
                targetRoomId,
                targetRoomCode,
                effectiveHospitalId,
                ct)
                ?? throw new NotFoundException(
                    "HospitalRoom",
                    targetRoomId?.ToString(CultureInfo.InvariantCulture) ?? targetRoomCode!);

            if (requestedRoom.Department is null && requestedRoom.DepartmentId.HasValue)
            {
                requestedRoom.Department = await _db.Departments
                    .AsNoTracking()
                    .FirstOrDefaultAsync(d => d.Id == requestedRoom.DepartmentId.Value, ct);
            }

            if (!actor.IsSystemAdmin &&
                requestedRoom.HospitalId.HasValue &&
                requestedRoom.HospitalId.Value != actor.ActorHospitalId!.Value)
            {
                throw new ForbiddenException("Bạn không có quyền gán buồng khám thuộc cơ sở y tế khác.");
            }

            if (visitHospitalId.HasValue &&
                requestedRoom.HospitalId.HasValue &&
                requestedRoom.HospitalId.Value != visitHospitalId.Value)
            {
                throw new ValidationException("Buồng khám không thuộc cùng cơ sở y tế với lượt khám.");
            }

            if (!string.Equals(requestedRoom.RoomType, "EXAMINATION", StringComparison.OrdinalIgnoreCase))
            {
                throw new ValidationException(
                    $"Phòng '{requestedRoom.RoomCode}' (loại '{requestedRoom.RoomType}') không phải là buồng khám lâm sàng.");
            }

            if (!string.Equals(requestedRoom.Status, "ACTIVE", StringComparison.OrdinalIgnoreCase))
            {
                throw new ConflictException(
                    $"Buồng khám '{requestedRoom.RoomCode}' hiện không khả dụng (trạng thái: {requestedRoom.Status}).");
            }

            if (requestedRoom.Department is not null && requestedRoom.Department.IsActive == false)
            {
                throw new ConflictException(
                    $"Khoa phòng '{requestedRoom.Department.Name}' của buồng khám '{requestedRoom.RoomCode}' đang tạm ngưng hoạt động.");
            }

            if (requiredService?.DepartmentId.HasValue == true &&
                requestedRoom.DepartmentId.HasValue &&
                requestedRoom.DepartmentId.Value != requiredService.DepartmentId.Value)
            {
                throw new ValidationException(
                    $"Buồng khám '{requestedRoom.RoomCode}' không thuộc cùng khoa phòng với dịch vụ khám của lượt khám.");
            }

            if (targetDoctor.Staff?.DepartmentId.HasValue == true &&
                requestedRoom.DepartmentId.HasValue &&
                requestedRoom.DepartmentId.Value != targetDoctor.Staff.DepartmentId.Value)
            {
                throw new ValidationException(
                    $"Buồng khám '{requestedRoom.RoomCode}' không tương thích với khoa phòng của bác sĩ '{targetDoctor.DoctorCode}'.");
            }

            var activeOccupancyExcludingCurrent = await CountActiveRoomOccupancyAsync(requestedRoom.Id, visit.Id, ct);
            if (requestedRoom.Capacity.HasValue &&
                requestedRoom.Capacity.Value > 0 &&
                activeOccupancyExcludingCurrent >= requestedRoom.Capacity.Value)
            {
                throw new ConflictException(
                    $"Buồng khám '{requestedRoom.RoomCode}' đã đầy ({activeOccupancyExcludingCurrent}/{requestedRoom.Capacity.Value} ca đang hoạt động). Vui lòng chọn buồng khám khác.");
            }

            effectiveRoom = requestedRoom;
        }
        else if (effectiveRoom is not null)
        {
            if (effectiveRoom.DepartmentId.HasValue &&
                targetDoctor.Staff?.DepartmentId.HasValue == true &&
                effectiveRoom.DepartmentId.Value != targetDoctor.Staff.DepartmentId.Value)
            {
                throw new ValidationException(
                    $"Bác sĩ '{targetDoctor.DoctorCode}' không tương thích với khoa phòng của buồng khám hiện tại '{effectiveRoom.RoomCode}'.");
            }

            // If visit already had a room, sync ExaminationRoomId when the newly assigned doctor is bound to a different active compatible room.
            if (!visit.AssignedDoctorId.HasValue || visit.AssignedDoctorId.Value != targetDoctor.Id)
            {
                var doctorSpecificSp = await ResolveQueueServicePointAsync(
                    null,
                    targetDoctor.Id,
                    effectiveHospitalId,
                    ct);

                if (doctorSpecificSp?.RoomId is long doctorSpRoomId && doctorSpRoomId != effectiveRoom.Id)
                {
                    var candidateDoctorRoom = await _db.HospitalRooms
                        .AsNoTracking()
                        .Include(r => r.Department)
                        .FirstOrDefaultAsync(r => r.Id == doctorSpRoomId, ct);

                    if (candidateDoctorRoom is not null &&
                        string.Equals(candidateDoctorRoom.RoomType, "EXAMINATION", StringComparison.OrdinalIgnoreCase) &&
                        string.Equals(candidateDoctorRoom.Status, "ACTIVE", StringComparison.OrdinalIgnoreCase) &&
                        (!candidateDoctorRoom.HospitalId.HasValue || candidateDoctorRoom.HospitalId.Value == effectiveHospitalId) &&
                        (!effectiveRoom.DepartmentId.HasValue || candidateDoctorRoom.DepartmentId == effectiveRoom.DepartmentId.Value))
                    {
                        var candidateOcc = await CountActiveRoomOccupancyAsync(candidateDoctorRoom.Id, visit.Id, ct);
                        if (!candidateDoctorRoom.Capacity.HasValue ||
                            candidateDoctorRoom.Capacity.Value <= 0 ||
                            candidateOcc < candidateDoctorRoom.Capacity.Value)
                        {
                            effectiveRoom = candidateDoctorRoom;
                        }
                    }
                }
            }
        }

        var patient = appointment?.Patient;
        if (patient is null && visit.PatientId.HasValue)
        {
            patient = await _db.Patients
                .AsNoTracking()
                .FirstOrDefaultAsync(p => p.Id == visit.PatientId.Value, ct);
        }

        var servicePoint = await ResolveQueueServicePointAsync(
            effectiveRoom?.Id,
            targetDoctor.Id,
            effectiveHospitalId,
            ct);

        if (normalizedPriority is not null &&
            ClinicalQueueRules.IsElevated(normalizedPriority) &&
            normalizedPriority != ClinicalQueueRules.NormalizeStoredPriority(existingQueueEntry?.ManualPriority))
        {
            if (trimmedReason is null)
            {
                throw new ValidationException("Vui lòng nhập lý do khi áp dụng mức ưu tiên đặc biệt.");
            }

            ClinicalQueueRules.EnsurePatientEligible(normalizedPriority, patient, today);

            var verificationRequired = await QueuePolicyReader.IsManualPriorityVerificationRequiredAsync(
                _db,
                effectiveHospitalId,
                servicePoint?.Id,
                nowUtc,
                ct);

            if (verificationRequired && request.PriorityVerificationConfirmed != true)
            {
                throw new ValidationException(
                    "Chính sách bệnh viện yêu cầu xác minh giấy tờ trước khi áp dụng ưu tiên đặc biệt (priorityVerificationConfirmed = true).");
            }
        }

        var prePreviousSpId = existingQueueEntry?.CurrentServicePointId ?? existingQueueEntry?.ServicePointId;
        var doctorIdsToLock = new[] { visit.AssignedDoctorId, (long?)targetDoctor.Id }
            .Where(id => id.HasValue)
            .Select(id => id!.Value)
            .Distinct()
            .OrderBy(id => id)
            .ToArray();
        var roomIdsToLock = new[] { visit.ExaminationRoomId, effectiveRoom?.Id }
            .Where(id => id.HasValue)
            .Select(id => id!.Value)
            .Distinct()
            .OrderBy(id => id)
            .ToArray();
        var spIdsToLock = new[] { prePreviousSpId, servicePoint?.Id }
            .Where(id => id.HasValue)
            .Select(id => id!.Value)
            .Distinct()
            .OrderBy(id => id)
            .ToArray();
        var preQueueId = existingQueueEntry?.Id;

        await using var tx = await _db.BeginTransactionAsync(ct);

        // ADR-0059 strict lock order: doctors (05) -> hospital_rooms (06) -> visits (09) -> queue_service_points / unrouted advisory (10) -> queue_entries (11)
        // Stage E2 / E-BR10 / QE-07..08: patient lock (level 02) is acquired FIRST in the
        // canonical order so every queue-creating writer serializes on the patient row
        // before any doctor/room/visit lock — consistent with all other Stage-E2 writers.
        if (visit.PatientId is > 0)
        {
            await _db.TryLockPatientForUpdateAsync(visit.PatientId.Value, ct);
        }

        if (doctorIdsToLock.Length > 0)
        {
            await _db.TryLockDoctorsForUpdateAsync(doctorIdsToLock, ct);
        }

        if (roomIdsToLock.Length > 0)
        {
            await _db.TryLockRoomsForUpdateAsync(roomIdsToLock, ct);
        }


        await _db.TryLockVisitForUpdateAsync(visit.Id, ct);

        if (spIdsToLock.Length > 0)
        {
            await _db.TryLockServicePointsForUpdateAsync(spIdsToLock, ct);
        }
        else if (effectiveRoom is not null && !preQueueId.HasValue)
        {
            await _db.TryLockUnroutedQueueAdvisoryAsync(effectiveHospitalId, today, ct);
        }

        if (preQueueId.HasValue)
        {
            await _db.TryLockQueueEntryForUpdateAsync(preQueueId.Value, ct);
        }

        if (_db is DbContext dbCtx && dbCtx.Database.ProviderName != "Microsoft.EntityFrameworkCore.InMemory")
        {
            dbCtx.ChangeTracker.Clear();
        }

        // Stage E2 / QE-07..08: enforce one active serving queue per patient per hospital
        // post-lock. The examination ticket minted downstream (UpsertExaminationQueueEntryAsync)
        // must never coexist with another active serving queue for this patient.
        await PatientSingleActiveQueueGuard.EnsureNoOtherActiveServingQueueAsync(
            _db,
            visit.PatientId,
            effectiveHospitalId,
            today,
            excludeQueueEntryId: preQueueId,
            ct: ct);
        visit = await LoadVisitAsync((visit.Id, null), asNoTracking: false, ct)
            ?? throw new NotFoundException("Visit", visitIdOrCode.Trim());
        existingQueueEntry = await FindExistingExaminationQueueEntryAsync(visit, asNoTracking: false, ct);
        normalizedVisitStatus = AppointmentBookingRules.NormalizeStatusKey(visit.Status);
        EnsureVisitCanBeAssignedDoctor(visit, normalizedVisitStatus, existingQueueEntry);

        if (effectiveRoom is not null && effectiveRoom.Id != visit.ExaminationRoomId)
        {
            var latestRoom = await _db.HospitalRooms
                .AsNoTracking()
                .FirstOrDefaultAsync(r => r.Id == effectiveRoom.Id, ct)
                ?? throw new NotFoundException("HospitalRoom", effectiveRoom.Id);

            if (!string.Equals(latestRoom.Status, "ACTIVE", StringComparison.OrdinalIgnoreCase))
            {
                throw new ConflictException(
                    $"Buồng khám '{latestRoom.RoomCode}' hiện không khả dụng (trạng thái: {latestRoom.Status}).");
            }

            var lockedRoomOcc = await CountActiveRoomOccupancyAsync(latestRoom.Id, visit.Id, ct);
            if (latestRoom.Capacity.HasValue &&
                latestRoom.Capacity.Value > 0 &&
                lockedRoomOcc >= latestRoom.Capacity.Value)
            {
                throw new ConflictException(
                    $"Buồng khám '{latestRoom.RoomCode}' đã đầy ({lockedRoomOcc}/{latestRoom.Capacity.Value} ca đang hoạt động). Vui lòng chọn buồng khám khác.");
            }
        }

        var previousDoctorId = visit.AssignedDoctorId;
        var previousRoomId = visit.ExaminationRoomId;
        var previousVisitStatus = visit.Status;
        var previousSpId = existingQueueEntry?.CurrentServicePointId ?? existingQueueEntry?.ServicePointId;
        var doctorChanged = previousDoctorId.HasValue && previousDoctorId.Value != targetDoctor.Id;
        var roomChanged = effectiveRoom is not null && previousRoomId.HasValue && previousRoomId.Value != effectiveRoom.Id;

        if (_capacityGuard is not null)
        {
            var capacityScheduledAt = appointment?.Slot?.StartsAt ?? visit.CheckedInAt ?? nowLocal;
            await _capacityGuard.EnsureWithinAsync(
                targetDoctor.Id,
                capacityScheduledAt,
                excludeAppointmentId: visit.AppointmentId,
                excludeVisitId: visit.Id,
                ct: ct);
        }

        var patientRequestedFirstAssignment =
            !previousDoctorId.HasValue &&
            string.Equals(normalizedChangeSource, DoctorPriceChangeSources.Patient, StringComparison.Ordinal);

        DoctorPriceChangeOutcome? priceChange = null;
        if ((doctorChanged || patientRequestedFirstAssignment) && requiredService is not null)
        {
            priceChange = await ApplyDoctorChangePricingAsync(
                visit,
                appointment,
                requiredService,
                targetDoctor,
                normalizedChangeSource,
                trimmedReason,
                actorUserId,
                nowLocal,
                ct);
        }

        visit.AssignedDoctorId = targetDoctor.Id;
        if (doctorChanged)
        {
            visit.OverdueReturnResultSnapshot = null;
        }
        if (effectiveRoom is not null)
        {
            visit.ExaminationRoomId = effectiveRoom.Id;
        }

        visit.CheckedInAt ??= nowLocal;
        if (!visit.CheckedInByStaffId.HasValue && actor.ActorStaffId.HasValue)
        {
            visit.CheckedInByStaffId = actor.ActorStaffId.Value;
        }

        QueueEntry? queueEntry = existingQueueEntry;
        var isAwaitingOrReturnStage = normalizedVisitStatus is "AWAITING_DIAGNOSTIC" or "AWAITING_RESULTS" or "RETURN_CONSULTATION";

        // Owner rule (215): chưa PAID/WAIVED phí khám thì không cấp STT/không vào hàng callable.
        var examFeeSettlement = await ExaminationFeeSettlementRules.LoadAsync(_db, visit.Id, nowLocal, ct);

        if (doctorChanged)
        {
            var crossDayPolicy = await CrossDayVisitPolicyReader.LoadAsync(_db, effectiveHospitalId, nowUtc, ct);
            if (!crossDayPolicy.AllowDoctorReassignment)
            {
                throw new ConflictException(
                    "[DOCTOR_REASSIGNMENT_DISABLED] Chính sách cơ sở y tế hiện không cho phép chuyển bác sĩ phụ trách.");
            }
        }

        if (isAwaitingOrReturnStage)
        {
            visit.Status = normalizedVisitStatus;
            if (queueEntry is not null &&
                !queueEntry.CompletedAt.HasValue &&
                AppointmentBookingRules.NormalizeStatusKey(queueEntry.Status) is not ("COMPLETED" or "CANCELLED" or "DEFERRED"))
            {
                if (servicePoint is not null)
                {
                    queueEntry.ServicePointId ??= servicePoint.Id;
                    queueEntry.CurrentServicePointId = servicePoint.Id;
                }

                if (doctorChanged &&
                    string.Equals(queueEntry.Status, "CALLED", StringComparison.OrdinalIgnoreCase))
                {
                    queueEntry.Status = normalizedVisitStatus == "RETURN_CONSULTATION" ? "READY" : "WAITING";
                    queueEntry.CalledAt = null;
                }

                queueEntry.StateVersion = (queueEntry.StateVersion is > 0 ? queueEntry.StateVersion.Value : 1) + 1;
            }
        }
        else if (visit.ExaminationRoomId.HasValue &&
                 examFeeSettlement.HasActiveCharge &&
                 !examFeeSettlement.IsSettled)
        {
            // Chưa trả/miễn phí khám: giữ lượt ở bước check-in, entry RESERVED không số; auto-enroller
            // cấp số khi thanh toán đủ (item 215).
            visit.Status = "CHECKED_IN";
            queueEntry = await UpsertReservedExaminationQueueEntryAsync(
                visit,
                existingQueueEntry,
                appointment,
                servicePoint,
                normalizedPriority,
                nowLocal,
                ct);
        }
        else if (visit.ExaminationRoomId.HasValue)
        {
            if (string.Equals(normalizedVisitStatus, "CALLED", StringComparison.OrdinalIgnoreCase) && !doctorChanged && !roomChanged)
            {
                visit.Status = "CALLED";
            }
            else
            {
                visit.Status = "WAITING";
            }

            var graceMinutes = await ResolveGraceMinutesAsync(effectiveHospitalId, servicePoint?.Id, nowUtc, ct);
            queueEntry = await UpsertExaminationQueueEntryAsync(
                visit,
                existingQueueEntry,
                appointment,
                servicePoint,
                normalizedPriority,
                doctorChanged || roomChanged,
                today,
                nowLocal,
                graceMinutes,
                ct);
        }
        else
        {
            if (string.IsNullOrWhiteSpace(visit.Status))
            {
                visit.Status = "CHECKED_IN";
            }
            else if (string.Equals(normalizedVisitStatus, "CALLED", StringComparison.OrdinalIgnoreCase) && doctorChanged)
            {
                visit.Status = "WAITING";
            }

            if (queueEntry is not null)
            {
                var bumped = false;
                queueEntry.VisitId = visit.Id;
                if (servicePoint is not null)
                {
                    if (queueEntry.CurrentServicePointId != servicePoint.Id)
                    {
                        bumped = true;
                    }

                    queueEntry.ServicePointId ??= servicePoint.Id;
                    queueEntry.CurrentServicePointId = servicePoint.Id;
                }

                if (doctorChanged &&
                    string.Equals(queueEntry.Status, "CALLED", StringComparison.OrdinalIgnoreCase))
                {
                    queueEntry.Status = "WAITING";
                    queueEntry.CalledAt = null;
                    bumped = true;
                }

                if (normalizedPriority is not null)
                {
                    if (normalizedPriority != ClinicalQueueRules.NormalizeStoredPriority(queueEntry.ManualPriority))
                    {
                        bumped = true;
                    }

                    queueEntry.ManualPriority = normalizedPriority;
                }

                if (bumped || doctorChanged)
                {
                    queueEntry.StateVersion = (queueEntry.StateVersion is > 0 ? queueEntry.StateVersion.Value : 1) + 1;
                }
            }
        }

        var expectedDurationMinutes = await ResolveExpectedDurationMinutesAsync(effectiveHospitalId, nowUtc, ct);
        var allServicePoints = await LoadHospitalServicePointsAsync(effectiveHospitalId, ct);
        var workloadByDoctor = await ComputeDoctorWorkloadsAsync(
            [targetDoctor],
            allServicePoints,
            visit.Id,
            today,
            expectedDurationMinutes,
            ct);
        var doctorWorkload = workloadByDoctor.GetValueOrDefault(
            targetDoctor.Id,
            new DoctorWorkloadMetrics(0, 0, "---", 0, "Khám ngay", WorkloadLow));

        var effectiveHospitalForAudit = visitHospitalId ?? doctorHospitalId ?? actor.ActorHospitalId ?? effectiveHospitalId;
        var changeData = JsonSerializer.Serialize(new
        {
            visitCode = visit.VisitCode,
            patientId = visit.PatientId,
            appointmentId = visit.AppointmentId,
            serviceId = requiredService?.Id,
            serviceCode = requiredService?.ServiceCode,
            previous = new
            {
                assignedDoctorId = previousDoctorId,
                assignedDoctorCode = previousDoctor?.DoctorCode,
                examinationRoomId = previousRoomId,
                status = previousVisitStatus,
            },
            updated = new
            {
                assignedDoctorId = targetDoctor.Id,
                assignedDoctorCode = targetDoctor.DoctorCode,
                assignedDoctorName = targetDoctor.Staff?.FullName,
                examinationRoomId = visit.ExaminationRoomId,
                roomCode = effectiveRoom?.RoomCode,
                status = visit.Status,
                servicePointId = queueEntry?.CurrentServicePointId ?? queueEntry?.ServicePointId ?? servicePoint?.Id,
                queueNumber = queueEntry?.QueueNumber,
                priority = queueEntry?.ManualPriority ?? normalizedPriority,
                waitingCount = doctorWorkload.WaitingCount,
                workloadLevel = doctorWorkload.WorkloadLevel,
            },
            reason = trimmedReason,
            priorityVerificationConfirmed = request.PriorityVerificationConfirmed == true,
            pricing = priceChange is null
                ? null
                : new
                {
                    changeSource = priceChange.ChangeSource,
                    previousAmount = priceChange.PreviousAmount,
                    newAmount = priceChange.NewAmount,
                    priceSource = priceChange.PriceSource,
                    priceVersion = priceChange.PriceVersion,
                    priceDoctorId = priceChange.PriceDoctorId,
                    applied = priceChange.Applied,
                },
        });

        _db.AuditLogs.Add(new AuditLog
        {
            ActorUserId = actorUserId,
            HospitalId = effectiveHospitalForAudit,
            Action = VisitDoctorAssignedAction,
            EntityType = "VISIT",
            EntityId = visit.Id.ToString(CultureInfo.InvariantCulture),
            Reason = trimmedReason,
            ChangeData = changeData,
            IpAddress = !string.IsNullOrWhiteSpace(ipAddress) && IPAddress.TryParse(ipAddress, out var parsedIp)
                ? parsedIp
                : null,
            OccurredAt = nowUtc,
        });

        await _db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);

        var effectiveServicePointId = queueEntry?.CurrentServicePointId
            ?? queueEntry?.ServicePointId
            ?? servicePoint?.Id;

        if (visit.AppointmentId is long assignedApptId && visit.ExaminationRoomId.HasValue)
        {
            await MedFlow.Application.Services.Realtime.RealtimeRevokeSafeExtensions.TryMigrateAppointmentBucketSafeAsync(
                _accessRevoker,
                assignedApptId,
                effectiveServicePointId,
                visit.ExaminationRoomId,
                ct);
        }

        if ((previousRoomId.HasValue && previousRoomId != visit.ExaminationRoomId) ||
            (previousSpId.HasValue && previousSpId != effectiveServicePointId))
        {
            await MedFlow.Application.Services.Realtime.RealtimePublishSafeExtensions.TryPublishQueueChangedSafeAsync(
                _realtimePublisher,
                new MedFlow.Application.DTOs.Realtime.QueueChangedNotification(
                    HospitalId: effectiveHospitalForAudit,
                    ServicePointId: previousSpId,
                    RoomId: previousRoomId,
                    AppointmentId: visit.AppointmentId),
                ct);
        }

        if (visit.ExaminationRoomId.HasValue || effectiveServicePointId.HasValue)
        {
            await MedFlow.Application.Services.Realtime.RealtimePublishSafeExtensions.TryPublishQueueChangedSafeAsync(
                _realtimePublisher,
                new MedFlow.Application.DTOs.Realtime.QueueChangedNotification(
                    HospitalId: effectiveHospitalForAudit,
                    ServicePointId: effectiveServicePointId,
                    RoomId: visit.ExaminationRoomId,
                    AppointmentId: visit.AppointmentId),
                ct);
        }
        var visitCode = !string.IsNullOrWhiteSpace(visit.VisitCode)
            ? visit.VisitCode
            : $"VIS-{visit.Id:D4}";

        var servicePointName = servicePoint?.Name;
        if (servicePointName is null && effectiveServicePointId.HasValue)
        {
            servicePointName = allServicePoints
                .FirstOrDefault(sp => sp.Id == effectiveServicePointId.Value)
                ?.Name;
        }

        var department = targetDoctor.Staff?.Department ?? effectiveRoom?.Department ?? requiredService?.Department;

        return new AssignDoctorToVisitResponseDto(
            VisitId: visit.Id,
            VisitCode: visitCode,
            VisitStatus: visit.Status ?? "CHECKED_IN",
            HospitalId: effectiveHospitalForAudit,
            PatientId: visit.PatientId ?? patient?.Id,
            PatientCode: patient?.PatientCode,
            PatientName: patient?.FullName,
            AppointmentId: visit.AppointmentId,
            AppointmentCode: appointment?.AppointmentCode,
            PreviousDoctorId: previousDoctorId,
            PreviousDoctorCode: previousDoctor?.DoctorCode,
            PreviousDoctorName: previousDoctor?.Staff?.FullName,
            AssignedDoctorId: targetDoctor.Id,
            AssignedDoctorCode: targetDoctor.DoctorCode,
            AssignedDoctorName: FormatDoctorDisplayName(targetDoctor),
            ProfessionalTitle: targetDoctor.ProfessionalTitle,
            SpecialtyId: targetDoctor.SpecialtyId,
            SpecialtyCode: targetDoctor.Specialty?.SpecialtyCode,
            SpecialtyName: targetDoctor.Specialty?.Name,
            DepartmentId: department?.Id ?? targetDoctor.Staff?.DepartmentId,
            DepartmentCode: department?.DepartmentCode,
            DepartmentName: department?.Name,
            ExaminationRoomId: visit.ExaminationRoomId,
            RoomCode: effectiveRoom?.RoomCode,
            RoomName: effectiveRoom?.Name,
            RoomLocation: effectiveRoom?.Location,
            ServiceId: requiredService?.Id,
            ServiceCode: requiredService?.ServiceCode,
            ServiceName: requiredService?.Name,
            QueueEntryId: queueEntry?.Id,
            QueueNumber: queueEntry?.QueueNumber,
            QueueCode: queueEntry?.QueueNumber.HasValue == true
                ? $"B{queueEntry.QueueNumber.Value:D3}"
                : null,
            QueueStatus: queueEntry?.Status,
            Priority: queueEntry?.ManualPriority ?? normalizedPriority,
            ServicePointId: effectiveServicePointId,
            ServicePointName: servicePointName,
            WaitingCount: doctorWorkload.WaitingCount,
            WorkloadLevel: doctorWorkload.WorkloadLevel,
            CheckedInByStaffId: visit.CheckedInByStaffId,
            CheckedInAt: visit.CheckedInAt,
            AssignedAtUtc: nowUtc,
            ConfirmedPriceAmount: visit.ConfirmedPriceAmount,
            PriceSource: priceChange?.PriceSource ?? visit.ConfirmedPriceSource,
            IsExaminationFeePaid: examFeeSettlement.IsSettled,
            ExaminationFeeReason: examFeeSettlement.IsSettled
                ? null
                : ExaminationQueueService.UnpaidExaminationFeeReason);
    }

    public static string ClassifyWorkloadLevel(int waitingCount)
    {
        if (waitingCount <= LowWorkloadMaxWaiting)
        {
            return WorkloadLow;
        }

        if (waitingCount <= MediumWorkloadMaxWaiting)
        {
            return WorkloadMedium;
        }

        return WorkloadHigh;
    }

    private static (long? Id, string? Code) ParseVisitIdentifier(string visitIdOrCode)
    {
        if (string.IsNullOrWhiteSpace(visitIdOrCode))
        {
            throw new ValidationException("Mã định danh lượt khám không được để trống.");
        }

        var trimmed = visitIdOrCode.Trim();
        if (trimmed.StartsWith('#'))
        {
            trimmed = trimmed[1..].TrimStart();
        }

        if (string.IsNullOrEmpty(trimmed))
        {
            throw new ValidationException("Mã định danh lượt khám không được để trống.");
        }

        if (long.TryParse(trimmed, NumberStyles.Integer, CultureInfo.InvariantCulture, out var numericId))
        {
            if (numericId <= 0)
            {
                throw new ValidationException("ID lượt khám phải lớn hơn 0.");
            }

            return (numericId, null);
        }

        if (trimmed.Length > 40 ||
            !trimmed.All(ch => char.IsLetterOrDigit(ch) || ch == '-' || ch == '_'))
        {
            throw new ValidationException("Mã định danh lượt khám không hợp lệ.");
        }

        return (null, trimmed.ToUpperInvariant());
    }

    private static string NormalizeCodeOrThrow(string rawCode, string errorMessage)
    {
        var normalized = rawCode.Trim().ToUpperInvariant();
        if (normalized.Length == 0 ||
            normalized.Length > 40 ||
            !normalized.All(ch => char.IsLetterOrDigit(ch) || ch == '-' || ch == '_' || ch == '.'))
        {
            throw new ValidationException(errorMessage);
        }

        return normalized;
    }

    private static void EnsureVisitCanBeAssignedDoctor(
        Visit visit,
        string normalizedVisitStatus,
        QueueEntry? existingQueueEntry)
    {
        if (visit.CompletedAt.HasValue ||
            string.Equals(normalizedVisitStatus, "COMPLETED", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(normalizedVisitStatus, "DONE", StringComparison.OrdinalIgnoreCase))
        {
            throw new ConflictException("Lượt khám đã hoàn tất, không thể phân công bác sĩ.");
        }

        if (string.Equals(normalizedVisitStatus, "CANCELLED", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(normalizedVisitStatus, "NO_SHOW", StringComparison.OrdinalIgnoreCase))
        {
            throw new ConflictException("Lượt khám đã hủy hoặc vắng mặt, không thể phân công bác sĩ.");
        }

        if (ActiveConsultationStatuses.Contains(normalizedVisitStatus))
        {
            throw new ConflictException("Bệnh nhân đang trong quá trình khám lâm sàng, không thể thay đổi bác sĩ phụ trách.");
        }

        if (existingQueueEntry is not null)
        {
            var normalizedQueueStatus = AppointmentBookingRules.NormalizeStatusKey(existingQueueEntry.Status);
            if ((existingQueueEntry.StartedAt.HasValue && !existingQueueEntry.CompletedAt.HasValue) ||
                ActiveConsultationStatuses.Contains(normalizedQueueStatus))
            {
                throw new ConflictException("Bệnh nhân đã bắt đầu khám lâm sàng, không thể thay đổi bác sĩ phụ trách.");
            }
        }
    }

    private sealed record RoutingActorContext(
        bool IsSystemAdmin,
        long? ActorHospitalId,
        long? ActorStaffId);

    private async Task<RoutingActorContext> EnsureRoutingActorAccessAsync(
        long actorUserId,
        DateTime nowUtc,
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
            throw new ForbiddenException("Tài khoản người dùng không ở trạng thái hoạt động.");
        }

        if (actorUser.LockedUntil.HasValue && actorUser.LockedUntil.Value > nowUtc)
        {
            throw new ForbiddenException("Tài khoản người dùng đang bị tạm khóa.");
        }

        var actorRoleIds = await _db.UserRoles
            .AsNoTracking()
            .Where(ur => ur.UserId == actorUserId)
            .Select(ur => ur.RoleId)
            .ToListAsync(ct);

        var actorRoleCodes = await _db.Roles
            .AsNoTracking()
            .Where(r => actorRoleIds.Contains(r.Id))
            .Select(r => r.Code)
            .ToListAsync(ct);

        var isSystemAdmin = actorRoleCodes.Any(c =>
            string.Equals(c, RoleNames.SystemAdmin, StringComparison.OrdinalIgnoreCase));
        var isHospitalAdmin = actorRoleCodes.Any(c =>
            string.Equals(c, RoleNames.HospitalAdmin, StringComparison.OrdinalIgnoreCase));
        var isReception = actorRoleCodes.Any(c =>
            string.Equals(c, RoleNames.Reception, StringComparison.OrdinalIgnoreCase));

        if (!isSystemAdmin && !isHospitalAdmin && !isReception)
        {
            throw new ForbiddenException("Người dùng không có quyền phân công bác sĩ cho lượt khám.");
        }

        var rolePermissionIds = actorRoleIds.Count > 0
            ? await _db.RolePermissions
                .AsNoTracking()
                .Where(rp => actorRoleIds.Contains(rp.RoleId))
                .Select(rp => rp.PermissionId)
                .Distinct()
                .ToListAsync(ct)
            : [];

        if (rolePermissionIds.Count == 0)
        {
            throw new ForbiddenException(
                "Vai trò hiện tại chưa được cấp quyền phân công lượt khám.");
        }

        var permissionCodes = await _db.Permissions
            .AsNoTracking()
            .Where(p => rolePermissionIds.Contains(p.Id))
            .Select(p => p.Code)
            .ToListAsync(ct);

        var hasPermission = isSystemAdmin
            ? permissionCodes.Any(c =>
                SystemAdminAllowedPermissions.Any(allowed =>
                    string.Equals(c, allowed, StringComparison.OrdinalIgnoreCase)))
            : isHospitalAdmin
                ? permissionCodes.Any(c =>
                    HospitalAdminAllowedPermissions.Any(allowed =>
                        string.Equals(c, allowed, StringComparison.OrdinalIgnoreCase)))
                : permissionCodes.Any(c =>
                    string.Equals(c, PermissionCodes.VisitAssign, StringComparison.OrdinalIgnoreCase));

        if (!hasPermission)
        {
            throw new ForbiddenException(
                "Vai trò hiện tại chưa được cấp quyền phân công lượt khám.");
        }

        var actorStaff = await _db.Staff
            .AsNoTracking()
            .FirstOrDefaultAsync(s => s.UserId == actorUserId, ct);

        if (actorStaff is not null &&
            !string.Equals(actorStaff.Status, "ACTIVE", StringComparison.OrdinalIgnoreCase))
        {
            throw new ForbiddenException("Hồ sơ nhân sự của người dùng không ở trạng thái hoạt động.");
        }

        if (!isSystemAdmin)
        {
            if (actorStaff is null || !actorStaff.HospitalId.HasValue)
            {
                throw new ForbiddenException("Tài khoản nhân sự chưa được gán cơ sở y tế.");
            }

            var hospital = await _db.Hospitals
                .AsNoTracking()
                .FirstOrDefaultAsync(h => h.Id == actorStaff.HospitalId.Value, ct)
                ?? throw new NotFoundException("Hospital", actorStaff.HospitalId.Value);

            if (hospital.IsActive == false)
            {
                throw new ForbiddenException("Cơ sở y tế của nhân sự hiện đang ngừng hoạt động.");
            }
        }

        return new RoutingActorContext(isSystemAdmin, actorStaff?.HospitalId, actorStaff?.Id);
    }

    private async Task<Visit?> LoadVisitAsync(
        (long? Id, string? Code) parsedVisit,
        bool asNoTracking,
        CancellationToken ct)
    {
        var query = asNoTracking ? _db.Visits.AsNoTracking() : _db.Visits.AsQueryable();

        if (parsedVisit.Id.HasValue)
        {
            return await query.FirstOrDefaultAsync(v => v.Id == parsedVisit.Id.Value, ct);
        }

        return await query.FirstOrDefaultAsync(
            v => v.VisitCode != null && v.VisitCode.ToUpper() == parsedVisit.Code,
            ct);
    }

    private async Task<Appointment?> LoadAppointmentWithSlotAsync(long? appointmentId, CancellationToken ct)
    {
        if (!appointmentId.HasValue)
        {
            return null;
        }

        return await _db.Appointments
            .AsNoTracking()
            .Include(a => a.Patient)
            .Include(a => a.Slot)
                .ThenInclude(s => s!.Service)
                    .ThenInclude(sv => sv!.Department)
            .Include(a => a.Slot)
                .ThenInclude(s => s!.Service)
                    .ThenInclude(sv => sv!.Specialty)
            .Include(a => a.Slot)
                .ThenInclude(s => s!.Room)
                    .ThenInclude(r => r!.Department)
            .Include(a => a.Slot)
                .ThenInclude(s => s!.Doctor)
                    .ThenInclude(d => d!.Staff)
                        .ThenInclude(st => st!.Department)
            .FirstOrDefaultAsync(a => a.Id == appointmentId.Value, ct);
    }

    private async Task<long?> ResolveVisitHospitalIdAsync(
        Visit visit,
        Appointment? appointment,
        Doctor? assignedDoctor,
        HospitalRoom? currentRoom,
        CancellationToken ct)
    {
        var hospitalId = currentRoom?.HospitalId
            ?? currentRoom?.Department?.HospitalId
            ?? assignedDoctor?.HospitalId
            ?? assignedDoctor?.Staff?.HospitalId
            ?? appointment?.Slot?.Service?.HospitalId
            ?? appointment?.Slot?.Room?.HospitalId
            ?? appointment?.Slot?.Doctor?.HospitalId
            ?? appointment?.Slot?.Doctor?.Staff?.HospitalId;

        if (hospitalId.HasValue)
        {
            return hospitalId.Value;
        }

        if (visit.CheckedInByStaffId.HasValue)
        {
            hospitalId = await _db.Staff
                .AsNoTracking()
                .Where(s => s.Id == visit.CheckedInByStaffId.Value)
                .Select(s => s.HospitalId)
                .FirstOrDefaultAsync(ct);
        }
        if (!hospitalId.HasValue && !visit.AppointmentId.HasValue)
        {
            var walkInMetadata = await CreateWalkInVisitService.LoadWalkInAuditMetadataStaticAsync(_db, visit.Id, ct);
            hospitalId = walkInMetadata.HospitalId;
        }

        return hospitalId;
    }

    private sealed record DoctorPriceChangeOutcome(
        string ChangeSource,
        decimal PreviousAmount,
        decimal NewAmount,
        string? PriceSource,
        string? PriceVersion,
        long? PriceDoctorId,
        bool Applied);

    /// <summary>
    /// Owner rules for changing the assigned doctor:
    /// HOSPITAL — never charge more; reduce when the new doctor is cheaper.
    /// PATIENT  — confirm the new doctor+service price (difference handling).
    /// Successful payments are never rewritten; refunds are not supported, so a paid visit whose
    /// price would change is blocked with a clear message.
    /// </summary>
    private async Task<DoctorPriceChangeOutcome?> ApplyDoctorChangePricingAsync(
        Visit visit,
        Appointment? appointment,
        Service service,
        Doctor newDoctor,
        string? rawChangeSource,
        string? reason,
        long actorUserId,
        DateTime nowLocal,
        CancellationToken ct)
    {
        var changeSource = NormalizeDoctorChangeSource(rawChangeSource);

        VisitCharge? examCharge = null;
        try
        {
            examCharge = await _db.VisitCharges
                .Where(c =>
                    c.VisitId == visit.Id &&
                    c.ChargeType == VisitChargeTypes.Examination &&
                    c.Status == VisitChargeStatuses.Active)
                .OrderByDescending(c => c.Id)
                .FirstOrDefaultAsync(ct);
        }
        catch (NotSupportedException)
        {
        }

        var previousAmount = visit.ConfirmedPriceAmount ?? examCharge?.UnitPrice;
        if (!previousAmount.HasValue)
        {
            return null;
        }

        // Rule 3: for a booking made by SERVICE, the hospital assigning a doctor keeps the
        // confirmed service price regardless of that doctor's own price.
        if (changeSource == DoctorPriceChangeSources.Hospital &&
            string.Equals(appointment?.QuotedPriceMode, ExaminationPriceModes.Service, StringComparison.OrdinalIgnoreCase))
        {
            return new DoctorPriceChangeOutcome(
                changeSource,
                previousAmount.Value,
                previousAmount.Value,
                visit.ConfirmedPriceSource,
                visit.ConfirmedPriceVersion,
                visit.ConfirmedPriceDoctorId,
                Applied: false);
        }

        var quote = await ExaminationPriceResolver.ResolveCurrentOrThrowAsync(
            _db,
            service.Id,
            newDoctor.Id,
            nowLocal,
            ct);

        var targetAmount = changeSource == DoctorPriceChangeSources.Patient
            ? quote.Amount
            : Math.Min(previousAmount.Value, quote.Amount);

        var payments = new List<Payment>();
        try
        {
            payments = await _db.Payments
                .Where(p => p.VisitId == visit.Id)
                .ToListAsync(ct);
        }
        catch (NotSupportedException)
        {
        }

        var paidAmount = payments
            .Where(p => string.Equals(p.Status?.Trim(), MedFlow.Application.Services.Payments.PaymentStatuses.Paid, StringComparison.OrdinalIgnoreCase))
            .Sum(p => p.Amount ?? 0m);

        try
        {
            var paidAllocations = await _db.PaymentAllocations
                .Where(a => a.VisitId == visit.Id && a.Status == PaymentAllocationStatuses.Paid)
                .ToListAsync(ct);
            paidAmount = Math.Max(
                paidAmount,
                paidAllocations.Sum(a => a.AllocatedAmount));
        }
        catch (NotSupportedException)
        {
        }

        var priceChanged = targetAmount != previousAmount.Value;
        if (priceChanged && paidAmount > 0m)
        {
            var difference = targetAmount - previousAmount.Value;
            throw new ConflictException(
                difference < 0m
                    ? "Giao dịch đã thanh toán thành công không được sửa trực tiếp và hệ thống chưa hỗ trợ hoàn tiền. " +
                      "Không thể chuyển sang bác sĩ có giá khám thấp hơn sau khi đã thanh toán."
                    : "Giao dịch đã thanh toán thành công không được sửa trực tiếp. " +
                      "Vui lòng xử lý phần chênh lệch theo quy trình thu bổ sung trước khi đổi bác sĩ.");
        }

        if (priceChanged)
        {
            visit.ConfirmedPriceAmount = targetAmount;
            visit.ConfirmedPriceSource = quote.Source;
            visit.ConfirmedPriceVersion = quote.Version;
            visit.ConfirmedPriceDoctorId = quote.DoctorId;
            visit.ConfirmedPriceAt = nowLocal;

            if (examCharge is not null)
            {
                examCharge.UnitPrice = targetAmount;
                examCharge.PaymentRequirement = targetAmount == 0m ? "WAIVED" : "REQUIRED";
                examCharge.PriceSource = quote.Source;
                examCharge.PriceVersion = quote.Version;
                examCharge.PriceDoctorId = quote.DoctorId;
                examCharge.PriceConfirmedAt = nowLocal;
            }

            // Price changed: any pending QR was generated for the old amount and may already be on
            // screen. Cancel it so reception regenerates a QR from the confirmed charge instead of
            // letting the patient pay a stale amount.
            foreach (var payment in payments.Where(p =>
                         string.Equals(p.Status?.Trim(), MedFlow.Application.Services.Payments.PaymentStatuses.Pending, StringComparison.OrdinalIgnoreCase) &&
                         (examCharge is null || !p.VisitChargeId.HasValue || p.VisitChargeId == examCharge.Id)))
            {
                payment.Status = MedFlow.Application.Services.Payments.PaymentStatuses.Cancelled;
            }

            try
            {
                var pendingAllocations = await _db.PaymentAllocations
                    .Where(a =>
                        a.VisitId == visit.Id &&
                        a.Status == PaymentAllocationStatuses.Pending &&
                        (examCharge == null || a.VisitChargeId == examCharge.Id))
                    .ToListAsync(ct);

                foreach (var allocation in pendingAllocations)
                {
                    allocation.Status = PaymentAllocationStatuses.Cancelled;
                }
            }
            catch (NotSupportedException)
            {
            }
        }

        return new DoctorPriceChangeOutcome(
            changeSource,
            previousAmount.Value,
            targetAmount,
            visit.ConfirmedPriceSource,
            visit.ConfirmedPriceVersion,
            visit.ConfirmedPriceDoctorId,
            priceChanged);
    }

    private static string NormalizeDoctorChangeSource(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            return DoctorPriceChangeSources.Hospital;
        }

        var normalized = raw.Trim().ToUpperInvariant();
        return normalized switch
        {
            DoctorPriceChangeSources.Patient => DoctorPriceChangeSources.Patient,
            DoctorPriceChangeSources.Hospital => DoctorPriceChangeSources.Hospital,
            _ => throw new ValidationException("Nguồn đổi bác sĩ không hợp lệ. Chỉ chấp nhận HOSPITAL hoặc PATIENT."),
        };
    }

    private async Task<Service?> ResolveRequiredServiceAsync(
        long? explicitServiceId,
        string? explicitServiceCode,
        Appointment? appointment,
        QueueEntry? existingQueueEntry,
        long effectiveHospitalId,
        long visitId,
        CancellationToken ct)
    {
        if (explicitServiceId.HasValue || !string.IsNullOrWhiteSpace(explicitServiceCode))
        {
            Service? explicitService = null;
            if (explicitServiceId.HasValue)
            {
                explicitService = await _db.Services
                    .AsNoTracking()
                    .Include(s => s.Department)
                    .Include(s => s.Specialty)
                    .FirstOrDefaultAsync(s => s.Id == explicitServiceId.Value, ct);

                if (explicitService is null)
                {
                    throw new NotFoundException("Service", explicitServiceId.Value);
                }

                if (!string.IsNullOrWhiteSpace(explicitServiceCode) &&
                    !string.Equals(explicitService.ServiceCode, explicitServiceCode, StringComparison.OrdinalIgnoreCase))
                {
                    throw new ValidationException("Mã dịch vụ khám không khớp với ID dịch vụ đã chọn.");
                }
            }
            else if (!string.IsNullOrWhiteSpace(explicitServiceCode))
            {
                explicitService = await _db.Services
                    .AsNoTracking()
                    .Include(s => s.Department)
                    .Include(s => s.Specialty)
                    .Where(s => s.ServiceCode.ToUpper() == explicitServiceCode)
                    .OrderByDescending(s => s.HospitalId == effectiveHospitalId)
                    .FirstOrDefaultAsync(ct);

                if (explicitService is null)
                {
                    throw new NotFoundException("Service", explicitServiceCode);
                }
            }

            if (explicitService!.HospitalId.HasValue &&
                explicitService.HospitalId.Value != effectiveHospitalId)
            {
                throw new ValidationException("Dịch vụ khám không thuộc cùng cơ sở y tế với lượt khám.");
            }

            if (explicitService.IsActive == false)
            {
                throw new ConflictException($"Dịch vụ khám '{explicitService.Name}' hiện đang tạm ngưng hoạt động.");
            }

            if (!string.IsNullOrWhiteSpace(explicitService.ServiceType) &&
                !string.Equals(explicitService.ServiceType, "EXAMINATION", StringComparison.OrdinalIgnoreCase))
            {
                throw new ValidationException(
                    $"Dịch vụ '{explicitService.ServiceCode}' không phải là dịch vụ khám lâm sàng.");
            }

            return explicitService;
        }

        if (appointment?.Slot?.Service is not null)
        {
            return appointment.Slot.Service;
        }

        if (appointment?.Slot?.ServiceId is long slotServiceId)
        {
            return await _db.Services
                .AsNoTracking()
                .Include(s => s.Department)
                .Include(s => s.Specialty)
                .FirstOrDefaultAsync(s => s.Id == slotServiceId, ct);
        }

        var spId = existingQueueEntry?.CurrentServicePointId ?? existingQueueEntry?.ServicePointId;
        if (spId.HasValue)
        {
            try
            {
                var spServiceId = await _db.QueueServicePoints
                    .AsNoTracking()
                    .Where(sp => sp.Id == spId.Value)
                    .Select(sp => sp.ServiceId)
                    .FirstOrDefaultAsync(ct);

                if (spServiceId.HasValue)
                {
                    return await _db.Services
                        .AsNoTracking()
                        .Include(s => s.Department)
                        .Include(s => s.Specialty)
                        .FirstOrDefaultAsync(s => s.Id == spServiceId.Value, ct);
                }
            }
            catch (NotSupportedException)
            {
                // Ignore when QueueServicePoints DbSet is not configured in unit test double.
            }
        }

        // Walk-in visits without a routed service point still carry their examination service on
        // the active EXAMINATION charge. Doctor-change pricing must resolve that service.
        try
        {
            var chargeServiceId = await _db.VisitCharges
                .AsNoTracking()
                .Where(c =>
                    c.VisitId == visitId &&
                    c.ChargeType == VisitChargeTypes.Examination &&
                    c.Status == VisitChargeStatuses.Active &&
                    c.ServiceId != null)
                .OrderByDescending(c => c.Id)
                .Select(c => c.ServiceId)
                .FirstOrDefaultAsync(ct);

            if (chargeServiceId.HasValue)
            {
                return await _db.Services
                    .AsNoTracking()
                    .Include(s => s.Department)
                    .Include(s => s.Specialty)
                    .FirstOrDefaultAsync(s => s.Id == chargeServiceId.Value, ct);
            }
        }
        catch (NotSupportedException)
        {
        }

        return null;
    }

    private async Task<VisitPatientSummaryDto> BuildVisitPatientSummaryAsync(
        Visit visit,
        Appointment? appointment,
        Service? requiredService,
        DateOnly today,
        DateTime nowLocal,
        CancellationToken ct)
    {
        var patient = appointment?.Patient;
        var patientId = visit.PatientId ?? appointment?.PatientId;
        if (patient is null && patientId.HasValue)
        {
            patient = await _db.Patients
                .AsNoTracking()
                .FirstOrDefaultAsync(p => p.Id == patientId.Value, ct);
        }

        var visitCode = !string.IsNullOrWhiteSpace(visit.VisitCode)
            ? visit.VisitCode
            : $"VIS-{visit.Id:D4}";

        var genderLabel = NormalizeGenderLabel(patient?.Gender);
        var age = AppointmentSlotService.CalculateAge(patient?.DateOfBirth, today);
        var cccdVerified = !string.IsNullOrWhiteSpace(patient?.IdentificationHash);

        var price = 0m;
        if (requiredService is not null)
        {
            price = await TryGetActiveServicePriceAsync(requiredService.Id, nowLocal, ct);
        }

        return new VisitPatientSummaryDto(
            VisitId: visitCode,
            VisitNumericId: visit.Id,
            VisitCode: visitCode,
            PatientId: patient?.Id ?? patientId,
            PatientCode: patient?.PatientCode ?? string.Empty,
            FullName: patient?.FullName ?? string.Empty,
            Gender: genderLabel,
            Age: age,
            CccdVerified: cccdVerified,
            ServiceId: requiredService?.Id,
            ServiceCode: requiredService?.ServiceCode ?? string.Empty,
            ServiceName: requiredService?.Name ?? "Khám lâm sàng ngoại trú",
            Price: price);
    }

    private static string NormalizeGenderLabel(string? gender)
    {
        if (string.IsNullOrWhiteSpace(gender))
        {
            return "Khác";
        }

        return gender.Trim().ToUpperInvariant() switch
        {
            "MALE" or "NAM" => "Nam",
            "FEMALE" or "NU" or "NỮ" => "Nữ",
            _ => "Khác",
        };
    }

    private async Task<decimal> TryGetActiveServicePriceAsync(long serviceId, DateTime nowLocal, CancellationToken ct)
    {
        try
        {
            var prices = await _db.ServicePrices
                .AsNoTracking()
                .Where(sp =>
                    sp.ServiceId == serviceId &&
                    (!sp.EffectiveFrom.HasValue || sp.EffectiveFrom.Value <= nowLocal) &&
                    (!sp.EffectiveTo.HasValue || sp.EffectiveTo.Value >= nowLocal))
                .OrderByDescending(sp => sp.EffectiveFrom)
                .ThenByDescending(sp => sp.Id)
                .ToListAsync(ct);

            return prices.FirstOrDefault()?.PriceAmount ?? 0m;
        }
        catch (NotSupportedException)
        {
            return 0m;
        }
    }

    private async Task<List<Doctor>> LoadHospitalDoctorsAsync(long hospitalId, CancellationToken ct)
    {
        var allDoctors = await _db.Doctors
            .AsNoTracking()
            .Include(d => d.Staff)
                .ThenInclude(s => s!.Department)
            .Include(d => d.Specialty)
            .OrderBy(d => d.DoctorCode)
            .ThenBy(d => d.Id)
            .ToListAsync(ct);

        return allDoctors
            .Where(d =>
                (d.HospitalId ?? d.Staff?.HospitalId) == hospitalId)
            .ToList();
    }

    private async Task<List<QueueServicePoint>> LoadHospitalServicePointsAsync(
        long hospitalId,
        CancellationToken ct)
    {
        try
        {
            return await _db.QueueServicePoints
                .AsNoTracking()
                .Where(sp =>
                    sp.IsActive != false &&
                    (!sp.HospitalId.HasValue || sp.HospitalId.Value == hospitalId))
                .OrderBy(sp => sp.Id)
                .ToListAsync(ct);
        }
        catch (NotSupportedException)
        {
            return [];
        }
    }

    private async Task<List<ExaminationSlot>> LoadTodayDoctorSlotsAsync(
        IReadOnlyCollection<long> doctorIds,
        DateOnly today,
        CancellationToken ct)
    {
        if (doctorIds.Count == 0)
        {
            return [];
        }

        var dayStart = today.ToDateTime(TimeOnly.MinValue, DateTimeKind.Unspecified);
        var dayEnd = dayStart.AddDays(1);

        return await _db.ExaminationSlots
            .AsNoTracking()
            .Include(s => s.Room)
                .ThenInclude(r => r!.Department)
            .Where(s =>
                s.DoctorId.HasValue &&
                doctorIds.Contains(s.DoctorId.Value) &&
                s.StartsAt.HasValue &&
                s.StartsAt.Value >= dayStart &&
                s.StartsAt.Value < dayEnd)
            .OrderBy(s => s.StartsAt)
            .ToListAsync(ct);
    }

    private static (HospitalRoom? Room, QueueServicePoint? ServicePoint) ResolveDoctorRoomAndServicePoint(
        Doctor doctor,
        HospitalRoom? currentVisitRoom,
        IReadOnlyList<HospitalRoom> hospitalRooms,
        IReadOnlyList<QueueServicePoint> servicePoints,
        IReadOnlyList<ExaminationSlot> todaySlots)
    {
        var doctorSp = servicePoints.FirstOrDefault(sp =>
                sp.DoctorId == doctor.Id &&
                currentVisitRoom is not null &&
                sp.RoomId == currentVisitRoom.Id)
            ?? servicePoints.FirstOrDefault(sp => sp.DoctorId == doctor.Id);

        HospitalRoom? resolvedRoom = null;
        if (currentVisitRoom is not null &&
            (!currentVisitRoom.DepartmentId.HasValue ||
             doctor.Staff?.DepartmentId is null ||
             currentVisitRoom.DepartmentId.Value == doctor.Staff.DepartmentId.Value) &&
            doctorSp?.RoomId == currentVisitRoom.Id)
        {
            resolvedRoom = currentVisitRoom;
        }

        if (resolvedRoom is null && doctorSp?.RoomId is long spRoomId)
        {
            resolvedRoom = hospitalRooms.FirstOrDefault(r => r.Id == spRoomId);
        }

        if (resolvedRoom is null)
        {
            var slotRoomId = todaySlots
                .FirstOrDefault(s => s.DoctorId == doctor.Id && s.RoomId.HasValue)
                ?.RoomId;
            if (slotRoomId.HasValue)
            {
                resolvedRoom = hospitalRooms.FirstOrDefault(r => r.Id == slotRoomId.Value);
            }
        }

        if (resolvedRoom is null && doctor.Staff?.DepartmentId is long docDeptId)
        {
            resolvedRoom = hospitalRooms.FirstOrDefault(r =>
                r.DepartmentId == docDeptId &&
                string.Equals(r.Status, "ACTIVE", StringComparison.OrdinalIgnoreCase))
                ?? hospitalRooms.FirstOrDefault(r => r.DepartmentId == docDeptId);
        }

        if (doctorSp is null && resolvedRoom is not null)
        {
            doctorSp = servicePoints.FirstOrDefault(sp => sp.RoomId == resolvedRoom.Id);
        }

        return (resolvedRoom, doctorSp);
    }

    private sealed record DoctorWorkloadMetrics(
        int WaitingCount,
        int ActiveVisitCount,
        string CurrentTicket,
        int? EstimatedWaitMinutes,
        string? EstimatedWaitLabel,
        string WorkloadLevel);

    private async Task<Dictionary<long, DoctorWorkloadMetrics>> ComputeDoctorWorkloadsAsync(
        IReadOnlyList<Doctor> doctors,
        IReadOnlyList<QueueServicePoint> servicePoints,
        long currentVisitId,
        DateOnly today,
        int expectedDurationMinutes,
        CancellationToken ct)
    {
        var result = new Dictionary<long, DoctorWorkloadMetrics>(doctors.Count);
        if (doctors.Count == 0)
        {
            return result;
        }

        var doctorIds = doctors.Select(d => d.Id).ToHashSet();
        var spIdsByDoctorId = doctors.ToDictionary(
            d => d.Id,
            d => servicePoints
                .Where(sp => sp.DoctorId == d.Id)
                .Select(sp => sp.Id)
                .ToHashSet());
        var allDoctorSpIds = spIdsByDoctorId.Values.SelectMany(x => x).ToHashSet();

        var openVisits = await _db.Visits
            .AsNoTracking()
            .Where(v =>
                v.Id != currentVisitId &&
                v.CompletedAt == null &&
                v.AssignedDoctorId.HasValue &&
                doctorIds.Contains(v.AssignedDoctorId.Value))
            .ToListAsync(ct);

        var openVisitIds = openVisits.Select(v => v.Id).ToHashSet();

        var todayQueueEntries = await _db.QueueEntries
            .AsNoTracking()
            .Where(q =>
                (q.QueueDate == null || q.QueueDate == today) &&
                (q.QueueType == null ||
                 q.QueueType.ToUpper() == "EXAMINATION" ||
                 q.QueueType.ToUpper() == "RETURN_CONSULTATION") &&
                (q.Status == null || q.Status.ToUpper() != "CANCELLED") &&
                q.VisitId != currentVisitId &&
                ((q.VisitId.HasValue && openVisitIds.Contains(q.VisitId.Value)) ||
                 (q.ServicePointId.HasValue && allDoctorSpIds.Contains(q.ServicePointId.Value)) ||
                 (q.CurrentServicePointId.HasValue && allDoctorSpIds.Contains(q.CurrentServicePointId.Value))))
            .OrderBy(q => q.QueueNumber)
            .ThenBy(q => q.Id)
            .ToListAsync(ct);

        var visitById = openVisits.ToDictionary(v => v.Id);

        foreach (var doctor in doctors)
        {
            var doctorSpSet = spIdsByDoctorId[doctor.Id];
            var doctorVisits = openVisits
                .Where(v => v.AssignedDoctorId == doctor.Id && IsActiveNonTerminalVisitStatus(v.Status))
                .ToList();
            var doctorVisitIds = doctorVisits.Select(v => v.Id).ToHashSet();

            var doctorQueueEntries = todayQueueEntries
                .Where(q =>
                    (q.VisitId.HasValue && doctorVisitIds.Contains(q.VisitId.Value)) ||
                    (!q.VisitId.HasValue &&
                     ((q.CurrentServicePointId.HasValue && doctorSpSet.Contains(q.CurrentServicePointId.Value)) ||
                      (q.ServicePointId.HasValue && doctorSpSet.Contains(q.ServicePointId.Value)))) ||
                    (q.VisitId.HasValue &&
                     !visitById.ContainsKey(q.VisitId.Value) &&
                     ((q.CurrentServicePointId.HasValue && doctorSpSet.Contains(q.CurrentServicePointId.Value)) ||
                      (q.ServicePointId.HasValue && doctorSpSet.Contains(q.ServicePointId.Value)))))
                .ToList();

            var waitingVisitIds = new HashSet<long>();
            var activeVisitIds = new HashSet<long>();
            var extraWaitingEntries = 0;
            var extraActiveEntries = 0;

            foreach (var v in doctorVisits)
            {
                var status = AppointmentBookingRules.NormalizeStatusKey(v.Status);
                if (IsWaitingVisitStatus(status))
                {
                    waitingVisitIds.Add(v.Id);
                }

                activeVisitIds.Add(v.Id);
            }

            foreach (var q in doctorQueueEntries)
            {
                var qStatus = AppointmentBookingRules.NormalizeStatusKey(q.Status);
                var isWaitingQueue = IsWaitingQueueEntryStatus(qStatus, q.PresenceStatus);
                var isActiveQueue = isWaitingQueue ||
                                    qStatus is "IN_PROGRESS" or "IN_CONSULTATION";

                if (q.VisitId.HasValue)
                {
                    if (isWaitingQueue)
                    {
                        waitingVisitIds.Add(q.VisitId.Value);
                    }

                    if (isActiveQueue)
                    {
                        activeVisitIds.Add(q.VisitId.Value);
                    }
                }
                else
                {
                    if (isWaitingQueue)
                    {
                        extraWaitingEntries++;
                    }

                    if (isActiveQueue)
                    {
                        extraActiveEntries++;
                    }
                }
            }

            var waitingCount = waitingVisitIds.Count + extraWaitingEntries;
            var activeVisitCount = Math.Max(waitingCount, activeVisitIds.Count + extraActiveEntries);

            var currentEntry = doctorQueueEntries
                .FirstOrDefault(q =>
                    string.Equals(q.Status, "IN_PROGRESS", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(q.Status, "IN_CONSULTATION", StringComparison.OrdinalIgnoreCase))
                ?? doctorQueueEntries.FirstOrDefault(q =>
                    string.Equals(q.Status, "CALLED", StringComparison.OrdinalIgnoreCase))
                ?? doctorQueueEntries.FirstOrDefault(q =>
                    q.QueueNumber.HasValue &&
                    IsWaitingQueueEntryStatus(
                        AppointmentBookingRules.NormalizeStatusKey(q.Status),
                        q.PresenceStatus));

            var currentTicket = currentEntry?.QueueNumber is > 0
                ? $"{currentEntry.QueueNumber.Value:D3}"
                : "---";

            var workloadLevel = ClassifyWorkloadLevel(waitingCount);
            var duration = expectedDurationMinutes > 0 ? expectedDurationMinutes : DefaultExpectedDurationMinutes;
            var estimatedWaitMinutes = waitingCount * duration;
            var estimatedWaitLabel = waitingCount == 0
                ? "Khám ngay"
                : $"~{Math.Max(5, estimatedWaitMinutes - 5)}-{estimatedWaitMinutes} phút";

            result[doctor.Id] = new DoctorWorkloadMetrics(
                WaitingCount: waitingCount,
                ActiveVisitCount: activeVisitCount,
                CurrentTicket: currentTicket,
                EstimatedWaitMinutes: estimatedWaitMinutes,
                EstimatedWaitLabel: estimatedWaitLabel,
                WorkloadLevel: workloadLevel);
        }

        return result;
    }

    private static bool IsActiveNonTerminalVisitStatus(string? status)
    {
        var normalized = AppointmentBookingRules.NormalizeStatusKey(status);
        return normalized is not ("COMPLETED" or "CANCELLED" or "NO_SHOW" or "DONE");
    }

    private static bool IsWaitingVisitStatus(string normalizedStatus)
        => string.IsNullOrEmpty(normalizedStatus) ||
           normalizedStatus is "CHECKED_IN" or "CONFIRMED" or "ROUTED" or "WAITING" or "READY" or "CALLED";

    private static bool IsWaitingQueueEntryStatus(string normalizedQueueStatus, string? presenceStatus)
    {
        if (normalizedQueueStatus is "WAITING" or "READY" or "CALLED")
        {
            return true;
        }

        if (normalizedQueueStatus == "RESERVED" &&
            string.Equals(presenceStatus, "PRESENT", StringComparison.OrdinalIgnoreCase))
        {
            return true;
        }

        return false;
    }

    private static string FormatDoctorDisplayName(Doctor doctor)
    {
        var rawName = doctor.Staff?.FullName?.Trim();
        if (string.IsNullOrWhiteSpace(rawName))
        {
            return doctor.DoctorCode;
        }

        var title = doctor.ProfessionalTitle?.Trim();
        if (!string.IsNullOrWhiteSpace(title) &&
            !rawName.StartsWith("BS", StringComparison.OrdinalIgnoreCase) &&
            !rawName.StartsWith(title, StringComparison.OrdinalIgnoreCase))
        {
            return $"{title} {rawName}";
        }

        return rawName;
    }

    private async Task<Doctor?> ResolveTargetDoctorAsync(
        long? targetDoctorId,
        string? targetDoctorCode,
        long effectiveHospitalId,
        CancellationToken ct)
    {
        if (targetDoctorId.HasValue)
        {
            var doctor = await _db.Doctors
                .AsNoTracking()
                .Include(d => d.Staff)
                    .ThenInclude(s => s!.Department)
                .Include(d => d.Specialty)
                .FirstOrDefaultAsync(d => d.Id == targetDoctorId.Value, ct);

            if (doctor is not null &&
                !string.IsNullOrWhiteSpace(targetDoctorCode) &&
                !string.Equals(doctor.DoctorCode, targetDoctorCode, StringComparison.OrdinalIgnoreCase) &&
                !string.Equals(doctor.Id.ToString(CultureInfo.InvariantCulture), targetDoctorCode, StringComparison.OrdinalIgnoreCase))
            {
                throw new ValidationException("Mã bác sĩ không khớp với ID bác sĩ đã chọn.");
            }

            return doctor;
        }

        if (!string.IsNullOrWhiteSpace(targetDoctorCode))
        {
            var scopedDoctor = await _db.Doctors
                .AsNoTracking()
                .Include(d => d.Staff)
                    .ThenInclude(s => s!.Department)
                .Include(d => d.Specialty)
                .Where(d => d.DoctorCode.ToUpper() == targetDoctorCode)
                .OrderByDescending(d => (d.HospitalId ?? (d.Staff != null ? d.Staff.HospitalId : null)) == effectiveHospitalId)
                .ThenBy(d => d.Id)
                .FirstOrDefaultAsync(ct);

            if (scopedDoctor is not null)
            {
                return scopedDoctor;
            }

            if (long.TryParse(targetDoctorCode, NumberStyles.Integer, CultureInfo.InvariantCulture, out var numericDoctorId) &&
                numericDoctorId > 0)
            {
                return await _db.Doctors
                    .AsNoTracking()
                    .Include(d => d.Staff)
                        .ThenInclude(s => s!.Department)
                    .Include(d => d.Specialty)
                    .FirstOrDefaultAsync(d => d.Id == numericDoctorId, ct);
            }
        }

        return null;
    }

    private async Task<HospitalRoom?> ResolveTargetRoomAsync(
        long? targetRoomId,
        string? targetRoomCode,
        long effectiveHospitalId,
        CancellationToken ct)
    {
        if (targetRoomId.HasValue)
        {
            var room = await _db.HospitalRooms
                .AsNoTracking()
                .Include(r => r.Department)
                .FirstOrDefaultAsync(r => r.Id == targetRoomId.Value, ct);

            if (room is not null &&
                !string.IsNullOrWhiteSpace(targetRoomCode) &&
                !string.Equals(room.RoomCode, targetRoomCode, StringComparison.OrdinalIgnoreCase))
            {
                throw new ValidationException("Mã buồng khám không khớp với ID buồng khám đã chọn.");
            }

            return room;
        }

        if (!string.IsNullOrWhiteSpace(targetRoomCode))
        {
            var scopedRoom = await _db.HospitalRooms
                .AsNoTracking()
                .Include(r => r.Department)
                .Where(r => r.RoomCode.ToUpper() == targetRoomCode)
                .OrderByDescending(r => r.HospitalId == effectiveHospitalId)
                .ThenBy(r => r.Id)
                .FirstOrDefaultAsync(ct);

            return scopedRoom;
        }

        return null;
    }

    private Task<int> CountActiveRoomOccupancyAsync(
        long roomId,
        long currentVisitId,
        CancellationToken ct)
        => _db.Visits
            .AsNoTracking()
            .CountAsync(
                v => v.Id != currentVisitId &&
                     v.ExaminationRoomId == roomId &&
                     v.CompletedAt == null &&
                     v.Status != null &&
                     (v.Status.ToUpper() == "CHECKED_IN" ||
                      v.Status.ToUpper() == "CONFIRMED" ||
                      v.Status.ToUpper() == "ROUTED" ||
                      v.Status.ToUpper() == "WAITING" ||
                      v.Status.ToUpper() == "CALLED" ||
                      v.Status.ToUpper() == "IN_PROGRESS" ||
                      v.Status.ToUpper() == "IN_CONSULTATION" ||
                      v.Status.ToUpper() == "AWAITING_DIAGNOSTIC" ||
                      v.Status.ToUpper() == "AWAITING_RESULTS" ||
                      v.Status.ToUpper() == "RETURN_CONSULTATION"),
                ct);

    private async Task<QueueServicePoint?> ResolveQueueServicePointAsync(
        long? roomId,
        long doctorId,
        long? hospitalId,
        CancellationToken ct)
    {
        try
        {
            var candidates = await _db.QueueServicePoints
                .AsNoTracking()
                .Where(sp =>
                    sp.IsActive != false &&
                    (!hospitalId.HasValue || sp.HospitalId == null || sp.HospitalId == hospitalId.Value) &&
                    ((roomId.HasValue && sp.RoomId == roomId.Value) || sp.DoctorId == doctorId))
                .ToListAsync(ct);

            if (roomId.HasValue)
            {
                return candidates.FirstOrDefault(sp => sp.RoomId == roomId.Value && sp.DoctorId == doctorId)
                    ?? candidates.FirstOrDefault(sp => sp.DoctorId == doctorId)
                    ?? candidates.FirstOrDefault(sp => sp.RoomId == roomId.Value && sp.DoctorId == null)
                    ?? candidates.FirstOrDefault(sp => sp.RoomId == roomId.Value);
            }

            return candidates.FirstOrDefault(sp => sp.DoctorId == doctorId);
        }
        catch (NotSupportedException)
        {
            return null;
        }
    }

    private async Task<QueueEntry?> FindExistingExaminationQueueEntryAsync(
        Visit visit,
        bool asNoTracking,
        CancellationToken ct)
    {
        var query = asNoTracking ? _db.QueueEntries.AsNoTracking() : _db.QueueEntries.AsQueryable();

        var existingEntries = await query
            .Where(q =>
                (q.VisitId == visit.Id ||
                 (visit.AppointmentId.HasValue && q.AppointmentId == visit.AppointmentId.Value)) &&
                (q.QueueType == null ||
                 q.QueueType.ToUpper() == "EXAMINATION" ||
                 q.QueueType.ToUpper() == "RETURN_CONSULTATION") &&
                (q.Status == null || q.Status.ToUpper() != "CANCELLED"))
            .OrderByDescending(q => q.Id)
            .ToListAsync(ct);

        return existingEntries.FirstOrDefault(q => q.VisitId == visit.Id)
            ?? existingEntries.FirstOrDefault();
    }

    private async Task<int> ResolveExpectedDurationMinutesAsync(
        long hospitalId,
        DateTime nowUtc,
        CancellationToken ct)
    {
        try
        {
            var policySet = await QueueOrderingPolicyLoader.LoadAsync(_db, hospitalId, nowUtc, ct);
            var duration = policySet.ForServicePoint(null).ExpectedDurationMinutes;
            return duration is > 0 ? duration.Value : DefaultExpectedDurationMinutes;
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            return DefaultExpectedDurationMinutes;
        }
    }

    private async Task<int> ResolveGraceMinutesAsync(
        long hospitalId,
        long? servicePointId,
        DateTime nowUtc,
        CancellationToken ct)
    {
        try
        {
            var policySet = await QueueOrderingPolicyLoader.LoadAsync(_db, hospitalId, nowUtc, ct);
            return policySet.ForServicePoint(servicePointId).GraceMinutes;
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            return QueuePolicyKeys.DefaultGraceMinutes;
        }
    }

    /// <summary>
    /// Entry EXAMINATION giữ chỗ khi lượt khám đã gán bác sĩ/phòng nhưng CHƯA trả/miễn phí khám:
    /// RESERVED, không có QueueNumber nên không vào hàng gọi/backfill; auto-enroller cấp số khi đã trả.
    /// </summary>
    private async Task<QueueEntry> UpsertReservedExaminationQueueEntryAsync(
        Visit visit,
        QueueEntry? existingQueueEntry,
        Appointment? appointment,
        QueueServicePoint? servicePoint,
        string? normalizedPriority,
        DateTime nowLocal,
        CancellationToken ct)
    {
        if (existingQueueEntry is not null)
        {
            existingQueueEntry.VisitId = visit.Id;
            existingQueueEntry.AppointmentId ??= visit.AppointmentId;
            existingQueueEntry.QueueType = "EXAMINATION";
            existingQueueEntry.ServicePointId ??= servicePoint?.Id;
            existingQueueEntry.CurrentServicePointId = servicePoint?.Id ?? existingQueueEntry.ServicePointId;
            existingQueueEntry.QueueDate ??= DateOnly.FromDateTime(nowLocal);
            existingQueueEntry.Status = "RESERVED";
            existingQueueEntry.QueueNumber = null;
            existingQueueEntry.CalledAt = null;
            existingQueueEntry.StartedAt = null;
            existingQueueEntry.ReadyAt = null;
            existingQueueEntry.ManualPriority = normalizedPriority ?? existingQueueEntry.ManualPriority ?? "NORMAL";
            existingQueueEntry.StateVersion = (existingQueueEntry.StateVersion is > 0 ? existingQueueEntry.StateVersion.Value : 1) + 1;
            return existingQueueEntry;
        }

        var entry = new QueueEntry
        {
            VisitId = visit.Id,
            AppointmentId = visit.AppointmentId ?? appointment?.Id,
            ServicePointId = servicePoint?.Id,
            CurrentServicePointId = servicePoint?.Id,
            QueueDate = DateOnly.FromDateTime(nowLocal),
            QueueNumber = null,
            QueueType = "EXAMINATION",
            Status = "RESERVED",
            ScheduledAt = appointment?.Slot?.StartsAt,
            PresenceStatus = "PRESENT",
            ArrivedAt = visit.CheckedInAt ?? nowLocal,
            ArrivalClass = QueueArrivalClassifier.Classify(
                visit.AppointmentId.HasValue,
                appointment?.Slot?.StartsAt,
                visit.CheckedInAt ?? nowLocal,
                0,
                "ON_TIME_OR_GRACE"),
            ManualPriority = normalizedPriority ?? "NORMAL",
            StateVersion = 1,
        };
        _db.QueueEntries.Add(entry);
        return await Task.FromResult(entry);
    }

    private async Task<QueueEntry> UpsertExaminationQueueEntryAsync(
        Visit visit,
        QueueEntry? existingEntry,
        Appointment? appointment,
        QueueServicePoint? servicePoint,
        string? normalizedPriority,
        bool doctorChanged,
        DateOnly today,
        DateTime nowLocal,
        int graceMinutes,
        CancellationToken ct)
    {
        var queueEntry = existingEntry;

        if (queueEntry is not null)
        {
            var versionBump = doctorChanged;
            queueEntry.VisitId = visit.Id;
            if (string.IsNullOrWhiteSpace(queueEntry.QueueType))
            {
                queueEntry.QueueType = ClinicalQueueRules.QueueTypeExamination;
            }

            if (servicePoint is not null)
            {
                if (queueEntry.CurrentServicePointId != servicePoint.Id)
                {
                    versionBump = true;
                }

                queueEntry.ServicePointId ??= servicePoint.Id;
                queueEntry.CurrentServicePointId = servicePoint.Id;
            }

            if (string.IsNullOrWhiteSpace(queueEntry.Status) ||
                string.Equals(queueEntry.Status, "RESERVED", StringComparison.OrdinalIgnoreCase) ||
                (doctorChanged && string.Equals(queueEntry.Status, "CALLED", StringComparison.OrdinalIgnoreCase)))
            {
                queueEntry.Status = "WAITING";
                if (doctorChanged)
                {
                    queueEntry.CalledAt = null;
                }
            }

            if (string.IsNullOrWhiteSpace(queueEntry.PresenceStatus) ||
                string.Equals(queueEntry.PresenceStatus, "NOT_ARRIVED", StringComparison.OrdinalIgnoreCase))
            {
                queueEntry.PresenceStatus = "PRESENT";
            }

            queueEntry.QueueDate ??= today;
            queueEntry.ArrivedAt ??= visit.CheckedInAt ?? nowLocal;
            queueEntry.ReadyAt ??= nowLocal;
            queueEntry.ArrivalClass = QueueArrivalClassifier.Classify(
                visit.AppointmentId.HasValue || queueEntry.AppointmentId.HasValue,
                queueEntry.ScheduledAt ?? appointment?.Slot?.StartsAt,
                queueEntry.ArrivedAt,
                graceMinutes,
                queueEntry.ArrivalClass ?? "ON_TIME_OR_GRACE");

            if (normalizedPriority is not null)
            {
                if (normalizedPriority != ClinicalQueueRules.NormalizeStoredPriority(queueEntry.ManualPriority))
                {
                    versionBump = true;
                }

                queueEntry.ManualPriority = normalizedPriority;
            }
            else
            {
                queueEntry.ManualPriority ??= ClinicalQueueRules.PriorityNormal;
            }

            if (versionBump)
            {
                queueEntry.StateVersion = (queueEntry.StateVersion is > 0 ? queueEntry.StateVersion.Value : 1) + 1;
            }

            return queueEntry;
        }

        var nextQueueNumber = 1;
        var existingMaxNumber = await _db.QueueEntries
            .AsNoTracking()
            .Where(q =>
                q.QueueDate == today &&
                (q.QueueType == null ||
                 q.QueueType.ToUpper() == "EXAMINATION" ||
                 q.QueueType.ToUpper() == "RETURN_CONSULTATION") &&
                (servicePoint == null ||
                 q.ServicePointId == servicePoint.Id ||
                 q.CurrentServicePointId == servicePoint.Id))
            .Select(q => q.QueueNumber)
            .MaxAsync(ct);

        if (existingMaxNumber.HasValue && existingMaxNumber.Value > 0)
        {
            nextQueueNumber = existingMaxNumber.Value + 1;
        }

        queueEntry = new QueueEntry
        {
            VisitId = visit.Id,
            AppointmentId = visit.AppointmentId,
            ServicePointId = servicePoint?.Id,
            CurrentServicePointId = servicePoint?.Id,
            QueueDate = today,
            QueueNumber = nextQueueNumber,
            QueueType = "EXAMINATION",
            Status = "WAITING",
            ScheduledAt = appointment?.Slot?.StartsAt,
            PresenceStatus = "PRESENT",
            ArrivedAt = visit.CheckedInAt ?? nowLocal,
            ArrivalClass = QueueArrivalClassifier.Classify(
                visit.AppointmentId.HasValue,
                appointment?.Slot?.StartsAt,
                visit.CheckedInAt ?? nowLocal,
                graceMinutes,
                "ON_TIME_OR_GRACE"),
            ManualPriority = normalizedPriority ?? "NORMAL",
            ReadyAt = nowLocal,
        };

        _db.QueueEntries.Add(queueEntry);
        return queueEntry;
    }
}
