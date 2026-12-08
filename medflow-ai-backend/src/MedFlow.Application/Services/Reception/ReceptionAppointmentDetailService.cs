using System.Net;
using System.Text.Json;
using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Reception;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Appointments;
using MedFlow.Application.Services.Policies;
using MedFlow.Application.Services.Visits;
using MedFlow.Application.Services.Visits.Queueing;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Reception;

/// <summary>
/// GET /api/v1/reception/appointments/{idOrCode} — chi tiết lịch hẹn để lễ tân check-in (UC24).
/// Authz 2 lớp: role RECEPTION (controller) + permission PATIENT_CHECKIN và cùng hospital_id (service).
/// Lịch hẹn không tồn tại hoặc thuộc cơ sở khác đều trả 404 để không lộ sự tồn tại.
/// CCCD chỉ trả 4 số cuối từ <see cref="Patient.IdentificationLast4"/> dưới dạng
/// <c>********</c> + 4 số (owner decision 2026-12-02), <c>null</c> khi hồ sơ chưa có tail.
/// Mỗi lần xem thành công ghi đúng một dòng audit (audit không chứa số CCCD).
/// </summary>
public sealed class ReceptionAppointmentDetailService : IReceptionAppointmentDetailService
{
    public const string ViewedAction = "RECEPTION_APPOINTMENT_DETAIL_VIEWED";
    public const string MaskedIdentityPrefix = "********";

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

        var identityCard = !string.IsNullOrWhiteSpace(patient.IdentificationLast4)
            ? string.Concat(MaskedIdentityPrefix, patient.IdentificationLast4)
            : null;

        var reason = string.IsNullOrWhiteSpace(appointment.ReasonForVisit)
            ? null
            : appointment.ReasonForVisit.Trim();
        var appointmentDate = slot?.StartsAt is { } startsAt
            ? DateOnly.FromDateTime(startsAt)
            : (DateOnly?)null;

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

        // Hạn đến muộn dùng đúng grace của queue policy (không hard-code), cùng nguồn với check-in.
        DateTime? lateAfter = null;
        DateTime? checkInOpensAt = null;
        DateTime? checkInClosesAt = null;
        bool? checkInWindowClosed = null;
        if (slot?.StartsAt is { } slotStartsAt && appointmentHospitalId.HasValue)
        {
            var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
            var queuePolicy = await QueueOrderingPolicyLoader.LoadAsync(
                _db,
                appointmentHospitalId.Value,
                nowUtc,
                ct);
            lateAfter = slotStartsAt.AddMinutes(queuePolicy.ForServicePoint(null).GraceMinutes);

            var checkinEarlyMinutes = await CheckinEarlyPolicyLoader.LoadMinutesAsync(
                _db,
                appointmentHospitalId.Value,
                nowUtc,
                ct);
            checkInOpensAt = CheckinScheduleRule.ResolveOpensAt(slotStartsAt, checkinEarlyMinutes);

            if (slot?.EndsAt is { } slotEndsAt)
            {
                var nowLocal = HospitalClock.GetNow(_timeProvider);
                checkInClosesAt = HospitalClock.EnsureHospitalLocal(slotEndsAt);
                checkInWindowClosed = nowLocal >= checkInClosesAt.Value;
            }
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
            RescheduleRequired: AppointmentBookingRules.RequiresReschedule(appointment.ReceptionNote),
            Reason: reason,
            AppointmentDate: appointmentDate,
            DateOfBirth: patient.DateOfBirth,
            LateAfter: lateAfter,
            SlotEndsAt: slot?.EndsAt,
            CheckInOpensAt: checkInOpensAt,
            CheckInClosesAt: checkInClosesAt,
            CheckInWindowClosed: checkInWindowClosed);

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
        var actor = await ReceptionAccessGuard.RequireAsync(
            _db,
            actorUserId,
            _timeProvider,
            "Người dùng không có quyền xem chi tiết lịch hẹn tại quầy tiếp đón.",
            ct);

        return new ReceptionAppointmentActor(actor.HospitalId, actor.StaffId);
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
