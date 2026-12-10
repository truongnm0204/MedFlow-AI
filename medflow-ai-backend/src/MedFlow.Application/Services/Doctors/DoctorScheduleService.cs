using System.Globalization;
using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.DoctorSchedule;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Doctors;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Enums;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Doctors;

/// <summary>
/// Read-only doctor self-service queries: shift schedule, registered patients per shift and the
/// doctor's personal profile. Owned-data access is enforced at service level (two-layer authz):
/// a doctor may only read their own data, a hospital admin only doctors of their own hospital.
/// </summary>
public sealed class DoctorScheduleService : IDoctorScheduleService
{
    private const int DefaultScheduleDays = 6;
    private const int MaxScheduleDays = 31;

    private static readonly IReadOnlyDictionary<DayOfWeek, string> VietnameseDayNames =
        new Dictionary<DayOfWeek, string>
        {
            [DayOfWeek.Monday] = "Thứ Hai",
            [DayOfWeek.Tuesday] = "Thứ Ba",
            [DayOfWeek.Wednesday] = "Thứ Tư",
            [DayOfWeek.Thursday] = "Thứ Năm",
            [DayOfWeek.Friday] = "Thứ Sáu",
            [DayOfWeek.Saturday] = "Thứ Bảy",
            [DayOfWeek.Sunday] = "Chủ Nhật",
        };

    private readonly IApplicationDbContext _db;
    private readonly TimeProvider _timeProvider;

    public DoctorScheduleService(IApplicationDbContext db, TimeProvider? timeProvider = null)
    {
        _db = db;
        _timeProvider = timeProvider ?? TimeProvider.System;
    }

    public async Task<DoctorScheduleResponseDto> GetScheduleAsync(
        long actorUserId,
        GetDoctorScheduleRequest request,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(request);

        var today = HospitalClock.GetToday(_timeProvider);
        var from = request.FromDate ?? today;
        var to = request.ToDate ?? from.AddDays(DefaultScheduleDays);

        if (to < from)
        {
            throw new ValidationException("Ngày kết thúc phải lớn hơn hoặc bằng ngày bắt đầu.");
        }

        if (to.DayNumber - from.DayNumber > MaxScheduleDays)
        {
            throw new ValidationException($"Khoảng ngày xem lịch không được vượt quá {MaxScheduleDays + 1} ngày.");
        }

        var actor = await ResolveActorAsync(actorUserId, ct);
        var doctor = await ResolveTargetDoctorAsync(actor, request.DoctorId, ct);

        var fromStart = from.ToDateTime(TimeOnly.MinValue);
        var toEnd = to.AddDays(1).ToDateTime(TimeOnly.MinValue);

        var slots = await _db.ExaminationSlots
            .AsNoTracking()
            .Include(s => s.Service)
            .Include(s => s.Room)
            .Where(s =>
                s.DoctorId == doctor.Id &&
                s.StartsAt.HasValue &&
                s.StartsAt.Value >= fromStart &&
                s.StartsAt.Value < toEnd)
            .OrderBy(s => s.StartsAt)
            .ThenBy(s => s.Id)
            .ToListAsync(ct);

        var slotIds = slots.Select(s => s.Id).ToList();
        var bookedBySlot = slotIds.Count == 0
            ? new Dictionary<long, int>()
            : await _db.Appointments
                .AsNoTracking()
                .Where(a =>
                    a.SlotId.HasValue &&
                    slotIds.Contains(a.SlotId.Value) &&
                    (a.Status == null || a.Status.ToUpper() != "CANCELLED") &&
                    (a.Status == null || a.Status.ToUpper() != "NO_SHOW"))
                .GroupBy(a => a.SlotId!.Value)
                .Select(g => new { SlotId = g.Key, Count = g.Count() })
                .ToDictionaryAsync(x => x.SlotId, x => x.Count, ct);

        var shifts = slots
            .Select(slot => MapShift(slot, bookedBySlot.GetValueOrDefault(slot.Id)))
            .ToList();

        return new DoctorScheduleResponseDto(
            DoctorId: doctor.Id,
            DoctorCode: ResolveDoctorCode(doctor),
            DoctorName: ResolveDoctorDisplayName(doctor),
            DepartmentName: doctor.Staff?.Department?.Name,
            SpecialtyName: doctor.Specialty?.Name,
            FromDate: from.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            ToDate: to.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            GeneratedAtUtc: HospitalClock.GetUtcNow(_timeProvider),
            Shifts: shifts);
    }

