/**
 * Cấu hình công suất bác sĩ theo contract BE (`/api/v1/admin/...`).
 * `null` ở giới hạn = không giới hạn.
 */
export interface DoctorCapacityConfig {
  doctorId: string;
  doctorCode: string | null;
  doctorName: string | null;
  dailyPatientLimit: number | null;
  shiftPatientLimit: number | null;
  todayDailyUsed: number | null;
  todayShiftUsed: number | null;
  todayShiftCode: string | null;
  version: number | null;
  effectiveFrom: string | null;
}

/** Một dòng trong danh sách cấu hình (`GET /admin/doctor-capacities`). */
export type DoctorCapacityListItem = DoctorCapacityConfig;
