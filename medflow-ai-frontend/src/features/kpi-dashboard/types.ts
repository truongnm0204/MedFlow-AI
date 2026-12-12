/**
 * DTOs khớp `KpiDashboardDtos.cs` của backend (`GET /api/v1/<role>/kpi-dashboard`).
 * Tên field giữ nguyên camelCase như JSON API.
 */

export type KpiPeriod = 'DAY' | 'WEEK';

export interface KpiRange {
  /** yyyy-MM-dd, giờ bệnh viện. */
  fromDate: string;
  /** yyyy-MM-dd, giờ bệnh viện. */
  toDate: string;
  period: KpiPeriod;
  generatedAtUtc: string;
  /** Giờ server dạng local, không kèm offset. */
  generatedAtLocal: string;
}

export interface KpiHourlyPoint {
  hour: number;
  label: string;
  count: number;
}

export interface DoctorKpiStats {
  assignedPatients: number;
  /** Snapshot hiện tại, không phụ thuộc period. */
  waitingNow: number;
  /** Snapshot hiện tại, không phụ thuộc period. */
  inDiagnosticsNow: number;
  averageConsultationMinutes: number | null;
  averageWaitMinutes: number | null;
  completedInPeriod: number;
  diagnosticOrderRatePercent: number;
  diagnosticVisitCount: number;
  assignedVisitCount: number;
  visitsByHour: KpiHourlyPoint[];
}

export interface DoctorKpiDashboardResponse {
  doctorId: number;
  doctorCode: string;
  doctorName: string;
  hospitalId: number;
  hospitalCode: string;
  hospitalName: string;
  range: KpiRange;
  stats: DoctorKpiStats;
}

export interface ReceptionIntakeCapacity {
  slotCapacity: number;
  bookedAppointments: number;
  intakeVisits: number;
  utilizationPercent: number;
}

export interface ReceptionArrivalBreakdown {
  early: number;
  onTimeOrGrace: number;
  late: number;
}

export interface ReceptionPaymentsCollected {
  count: number;
  totalAmount: number;
  cashAmount: number;
  vietQrAmount: number;
  otherAmount: number;
}

export interface ReceptionKpiStats {
  appointmentsAwaitingCheckIn: number;
  intakeCapacity: ReceptionIntakeCapacity;
  earlyBackfillCount: number;
  lateRecoveryCount: number;
  dueAppointments: number;
  noShowAppointments: number;
  noShowRatePercent: number;
  walkInVisits: number;
  scheduledVisits: number;
  arrivalBreakdown: ReceptionArrivalBreakdown;
  checkInsByHour: KpiHourlyPoint[];
  paymentsCollected: ReceptionPaymentsCollected;
}

export interface ReceptionKpiDashboardResponse {
  hospitalId: number;
  hospitalCode: string;
  hospitalName: string;
  range: KpiRange;
  stats: ReceptionKpiStats;
}

export interface AdminRoomUtilization {
  activeRooms: number;
  roomsUsed: number;
  utilizationPercent: number;
}

export interface AdminDoctorCapacity {
  activeDoctors: number;
  doctorsWithSlots: number;
  slotCapacity: number;
  bookedAppointments: number;
  slotUtilizationPercent: number;
  completedVisits: number;
  completedVisitsPerDoctor: number;
}

export interface AdminKpiStats {
  roomUtilization: AdminRoomUtilization;
  doctorCapacity: AdminDoctorCapacity;
  visitsByHour?: KpiHourlyPoint[] | null;
}

export interface AdminKpiDashboardResponse {
  hospitalId: number;
  hospitalCode: string;
  hospitalName: string;
  range: KpiRange;
  stats: AdminKpiStats;
}

/** Query gửi backend: bỏ trống = mặc định server (DAY / hôm nay). */
export interface KpiDashboardQuery {
  period?: KpiPeriod;
  date?: string;
  departmentId?: number | null;
}

/** Query dùng trong hook: period/date luôn do UI quyết định. */
export interface KpiQueryParams {
  period: KpiPeriod;
  date: string;
  departmentId?: number | null;
}
