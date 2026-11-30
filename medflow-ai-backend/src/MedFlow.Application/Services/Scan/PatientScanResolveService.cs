using System.Globalization;
using System.Net;
using System.Text.Json;
using MedFlow.Application.DTOs.Scan;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Appointments;
using MedFlow.Application.Services.Diagnostic;
using MedFlow.Application.Services.Doctors;
using MedFlow.Application.Services.Payments;
using MedFlow.Application.Services.Visits;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Scan;

/// <summary>
/// Resolve mã quét cho bệnh nhân (role PATIENT) trên trang <c>/s/{code}</c>.
/// Lớp authz duy nhất là ownership: bản ghi nguồn phải thuộc hồ sơ của chính user
/// (<c>PatientSelfResolver</c>) hoặc người thân có link gia đình VERIFIED STAFF/OTP
/// — dùng đúng <c>PatientAccessScope.WherePhiMemberOf</c> như <c>PatientDiagnosticResultService</c>.
/// Bệnh nhân không có hospital scope.
/// Không tìm thấy / không thuộc sở hữu / mã thu hồi khác người dùng đều không lộ target: 404 + cùng một message.
/// </summary>
public sealed class PatientScanResolveService : IPatientScanResolveService
{
    public const string OutcomeOk = "OK";
    public const string OutcomeNotFound = "NOT_FOUND";
    public const string OutcomeOwnershipDenied = "OWNERSHIP_DENIED";

    public const string NotFoundMessage =
        "Không tìm thấy phiếu hoặc phiếu không thuộc hồ sơ của bạn.";

    /// <summary>Bệnh nhân không có hành động staff — mọi trạng thái còn target chỉ cho xem.</summary>
    public static readonly IReadOnlyList<string> ViewActions = [ScanResolveActions.View];

    private static readonly IReadOnlyList<string> NoActions = [];

