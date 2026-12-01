using System.Net;
using System.Text.Json;
using MedFlow.Application.DTOs.Reception;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Appointments;
using MedFlow.Application.Services.Payments;
using MedFlow.Application.Services.Patients;
using MedFlow.Application.Services.Visits;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Reception;

/// <summary>
/// GET /api/v1/reception/appointments/{idOrCode} — chi tiết lịch hẹn để lễ tân check-in (UC24).
/// Authz 2 lớp: role RECEPTION (controller) + permission PATIENT_CHECKIN và cùng hospital_id (service).
/// Lịch hẹn không tồn tại hoặc thuộc cơ sở khác đều trả 404 để không lộ sự tồn tại.
/// CCCD dùng đúng cách che của luồng reception detail (<see cref="PatientProfileService.MaskedVerifiedIdentityText"/>),
/// ngược lại trả chuỗi rỗng. Mỗi lần xem thành công ghi đúng một dòng audit.
/// </summary>
public sealed class ReceptionAppointmentDetailService : IReceptionAppointmentDetailService
{
    public const string ViewedAction = "RECEPTION_APPOINTMENT_DETAIL_VIEWED";

    private const string AppointmentEntityType = "APPOINTMENT";
    private const string AppointmentNotFoundMessage = "Không tìm thấy lịch hẹn hoặc lịch hẹn không thuộc cơ sở y tế của bạn.";

    private readonly IApplicationDbContext _db;
    private readonly TimeProvider _timeProvider;

    public ReceptionAppointmentDetailService(
        IApplicationDbContext db,
        TimeProvider? timeProvider = null)
    {
        _db = db;
        _timeProvider = timeProvider ?? TimeProvider.System;
    }

    public async Task<ReceptionAppointmentDetailDto> GetAppointmentDetailAsync(
        long actorUserId,
        string idOrCode,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        if (actorUserId <= 0)
        {
            throw new UnauthorizedAccessException("Thông tin định danh người dùng không hợp lệ.");
        }

        var (trimmedIdentifier, parsedId, parsedCode) =
            AppointmentBookingRules.ParseAppointmentIdentifier(idOrCode);

        var actor = await EnsureActorAccessAsync(actorUserId, ct);

        var appointmentQuery = _db.Appointments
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
            .Include(a => a.Slot)
                .ThenInclude(s => s!.Doctor)
                    .ThenInclude(d => d!.Specialty);

        var appointment = parsedId.HasValue
            ? await appointmentQuery.FirstOrDefaultAsync(a => a.Id == parsedId.Value, ct)
            : await appointmentQuery.FirstOrDefaultAsync(
                a => a.AppointmentCode != null && a.AppointmentCode.ToUpper() == parsedCode,
                ct);

        if (appointment is null)
        {
            throw new NotFoundException(AppointmentNotFoundMessage);
        }

        var slot = appointment.Slot;
        var service = slot?.Service;
        var room = slot?.Room;
        var doctor = slot?.Doctor;

        var appointmentHospitalId = service?.HospitalId
            ?? room?.HospitalId
            ?? room?.Department?.HospitalId
            ?? doctor?.HospitalId
            ?? doctor?.Staff?.HospitalId;

        // Khác cơ sở (hoặc không xác định được cơ sở) → 404, không lộ lịch hẹn có tồn tại.
        if (!appointmentHospitalId.HasValue ||
            appointmentHospitalId.Value <= 0 ||
            appointmentHospitalId.Value != actor.HospitalId)
        {
            throw new NotFoundException(AppointmentNotFoundMessage);
        }

        var patient = appointment.Patient;
        if (patient is null)
        {
            throw new NotFoundException(AppointmentNotFoundMessage);
        }

        var isIdentityVerified = !string.IsNullOrWhiteSpace(patient.IdentificationHash);
        var identityCard = isIdentityVerified
            ? PatientProfileService.MaskedVerifiedIdentityText
            : string.Empty;

        var doctorName = FirstNonEmpty(doctor?.Staff?.FullName) ?? string.Empty;
        var department = FirstNonEmpty(
            service?.Department?.Name,
            room?.Department?.Name,
            doctor?.Staff?.Department?.Name,
            doctor?.Specialty?.Name) ?? string.Empty;
        var roomName = FirstNonEmpty(room?.Name) ?? string.Empty;
        var appointmentCode = !string.IsNullOrWhiteSpace(appointment.AppointmentCode)
            ? appointment.AppointmentCode.Trim()
            : $"APT-{appointment.Id}";

        var normalizedStatus = AppointmentBookingRules.NormalizeStatusKey(appointment.Status);
        if (string.IsNullOrEmpty(normalizedStatus))
        {
            normalizedStatus = AppointmentBookingRules.BookedStatus;
        }

        var result = new ReceptionAppointmentDetailDto(
            AppointmentId: appointment.Id,
            AppointmentCode: appointmentCode,
            PatientCode: patient.PatientCode,
            PatientName: patient.FullName,
            Gender: NormalizeGenderCode(patient.Gender),
            BirthYear: patient.DateOfBirth?.Year,
            IdentityCard: identityCard,
            PhoneNumber: !string.IsNullOrWhiteSpace(patient.Phone) ? patient.Phone.Trim() : string.Empty,
            DoctorName: doctorName,
            Department: department,
            RoomName: roomName,
            ScheduledAt: slot?.StartsAt,
            TimeRange: VisitTicketService.FormatScheduledTimeRange(slot) ?? string.Empty,
            Status: normalizedStatus,
            RescheduleRequired: AppointmentBookingRules.RequiresReschedule(appointment.ReceptionNote));

        _db.AuditLogs.Add(new AuditLog
        {
            ActorUserId = actorUserId,
            HospitalId = actor.HospitalId,
            Action = ViewedAction,
            EntityType = AppointmentEntityType,
            EntityId = appointment.Id.ToString(System.Globalization.CultureInfo.InvariantCulture),
            Reason = "Xem chi tiết lịch hẹn để tiếp nhận tại quầy",
            ChangeData = JsonSerializer.Serialize(new
            {
                appointmentId = appointment.Id,
                appointmentCode,
                actorStaffId = actor.StaffId,
            }),
            IpAddress = !string.IsNullOrWhiteSpace(ipAddress) && IPAddress.TryParse(ipAddress, out var parsedIp)
                ? parsedIp
                : null,
            OccurredAt = _timeProvider.GetUtcNow().UtcDateTime,
        });
        await _db.SaveChangesAsync(ct);

        return result;
    }

