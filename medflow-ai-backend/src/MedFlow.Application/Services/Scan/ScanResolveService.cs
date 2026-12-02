using System.Globalization;
using System.Net;
using System.Text.Json;
using MedFlow.Application.DTOs.Scan;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Appointments;
using MedFlow.Application.Services.Diagnostic;
using MedFlow.Application.Services.Payments;
using MedFlow.Application.Services.Policies;
using MedFlow.Application.Services.Visits;
using MedFlow.Application.Services.Visits.Queueing;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Scan;

/// <summary>
/// Resolve mã quét cho phiếu hẹn trả kết quả (RS), lịch hẹn (AP), lượt khám (VS) và phiếu chỉ định CLS (DO).
/// Lớp 2 của authz theo loại phiếu (role + permission khi có) + cùng <c>hospital_id</c>.
/// Mọi lần quét (kể cả 403/404) ghi đúng một dòng audit <c>SCAN_CODE_RESOLVED</c>.
/// </summary>
public sealed class ScanResolveService : IScanResolveService
{
    public const string ResolvedAction = "SCAN_CODE_RESOLVED";
    public const string ScanCodeEntityType = "SCAN_CODE";
    public const string OutcomeOk = "OK";
    public const string OutcomeForbidden = "FORBIDDEN";
    public const string OutcomeNotFound = "NOT_FOUND";

    public const string NotFoundMessage =
        "Không tìm thấy mã quét hoặc mã không thuộc cơ sở y tế của bạn.";

    public const string ProcessedMessage =
        "Phiếu hẹn đã được xử lý trước đó hoặc lượt khám đã kết thúc.";

    public const string ExpiredMessage =
        "Phiếu hẹn đã hết hiệu lực vì lượt khám quá hạn chưa hoàn tất.";

    public const string AppointmentProcessedMessage =
        "Lịch hẹn đã được xử lý (đã check-in, đã hoàn tất hoặc đã hủy).";

    public const string VisitProcessedMessage =
        "Lượt khám đã kết thúc hoặc bệnh nhân đã rời cơ sở y tế.";

    public const string DiagnosticOrderProcessedMessage =
        "Phiếu chỉ định đã hoàn tất hoặc đã hủy.";

    public const string RevokedMessage = "Mã quét đã bị thu hồi.";

    // Cùng nguồn với CheckinEarlyPolicyLoader (branch feat/checkin-early-window): APPOINTMENT/checkin_early_minutes.
    private const string AppointmentPolicyType = "APPOINTMENT";
    private const string CheckinEarlyMinutesPolicyKey = "checkin_early_minutes";
    private const string PolicyMinutesProperty = "minutes";
    private const int DefaultCheckinEarlyMinutes = 120;
    private const int MaxCheckinEarlyMinutes = 1440;

