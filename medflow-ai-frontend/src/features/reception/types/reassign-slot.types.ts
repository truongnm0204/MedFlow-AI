/**
 * Contract FE cho luồng lễ tân đổi bác sĩ/ca và huỷ lịch tại quầy.
 *
 * Shape bám contract PROVISIONAL từ Back-end Dev (branch `feat/reception-reassign-cancel`):
 * - GET  /reception/appointments/{idOrCode}/alternative-slots
 *   { slots: [{ slotId, doctorId, doctorName, roomCode, roomName, startsAt, timeRange, shift,
 *              remainingSlots }] }
 * - POST /reception/appointments/{idOrCode}/reassign-slot  { targetSlotId, reason }
 * - POST /reception/appointments/{idOrCode}/cancel         { reason }
 *
 * Khi BE chốt DTO/errorCode cuối cùng, chỉ chỉnh normalizer trong `api/reassign-slot.api.ts`.
 */

/** Một khung giờ thay thế (cùng dịch vụ, cùng ngày, bác sĩ khác bác sĩ hiện tại). */
export interface AlternativeSlot {
  slotId: number | string;
  doctorId: number | string | null;
  doctorName: string;
  roomCode: string | null;
  roomName: string | null;
  /** ISO như BE trả (`startsAt`) — giữ raw để đối chiếu/debug. */
  startsAt: string | null;
  /** Giờ bắt đầu đã chuẩn hoá về HH:mm để sắp xếp. */
  startTimeLabel: string;
  /** "10:00 - 10:30" (field `timeRange` của BE, fallback từ `startsAt`). */
  timeRange: string;
  /** Ca trực BE trả kèm, ví dụ "MORNING"/"AFTERNOON". */
  shift: string | null;
  /** BE dùng `remainingSlots`; vẫn chấp nhận `remainingCapacity` cũ để defensive. */
  remainingSlots: number;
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
  newSlotId?: number | string;
  doctorName?: string;
  timeRange?: string;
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
