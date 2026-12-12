using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Kpi;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Payments;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Enums;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Kpi;

public sealed partial class KpiDashboardService : IKpiDashboardService
{
    private static readonly string[] DoctorDashboardPermissions =
    [
        PermissionCodes.MedicalRecordWrite,
        PermissionCodes.QueueManage,
        PermissionCodes.DiagnosticOrder,
        PermissionCodes.PrescriptionIssue,
    ];

    private static readonly string[] ReceptionPermissions =
    [
        PermissionCodes.PatientCheckin,
        PermissionCodes.PatientProfileRead,
        PermissionCodes.VisitAssign,
        PermissionCodes.QueueManage,
        PermissionCodes.HospitalConfig,
    ];

    private static readonly string[] HospitalAdminPermissions =
    [
        PermissionCodes.HospitalConfig,
        PermissionCodes.VisitAssign,
        PermissionCodes.QueueManage,
        PermissionCodes.PaymentView,
    ];

    private readonly IApplicationDbContext _db;
    private readonly TimeProvider _timeProvider;

    public KpiDashboardService(
        IApplicationDbContext dbContext,
        TimeProvider? timeProvider = null)
    {
        _db = dbContext;
        _timeProvider = timeProvider ?? TimeProvider.System;
    }

    private sealed record HospitalActorContext(
        User User,
        Staff Staff,
        Hospital Hospital,
        IReadOnlyList<string> RoleCodes,
        IReadOnlyList<string> PermissionCodes);

    private sealed record KpiData(
        IReadOnlyList<HospitalRoom> Rooms,
        IReadOnlyList<Doctor> Doctors,
        IReadOnlyList<Staff> Staff,
        IReadOnlyList<Service> Services,
        IReadOnlyList<ExaminationSlot> Slots,
        IReadOnlyList<Appointment> Appointments,
        IReadOnlyList<Visit> Visits,
        IReadOnlyList<QueueEntry> QueueEntries,
        IReadOnlyList<Payment> Payments,
        IReadOnlyList<DiagnosticOrder> DiagnosticOrders,
        IReadOnlyList<AuditLog> EarlyBackfillAuditLogs)
    {
        public HashSet<long> RoomIds => Rooms.Select(room => room.Id).ToHashSet();
        public HashSet<long> DoctorIds => Doctors.Select(doctor => doctor.Id).ToHashSet();
        public HashSet<long> StaffIds => Staff.Select(staff => staff.Id).ToHashSet();
        public Dictionary<long, ExaminationSlot> SlotsById => Slots.ToDictionary(slot => slot.Id);
        public Dictionary<long, Appointment> AppointmentsById => Appointments.ToDictionary(appointment => appointment.Id);
        public Dictionary<long, Visit> VisitsById => Visits.ToDictionary(visit => visit.Id);
    }