    private static readonly JsonSerializerOptions AuditJsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
    };

    private readonly IApplicationDbContext _db;
    private readonly TimeProvider _timeProvider;

    public ScanResolveService(IApplicationDbContext db, TimeProvider? timeProvider = null)
    {
        _db = db;
        _timeProvider = timeProvider ?? TimeProvider.System;
    }

    public async Task<ScanResolveResponseDto> ResolveAsync(
        long actorUserId,
        string? rawCode,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        if (!ScanCodeFormat.TryParse(rawCode, out var prefix, out var code))
        {
            throw new ValidationException(
                "Mã quét không hợp lệ. Vui lòng quét mã trên phiếu (dạng RS/AP/VS/DO-XXXXXXXXXX).");
        }

        var targetType = TargetTypeOf(prefix);
        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;

        long hospitalId;
        try
        {
            hospitalId = await EnsureAccessAsync(actorUserId, targetType, ct);
        }
        catch (ForbiddenException)
        {
            await WriteAuditAsync(
                actorUserId,
                hospitalId: null,
                targetType,
                OutcomeForbidden,
                state: null,
                entityId: null,
                maskedCode: null,
                nowUtc,
                ipAddress,
                ct);
            throw;
        }

        var scanCode = await _db.ScanCodes
            .AsNoTracking()
            .FirstOrDefaultAsync(s => s.Code == code, ct);

        if (scanCode is null || scanCode.TargetType != targetType)
        {
            await WriteNotFoundAuditAsync(actorUserId, hospitalId, targetType, code, nowUtc, ipAddress, ct);
            throw new NotFoundException(NotFoundMessage);
        }

        return targetType switch
        {
            ScanCodeTargetTypes.ReturnSchedule => await ResolveReturnScheduleAsync(
                scanCode, hospitalId, actorUserId, nowUtc, ipAddress, ct),
            ScanCodeTargetTypes.Appointment => await ResolveAppointmentAsync(
                scanCode, hospitalId, actorUserId, nowUtc, ipAddress, ct),
            ScanCodeTargetTypes.Visit => await ResolveVisitAsync(
                scanCode, hospitalId, actorUserId, nowUtc, ipAddress, ct),
            ScanCodeTargetTypes.DiagnosticOrder => await ResolveDiagnosticOrderAsync(
                scanCode, hospitalId, actorUserId, nowUtc, ipAddress, ct),
            _ => throw new NotFoundException(NotFoundMessage),
        };
    }

    // =========================================================================
    // RETURN_SCHEDULE (PR-1, giữ nguyên hành vi)
    // =========================================================================

    private async Task<ScanResolveResponseDto> ResolveReturnScheduleAsync(
        ScanCode scanCode,
        long hospitalId,
        long actorUserId,
        DateTime nowUtc,
        string? ipAddress,
        CancellationToken ct)
    {
        var schedule = await _db.VisitReturnSchedules
            .AsNoTracking()
            .FirstOrDefaultAsync(s => s.Id == scanCode.TargetId, ct);

        if (schedule is null || schedule.HospitalId != hospitalId)
        {
            await WriteNotFoundAuditAsync(
                actorUserId, hospitalId, scanCode.TargetType, scanCode.Code, nowUtc, ipAddress, ct);
            throw new NotFoundException(NotFoundMessage);
        }

        if (scanCode.RevokedAt.HasValue)
        {
            await WriteResolvedAuditAsync(
                actorUserId, hospitalId, scanCode, ScanResolveStates.Revoked, nowUtc, ipAddress, ct);
            return BuildRevokedResponse(scanCode);
        }

        var visit = await _db.Visits
            .AsNoTracking()
            .FirstOrDefaultAsync(v => v.Id == schedule.VisitId, ct);

        if (visit is null)
        {
            await WriteNotFoundAuditAsync(
                actorUserId, hospitalId, scanCode.TargetType, scanCode.Code, nowUtc, ipAddress, ct);
            throw new NotFoundException(NotFoundMessage);
        }

        var patient = await LoadPatientAsync(visit.PatientId, ct);
        var state = ScanResolveStateMapper.Map(schedule, visit);

        await WriteResolvedAuditAsync(actorUserId, hospitalId, scanCode, state, nowUtc, ipAddress, ct);

        return new ScanResolveResponseDto(
            Type: ScanCodeTargetTypes.ReturnSchedule,
            Code: scanCode.Code,
            State: state,
            StateMessage: ResolveStateMessage(ScanCodeTargetTypes.ReturnSchedule, state),
            Target: new ScanResolveTargetDto(
                ScheduleCode: schedule.ScheduleCode,
                VisitCode: visit.VisitCode,
                PatientCode: patient?.PatientCode,
                PatientName: patient?.FullName,
                Status: schedule.Status,
                StatusLabel: VisitReturnScheduleStatuses.GetLabel(schedule.Status),
                ScheduledReturnAt: schedule.ScheduledReturnAt,
                ExpectedResultAt: schedule.ExpectedResultAt),
            AllowedActions: ScanResolveStateMapper.AllowedActions(state));
    }

    // =========================================================================
    // APPOINTMENT
    // =========================================================================

    private async Task<ScanResolveResponseDto> ResolveAppointmentAsync(
        ScanCode scanCode,
        long hospitalId,
        long actorUserId,
        DateTime nowUtc,
        string? ipAddress,
        CancellationToken ct)
    {
        var appointment = await _db.Appointments
            .AsNoTracking()
            .Include(a => a.Slot)
                .ThenInclude(s => s!.Service)
            .Include(a => a.Slot)
                .ThenInclude(s => s!.Room)
                    .ThenInclude(r => r!.Department)
            .Include(a => a.Slot)
                .ThenInclude(s => s!.Doctor)
            .Include(a => a.Patient)
            .FirstOrDefaultAsync(a => a.Id == scanCode.TargetId, ct);

        if (appointment is null || AppointmentBookingRules.ResolveAppointmentHospitalId(appointment) != hospitalId)
        {
            await WriteNotFoundAuditAsync(
                actorUserId, hospitalId, scanCode.TargetType, scanCode.Code, nowUtc, ipAddress, ct);
            throw new NotFoundException(NotFoundMessage);
        }

        if (scanCode.RevokedAt.HasValue)
        {
            await WriteResolvedAuditAsync(
                actorUserId, hospitalId, scanCode, ScanResolveStates.Revoked, nowUtc, ipAddress, ct);
            return BuildRevokedResponse(scanCode);
        }

        var visit = await _db.Visits
            .AsNoTracking()
            .Where(v => v.AppointmentId == appointment.Id)
            .OrderByDescending(v => v.Id)
            .FirstOrDefaultAsync(ct);

        var patient = appointment.Patient ?? await LoadPatientAsync(visit?.PatientId, ct);
        var status = AppointmentBookingRules.NormalizeStatusKey(
            AppointmentReadModel.ResolveEffectiveStatus(appointment, visit));
        var state = ScanResolveStateMapper.MapAppointment(appointment, visit);
        var slot = appointment.Slot;

        // Hạn đến muộn dùng đúng grace của queue policy (không hard-code), cùng nguồn với check-in.
        // Giờ mở check-in sớm dùng đúng policy APPOINTMENT/checkin_early_minutes (mặc định 120).
        DateTime? lateAfter = null;
        DateTime? checkInOpensAt = null;
        if (slot?.StartsAt is { } slotStartsAt && hospitalId > 0)
        {
            var queuePolicy = await QueueOrderingPolicyLoader.LoadAsync(_db, hospitalId, nowUtc, ct);
            lateAfter = slotStartsAt.AddMinutes(queuePolicy.ForServicePoint(null).GraceMinutes);

            var checkinEarlyMinutes = await LoadCheckinEarlyMinutesAsync(hospitalId, nowUtc, ct);
            checkInOpensAt = slotStartsAt.AddMinutes(-checkinEarlyMinutes);
        }

        await WriteResolvedAuditAsync(actorUserId, hospitalId, scanCode, state, nowUtc, ipAddress, ct);

        return new ScanResolveResponseDto(
            Type: ScanCodeTargetTypes.Appointment,
            Code: scanCode.Code,
            State: state,
            StateMessage: ResolveStateMessage(ScanCodeTargetTypes.Appointment, state),
            Target: new ScanResolveTargetDto(
                VisitCode: visit?.VisitCode,
                PatientCode: patient?.PatientCode,
                PatientName: patient?.FullName,
                Status: status,
                StatusLabel: AppointmentReadModel.ResolveStatusBannerLabel(status),
                AppointmentId: appointment.Id,
                AppointmentCode: appointment.AppointmentCode ?? $"APT-{appointment.Id}",
                ScheduledAt: slot?.StartsAt,
                ScheduledTimeRange: VisitTicketService.FormatScheduledTimeRange(slot),
                ServiceName: slot?.Service?.Name,
                RoomName: slot?.Room?.Name,
                LateAfter: lateAfter,
                SlotEndsAt: slot?.EndsAt,
                CheckInOpensAt: checkInOpensAt),
            AllowedActions: ScanResolveStateMapper.AllowedActions(
                ScanCodeTargetTypes.Appointment, state));
    }

    // =========================================================================
    // VISIT
    // =========================================================================

    private async Task<ScanResolveResponseDto> ResolveVisitAsync(
        ScanCode scanCode,
        long hospitalId,
        long actorUserId,
        DateTime nowUtc,
        string? ipAddress,
        CancellationToken ct)
    {
        var visit = await _db.Visits
            .AsNoTracking()
            .FirstOrDefaultAsync(v => v.Id == scanCode.TargetId, ct);

        if (visit is null)
        {
            await WriteNotFoundAuditAsync(
                actorUserId, hospitalId, scanCode.TargetType, scanCode.Code, nowUtc, ipAddress, ct);
            throw new NotFoundException(NotFoundMessage);
        }

        var hospitalIds = await VisitHospitalResolver.CollectAsync(_db, visit, ct);
        if (hospitalIds.Count != 1 || !hospitalIds.Contains(hospitalId))
        {
            await WriteNotFoundAuditAsync(
                actorUserId, hospitalId, scanCode.TargetType, scanCode.Code, nowUtc, ipAddress, ct);
            throw new NotFoundException(NotFoundMessage);
        }

        if (scanCode.RevokedAt.HasValue)
        {
            await WriteResolvedAuditAsync(
                actorUserId, hospitalId, scanCode, ScanResolveStates.Revoked, nowUtc, ipAddress, ct);
            return BuildRevokedResponse(scanCode);
        }

        var patient = await LoadPatientAsync(visit.PatientId, ct);
        var status = AppointmentBookingRules.NormalizeStatusKey(visit.Status);
        var state = ScanResolveStateMapper.MapVisit(visit);

        string? doctorDisplay = null;
        if (visit.AssignedDoctorId.HasValue)
        {
            var doctor = await _db.Doctors
                .AsNoTracking()
                .Include(d => d.Staff)
                .FirstOrDefaultAsync(d => d.Id == visit.AssignedDoctorId.Value, ct);
            if (doctor is not null)
            {
                var title = doctor.ProfessionalTitle?.Trim();
                var name = doctor.Staff?.FullName;
                doctorDisplay = string.IsNullOrWhiteSpace(title)
                    ? name
                    : (string.IsNullOrWhiteSpace(name) ? title : $"{title} {name}");
            }
        }

        string? roomName = null;
        if (visit.ExaminationRoomId.HasValue)
        {
            roomName = await _db.HospitalRooms
                .AsNoTracking()
                .Where(r => r.Id == visit.ExaminationRoomId.Value)
                .Select(r => r.Name)
                .FirstOrDefaultAsync(ct);
        }

        await WriteResolvedAuditAsync(actorUserId, hospitalId, scanCode, state, nowUtc, ipAddress, ct);

        return new ScanResolveResponseDto(
            Type: ScanCodeTargetTypes.Visit,
            Code: scanCode.Code,
            State: state,
            StateMessage: ResolveStateMessage(ScanCodeTargetTypes.Visit, state),
            Target: new ScanResolveTargetDto(
                VisitCode: visit.VisitCode,
                PatientCode: patient?.PatientCode,
                PatientName: patient?.FullName,
                Status: status,
                StatusLabel: VisitTicketService.FormatVisitStatusLabel(status),
                RoomName: roomName,
                PresenceState: VisitPresenceEvaluator.NormalizePresenceState(visit.PresenceState),
                AssignedDoctorDisplay: doctorDisplay),
            AllowedActions: ScanResolveStateMapper.AllowedActions(ScanCodeTargetTypes.Visit, state));
    }

    // =========================================================================
    // DIAGNOSTIC_ORDER
    // =========================================================================

    private async Task<ScanResolveResponseDto> ResolveDiagnosticOrderAsync(
        ScanCode scanCode,
        long hospitalId,
        long actorUserId,
        DateTime nowUtc,
        string? ipAddress,
        CancellationToken ct)
    {
        var order = await _db.DiagnosticOrders
            .AsNoTracking()
            .FirstOrDefaultAsync(o => o.Id == scanCode.TargetId, ct);

        if (order is null || !order.VisitId.HasValue)
        {
            await WriteNotFoundAuditAsync(
                actorUserId, hospitalId, scanCode.TargetType, scanCode.Code, nowUtc, ipAddress, ct);
            throw new NotFoundException(NotFoundMessage);
        }

        var visit = await _db.Visits
            .AsNoTracking()
            .FirstOrDefaultAsync(v => v.Id == order.VisitId.Value, ct);

        if (visit is null)
        {
            await WriteNotFoundAuditAsync(
                actorUserId, hospitalId, scanCode.TargetType, scanCode.Code, nowUtc, ipAddress, ct);
            throw new NotFoundException(NotFoundMessage);
        }

        var hospitalIds = await VisitHospitalResolver.CollectAsync(_db, visit, ct);
        if (hospitalIds.Count != 1 || !hospitalIds.Contains(hospitalId))
        {
            await WriteNotFoundAuditAsync(
                actorUserId, hospitalId, scanCode.TargetType, scanCode.Code, nowUtc, ipAddress, ct);
            throw new NotFoundException(NotFoundMessage);
        }

        if (scanCode.RevokedAt.HasValue)
        {
            await WriteResolvedAuditAsync(
                actorUserId, hospitalId, scanCode, ScanResolveStates.Revoked, nowUtc, ipAddress, ct);
            return BuildRevokedResponse(scanCode);
        }

        var patient = await LoadPatientAsync(visit.PatientId, ct);
        var status = AppointmentBookingRules.NormalizeStatusKey(order.Status);
        var state = ScanResolveStateMapper.MapDiagnosticOrder(order, visit);

        Service? service = null;
        if (order.ServiceId.HasValue)
        {
            service = await _db.Services
                .AsNoTracking()
                .FirstOrDefaultAsync(s => s.Id == order.ServiceId.Value, ct);
        }

        QueueServicePoint? servicePoint = null;
        string? roomName = null;
        if (order.AssignedServicePointId.HasValue)
        {
            servicePoint = await _db.QueueServicePoints
                .AsNoTracking()
                .FirstOrDefaultAsync(sp => sp.Id == order.AssignedServicePointId.Value, ct);

            if (servicePoint?.RoomId is long roomId)
            {
                roomName = await _db.HospitalRooms
                    .AsNoTracking()
                    .Where(r => r.Id == roomId)
                    .Select(r => r.Name)
                    .FirstOrDefaultAsync(ct);
            }
        }

        string? queueTicketNo = null;
        if (order.QueueEntryId.HasValue)
        {
            var queue = await _db.QueueEntries
                .AsNoTracking()
                .FirstOrDefaultAsync(q => q.Id == order.QueueEntryId.Value, ct);

            if (queue is not null)
            {
                var queueType = string.IsNullOrWhiteSpace(queue.QueueType)
                    ? "DIAGNOSTIC"
                    : queue.QueueType.Trim().ToUpperInvariant();
                queueTicketNo = VisitQueueEnrollmentService.FormatTicketNo(queueType, queue.QueueNumber);
            }
        }

        await WriteResolvedAuditAsync(actorUserId, hospitalId, scanCode, state, nowUtc, ipAddress, ct);

        return new ScanResolveResponseDto(
            Type: ScanCodeTargetTypes.DiagnosticOrder,
            Code: scanCode.Code,
            State: state,
            StateMessage: ResolveStateMessage(ScanCodeTargetTypes.DiagnosticOrder, state),
            Target: new ScanResolveTargetDto(
                VisitCode: visit.VisitCode,
                PatientCode: patient?.PatientCode,
                PatientName: patient?.FullName,
                Status: status,
                StatusLabel: DiagnosticOrderRoutingService.OrderStatusLabel(status),
                ServiceName: service?.Name,
                RoomName: roomName,
                DiagnosticOrderId: order.Id,
                OrderCode: order.OrderCode,
                ServicePointName: servicePoint?.Name,
                QueueTicketNo: queueTicketNo),
            AllowedActions: ScanResolveStateMapper.AllowedActions(
                ScanCodeTargetTypes.DiagnosticOrder, state));
    }

    // =========================================================================
    // Authz + helpers
    // =========================================================================

    internal static string TargetTypeOf(string prefix) => prefix switch
    {
        ScanCodePrefixes.ReturnSchedule => ScanCodeTargetTypes.ReturnSchedule,
        ScanCodePrefixes.Appointment => ScanCodeTargetTypes.Appointment,
        ScanCodePrefixes.Visit => ScanCodeTargetTypes.Visit,
        ScanCodePrefixes.DiagnosticOrder => ScanCodeTargetTypes.DiagnosticOrder,
        _ => throw new ValidationException(
            "Mã quét không hợp lệ. Vui lòng quét mã trên phiếu (dạng RS/AP/VS/DO-XXXXXXXXXX)."),
    };

    internal static string? ResolveStateMessage(string targetType, string state) => (targetType, state) switch
    {
        (_, ScanResolveStates.Revoked) => RevokedMessage,
        (ScanCodeTargetTypes.ReturnSchedule, ScanResolveStates.Processed) => ProcessedMessage,
        (ScanCodeTargetTypes.ReturnSchedule, ScanResolveStates.Expired) => ExpiredMessage,
        (ScanCodeTargetTypes.Appointment, ScanResolveStates.Processed) => AppointmentProcessedMessage,
        (ScanCodeTargetTypes.Visit, ScanResolveStates.Processed) => VisitProcessedMessage,
        (ScanCodeTargetTypes.DiagnosticOrder, ScanResolveStates.Processed) => DiagnosticOrderProcessedMessage,
        _ => null,
    };

    private static ScanResolveResponseDto BuildRevokedResponse(ScanCode scanCode) => new(
        Type: scanCode.TargetType,
        Code: scanCode.Code,
        State: ScanResolveStates.Revoked,
        StateMessage: RevokedMessage,
        Target: null,
        AllowedActions: ScanResolveStateMapper.AllowedActions(scanCode.TargetType, ScanResolveStates.Revoked));

    private async Task<int> LoadCheckinEarlyMinutesAsync(long hospitalId, DateTime nowUtc, CancellationToken ct)
    {
        List<HospitalPolicy> rows;
        try
        {
            rows = await HospitalPolicyStore.LoadRowsAsync(
                _db, hospitalId, AppointmentPolicyType, tracking: false, ct);
        }
        catch (NotSupportedException)
        {
            return DefaultCheckinEarlyMinutes;
        }

        var current = HospitalPolicyStore.SelectCurrent(rows, nowUtc);
        current.TryGetValue(CheckinEarlyMinutesPolicyKey, out var row);

        var minutes = HospitalPolicyStore.ReadInt(row, PolicyMinutesProperty, DefaultCheckinEarlyMinutes);
        return Math.Clamp(minutes, 0, MaxCheckinEarlyMinutes);
    }

    private async Task<Patient?> LoadPatientAsync(long? patientId, CancellationToken ct)
        => patientId.HasValue
            ? await _db.Patients.AsNoTracking().FirstOrDefaultAsync(p => p.Id == patientId.Value, ct)
            : null;

    private async Task<long> EnsureAccessAsync(long actorUserId, string targetType, CancellationToken ct)
    {
        await VisitPaymentAccess.RequireActiveUserAsync(_db, actorUserId, _timeProvider, ct);
        var (roleIds, roleCodes) = await VisitPaymentAccess.LoadActorRolesAsync(_db, actorUserId, ct);

        switch (targetType)
        {
            case ScanCodeTargetTypes.ReturnSchedule:
                RequireAnyRole(
                    roleCodes,
                    "Chỉ nhân viên Quầy Tiếp Đón hoặc Cận lâm sàng được quét mã phiếu hẹn trả kết quả.",
                    RoleNames.Reception,
                    RoleNames.DiagnosticStaff);
                await RequirePermissionAsync(
                    roleIds,
                    PermissionCodes.VisitReturnSchedule,
                    "[VISIT_RETURN_SCHEDULE_REQUIRED] Tài khoản chưa được cấp quyền điều phối phiếu hẹn trả kết quả.",
                    ct);
                break;

            case ScanCodeTargetTypes.Appointment:
                RequireAnyRole(
                    roleCodes,
                    "Chỉ nhân viên Quầy Tiếp Đón được quét mã lịch hẹn.",
                    RoleNames.Reception);
                await RequirePermissionAsync(
                    roleIds,
                    PermissionCodes.PatientCheckin,
                    "[PATIENT_CHECKIN_REQUIRED] Tài khoản chưa được cấp quyền tiếp nhận bệnh nhân theo lịch hẹn.",
                    ct);
                break;

            case ScanCodeTargetTypes.Visit:
                // Cùng điều kiện với VisitJourneySlipController/Service: role + cùng cơ sở y tế.
                RequireAnyRole(
                    roleCodes,
                    "Chỉ nhân viên Quầy Tiếp Đón, Bác sĩ hoặc Cận lâm sàng được quét mã lượt khám.",
                    RoleNames.Reception,
                    RoleNames.Doctor,
                    RoleNames.DiagnosticStaff);
                break;

            case ScanCodeTargetTypes.DiagnosticOrder:
                // Cùng điều kiện với GET /visits/{idOrCode}/diagnostic-order-assignments (#871).
                RequireAnyRole(
                    roleCodes,
                    "Chỉ nhân viên Quầy Tiếp Đón hoặc Cận lâm sàng được quét mã phiếu chỉ định cận lâm sàng.",
                    RoleNames.Reception,
                    RoleNames.DiagnosticStaff);
                break;

            default:
                throw new ForbiddenException("Loại mã quét không được hỗ trợ cho tài khoản này.");
        }

        var staff = await _db.Staff
            .AsNoTracking()
            .FirstOrDefaultAsync(s => s.UserId == actorUserId, ct)
            ?? throw new ForbiddenException("Tài khoản nhân viên chưa được gán hồ sơ nhân sự.");

        if (!string.Equals(staff.Status, "ACTIVE", StringComparison.OrdinalIgnoreCase) ||
            !staff.HospitalId.HasValue ||
            staff.HospitalId.Value <= 0)
        {
            throw new ForbiddenException("Hồ sơ nhân sự chưa hoạt động hoặc chưa được gán cơ sở y tế.");
        }

        var hospital = await _db.Hospitals
            .AsNoTracking()
            .FirstOrDefaultAsync(h => h.Id == staff.HospitalId.Value, ct)
            ?? throw new NotFoundException("Hospital", staff.HospitalId.Value);

        if (hospital.IsActive == false)
        {
            throw new ForbiddenException("Cơ sở y tế của nhân sự hiện đang ngừng hoạt động.");
        }

        return hospital.Id;
    }

    private static void RequireAnyRole(
        IReadOnlySet<string> roleCodes,
        string forbiddenMessage,
        params string[] allowedRoles)
    {
        if (!allowedRoles.Any(roleCodes.Contains))
        {
            throw new ForbiddenException(forbiddenMessage);
        }
    }

    private async Task RequirePermissionAsync(
        IReadOnlyCollection<long> roleIds,
        string permissionCode,
        string forbiddenMessage,
        CancellationToken ct)
    {
        var permissionCodes = await VisitPaymentAccess.LoadRolePermissionCodesAsync(_db, roleIds, ct);
        if (!permissionCodes.Contains(permissionCode))
        {
            throw new ForbiddenException(forbiddenMessage);
        }
    }

    // =========================================================================
    // Audit
    // =========================================================================

    private Task WriteResolvedAuditAsync(
        long actorUserId,
        long hospitalId,
        ScanCode scanCode,
        string state,
        DateTime nowUtc,
        string? ipAddress,
        CancellationToken ct)
        => WriteAuditAsync(
            actorUserId,
            hospitalId,
            scanCode.TargetType,
            OutcomeOk,
            state,
            scanCode.Id.ToString(CultureInfo.InvariantCulture),
            maskedCode: null,
            nowUtc,
            ipAddress,
            ct);

    private Task WriteNotFoundAuditAsync(
        long actorUserId,
        long hospitalId,
        string targetType,
        string code,
        DateTime nowUtc,
        string? ipAddress,
        CancellationToken ct)
        => WriteAuditAsync(
            actorUserId,
            hospitalId,
            targetType,
            OutcomeNotFound,
            state: null,
            entityId: null,
            maskedCode: ScanCodeFormat.Mask(code),
            nowUtc,
            ipAddress,
            ct);

    private async Task WriteAuditAsync(
        long? actorUserId,
        long? hospitalId,
        string targetType,
        string outcome,
        string? state,
        string? entityId,
        string? maskedCode,
        DateTime nowUtc,
        string? ipAddress,
        CancellationToken ct)
    {
        object changeData = maskedCode is null
            ? new
            {
                targetType,
                state,
                outcome,
            }
            : new
            {
                targetType,
                state,
                outcome,
                code = maskedCode,
            };

        _db.AuditLogs.Add(new AuditLog
        {
            ActorUserId = actorUserId,
            HospitalId = hospitalId,
            Action = ResolvedAction,
            EntityType = ScanCodeEntityType,
            EntityId = entityId,
            ChangeData = JsonSerializer.Serialize(changeData, AuditJsonOptions),
            IpAddress = IPAddress.TryParse(ipAddress, out var ip) ? ip : null,
            OccurredAt = DateTime.SpecifyKind(nowUtc, DateTimeKind.Utc),
        });

        await _db.SaveChangesAsync(ct);
    }
}
