import { KPI_UNITS, type KpiUnit } from './kpi-format';
import type { AdminKpiStats, DoctorKpiStats, ReceptionKpiStats } from './types';

export type KpiMetricKind = 'count' | 'duration' | 'percent' | 'amount';

export interface KpiMetric {
  key: string;
  label: string;
  value: number | null;
  unit: KpiUnit;
  kind: KpiMetricKind;
  hint?: string;
  secondary?: string;
  /** Snapshot hiện tại (không phụ thuộc period/range). */
  snapshot?: boolean;
}

export interface KpiMetricGroup {
  key: string;
  title: string;
  description: string;
  metrics: KpiMetric[];
}

export function buildDoctorKpiGroups(stats: DoctorKpiStats): KpiMetricGroup[] {
  return [
    {
      key: 'snapshot',
      title: 'Hiện tại',
      description: 'Snapshot tại thời điểm gọi API · không phụ thuộc kỳ đã chọn.',
      metrics: [
        {
          key: 'waitingNow',
          label: 'Đang chờ tại phòng',
          value: stats.waitingNow,
          unit: KPI_UNITS.patient,
          kind: 'count',
          hint: 'Hiện tại · không phụ thuộc kỳ',
          snapshot: true,
        },
        {
          key: 'inDiagnosticsNow',
          label: 'Đang thực hiện CLS',
          value: stats.inDiagnosticsNow,
          unit: KPI_UNITS.patient,
          kind: 'count',
          hint: 'Hiện tại · không phụ thuộc kỳ',
          snapshot: true,
        },
      ],
    },
    {
      key: 'period',
      title: 'Trong kỳ',
      description: 'Số liệu tích lũy theo khoảng ngày của kỳ đã chọn (giờ server).',
      metrics: [
        {
          key: 'assignedPatients',
          label: 'Bệnh nhân được phân công',
          value: stats.assignedPatients,
          unit: KPI_UNITS.patient,
          kind: 'count',
          hint: 'Bệnh nhân duy nhất có lượt khám trong kỳ',
        },
        {
          key: 'completedInPeriod',
          label: 'Hoàn tất trong kỳ',
          value: stats.completedInPeriod,
          unit: KPI_UNITS.visit,
          kind: 'count',
        },
        {
          key: 'averageConsultationMinutes',
          label: 'Thời gian khám trung bình',
          value: stats.averageConsultationMinutes,
          unit: KPI_UNITS.minute,
          kind: 'duration',
          hint:
            stats.averageConsultationMinutes === null
              ? 'Chưa có mẫu trong kỳ'
              : 'Tính trên các ca hoàn tất trong kỳ',
        },
        {
          key: 'averageWaitMinutes',
          label: 'Thời gian chờ trung bình',
          value: stats.averageWaitMinutes,
          unit: KPI_UNITS.minute,
          kind: 'duration',
          hint:
            stats.averageWaitMinutes === null
              ? 'Chưa có mẫu trong kỳ'
              : 'Từ lúc đến đến lúc được gọi khám',
        },
        {
          key: 'diagnosticOrderRatePercent',
          label: 'Tỷ lệ chỉ định CLS',
          value: stats.diagnosticOrderRatePercent,
          unit: KPI_UNITS.percent,
          kind: 'percent',
          secondary: `${stats.diagnosticVisitCount}/${stats.assignedVisitCount} lượt khám có chỉ định`,
          hint: 'Lượt được phân công có chỉ định CLS / tổng lượt được phân công',
        },
      ],
    },
  ];
}