    private static readonly JsonSerializerOptions AuditJsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
    };

    private readonly IApplicationDbContext _db;
    private readonly TimeProvider _timeProvider;

    public PatientScanResolveService(IApplicationDbContext db, TimeProvider? timeProvider = null)
    {
        _db = db;
        _timeProvider = timeProvider ?? TimeProvider.System;
    }

    public async Task<PatientScanResolveResponseDto> ResolveAsync(
        long actorUserId,
        string? rawCode,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        if (actorUserId <= 0)
        {
            throw new UnauthorizedAccessException("Thông tin định danh người dùng không hợp lệ.");
        }

        if (!ScanCodeFormat.TryParse(rawCode, out var prefix, out var code))
        {
            throw new ValidationException(
                "Mã quét không hợp lệ. Vui lòng quét mã trên phiếu (dạng RS/AP/VS/DO-XXXXXXXXXX).");
        }

        var targetType = ScanResolveService.TargetTypeOf(prefix);
        var nowLocal = AppointmentBookingRules.GetVietnamNow(_timeProvider);
        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;

        var owned = await AppointmentBookingRules.LoadOwnedPatientsPhiAsync(_db, actorUserId, nowLocal, ct);
        var ownedPatientIds = owned.FamilyLinks
            .Select(link => link.MemberPatientId)
            .Append(owned.Self.Id)
            .ToHashSet();

        var scanCode = await _db.ScanCodes
            .AsNoTracking()
            .FirstOrDefaultAsync(s => s.Code == code, ct);

        if (scanCode is null || scanCode.TargetType != targetType)
        {
            await WriteAuditAsync(
                actorUserId,
                hospitalId: null,
                targetType,
                OutcomeNotFound,
                state: null,
                entityId: null,
                maskedCode: ScanCodeFormat.Mask(code),
                nowUtc,
                ipAddress,
                ct);
            throw new NotFoundException(NotFoundMessage);
        }

        var resolved = targetType switch
        {
            ScanCodeTargetTypes.ReturnSchedule => await ResolveReturnScheduleAsync(scanCode, ct),
            ScanCodeTargetTypes.Appointment => await ResolveAppointmentAsync(scanCode, ct),
            ScanCodeTargetTypes.Visit => await ResolveVisitAsync(scanCode, ct),
            ScanCodeTargetTypes.DiagnosticOrder => await ResolveDiagnosticOrderAsync(scanCode, ct),
            _ => null,
        };

        if (resolved is null)
        {
            await WriteAuditAsync(
                actorUserId,
                hospitalId: null,
                targetType,
                OutcomeNotFound,
                state: null,
                entityId: null,
                maskedCode: ScanCodeFormat.Mask(code),
                nowUtc,
                ipAddress,
                ct);
            throw new NotFoundException(NotFoundMessage);
        }

        if (resolved.EffectivePatientId is not long patientId ||
            !ownedPatientIds.Contains(patientId))
        {
            // Cùng message/404 với mã không tồn tại — không lộ phiếu của người khác có thật.
            await WriteAuditAsync(
                actorUserId,
                resolved.HospitalId,
                targetType,
                OutcomeOwnershipDenied,
                state: null,
                entityId: null,
                maskedCode: ScanCodeFormat.Mask(code),
                nowUtc,
                ipAddress,
                ct);
            throw new NotFoundException(NotFoundMessage);
        }

        if (scanCode.RevokedAt.HasValue)
        {
            await WriteAuditAsync(
                actorUserId,
                resolved.HospitalId,
                targetType,
                OutcomeOk,
                ScanResolveStates.Revoked,
                scanCode.Id.ToString(CultureInfo.InvariantCulture),
                maskedCode: null,
                nowUtc,
                ipAddress,
                ct);

            return new PatientScanResolveResponseDto(
                Type: targetType,
                Code: scanCode.Code,
                State: ScanResolveStates.Revoked,
                StateMessage: ScanResolveService.RevokedMessage,
                Target: null,
                AllowedActions: NoActions);
        }

        await WriteAuditAsync(
            actorUserId,
            resolved.HospitalId,
            targetType,
            OutcomeOk,
            resolved.State,
            scanCode.Id.ToString(CultureInfo.InvariantCulture),
            maskedCode: null,
            nowUtc,
            ipAddress,
            ct);

        return new PatientScanResolveResponseDto(
            Type: targetType,
            Code: scanCode.Code,
            State: resolved.State,
            StateMessage: ScanResolveService.ResolveStateMessage(targetType, resolved.State),
            Target: resolved.Target,
            AllowedActions: ViewActions);
    }

    // =========================================================================
    // RETURN_SCHEDULE
    // =========================================================================

    private async Task<ResolvedPatientTarget?> ResolveReturnScheduleAsync(
        ScanCode scanCode,
        CancellationToken ct)
    {
        var schedule = await _db.VisitReturnSchedules
            .AsNoTracking()
            .FirstOrDefaultAsync(s => s.Id == scanCode.TargetId, ct);
        if (schedule is null)
        {
            return null;
        }

        var visit = await _db.Visits
            .AsNoTracking()
            .FirstOrDefaultAsync(v => v.Id == schedule.VisitId, ct);
        if (visit is null)
        {
            return null;
        }

        var patientId = await ResolveVisitPatientIdAsync(visit, ct);
        if (patientId is null)
        {
            return null;
        }

        var patient = await LoadPatientAsync(patientId, ct);
        var hospitalName = await LoadHospitalNameAsync(schedule.HospitalId, ct);
        var state = ScanResolveStateMapper.Map(schedule, visit);

        return new ResolvedPatientTarget(
            ScanCodeTargetTypes.ReturnSchedule,
            schedule.HospitalId,
            patientId,
            state,
            new PatientScanTargetDto(
                PatientCode: patient?.PatientCode,
                PatientName: patient?.FullName,
                ScheduleCode: schedule.ScheduleCode,
                VisitCode: visit.VisitCode,
                ScheduledReturnAt: schedule.ScheduledReturnAt,
                ExpectedResultAt: schedule.ExpectedResultAt,
                Status: schedule.Status,
                StatusLabel: VisitReturnScheduleStatuses.GetLabel(schedule.Status),
                HospitalName: hospitalName));
    }

    // =========================================================================
    // APPOINTMENT
    // =========================================================================

    private async Task<ResolvedPatientTarget?> ResolveAppointmentAsync(
        ScanCode scanCode,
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
                    .ThenInclude(d => d!.Staff)
            .Include(a => a.Patient)
            .FirstOrDefaultAsync(a => a.Id == scanCode.TargetId, ct);

        if (appointment?.PatientId is not long patientId)
        {
            return null;
        }

        var visit = await _db.Visits
            .AsNoTracking()
            .Where(v => v.AppointmentId == appointment.Id)
            .OrderByDescending(v => v.Id)
            .FirstOrDefaultAsync(ct);

        var slot = appointment.Slot;
        var patient = appointment.Patient ?? await LoadPatientAsync(patientId, ct);
        var hospitalId = AppointmentBookingRules.ResolveAppointmentHospitalId(appointment);
        var hospitalName = await LoadHospitalNameAsync(hospitalId > 0 ? hospitalId : null, ct);
        var status = AppointmentBookingRules.NormalizeStatusKey(
            AppointmentReadModel.ResolveEffectiveStatus(appointment, visit));
        var state = ScanResolveStateMapper.MapAppointment(appointment, visit);
        var doctor = slot?.Doctor;
        var doctorName = doctor is null
            ? null
            : BlankToNull(DoctorCatalogService.FormatDisplayName(
                doctor.Staff?.FullName,
                doctor.ProfessionalTitle ?? string.Empty));

        return new ResolvedPatientTarget(
            ScanCodeTargetTypes.Appointment,
            hospitalId > 0 ? hospitalId : null,
            patientId,
            state,
            new PatientScanTargetDto(
                PatientCode: patient?.PatientCode,
                PatientName: patient?.FullName,
                VisitCode: visit?.VisitCode,
                AppointmentCode: appointment.AppointmentCode ?? $"APT-{appointment.Id}",
                ScheduledAt: slot?.StartsAt,
                ScheduledTimeRange: VisitTicketService.FormatScheduledTimeRange(slot),
                ServiceName: BlankToNull(slot?.Service?.Name),
                RoomName: BlankToNull(slot?.Room?.Name),
                DepartmentName: BlankToNull(slot?.Room?.Department?.Name),
                HospitalName: hospitalName,
                DoctorName: doctorName,
                Status: status,
                StatusLabel: AppointmentReadModel.ResolveStatusBannerLabel(status)));
    }

    // =========================================================================
    // VISIT
    // =========================================================================

    private async Task<ResolvedPatientTarget?> ResolveVisitAsync(
        ScanCode scanCode,
        CancellationToken ct)
    {
        var visit = await _db.Visits
            .AsNoTracking()
            .FirstOrDefaultAsync(v => v.Id == scanCode.TargetId, ct);
        if (visit is null)
        {
            return null;
        }

        var patientId = await ResolveVisitPatientIdAsync(visit, ct);
        if (patientId is null)
        {
            return null;
        }

        var patient = await LoadPatientAsync(patientId, ct);
        var hospitalId = await ResolveVisitHospitalIdAsync(visit, ct);
        var hospitalName = await LoadHospitalNameAsync(hospitalId, ct);
        var (roomName, departmentName) = await LoadRoomAsync(visit.ExaminationRoomId, ct);
        var doctorName = await LoadDoctorDisplayAsync(visit.AssignedDoctorId, ct);
        var status = AppointmentBookingRules.NormalizeStatusKey(visit.Status);
        var state = ScanResolveStateMapper.MapVisit(visit);

        return new ResolvedPatientTarget(
            ScanCodeTargetTypes.Visit,
            hospitalId,
            patientId,
            state,
            new PatientScanTargetDto(
                PatientCode: patient?.PatientCode,
                PatientName: patient?.FullName,
                VisitCode: visit.VisitCode,
                Status: status,
                StatusLabel: VisitTicketService.FormatVisitStatusLabel(status),
                PresenceState: VisitPresenceEvaluator.NormalizePresenceState(visit.PresenceState),
                RoomName: roomName,
                DepartmentName: departmentName,
                HospitalName: hospitalName,
                DoctorName: doctorName));
    }

    // =========================================================================
    // DIAGNOSTIC_ORDER
    // =========================================================================

    private async Task<ResolvedPatientTarget?> ResolveDiagnosticOrderAsync(
        ScanCode scanCode,
        CancellationToken ct)
    {
        var order = await _db.DiagnosticOrders
            .AsNoTracking()
            .FirstOrDefaultAsync(o => o.Id == scanCode.TargetId, ct);
        if (order?.VisitId is not long visitId)
        {
            return null;
        }

        var visit = await _db.Visits
            .AsNoTracking()
            .FirstOrDefaultAsync(v => v.Id == visitId, ct);
        if (visit is null)
        {
            return null;
        }

        var patientId = await ResolveVisitPatientIdAsync(visit, ct);
        if (patientId is null)
        {
            return null;
        }

        var patient = await LoadPatientAsync(patientId, ct);
        var hospitalId = await ResolveVisitHospitalIdAsync(visit, ct);
        var hospitalName = await LoadHospitalNameAsync(hospitalId, ct);
        var serviceName = order.ServiceId is long serviceId
            ? await _db.Services.AsNoTracking()
                .Where(s => s.Id == serviceId)
                .Select(s => s.Name)
                .FirstOrDefaultAsync(ct)
            : null;

        string? servicePointName = null;
        long? roomId = null;
        if (order.AssignedServicePointId is long pointId)
        {
            var point = await _db.QueueServicePoints.AsNoTracking()
                .Where(p => p.Id == pointId)
                .Select(p => new { p.Name, p.RoomId })
                .FirstOrDefaultAsync(ct);
            servicePointName = point?.Name;
            roomId = point?.RoomId;
        }

        var (roomName, departmentName) = await LoadRoomAsync(roomId, ct);
        var queueTicketNo = await LoadQueueTicketNoAsync(order, ct);
        var status = AppointmentBookingRules.NormalizeStatusKey(order.Status);
        var state = ScanResolveStateMapper.MapDiagnosticOrder(order, visit);

        return new ResolvedPatientTarget(
            ScanCodeTargetTypes.DiagnosticOrder,
            hospitalId,
            patientId,
            state,
            new PatientScanTargetDto(
                PatientCode: patient?.PatientCode,
                PatientName: patient?.FullName,
                VisitCode: visit.VisitCode,
                OrderCode: order.OrderCode,
                Status: status,
                StatusLabel: DiagnosticOrderRoutingService.OrderStatusLabel(status),
                ServiceName: BlankToNull(serviceName),
                ServicePointName: BlankToNull(servicePointName),
                RoomName: roomName,
                DepartmentName: departmentName,
                HospitalName: hospitalName,
                QueueTicketNo: queueTicketNo));
    }

    // =========================================================================
    // Ownership + lookup helpers
    // =========================================================================

    /// <summary>
    /// Bản ghi nguồn của visit thuộc patient nào. Visit có AppointmentId nhưng PatientId lệch
    /// với Appointment.PatientId là dữ liệu xung đột — fail closed (null) như
    /// <see cref="MedFlow.Application.Services.Patients.PatientDiagnosticResultService"/>.
    /// </summary>
    private async Task<long?> ResolveVisitPatientIdAsync(Visit visit, CancellationToken ct)
    {
        Appointment? appointment = null;
        if (visit.AppointmentId is long appointmentId)
        {
            appointment = await _db.Appointments.AsNoTracking()
                .FirstOrDefaultAsync(a => a.Id == appointmentId, ct);
        }

        if (visit.PatientId.HasValue &&
            appointment?.PatientId is long appointmentPatientId &&
            visit.PatientId.Value != appointmentPatientId)
        {
            return null;
        }

        return visit.PatientId ?? appointment?.PatientId;
    }

    private async Task<long?> ResolveVisitHospitalIdAsync(Visit visit, CancellationToken ct)
    {
        var hospitalIds = await VisitHospitalResolver.CollectAsync(_db, visit, ct);
        return hospitalIds.Count == 1 ? hospitalIds.First() : null;
    }

    private Task<Patient?> LoadPatientAsync(long? patientId, CancellationToken ct)
        => patientId is long id
            ? _db.Patients.AsNoTracking().FirstOrDefaultAsync(p => p.Id == id, ct)
            : Task.FromResult<Patient?>(null);

    private async Task<string?> LoadHospitalNameAsync(long? hospitalId, CancellationToken ct)
    {
        if (hospitalId is not long id || id <= 0)
        {
            return null;
        }

        var name = await _db.Hospitals.AsNoTracking()
            .Where(h => h.Id == id)
            .Select(h => h.Name)
            .FirstOrDefaultAsync(ct);
        return BlankToNull(name);
    }

    private async Task<(string? RoomName, string? DepartmentName)> LoadRoomAsync(
        long? roomId,
        CancellationToken ct)
    {
        if (roomId is not long id)
        {
            return (null, null);
        }

        var room = await _db.HospitalRooms.AsNoTracking()
            .Where(r => r.Id == id)
            .Select(r => new { r.Name, r.DepartmentId })
            .FirstOrDefaultAsync(ct);
        if (room is null)
        {
            return (null, null);
        }

        string? departmentName = null;
        if (room.DepartmentId is long departmentId)
        {
            departmentName = await _db.Departments.AsNoTracking()
                .Where(d => d.Id == departmentId)
                .Select(d => d.Name)
                .FirstOrDefaultAsync(ct);
        }

        return (BlankToNull(room.Name), BlankToNull(departmentName));
    }

    private async Task<string?> LoadDoctorDisplayAsync(long? doctorId, CancellationToken ct)
    {
        if (doctorId is not long id)
        {
            return null;
        }

        var doctor = await _db.Doctors.AsNoTracking()
            .Include(d => d.Staff)
            .FirstOrDefaultAsync(d => d.Id == id, ct);
        if (doctor is null)
        {
            return null;
        }

        return BlankToNull(DoctorCatalogService.FormatDisplayName(
            doctor.Staff?.FullName,
            doctor.ProfessionalTitle ?? string.Empty));
    }

    private async Task<string?> LoadQueueTicketNoAsync(DiagnosticOrder order, CancellationToken ct)
    {
        if (order.QueueEntryId is not long queueEntryId)
        {
            return null;
        }

        var queue = await _db.QueueEntries.AsNoTracking()
            .FirstOrDefaultAsync(q => q.Id == queueEntryId, ct);
        if (queue is null)
        {
            return null;
        }

        var queueType = string.IsNullOrWhiteSpace(queue.QueueType)
            ? "DIAGNOSTIC"
            : queue.QueueType.Trim().ToUpperInvariant();
        return VisitQueueEnrollmentService.FormatTicketNo(queueType, queue.QueueNumber);
    }

    private static string? BlankToNull(string? value)
        => string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    // =========================================================================
    // Audit
    // =========================================================================

    private async Task WriteAuditAsync(
        long actorUserId,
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
            Action = ScanResolveService.ResolvedAction,
            EntityType = ScanResolveService.ScanCodeEntityType,
            EntityId = entityId,
            ChangeData = JsonSerializer.Serialize(changeData, AuditJsonOptions),
            IpAddress = IPAddress.TryParse(ipAddress, out var ip) ? ip : null,
            OccurredAt = DateTime.SpecifyKind(nowUtc, DateTimeKind.Utc),
        });

        await _db.SaveChangesAsync(ct);
    }

    private sealed record ResolvedPatientTarget(
        string TargetType,
        long? HospitalId,
        long? EffectivePatientId,
        string State,
        PatientScanTargetDto Target);
}