    private async Task<HospitalActorContext> EnsureHospitalActorAsync(
        long actorUserId,
        IReadOnlyCollection<string> allowedRoles,
        IReadOnlyCollection<string> allowedPermissions,
        string roleDeniedMessage,
        string permissionDeniedMessage,
        CancellationToken ct)
    {
        if (actorUserId <= 0)
        {
            throw new UnauthorizedAccessException("Thông tin định danh người dùng không hợp lệ.");
        }

        var nowUtc = HospitalClock.GetUtcNow(_timeProvider);

        var user = await _db.Users
            .AsNoTracking()
            .FirstOrDefaultAsync(candidate => candidate.Id == actorUserId, ct)
            ?? throw new NotFoundException("User", actorUserId);

        if (user.AccountStatus != AccountStatus.ACTIVE)
        {
            throw new ForbiddenException("Tài khoản người dùng không ở trạng thái hoạt động.");
        }

        if (user.LockedUntil.HasValue && user.LockedUntil.Value > nowUtc)
        {
            throw new ForbiddenException("Tài khoản người dùng đang bị tạm khóa.");
        }

        var actorRoleIds = (await _db.UserRoles
                .AsNoTracking()
                .Where(userRole => userRole.UserId == actorUserId)
                .Select(userRole => userRole.RoleId)
                .ToListAsync(ct))
            .ToHashSet();

        var actorRoleCodes = await _db.Roles
            .AsNoTracking()
            .Where(role => actorRoleIds.Contains(role.Id))
            .Select(role => role.Code)
            .ToListAsync(ct);

        if (!actorRoleCodes.Any(code => allowedRoles.Contains(code, StringComparer.OrdinalIgnoreCase)))
        {
            throw new ForbiddenException(roleDeniedMessage);
        }

        var permissionIds = await _db.RolePermissions
            .AsNoTracking()
            .Where(rolePermission => actorRoleIds.Contains(rolePermission.RoleId))
            .Select(rolePermission => rolePermission.PermissionId)
            .Distinct()
            .ToListAsync(ct);

        var actorPermissionCodes = permissionIds.Count == 0
            ? new List<string>()
            : await _db.Permissions
                .AsNoTracking()
                .Where(permission => permissionIds.Contains(permission.Id))
                .Select(permission => permission.Code)
                .ToListAsync(ct);

        if (!actorPermissionCodes.Any(code => allowedPermissions.Contains(code, StringComparer.OrdinalIgnoreCase)))
        {
            throw new ForbiddenException(permissionDeniedMessage);
        }

        var staff = await _db.Staff
            .AsNoTracking()
            .FirstOrDefaultAsync(candidate => candidate.UserId == actorUserId, ct);

        if (staff is null || !staff.HospitalId.HasValue)
        {
            throw new ForbiddenException("Tài khoản người dùng chưa được gán cơ sở y tế.");
        }

        if (!string.Equals(staff.Status, "ACTIVE", StringComparison.OrdinalIgnoreCase))
        {
            throw new ForbiddenException("Hồ sơ nhân sự của người dùng đã ngừng hoạt động.");
        }

        var hospital = await _db.Hospitals
            .AsNoTracking()
            .FirstOrDefaultAsync(candidate => candidate.Id == staff.HospitalId.Value, ct)
            ?? throw new NotFoundException("Hospital", staff.HospitalId.Value);

        if (hospital.IsActive == false)
        {
            throw new ForbiddenException("Cơ sở y tế được gán hiện đang ngừng hoạt động.");
        }

        return new HospitalActorContext(
            User: user,
            Staff: staff,
            Hospital: hospital,
            RoleCodes: actorRoleCodes,
            PermissionCodes: actorPermissionCodes);
    }

