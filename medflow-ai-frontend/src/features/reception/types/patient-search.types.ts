export type Gender = 'MALE' | 'FEMALE' | 'OTHER';

export type TodayAppointmentStatus = 'BOOKED' | 'CHECKED_IN' | 'CANCELLED' | 'IN_CONSULTATION';

export interface TodayAppointmentSummary {
  id: string;
  time: string;
  /** Ngày hẹn (contract A4 dự kiến; API hiện tại chưa trả). */
  appointmentDate?: string | null;
  /** Ngày giờ hẹn ISO nếu BE trả (contract A4 dự kiến). */
  scheduledAt?: string | null;
  /** Cờ đến muộn từ BE (contract A4 dự kiến). */
  isLate?: boolean;
  /** Số phút đến muộn từ BE (contract A4 dự kiến). */
  lateMinutes?: number | null;
  /** Hết ân hạn đến muộn do BE tính (ISO 8601); vắng hẳn → FE fallback theo scheduledAt/timeRange. */
  lateAfter?: string | null;
  /** Hạn chót slot do BE trả (ISO 8601); vắng hẳn → FE fallback theo timeRange. */
  slotEndsAt?: string | null;
  /** Mốc mở check-in do BE trả (ISO 8601); thiếu → không khoá. */
  checkInOpensAt?: string | null;
  /** Khung giờ hẹn `HH:mm - HH:mm` nếu BE trả (fallback dựng cửa sổ muộn). */
  timeRange?: string | null;
  doctorName: string;
  department: string;
  roomName: string;
  status: TodayAppointmentStatus;
}

export interface PatientSearchResultItem {
  id: string;
  patientCode: string;
  fullName: string;
  gender: Gender;
  dateOfBirth: string;
  identityCard: string;
  phoneNumber: string;
  healthInsuranceNumber?: string;
  address: string;
  todayAppointment?: TodayAppointmentSummary;
  totalPastVisits: number;
}

export type SearchFilterTab = 'ALL' | 'HAS_APPOINTMENT' | 'CHECKED_IN' | 'NO_APPOINTMENT';

export interface PatientSearchFilters {
  query: string;
  tab: SearchFilterTab;
}
