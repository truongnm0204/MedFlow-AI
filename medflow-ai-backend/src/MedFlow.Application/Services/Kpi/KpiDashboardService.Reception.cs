using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Kpi;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;

namespace MedFlow.Application.Services.Kpi;

public sealed partial class KpiDashboardService
{
    public async Task<ReceptionKpiDashboardResponseDto> GetReceptionKpisAsync(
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
            allowedRoles: [RoleNames.Reception, RoleNames.HospitalAdmin],
            allowedPermissions: ReceptionPermissions,
            roleDeniedMessage: "Người dùng không có quyền truy cập KPI Lễ tân.",
            permissionDeniedMessage: "Vai trò hiện tại chưa được cấp quyền truy cập KPI tiếp đón.",
            ct: ct);

        var data = await LoadKpiDataAsync(
            hospitalId: actor.Hospital.Id,
            range: range,
            doctorId: null,
            includePayments: true,
            includeDiagnosticOrders: false,
            ct: ct);

        var slotsById = data.SlotsById;
        var validVisitAppointmentIds = data.Visits
            .Where(visit => visit.AppointmentId.HasValue && KpiMetrics.IsValidVisit(visit))
            .Select(visit => visit.AppointmentId!.Value)
            .ToHashSet();

        var appointmentsAwaitingCheckIn = data.Appointments.Count(appointment =>
        {
            var status = KpiMetrics.NormalizeStatus(appointment.Status);
            var awaiting = string.IsNullOrEmpty(status) || status is "BOOKED" or "CONFIRMED";

            return awaiting && !validVisitAppointmentIds.Contains(appointment.Id);
        });

        var capacitySlots = data.Slots
            .Where(slot => (KpiMetrics.NormalizeStatus(slot.Status) is "OPEN" or "FULL") && (slot.Capacity ?? 0) > 0)
            .ToList();

        var capacitySlotIds = capacitySlots.Select(slot => slot.Id).ToHashSet();
        var slotCapacity = capacitySlots.Sum(slot => slot.Capacity ?? 0);

        var bookedAppointments = data.Appointments.Count(appointment =>
            appointment.SlotId.HasValue &&
            capacitySlotIds.Contains(appointment.SlotId.Value) &&
            KpiMetrics.AppointmentConsumesCapacity(appointment));

        var checkInVisits = data.Visits
            .Where(visit =>
                KpiMetrics.IsValidVisit(visit) &&
                KpiMetrics.IsInLocalRange(visit.CheckedInAt, range))
            .ToList();

        var intakeVisits = checkInVisits.Count;

        var dueAppointments = data.Appointments
            .Where(appointment =>
                appointment.SlotId.HasValue &&
                slotsById.TryGetValue(appointment.SlotId.Value, out var slot) &&
                slot.StartsAt.HasValue &&
                KpiMetrics.EnsureLocal(slot.StartsAt) < nowLocal &&
                !KpiMetrics.IsCancelledAppointment(appointment))
            .ToList();

        var noShowAppointments = dueAppointments.Count(KpiMetrics.IsNoShowAppointment);

        var examQueueInPeriod = data.QueueEntries
            .Where(entry =>
                entry.QueueDate.HasValue &&
                entry.QueueDate.Value >= range.FromDate &&
                entry.QueueDate.Value <= range.ToDate &&
                KpiMetrics.IsExamQueueEntry(entry))
            .ToList();

        var earlyCount = 0;
        var onTimeOrGraceCount = 0;
        var lateCount = 0;

        foreach (var entry in examQueueInPeriod)
        {
            var arrivalClass = KpiMetrics.NormalizeStatus(entry.ArrivalClass);
            switch (arrivalClass)
            {
                case "EARLY":
                    earlyCount++;
                    break;
                case "ON_TIME_OR_GRACE":
                    onTimeOrGraceCount++;
                    break;
                case "LATE":
                    lateCount++;
                    break;
            }
        }

        var lateRecoveryCount = examQueueInPeriod
            .Where(entry => KpiMetrics.NormalizeStatus(entry.ArrivalClass) == "LATE")
            .Select(entry => entry.Id)
            .Distinct()
            .Count();

        var walkInVisits = checkInVisits.Count(visit => !visit.AppointmentId.HasValue);
        var scheduledVisits = checkInVisits.Count(visit => visit.AppointmentId.HasValue);

        var checkInsByHour = KpiMetrics.BuildHourlyPoints(
            checkInVisits
                .Where(visit => visit.CheckedInAt.HasValue)
                .Select(visit => KpiMetrics.EnsureLocal(visit.CheckedInAt)!.Value.Hour));

        var paymentAmounts = data.Payments
            .Where(payment => payment.Amount.HasValue)
            .ToList();

        var totalAmount = paymentAmounts.Sum(payment => payment.Amount!.Value);
        var cashAmount = paymentAmounts
            .Where(payment => string.Equals(payment.PaymentMethod, PaymentMethods.Cash, StringComparison.OrdinalIgnoreCase))
            .Sum(payment => payment.Amount!.Value);
        var vietQrAmount = paymentAmounts
            .Where(payment => string.Equals(payment.PaymentMethod, PaymentMethods.VietQr, StringComparison.OrdinalIgnoreCase))
            .Sum(payment => payment.Amount!.Value);
        var otherAmount = totalAmount - cashAmount - vietQrAmount;

        var stats = new ReceptionKpiStatsDto(
            AppointmentsAwaitingCheckIn: appointmentsAwaitingCheckIn,
            IntakeCapacity: new ReceptionIntakeCapacityDto(
                SlotCapacity: slotCapacity,
                BookedAppointments: bookedAppointments,
                IntakeVisits: intakeVisits,
                UtilizationPercent: KpiMetrics.Percent(intakeVisits, slotCapacity)),
            EarlyBackfillCount: KpiMetrics.CountEarlyBackfills(data.EarlyBackfillAuditLogs),
            LateRecoveryCount: lateRecoveryCount,
            DueAppointments: dueAppointments.Count,
            NoShowAppointments: noShowAppointments,
            NoShowRatePercent: KpiMetrics.Percent(noShowAppointments, dueAppointments.Count),
            WalkInVisits: walkInVisits,
            ScheduledVisits: scheduledVisits,
            ArrivalBreakdown: new ReceptionArrivalBreakdownDto(
                Early: earlyCount,
                OnTimeOrGrace: onTimeOrGraceCount,
                Late: lateCount),
            CheckInsByHour: checkInsByHour,
            PaymentsCollected: new ReceptionPaymentsCollectedDto(
                Count: data.Payments.Count,
                TotalAmount: totalAmount,
                CashAmount: cashAmount,
                VietQrAmount: vietQrAmount,
                OtherAmount: otherAmount));

        return new ReceptionKpiDashboardResponseDto(
            HospitalId: actor.Hospital.Id,
            HospitalCode: actor.Hospital.HospitalCode,
            HospitalName: actor.Hospital.Name,
            Range: KpiMetrics.BuildRangeDto(range, nowUtc, nowLocal),
            Stats: stats);
    }
}