    public async Task<ShiftPatientListResponseDto> GetShiftPatientsAsync(
        long actorUserId,
        long shiftId,
        GetShiftPatientsRequest request,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(request);

        if (shiftId <= 0)
        {
            throw new ValidationException("ID ca khám phải lớn hơn 0.");
        }

        var actor = await ResolveActorAsync(actorUserId, ct);
        var doctor = await ResolveTargetDoctorAsync(actor, request.DoctorId, ct);

        var slot = await _db.ExaminationSlots
            .AsNoTracking()
            .Include(s => s.Service)
            .Include(s => s.Room)
            .FirstOrDefaultAsync(s => s.Id == shiftId, ct)
            ?? throw new NotFoundException("ExaminationSlot", shiftId);

        if (slot.DoctorId != doctor.Id)
        {
            throw new ForbiddenException("Ca khám không thuộc bác sĩ được phép truy cập.");
        }

        var appointments = await _db.Appointments
            .AsNoTracking()
            .Where(a =>
                a.SlotId == shiftId &&
                (a.Status == null || a.Status.ToUpper() != "CANCELLED"))
            .OrderBy(a => a.BookedAt)
            .ThenBy(a => a.Id)
            .ToListAsync(ct);

        var patientIds = appointments
            .Where(a => a.PatientId.HasValue)
            .Select(a => a.PatientId!.Value)
            .Distinct()
            .ToList();

        var patientsById = patientIds.Count == 0
            ? new Dictionary<long, Patient>()
            : (await _db.Patients
                .AsNoTracking()
                .Where(p => patientIds.Contains(p.Id))
                .ToListAsync(ct))
                .ToDictionary(p => p.Id);

        var appointmentIds = appointments.Select(a => a.Id).ToList();
        var visitsByAppointmentId = appointmentIds.Count == 0
            ? new Dictionary<long, Visit>()
            : (await _db.Visits
                .AsNoTracking()
                .Where(v => v.AppointmentId.HasValue && appointmentIds.Contains(v.AppointmentId.Value))
                .ToListAsync(ct))
                .GroupBy(v => v.AppointmentId!.Value)
                .ToDictionary(g => g.Key, g => g.OrderByDescending(v => v.Id).First());

        var scheduledTime = FormatTime(slot.StartsAt);

        var patients = appointments
            .Select(appointment =>
            {
                Patient? patient = null;
                if (appointment.PatientId.HasValue)
                {
                    patientsById.TryGetValue(appointment.PatientId.Value, out patient);
                }

                visitsByAppointmentId.TryGetValue(appointment.Id, out var visit);

                var appointmentStatus = NormalizeStatus(appointment.Status);
                var visitStatus = string.IsNullOrWhiteSpace(visit?.Status)
                    ? null
                    : NormalizeStatus(visit!.Status);
                var status = visitStatus ?? appointmentStatus;

                return new ShiftPatientDto(
                    AppointmentId: appointment.Id,
                    AppointmentCode: string.IsNullOrWhiteSpace(appointment.AppointmentCode)
                        ? $"APT-{appointment.Id:D4}"
                        : appointment.AppointmentCode!.Trim(),
                    VisitId: visit?.Id,
                    PatientCode: !string.IsNullOrWhiteSpace(patient?.PatientCode)
                        ? patient.PatientCode
                        : $"PAT-{(appointment.PatientId ?? appointment.Id):D4}",
                    PatientName: !string.IsNullOrWhiteSpace(patient?.FullName)
                        ? patient.FullName
                        : $"Bệnh nhân #{appointment.PatientId ?? appointment.Id}",
                    Status: status,
                    AppointmentStatus: appointmentStatus,
                    VisitStatus: visitStatus,
                    ScheduledTime: scheduledTime);
            })
            .ToList();

        return new ShiftPatientListResponseDto(
            ShiftId: slot.Id,
            ShiftCode: FormatSlotCode(slot.Id),
            Date: slot.StartsAt?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) ?? string.Empty,
            StartTime: FormatTime(slot.StartsAt),
            EndTime: FormatTime(slot.EndsAt),
            DoctorId: doctor.Id,
            DoctorName: ResolveDoctorDisplayName(doctor),
            RoomId: slot.RoomId,
            RoomCode: slot.Room?.RoomCode,
            RoomName: slot.Room?.Name,
            ServiceId: slot.ServiceId,
            ServiceName: slot.Service?.Name,
            Patients: patients);
    }

    public async Task<DoctorSelfProfileDto> GetProfileAsync(
        long actorUserId,
        GetDoctorProfileRequest request,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(request);

        var actor = await ResolveActorAsync(actorUserId, ct);
        var doctor = await ResolveTargetDoctorAsync(actor, request.DoctorId, ct);

        var hospitalId = doctor.HospitalId ?? doctor.Staff?.HospitalId;
        Hospital? hospital = null;
        if (hospitalId.HasValue)
        {
            hospital = await _db.Hospitals
                .AsNoTracking()
                .FirstOrDefaultAsync(h => h.Id == hospitalId.Value, ct);
        }

        var fullName = !string.IsNullOrWhiteSpace(doctor.Staff?.FullName)
            ? doctor.Staff!.FullName.Trim()
            : ResolveDoctorCode(doctor);
        var displayName = DoctorCatalogService.FormatDisplayName(fullName, doctor.ProfessionalTitle ?? string.Empty);

        return new DoctorSelfProfileDto(
            DoctorId: doctor.Id,
            UserId: doctor.Staff?.UserId,
            DoctorCode: ResolveDoctorCode(doctor),
            StaffCode: doctor.Staff?.StaffCode,
            FullName: fullName,
            DisplayName: displayName,
            ProfessionalTitle: doctor.ProfessionalTitle,
            QualificationsSummary: doctor.QualificationsSummary,
            SpecialtyCode: doctor.Specialty?.SpecialtyCode,
            SpecialtyName: doctor.Specialty?.Name,
            DepartmentId: doctor.Staff?.DepartmentId,
            DepartmentName: doctor.Staff?.Department?.Name,
            HospitalCode: hospital?.HospitalCode,
            HospitalName: hospital?.Name,
            Email: doctor.Staff?.User?.Email,
            Phone: null,
            LicenseNumber: doctor.LicenseNumber,
            YearsOfExperience: doctor.YearsOfExperience,
            ProfileImageUrl: doctor.ProfileImageUrl,
            IsActive: doctor.IsActive);
    }

    private async Task<ActorContext> ResolveActorAsync(long actorUserId, CancellationToken ct)
    {
        if (actorUserId <= 0)
        {
            throw new UnauthorizedAccessException("Thông tin định danh người dùng không hợp lệ.");
        }

        var nowUtc = HospitalClock.GetUtcNow(_timeProvider);
        var actorUser = await _db.Users
            .AsNoTracking()
            .FirstOrDefaultAsync(u => u.Id == actorUserId, ct)
            ?? throw new NotFoundException("User", actorUserId);

        if (actorUser.AccountStatus != AccountStatus.ACTIVE)
        {
            throw new ForbiddenException("Tài khoản không ở trạng thái hoạt động.");
        }

        if (actorUser.LockedUntil.HasValue && actorUser.LockedUntil.Value > nowUtc)
        {
            throw new ForbiddenException("Tài khoản đang bị tạm khóa.");
        }

        var roleIds = await _db.UserRoles
            .AsNoTracking()
            .Where(ur => ur.UserId == actorUserId)
            .Select(ur => ur.RoleId)
            .ToListAsync(ct);

        var roleCodes = roleIds.Count == 0
            ? []
            : await _db.Roles
                .AsNoTracking()
                .Where(r => roleIds.Contains(r.Id))
                .Select(r => r.Code)
                .ToListAsync(ct);

        var isDoctor = roleCodes.Any(c => string.Equals(c, RoleNames.Doctor, StringComparison.OrdinalIgnoreCase));
        var isHospitalAdmin = roleCodes.Any(c => string.Equals(c, RoleNames.HospitalAdmin, StringComparison.OrdinalIgnoreCase));
        var isSystemAdmin = roleCodes.Any(c => string.Equals(c, RoleNames.SystemAdmin, StringComparison.OrdinalIgnoreCase));

        if (!isDoctor && !isHospitalAdmin && !isSystemAdmin)
        {
            throw new ForbiddenException("Người dùng không có quyền truy cập lịch làm việc bác sĩ.");
        }

        var staff = await _db.Staff
            .AsNoTracking()
            .FirstOrDefaultAsync(s => s.UserId == actorUserId, ct);

        if (staff is not null && !string.Equals(staff.Status, "ACTIVE", StringComparison.OrdinalIgnoreCase))
        {
            throw new ForbiddenException("Hồ sơ nhân sự của người dùng đã ngừng hoạt động.");
        }

        Doctor? ownDoctor = null;
        if (isDoctor)
        {
            if (staff is null)
            {
                throw new ForbiddenException("Tài khoản bác sĩ chưa được gán hồ sơ nhân sự.");
            }

            ownDoctor = await DoctorQuery()
                .FirstOrDefaultAsync(d => d.StaffId == staff.Id, ct)
                ?? throw new ForbiddenException("Tài khoản chưa được liên kết với hồ sơ bác sĩ lâm sàng.");
        }

        if (isHospitalAdmin && !isSystemAdmin && staff?.HospitalId is null)
        {
            throw new ForbiddenException("Tài khoản quản trị bệnh viện chưa được gán cơ sở y tế.");
        }

        return new ActorContext(
            User: actorUser,
            Staff: staff,
            OwnDoctor: ownDoctor,
            IsDoctor: isDoctor,
            IsHospitalAdmin: isHospitalAdmin,
            IsSystemAdmin: isSystemAdmin);
    }

    private async Task<Doctor> ResolveTargetDoctorAsync(
        ActorContext actor,
        long? requestedDoctorId,
        CancellationToken ct)
    {
        if (actor.IsDoctor)
        {
            var ownDoctor = actor.OwnDoctor
                ?? throw new ForbiddenException("Tài khoản chưa được liên kết với hồ sơ bác sĩ lâm sàng.");

            if (!requestedDoctorId.HasValue || requestedDoctorId.Value == ownDoctor.Id)
            {
                return ownDoctor;
            }

            throw new ForbiddenException("Bác sĩ chỉ được xem lịch làm việc và hồ sơ của chính mình.");
        }

        if (!requestedDoctorId.HasValue)
        {
            throw new ValidationException("Vui lòng chọn bác sĩ cần xem (doctorId).");
        }

        if (requestedDoctorId.Value <= 0)
        {
            throw new ValidationException("ID bác sĩ phải lớn hơn 0.");
        }

        var doctor = await DoctorQuery()
            .FirstOrDefaultAsync(d => d.Id == requestedDoctorId.Value, ct)
            ?? throw new NotFoundException("Doctor", requestedDoctorId.Value);

        if (actor.IsHospitalAdmin && !actor.IsSystemAdmin)
        {
            var actorHospitalId = actor.Staff?.HospitalId
                ?? throw new ForbiddenException("Tài khoản quản trị bệnh viện chưa được gán cơ sở y tế.");
            var targetHospitalId = doctor.HospitalId ?? doctor.Staff?.HospitalId;

            if (!targetHospitalId.HasValue || targetHospitalId.Value != actorHospitalId)
            {
                throw new ForbiddenException("Bạn không có quyền xem dữ liệu bác sĩ thuộc cơ sở y tế khác.");
            }
        }

        return doctor;
    }

    private IQueryable<Doctor> DoctorQuery()
        => _db.Doctors
            .AsNoTracking()
            .Include(d => d.Staff)
                .ThenInclude(s => s!.Department)
            .Include(d => d.Staff)
                .ThenInclude(s => s!.User)
            .Include(d => d.Specialty);

    private static DoctorScheduleShiftDto MapShift(ExaminationSlot slot, int bookedCount)
    {
        var startsAt = slot.StartsAt;
        var status = ResolveDerivedSlotStatus(slot.Status, slot.Capacity, bookedCount);

        return new DoctorScheduleShiftDto(
            ShiftId: slot.Id,
            ShiftCode: FormatSlotCode(slot.Id),
            Date: startsAt?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) ?? string.Empty,
            DateDisplay: startsAt?.ToString("dd/MM/yyyy", CultureInfo.InvariantCulture) ?? string.Empty,
            DayOfWeek: startsAt.HasValue ? VietnameseDayNames[startsAt.Value.DayOfWeek] : string.Empty,
            StartTime: FormatTime(startsAt),
            EndTime: FormatTime(slot.EndsAt),
            RoomId: slot.RoomId,
            RoomCode: slot.Room?.RoomCode,
            RoomName: slot.Room?.Name,
            Room: slot.Room is null ? null : DoctorCatalogService.FormatHospitalRoom(slot.Room),
            ServiceId: slot.ServiceId,
            ServiceCode: slot.Service?.ServiceCode,
            ServiceName: slot.Service?.Name,
            Capacity: Math.Max(0, slot.Capacity ?? 0),
            BookedCount: bookedCount,
            Status: status,
            StatusLabel: ResolveStatusLabel(status));
    }

    private static string ResolveDoctorCode(Doctor doctor)
        => !string.IsNullOrWhiteSpace(doctor.DoctorCode)
            ? doctor.DoctorCode.Trim()
            : $"DOC-{doctor.Id:D3}";

    private static string ResolveDoctorDisplayName(Doctor doctor)
    {
        var fullName = doctor.Staff?.FullName;
        if (string.IsNullOrWhiteSpace(fullName))
        {
            return ResolveDoctorCode(doctor);
        }

        return DoctorCatalogService.FormatDisplayName(fullName, doctor.ProfessionalTitle ?? string.Empty);
    }

    private static string FormatSlotCode(long slotId)
        => $"SLT-{slotId:D3}";

    private static string FormatTime(DateTime? value)
        => value?.ToString("HH:mm", CultureInfo.InvariantCulture) ?? string.Empty;

    private static string NormalizeStatus(string? status)
        => string.IsNullOrWhiteSpace(status) ? "UNKNOWN" : status.Trim().ToUpperInvariant();

    /// <summary>
    /// ADR 0081: FULL là derived theo occupancy — stored FULL legacy không còn ý nghĩa riêng;
    /// slot không phải CLOSED hiển thị FULL chỉ khi booked đạt capacity, ngược lại OPEN.
    /// </summary>
    private static string ResolveDerivedSlotStatus(string? rawStatus, int? capacity, int bookedCount)
    {
        var key = NormalizeStatus(rawStatus);
        if (key == "CLOSED")
            return "CLOSED";

        if (key is not ("OPEN" or "FULL"))
            return key;

        var cap = Math.Max(0, capacity ?? 0);
        return cap > 0 && bookedCount >= cap ? "FULL" : "OPEN";
    }

    private static string ResolveStatusLabel(string status) => status switch
    {
        "OPEN" => "Đang mở",
        "CLOSED" => "Đã đóng",
        "FULL" => "Đã kín chỗ",
        _ => status,
    };

    private sealed record ActorContext(
        User User,
        Staff? Staff,
        Doctor? OwnDoctor,
        bool IsDoctor,
        bool IsHospitalAdmin,
        bool IsSystemAdmin);
}