    private async Task<KpiData> LoadKpiDataAsync(
        long hospitalId,
        KpiResolvedRange range,
        long? doctorId,
        bool includePayments,
        bool includeDiagnosticOrders,
        CancellationToken ct,
        long? departmentId = null)
    {
        var roomsQuery = _db.HospitalRooms
            .AsNoTracking()
            .Where(room => room.HospitalId == hospitalId);
        if (departmentId.HasValue)
        {
            roomsQuery = roomsQuery.Where(room => room.DepartmentId == departmentId.Value);
        }

        var rooms = await roomsQuery.ToListAsync(ct);

        var staffQuery = _db.Staff
            .AsNoTracking()
            .Where(staff => staff.HospitalId == hospitalId);
        if (departmentId.HasValue)
        {
            staffQuery = staffQuery.Where(staff => staff.DepartmentId == departmentId.Value);
        }

        var staffMembers = await staffQuery.ToListAsync(ct);

        var doctors = await _db.Doctors
            .AsNoTracking()
            .Where(doctor =>
                (doctor.HospitalId != null && doctor.HospitalId == hospitalId) ||
                (doctor.StaffId != null &&
                 _db.Staff.Any(staff => staff.Id == doctor.StaffId && staff.HospitalId == hospitalId)))
            .ToListAsync(ct);

        if (departmentId.HasValue)
        {
            var deptStaffIds = staffMembers.Select(s => s.Id).ToHashSet();
            doctors = doctors
                .Where(d => d.StaffId.HasValue && deptStaffIds.Contains(d.StaffId.Value))
                .ToList();
        }

        var servicesQuery = _db.Services
            .AsNoTracking()
            .Where(service => service.HospitalId == hospitalId);
        if (departmentId.HasValue)
        {
            servicesQuery = servicesQuery.Where(service => service.DepartmentId == departmentId.Value);
        }

        var services = await servicesQuery.ToListAsync(ct);

        var roomIds = rooms.Select(room => room.Id).ToHashSet();
        var doctorIds = doctors.Select(doctor => doctor.Id).ToHashSet();
        var serviceIds = services.Select(service => service.Id).ToHashSet();
        var staffIds = staffMembers.Select(staff => staff.Id).ToHashSet();

        var slotQuery = _db.ExaminationSlots
            .AsNoTracking()
            .Where(slot => slot.StartsAt >= range.StartLocal && slot.StartsAt < range.EndLocalExclusive);

        if (doctorId.HasValue)
        {
            slotQuery = slotQuery.Where(slot => slot.DoctorId == doctorId.Value);
        }
        else
        {
            slotQuery = slotQuery.Where(slot =>
                (slot.RoomId != null && roomIds.Contains(slot.RoomId.Value)) ||
                (slot.DoctorId != null && doctorIds.Contains(slot.DoctorId.Value)) ||
                (slot.ServiceId != null && serviceIds.Contains(slot.ServiceId.Value)));
        }

        var slots = await slotQuery.ToListAsync(ct);
        var slotIds = slots.Select(slot => slot.Id).ToHashSet();

        var appointments = slotIds.Count == 0
            ? new List<Appointment>()
            : await _db.Appointments
                .AsNoTracking()
                .Where(appointment =>
                    appointment.SlotId != null && slotIds.Contains(appointment.SlotId.Value))
                .ToListAsync(ct);

        var appointmentIds = appointments.Select(appointment => appointment.Id).ToHashSet();

        var visitQuery = _db.Visits
            .AsNoTracking()
            .Where(visit =>
                (visit.CheckedInAt >= range.StartLocal && visit.CheckedInAt < range.EndLocalExclusive) ||
                (visit.CompletedAt >= range.StartLocal && visit.CompletedAt < range.EndLocalExclusive) ||
                (visit.AppointmentId != null && appointmentIds.Contains(visit.AppointmentId.Value)));

        if (doctorId.HasValue)
        {
            visitQuery = visitQuery.Where(visit =>
                visit.AssignedDoctorId == doctorId.Value || visit.CompletedByDoctorId == doctorId.Value);
        }
        else
        {
            visitQuery = visitQuery.Where(visit =>
                (visit.ExaminationRoomId != null && roomIds.Contains(visit.ExaminationRoomId.Value)) ||
                (visit.AssignedDoctorId != null && doctorIds.Contains(visit.AssignedDoctorId.Value)) ||
                (visit.CompletedByDoctorId != null && doctorIds.Contains(visit.CompletedByDoctorId.Value)) ||
                (visit.CheckedInByStaffId != null && staffIds.Contains(visit.CheckedInByStaffId.Value)) ||
                (visit.AppointmentId != null && appointmentIds.Contains(visit.AppointmentId.Value)));
        }

        var visits = await visitQuery.ToListAsync(ct);
        var visitIds = visits.Select(visit => visit.Id).ToHashSet();

        var queueEntries = (visitIds.Count == 0 && appointmentIds.Count == 0)
            ? new List<QueueEntry>()
            : await _db.QueueEntries
                .AsNoTracking()
                .Where(entry =>
                    (entry.VisitId != null && visitIds.Contains(entry.VisitId.Value)) ||
                    (entry.AppointmentId != null && appointmentIds.Contains(entry.AppointmentId.Value)))
                .ToListAsync(ct);

        var payments = includePayments && visitIds.Count > 0
            ? await _db.Payments
                .AsNoTracking()
                .Where(payment =>
                    payment.VisitId != null &&
                    visitIds.Contains(payment.VisitId.Value) &&
                    payment.Status == PaymentStatuses.Paid &&
                    payment.PaidAt >= range.StartLocal &&
                    payment.PaidAt < range.EndLocalExclusive)
                .ToListAsync(ct)
            : new List<Payment>();

        var diagnosticOrders = includeDiagnosticOrders && visitIds.Count > 0
            ? await _db.DiagnosticOrders
                .AsNoTracking()
                .Where(order => order.VisitId != null && visitIds.Contains(order.VisitId.Value))
                .ToListAsync(ct)
            : new List<DiagnosticOrder>();

        var earlyBackfillAuditLogs = await _db.AuditLogs
            .AsNoTracking()
            .Where(log =>
                log.HospitalId == hospitalId &&
                log.Action == KpiMetrics.EarlyArrivalBackfillAction &&
                log.OccurredAt >= range.StartUtc &&
                log.OccurredAt < range.EndUtcExclusive)
            .ToListAsync(ct);

        return new KpiData(
            Rooms: rooms,
            Doctors: doctors,
            Staff: staffMembers,
            Services: services,
            Slots: slots,
            Appointments: appointments,
            Visits: visits,
            QueueEntries: queueEntries,
            Payments: payments,
            DiagnosticOrders: diagnosticOrders,
            EarlyBackfillAuditLogs: earlyBackfillAuditLogs);
    }
}
