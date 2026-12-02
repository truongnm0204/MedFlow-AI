import type {
  AdminKpiDashboardResponse,
  DoctorKpiDashboardResponse,
  KpiHourlyPoint,
  ReceptionKpiDashboardResponse,
} from '../types';

export function buildHourlyPoints(counts: Record<number, number> = {}): KpiHourlyPoint[] {
  return Array.from({ length: 24 }, (_, hour) => ({
    hour,
    label: `${String(hour).padStart(2, '0')}:00`,
    count: counts[hour] ?? 0,
  }));
}

const RANGE = {
  fromDate: '2026-12-02',
  toDate: '2026-12-02',
  period: 'DAY' as const,
  generatedAtUtc: '2026-12-02T02:15:00Z',
  generatedAtLocal: '2026-12-02T09:15:00',
};

export const DOCTOR_KPI_FIXTURE: DoctorKpiDashboardResponse = {
  doctorId: 12,
  doctorCode: 'DOC-012',
  doctorName: 'BS. Nguyễn Văn Hùng',
  hospitalId: 1,
  hospitalCode: 'HOS-01',
  hospitalName: 'Bệnh viện MedFlow Hà Nội',
  range: RANGE,
  stats: {
    assignedPatients: 12,
    waitingNow: 3,
    inDiagnosticsNow: 2,
    averageConsultationMinutes: 20,
    averageWaitMinutes: null,
    completedInPeriod: 8,
    diagnosticOrderRatePercent: 66.7,
    diagnosticVisitCount: 2,
    assignedVisitCount: 3,
    visitsByHour: buildHourlyPoints({ 9: 2, 10: 1 }),
  },
};

export const RECEPTION_KPI_FIXTURE: ReceptionKpiDashboardResponse = {
  hospitalId: 1,
  hospitalCode: 'HOS-01',
  hospitalName: 'Bệnh viện MedFlow Hà Nội',
  range: RANGE,
  stats: {
    appointmentsAwaitingCheckIn: 1,
    intakeCapacity: {
      slotCapacity: 5,
      bookedAppointments: 4,
      intakeVisits: 4,
      utilizationPercent: 80,
    },
    earlyBackfillCount: 1,
    lateRecoveryCount: 1,
    dueAppointments: 4,
    noShowAppointments: 1,
    noShowRatePercent: 25,
    walkInVisits: 2,
    scheduledVisits: 2,
    arrivalBreakdown: { early: 1, onTimeOrGrace: 1, late: 1 },
    checkInsByHour: buildHourlyPoints({ 8: 1, 9: 2, 10: 1 }),
    paymentsCollected: {
      count: 3,
      totalAmount: 1_349_000,
      cashAmount: 1_149_000,
      vietQrAmount: 200_000,
      otherAmount: 0,
    },
  },
};

export const ADMIN_KPI_FIXTURE: AdminKpiDashboardResponse = {
  hospitalId: 1,
  hospitalCode: 'HOS-01',
  hospitalName: 'Bệnh viện MedFlow Hà Nội',
  range: RANGE,
  stats: {
    roomUtilization: { activeRooms: 3, roomsUsed: 2, utilizationPercent: 66.7 },
    doctorCapacity: {
      activeDoctors: 2,
      doctorsWithSlots: 2,
      slotCapacity: 5,
      bookedAppointments: 4,
      slotUtilizationPercent: 80,
      completedVisits: 2,
      completedVisitsPerDoctor: 1,
    },
  },
};
