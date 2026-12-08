import type { VisitPurpose } from '../constants/visit-purpose';
import type { PriorityCode } from '@/shared/lib/priority';

export type CheckInPriority = PriorityCode;

export interface ScheduledCheckInAppointment {
  id: string;
  appointmentCode: string;
  /** ID số của lịch hẹn khi backend chỉ trả ID (dùng cho POST check-in). */
  appointmentId?: number;
  patientCode: string;
  patientName: string;
  gender: 'MALE' | 'FEMALE' | 'OTHER';
  birthYear: number;
  /** Chuỗi CCCD đã che do BE trả — hiển thị nguyên văn, FE không parse/tách số. */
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
  /** Lý do khám đặt trước (ReceptionAppointmentDetailDto.Reason) — prefill, cho sửa. */
  reason?: string | null;
  /** Ngày hẹn ISO `yyyy-MM-dd` (ReceptionAppointmentDetailDto.AppointmentDate). */
  appointmentDate?: string | null;
  /** Ngày sinh ISO `yyyy-MM-dd` (ReceptionAppointmentDetailDto.DateOfBirth) — hiển thị dd/MM/yyyy. */
  dateOfBirth?: string | null;
  /** Giờ hẹn ISO đầy đủ (ReceptionAppointmentDetailDto.ScheduledAt). */
  scheduledAt?: string | null;
  /** Khung giờ `HH:mm - HH:mm` (ReceptionAppointmentDetailDto.TimeRange). */
  timeRange?: string | null;
  /** Hết ân hạn đến muộn do BE tính (ReceptionAppointmentDetailDto.LateAfter), ISO 8601; null khi không có slot. */
  lateAfter?: string | null;
  /** Hạn chót slot do BE trả (ReceptionAppointmentDetailDto.SlotEndsAt), ISO 8601; null khi không có slot. */
  slotEndsAt?: string | null;
  /** Mốc mở check-in do BE trả (CheckInOpensAt), ISO 8601; thiếu → không khoá. */
  checkInOpensAt?: string | null;
  /** Mốc đóng check-in do BE trả (CheckInClosesAt), ISO 8601; thiếu → không hiển thị/khóa theo mốc đóng. */
  checkInClosesAt?: string | null;
  /** BE báo cửa sổ check-in đã đóng (nowLocal >= EndsAt); thiếu → coi như chưa đóng. */
  checkInWindowClosed?: boolean | null;
}

/**
 * Chi tiết lịch hẹn tối thiểu cho lễ tân check-in — `GET /reception/appointments/{idOrCode}`.
 * `identityCard` backend đã che (hoặc null khi chưa xác thực), không phải số CCCD đầy đủ.
 * FE hiển thị nguyên chuỗi BE trả, không parse/tách số.
 */
export interface ReceptionAppointmentDetail {
  appointmentId: number;
  appointmentCode: string;
  patientCode: string;
  patientName: string;
  gender: 'MALE' | 'FEMALE' | 'OTHER';
  birthYear: number | null;
  identityCard: string | null;
  phoneNumber: string;
  doctorName: string;
  department: string;
  roomName: string;
  scheduledAt: string | null;
  timeRange: string;
  status: string;
  /** BE thêm ở nhánh fix/checkin-block-closed-slot — true thì phải đổi ca/huỷ trước check-in. */
  rescheduleRequired?: boolean;
  /** Lý do khám đặt trước — prefill ô lý do, lễ tân vẫn sửa được. */
  reason?: string | null;
  /** Ngày hẹn `yyyy-MM-dd`. */
  appointmentDate?: string | null;
  /** Ngày sinh `yyyy-MM-dd` để đối chiếu giấy tờ. */
  dateOfBirth?: string | null;
  /** Hết ân hạn đến muộn do BE tính theo queue policy, ISO 8601; null khi không có slot. */
  lateAfter?: string | null;
  /** `slot.ends_at` — hạn chót slot, ISO 8601; null khi không có slot. */
  slotEndsAt?: string | null;
  /** Mốc mở check-in (BE thêm ở scanresolve-late-slots), ISO 8601; null/thiếu → không khoá. */
  checkInOpensAt?: string | null;
  /** Mốc đóng check-in (BE thêm ở check-in window closed), ISO 8601; null/thiếu → không hiển thị. */
  checkInClosesAt?: string | null;
  /** BE báo cửa sổ check-in đã đóng; null/thiếu → coi như chưa đóng. */
  checkInWindowClosed?: boolean | null;
}

export interface CheckInFormData {
  reasonForVisit: string;
  isIdentityVerified: boolean;
  priority: CheckInPriority;
  priorityVerificationConfirmed?: boolean;
  visitPurpose?: VisitPurpose;
  /** Bắt buộc tick khi đang trong khung đến muộn (quá lateAfter, trước slotEndsAt). */
  lateArrivalConfirmed?: boolean;
}

/** Phí khám BE trả kèm check-in khi chưa thanh toán (contract fix/exam-fee-gate). */
export interface CheckInExaminationFee {
  chargeId: number | string | null;
  amount: number | null;
  currency: string | null;
  /** Số CÒN THIẾU phải thu; ưu tiên hiển thị trước `amount`. */
  outstandingAmount?: number | null;
}

export interface CheckInSuccessResult {
  visitId: string;
  visitCode?: string;
  /** null/thiếu khi chưa thanh toán phí khám — chưa cấp số thứ tự. */
  ticketNo?: string | null;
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
  /** ADDITIVE: CHECKED_IN khi chưa trả phí khám, WAITING khi đã trả/waived. */
  visitStatus?: string | null;
  /** ADDITIVE: false = chưa trả phí khám; null/thiếu = BE chưa xác nhận. */
  isExaminationFeePaid?: boolean | null;
  /** ADDITIVE: khoản phí khám cần thu khi `isExaminationFeePaid === false`. */
  examinationFee?: CheckInExaminationFee | null;
}
