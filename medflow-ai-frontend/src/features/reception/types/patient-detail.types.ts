// Types cho man xem chi tiet benh nhan (M2 — mock data, chua co backend API).

import type {
  PatientIdentityStatus,
  PatientUnverifiedReason,
} from '@/features/ekyc/types/ekyc.types';

export type PatientGender = 'MALE' | 'FEMALE' | 'OTHER';

export type TodayAppointmentStatus = 'BOOKED' | 'ARRIVED' | 'IN_PROGRESS' | 'DONE';

export interface PastVisitSummary {
  id: string;
  date: string; // "12/03/2026"
  department: string;
  doctorName: string;
  diagnosis: string;
}

export interface PatientTodayAppointment {
  appointmentId?: number;
  appointmentCode?: string;
  time?: string;
  timeRange: string; // "09:00 - 09:30"
  doctorName: string;
  department?: string | null;
  room: string;
  status: TodayAppointmentStatus;
  /** Trạng thái thô của lịch hẹn (BOOKED/CHECKED_IN/IN_PROGRESS/COMPLETED...). */
  appointmentStatus?: string | null;
  visitId?: number | null;
  visitCode?: string | null;
  visitStatus?: string | null;
  /** Ngày hẹn (ISO) — backend detail chỉ trả lịch trong hôm nay nên có thể thiếu. */
  date?: string | null;
  /** Có khi backend trả dịch vụ; luồng đổi ca dùng backend tự lọc cùng dịch vụ. */
  serviceId?: number | null;
  serviceName?: string | null;
}

export interface EmergencyContact {
  name: string;
  relationship: string;
  phone: string;
}

export interface PatientDetail {
  id: string;
  patientCode: string;
  fullName: string;
  gender: PatientGender;
  age: number;
  dateOfBirth: string;
  dateOfBirthIso?: string | null;
  cccd: string;
  phone: string;
  bhytNumber: string | null;
  address: string;
  emergencyContact: EmergencyContact | null;
  todayAppointment: PatientTodayAppointment | null;
  pastVisits: PastVisitSummary[];
  /** Trạng thái xác minh danh tính — VERIFIED chỉ khi engine eKYC kết luận. */
  identityStatus?: PatientIdentityStatus;
  /** Chỉ có khi hồ sơ được tạo theo diện ngoại lệ (không qua eKYC). */
  unverifiedReason?: PatientUnverifiedReason | null;
  /** Ghi chú nghiệp vụ kèm lý do ngoại lệ. */
  identityNote?: string | null;
}