export function buildReceptionKpiGroups(stats: ReceptionKpiStats): KpiMetricGroup[] {
  const capacity = stats.intakeCapacity;
  const payments = stats.paymentsCollected;
  const arrival = stats.arrivalBreakdown;

  return [
    {
      key: 'queue',
      title: 'Lịch hẹn & hàng đợi',
      description: 'Số liệu tích lũy theo kỳ · snapshot chờ check-in hiện tại.',
      metrics: [
        {
          key: 'appointmentsAwaitingCheckIn',
          label: 'Lịch hẹn chờ check-in',
          value: stats.appointmentsAwaitingCheckIn,
          unit: KPI_UNITS.visit,
          kind: 'count',
          hint: 'Lịch hẹn chưa có lượt khám hợp lệ',
          snapshot: true,
        },
        {
          key: 'dueAppointments',
          label: 'Lịch hẹn đến hạn',
          value: stats.dueAppointments,
          unit: KPI_UNITS.visit,
          kind: 'count',
        },
        {
          key: 'noShowAppointments',
          label: 'Lịch hẹn vắng',
          value: stats.noShowAppointments,
          unit: KPI_UNITS.visit,
          kind: 'count',
        },
        {
          key: 'noShowRatePercent',
          label: 'Tỷ lệ vắng',
          value: stats.noShowRatePercent,
          unit: KPI_UNITS.percent,
          kind: 'percent',
          secondary: `${stats.noShowAppointments}/${stats.dueAppointments} lịch hẹn đến hạn`,
          hint: 'Lịch hẹn vắng / lịch hẹn đã đến hạn',
        },
        {
          key: 'walkInVisits',
          label: 'Lượt vãng lai',
          value: stats.walkInVisits,
          unit: KPI_UNITS.visit,
          kind: 'count',
        },
        {
          key: 'scheduledVisits',
          label: 'Lượt có lịch',
          value: stats.scheduledVisits,
          unit: KPI_UNITS.visit,
          kind: 'count',
        },
        {
          key: 'earlyBackfillCount',
          label: 'Backfill đến sớm',
          value: stats.earlyBackfillCount,
          unit: KPI_UNITS.queueTurn,
          kind: 'count',
          hint: 'Lượt xếp hàng được backfill sớm an toàn trong kỳ',
        },
        {
          key: 'lateRecoveryCount',
          label: 'Phục hồi đến trễ',
          value: stats.lateRecoveryCount,
          unit: KPI_UNITS.queueTurn,
          kind: 'count',
          hint: 'Lượt xếp hàng đến trễ đã được phục hồi',
        },
      ],
    },
    {
      key: 'capacity',
      title: 'Công suất tiếp nhận',
      description: 'Công suất slot mở và mức sử dụng trong kỳ.',
      metrics: [
        {
          key: 'slotCapacity',
          label: 'Tổng công suất slot',
          value: capacity.slotCapacity,
          unit: KPI_UNITS.slot,
          kind: 'count',
          hint: 'Slot OPEN có sức chứa trong kỳ',
        },
        {
          key: 'bookedAppointments',
          label: 'Slot đã đặt',
          value: capacity.bookedAppointments,
          unit: KPI_UNITS.slot,
          kind: 'count',
          hint: 'Lịch hẹn chưa hủy trên các slot công suất',
        },
        {
          key: 'intakeVisits',
          label: 'Lượt đã tiếp nhận',
          value: capacity.intakeVisits,
          unit: KPI_UNITS.visit,
          kind: 'count',
        },
        {
          key: 'intakeUtilizationPercent',
          label: 'Tỷ lệ lấp đầy tiếp nhận',
          value: capacity.utilizationPercent,
          unit: KPI_UNITS.percent,
          kind: 'percent',
          secondary: `${capacity.intakeVisits}/${capacity.slotCapacity} chỗ`,
          hint: 'Lượt tiếp nhận / tổng công suất slot',
        },
      ],
    },
    {
      key: 'arrival',
      title: 'Phân bổ giờ đến',
      description: 'Phân loại lượt xếp hàng khám theo thời điểm đến so với lịch hẹn.',
      metrics: [
        {
          key: 'arrivalEarly',
          label: 'Đến sớm',
          value: arrival.early,
          unit: KPI_UNITS.queueTurn,
          kind: 'count',
        },
        {
          key: 'arrivalOnTimeOrGrace',
          label: 'Đúng giờ / trong ân hạn',
          value: arrival.onTimeOrGrace,
          unit: KPI_UNITS.queueTurn,
          kind: 'count',
        },
        {
          key: 'arrivalLate',
          label: 'Đến trễ',
          value: arrival.late,
          unit: KPI_UNITS.queueTurn,
          kind: 'count',
        },
      ],
    },
    {
      key: 'payments',
      title: 'Thanh toán đã thu',
      description: 'Số giao dịch và số tiền thu được trong kỳ (VND).',
      metrics: [
        {
          key: 'paymentsCount',
          label: 'Số giao dịch',
          value: payments.count,
          unit: KPI_UNITS.transaction,
          kind: 'count',
        },
        {
          key: 'paymentsTotalAmount',
          label: 'Tổng thu',
          value: payments.totalAmount,
          unit: KPI_UNITS.vnd,
          kind: 'amount',
        },
        {
          key: 'paymentsCashAmount',
          label: 'Tiền mặt',
          value: payments.cashAmount,
          unit: KPI_UNITS.vnd,
          kind: 'amount',
        },
        {
          key: 'paymentsVietQrAmount',
          label: 'VietQR',
          value: payments.vietQrAmount,
          unit: KPI_UNITS.vnd,
          kind: 'amount',
        },
        {
          key: 'paymentsOtherAmount',
          label: 'Phương thức khác',
          value: payments.otherAmount,
          unit: KPI_UNITS.vnd,
          kind: 'amount',
        },
      ],
    },
  ];
}

