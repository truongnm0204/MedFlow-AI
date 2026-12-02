import type { ServicePriceSource } from '@/shared/types/service-price.types';

/**
 * Contract FE cho luồng lễ tân đổi bác sĩ/ca và huỷ lịch tại quầy.
 *
 * Shape khớp contract FINAL từ Back-end Dev (branch `feat/reception-reassign-cancel`):
 * - GET  /reception/appointments/{idOrCode}/alternative-slots
 *   { slots: [{ slotId, doctorId, doctorName, roomCode, roomName, startsAt, timeRange, shift,
 *              remainingSlots }] }
 * - POST /reception/appointments/{idOrCode}/reassign-slot  { targetSlotId, reason }
 * - POST /reception/appointments/{idOrCode}/cancel         { reason }
 *
 * Chỉ chỉnh normalizer trong `api/reassign-slot.api.ts` nếu BE đổi shape.
 */

export type SlotShift = 'MORNING' | 'AFTERNOON';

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
  /** BE trả enum MORNING/AFTERNOON; giá trị lạ bị chuẩn hoá null. */
  shift: SlotShift | null;
  /** BE dùng `remainingSlots` (nullable); vẫn chấp nhận `remainingCapacity` cũ. */
  remainingSlots: number | null;
  /** PROVISIONAL: giá khám của bác sĩ ở slot này khi BE trả kèm; thiếu thì không hiển thị chênh lệch. */
  price?: number | null;
  priceSource?: ServicePriceSource | null;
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
  /** PROVISIONAL: giá khám hiện tại của lịch hẹn; thiếu thì không hiển thị chênh lệch. */
  currentPrice?: number | null;
  currentPriceSource?: ServicePriceSource | null;
}

/**
 * Response 200 reassign-slot (FINAL):
 * `{ appointmentId, appointmentCode, newAppointmentId, newAppointmentCode, newSlotId,
 *    doctorId, doctorName, roomCode, roomName, startsAt, timeRange, status:'BOOKED' }`.
 * `appointmentId/appointmentCode` là lịch CŨ; booking mới là
 * `newAppointmentId/newAppointmentCode`. Slot mới là `newSlotId`.
 */
export interface ReassignSlotResult {
  appointmentId?: number | string;
  appointmentCode?: string;
  newAppointmentId?: number | string;
  newAppointmentCode?: string;
  /** Slot mới (FINAL). */
  newSlotId?: number | string;
  /** Fallback nếu BE cũ trả nhầm key request. */
  targetSlotId?: number | string;
  doctorId?: number | string;
  doctorName?: string;
  roomCode?: string;
  roomName?: string;
  startsAt?: string;
  timeRange?: string;
  status?: string;
  message?: string;
  /** PROVISIONAL: giá khám sau khi đổi bác sĩ nếu BE trả kèm. */
  price?: number | null;
  priceSource?: ServicePriceSource | null;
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

/** BE yêu cầu lý do huỷ 1–500 ký tự. */
export const CANCEL_REASON_MAX_LENGTH = 500;

export interface AppointmentReasonValue {
  preset: string;
  customText: string;
}