    private sealed record ReceptionAppointmentActor(long HospitalId, long StaffId);

    private async Task<ReceptionAppointmentActor> EnsureActorAccessAsync(
        long actorUserId,
        CancellationToken ct)
    {
        await VisitPaymentAccess.RequireActiveUserAsync(_db, actorUserId, _timeProvider, ct);

        var (roleIds, roleCodes) = await VisitPaymentAccess.LoadActorRolesAsync(_db, actorUserId, ct);
        if (!roleCodes.Contains(RoleNames.Reception))
        {
            throw new ForbiddenException(
                "Người dùng không có quyền xem chi tiết lịch hẹn tại quầy tiếp đón.");
        }

        var permissionCodes = await VisitPaymentAccess.LoadRolePermissionCodesAsync(_db, roleIds, ct);
        if (!permissionCodes.Contains(PermissionCodes.PatientCheckin))
        {
            throw new ForbiddenException(
                "Vai trò tiếp đón chưa được cấp quyền tiếp nhận bệnh nhân.");
        }

        var staff = await _db.Staff
            .AsNoTracking()
            .FirstOrDefaultAsync(s => s.UserId == actorUserId, ct);

        if (staff is null)
        {
            throw new ForbiddenException("Tài khoản nhân viên chưa được gán hồ sơ nhân sự.");
        }

        if (!string.Equals(staff.Status, "ACTIVE", StringComparison.OrdinalIgnoreCase))
        {
            throw new ForbiddenException("Hồ sơ nhân sự của người dùng hiện không ở trạng thái hoạt động.");
        }

        if (!staff.HospitalId.HasValue || staff.HospitalId.Value <= 0)
        {
            throw new ForbiddenException("Tài khoản nhân sự chưa được gán cơ sở y tế.");
        }

        var hospital = await _db.Hospitals
            .AsNoTracking()
            .FirstOrDefaultAsync(h => h.Id == staff.HospitalId.Value, ct)
            ?? throw new ForbiddenException("Không tìm thấy cơ sở y tế của nhân sự.");

        if (hospital.IsActive == false)
        {
            throw new ForbiddenException("Cơ sở y tế của nhân sự hiện đang ngừng hoạt động.");
        }

        return new ReceptionAppointmentActor(staff.HospitalId.Value, staff.Id);
    }

    private static string NormalizeGenderCode(string? gender) => gender?.Trim().ToUpperInvariant() switch
    {
        "MALE" or "NAM" => "MALE",
        "FEMALE" or "NỮ" or "NU" => "FEMALE",
        _ => "OTHER",
    };

    private static string? FirstNonEmpty(params string?[] candidates)
    {
        foreach (var candidate in candidates)
        {
            if (!string.IsNullOrWhiteSpace(candidate))
            {
                return candidate.Trim();
            }
        }

        return null;
    }
}
