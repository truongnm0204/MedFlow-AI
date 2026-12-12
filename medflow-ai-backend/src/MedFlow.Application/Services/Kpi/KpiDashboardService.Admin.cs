using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Kpi;
using MedFlow.Domain.Constants;

namespace MedFlow.Application.Services.Kpi;

public sealed partial class KpiDashboardService
{
    public async Task<AdminKpiDashboardResponseDto> GetAdminKpisAsync(
        long actorUserId,
        GetKpiDashboardRequest request,
        CancellationToken ct = default)
    {
        request ??= new GetKpiDashboardRequest();

        var nowUtc = HospitalClock.GetUtcNow(_timeProvider);
        var nowLocal = HospitalClock.GetNow(_timeProvider);
        var today = DateOnly.FromDateTime(nowLocal);
        var range = KpiMetrics.ResolveRange(request.Period, request.Date, today);

        var actor = await EnsureHospitalActorAsync(
            actorUserId,
            allowedRoles: [RoleNames.HospitalAdmin],
            allowedPermissions: HospitalAdminPermissions,
            roleDeniedMessage: "Người dùng không có quyền truy cập KPI Quản trị bệnh viện.",
            permissionDeniedMessage: "Tài khoản quản trị bệnh viện chưa được cấp quyền truy cập KPI.",
            ct: ct);

        var data = await LoadKpiDataAsync(
            hospitalId: actor.Hospital.Id,
            range: range,
            doctorId: null,
            includePayments: false,
            includeDiagnosticOrders: false,
            ct: ct,
            departmentId: request.DepartmentId);

        var roomIds = data.RoomIds;
        var staffById = data.Staff.ToDictionary(staff => staff.Id);

        var activeRooms = data.Rooms
            .Where(room => KpiMetrics.NormalizeStatus(room.Status) == "ACTIVE")
            .ToList();

        var checkInVisits = data.Visits
            .Where(visit =>
                KpiMetrics.IsValidVisit(visit) &&
                KpiMetrics.IsInLocalRange(visit.CheckedInAt, range))
            .ToList();

        var roomsUsed = checkInVisits
            .Where(visit => visit.ExaminationRoomId.HasValue && roomIds.Contains(visit.ExaminationRoomId.Value))
            .Select(visit => visit.ExaminationRoomId!.Value)
            .Distinct()
            .Count();

        var activeDoctors = data.Doctors
            .Where(doctor =>
                doctor.IsActive &&
                (doctor.StaffId == null ||
                 (staffById.TryGetValue(doctor.StaffId.Value, out var staff) &&
                  string.Equals(staff.Status, "ACTIVE", StringComparison.OrdinalIgnoreCase))))
            .ToList();

        var activeDoctorIds = activeDoctors.Select(doctor => doctor.Id).ToHashSet();

        var capacitySlots = data.Slots
            .Where(slot =>
                slot.DoctorId.HasValue &&
                activeDoctorIds.Contains(slot.DoctorId.Value) &&
                (KpiMetrics.NormalizeStatus(slot.Status) is "OPEN" or "FULL") &&
                (slot.Capacity ?? 0) > 0)
            .ToList();

        var capacitySlotIds = capacitySlots.Select(slot => slot.Id).ToHashSet();
        var slotCapacity = capacitySlots.Sum(slot => slot.Capacity ?? 0);
        var doctorsWithSlots = capacitySlots
            .Where(slot => slot.DoctorId.HasValue)
            .Select(slot => slot.DoctorId!.Value)
            .Distinct()
            .Count();

        var bookedAppointments = data.Appointments.Count(appointment =>
            appointment.SlotId.HasValue &&
            capacitySlotIds.Contains(appointment.SlotId.Value) &&
            KpiMetrics.AppointmentConsumesCapacity(appointment));

        var completedVisits = data.Visits.Count(visit =>
            KpiMetrics.IsCompletedVisit(visit) &&
            KpiMetrics.IsInLocalRange(visit.CompletedAt, range));

        var visitsByHour = KpiMetrics.BuildHourlyPoints(
            checkInVisits
                .Select(visit => KpiMetrics.EnsureLocal(visit.CheckedInAt))
                .Where(local => local.HasValue)
                .Select(local => local!.Value.Hour));

        var stats = new AdminKpiStatsDto(
            RoomUtilization: new AdminRoomUtilizationDto(
                ActiveRooms: activeRooms.Count,
                RoomsUsed: roomsUsed,
                UtilizationPercent: KpiMetrics.Percent(roomsUsed, activeRooms.Count)),
            DoctorCapacity: new AdminDoctorCapacityDto(
                ActiveDoctors: activeDoctors.Count,
                DoctorsWithSlots: doctorsWithSlots,
                SlotCapacity: slotCapacity,
                BookedAppointments: bookedAppointments,
                SlotUtilizationPercent: KpiMetrics.Percent(bookedAppointments, slotCapacity),
                CompletedVisits: completedVisits,
                CompletedVisitsPerDoctor: KpiMetrics.Ratio(completedVisits, activeDoctors.Count)),
            VisitsByHour: visitsByHour);

        return new AdminKpiDashboardResponseDto(
            HospitalId: actor.Hospital.Id,
            HospitalCode: actor.Hospital.HospitalCode,
            HospitalName: actor.Hospital.Name,
            Range: KpiMetrics.BuildRangeDto(range, nowUtc, nowLocal),
            Stats: stats);
    }
}
