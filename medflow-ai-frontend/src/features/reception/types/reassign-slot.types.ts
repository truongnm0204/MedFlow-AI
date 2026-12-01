/**
 * Contract FE tạm thời cho luồng lễ tân đổi bác sĩ/ca và huỷ lịch tại quầy.
 *
 * Backend chưa build (branch `feat/reception-reassign-cancel` chưa có endpoint). Shape dưới đây
 * bám theo plan `261202-0022-doi-bac-si-cho-lich-hen-truoc-check-in.md`:
 * - GET  /reception/appointments/{idOrCode}/alternative-slots
 * - POST /reception/appointments/{idOrCode}/reassign-slot  { targetSlotId, reason }
 * - POST /reception/appointments/{idOrCode}/cancel         { reason }
 *
 * Khi BE chốt DTO thật, chỉ chỉnh normalizer trong `api/reassign-slot.api.ts` — không đổi UI.
 */

/** Một khung giờ thay thế (cùng dịch vụ, cùng ngày, bác sĩ khác). */
export interface AlternativeSlot {
  slotId: number | string;
  doctorName: string;
  specialtyName: string | null;
  /** Giờ bắt đầu đã chuẩn hoá về HH:mm để hiển thị/sắp xếp. */
  startTime: string;
  startTimeLabel: string;
  endTime: string | null;
  /** "10:00 - 10:30" hoặc giờ lẻ nếu BE không trả khoảng. */
  timeRangeLabel: string;
  roomName: string | null;
  remainingCapacity: number;
  isSameDoctor: boolean;
}

/** Ngữ cảnh lịch hẹn đang thao tác (đổi ca hoặc huỷ). */
export interface AppointmentActionContext {
  /** ID số hoặc appointmentCode — dùng trực tiếp trên path. */
  idOrCode: string;
  appointmentCode: string | null;
  patientName: string | null;
  patientCode: string | null;
  doctorName: string | null;
  timeRange: string | null;
  /** ISO hoặc ngày đã format — chỉ để hiển thị, không gửi lên server. */
  appointmentDate: string | null;
  serviceId: number | string | null;
  serviceName: string | null;
}

export interface ReassignSlotResult {
  appointmentId?: number | string;
  appointmentCode?: string;
  message?: string;
  /** Slot vừa chọn (FE giữ lại để cập nhật UI ngay, không cần chờ refetch). */
  slot: AlternativeSlot;
}

export interface CancelAppointmentResult {
  message?: string;
}

export const REASSIGN_REASON_PRESETS = ['Bác sĩ nghỉ', 'Bác sĩ bận'] as const;

export const CANCEL_REASON_PRESETS = [
  'Bệnh nhân không đồng ý đổi lịch / ca khác',
  'Bệnh nhân không thể đến khám',
] as const;

export const CUSTOM_REASON_PRESET = 'Khác';

export interface AppointmentReasonValue {
  preset: string;
  customText: string;
}
