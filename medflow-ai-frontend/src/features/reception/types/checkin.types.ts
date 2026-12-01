import type { VisitPurpose } from '../constants/visit-purpose';

export type CheckInPriority = 'NORMAL' | 'ELDERLY' | 'PREGNANT';

export interface ScheduledCheckInAppointment {
  id: string;
  appointmentCode: string;
  /** ID số của lịch hẹn khi backend chỉ trả ID (dùng cho POST check-in). */
  appointmentId?: number;
  patientCode: string;
  patientName: string;
  gender: 'MALE' | 'FEMALE' | 'OTHER';
  birthYear: number;
  identityCard: string;
  phoneNumber: string;
  healthInsuranceNumber?: string;
  doctorName: string;
  department: string;
  roomName: string;
  time: string;
  date: string;
  status: 'BOOKED' | 'CHECKED_IN';
  /** BE báo lịch hẹn cần dời/đổi ca (bác sĩ nghỉ, ca đóng…). */
  rescheduleRequired?: boolean;
}

/**
 * Chi tiết lịch hẹn tối thiểu cho lễ tân check-in — `GET /reception/appointments/{idOrCode}`.
 * `identityCard` backend đã che, không phải số CCCD đầy đủ.
 */
export interface ReceptionAppointmentDetail {
  appointmentId: number;
  appointmentCode: string;
  patientCode: string;
  patientName: string;
  gender: 'MALE' | 'FEMALE' | 'OTHER';
  birthYear: number | null;
  identityCard: string;
  phoneNumber: string;
  doctorName: string;
  department: string;
  roomName: string;
  scheduledAt: string | null;
  timeRange: string;
  status: string;
  /** BE thêm ở nhánh fix/checkin-block-closed-slot — true thì phải đổi ca/huỷ trước check-in. */
  rescheduleRequired?: boolean;
}

export interface CheckInFormData {
  reasonForVisit: string;
  bloodPressure?: string;
  heartRate?: number;
  temperature?: number;
  isIdentityVerified: boolean;
  isInsuranceVerified: boolean;
  priority: CheckInPriority;
  priorityVerificationConfirmed?: boolean;
  visitPurpose?: VisitPurpose;
}

export interface CheckInSuccessResult {
  visitId: string;
  visitCode?: string;
  ticketNo: string;
  patientName: string;
  patientCode?: string;
  roomName: string;
  departmentName?: string;
  doctorName: string;
  checkedInAt: string;
  priority?: CheckInPriority;
  queueNumber?: number;
  waitingCountBefore?: number;
  estimatedWaitMinutes?: number;
  nextStepInstructions?: string[];
  visitPurpose?: string;
  followUpOfVisitId?: number | null;
}