export function buildAdminKpiGroups(stats: AdminKpiStats): KpiMetricGroup[] {
  const rooms = stats.roomUtilization;
  const doctors = stats.doctorCapacity;

  return [
    {
      key: 'rooms',
      title: 'Sử dụng phòng',
      description: 'Phòng hoạt động và số phòng thực sự được dùng trong kỳ.',
      metrics: [
        {
          key: 'activeRooms',
          label: 'Phòng đang hoạt động',
          value: rooms.activeRooms,
          unit: KPI_UNITS.room,
          kind: 'count',
        },
        {
          key: 'roomsUsed',
          label: 'Phòng có lượt khám',
          value: rooms.roomsUsed,
          unit: KPI_UNITS.room,
          kind: 'count',
        },
        {
          key: 'roomUtilizationPercent',
          label: 'Tỷ lệ sử dụng phòng',
          value: rooms.utilizationPercent,
          unit: KPI_UNITS.percent,
          kind: 'percent',
          secondary: `${rooms.roomsUsed}/${rooms.activeRooms} phòng`,
          hint: 'Phòng có lượt khám / phòng đang hoạt động',
        },
      ],
    },
    {
      key: 'doctors',
      title: 'Công suất bác sĩ',
      description: 'Bác sĩ hoạt động, slot mở và lượt khám hoàn tất trong kỳ.',
      metrics: [
        {
          key: 'activeDoctors',
          label: 'Bác sĩ đang hoạt động',
          value: doctors.activeDoctors,
          unit: KPI_UNITS.doctor,
          kind: 'count',
        },
        {
          key: 'doctorsWithSlots',
          label: 'Bác sĩ có slot mở',
          value: doctors.doctorsWithSlots,
          unit: KPI_UNITS.doctor,
          kind: 'count',
        },
        {
          key: 'slotCapacity',
          label: 'Tổng công suất slot',
          value: doctors.slotCapacity,
          unit: KPI_UNITS.slot,
          kind: 'count',
        },
        {
          key: 'bookedAppointments',
          label: 'Slot đã đặt',
          value: doctors.bookedAppointments,
          unit: KPI_UNITS.slot,
          kind: 'count',
        },
        {
          key: 'slotUtilizationPercent',
          label: 'Tỷ lệ lấp đầy slot',
          value: doctors.slotUtilizationPercent,
          unit: KPI_UNITS.percent,
          kind: 'percent',
          secondary: `${doctors.bookedAppointments}/${doctors.slotCapacity} chỗ`,
          hint: 'Slot đã đặt / tổng công suất slot của bác sĩ hoạt động',
        },
        {
          key: 'completedVisits',
          label: 'Lượt khám hoàn tất',
          value: doctors.completedVisits,
          unit: KPI_UNITS.visit,
          kind: 'count',
        },
        {
          key: 'completedVisitsPerDoctor',
          label: 'Lượt khám / bác sĩ',
          value: doctors.completedVisitsPerDoctor,
          unit: KPI_UNITS.visitPerDoctor,
          kind: 'duration',
          hint: 'Trung bình trên bác sĩ đang hoạt động',
        },
      ],
    },
  ];
}
