import type { AppointmentJourneyStep } from '../types/appointment-journey.types';

/**
 * Nhãn tiếng Việt cho bước journey của lượt khám.
 * Dùng chung cho thẻ lịch hẹn và khối lộ trình để nhãn đầu thẻ khớp khối lộ trình.
 */
export const APPOINTMENT_JOURNEY_STEP_LABELS: Record<AppointmentJourneyStep, string> = {
  EXAM_PAYMENT_PENDING: 'Chờ thanh toán phí khám',
  WAITING_CONSULTATION: 'Chờ khám',
  IN_CONSULTATION: 'Đang khám',
  CLS_PAYMENT_PENDING: 'Chờ thanh toán CLS',
  CLS_IN_PROGRESS: 'Đang làm cận lâm sàng',
  AWAITING_RESULTS: 'Chờ kết quả',
  RETURN_CONSULTATION: 'Quay lại phòng khám',
  PRESCRIPTION_PAYMENT_PENDING: 'Chờ thanh toán đơn thuốc',
  PHARMACY: 'Nhận thuốc tại nhà thuốc',
  COMPLETED: 'Hoàn tất lượt khám',
  CANCELLED: 'Đã hủy',
  NO_SHOW: 'Không đến khám',
  NEED_REQUEUE_EXAM: 'Cần xếp lại lượt khám',
  NEED_REQUEUE_CLS: 'Cần xếp lại lượt cận lâm sàng',
  NEED_DOCTOR_REVIEW: 'Cần bác sĩ xem lại',
};

export function appointmentJourneyStepLabel(step?: string | null): string | null {
  const normalized = step?.trim().toUpperCase();
  if (!normalized) return null;
  // Mã lạ không hiện raw code ra cổng bệnh nhân.
  return APPOINTMENT_JOURNEY_STEP_LABELS[normalized as AppointmentJourneyStep] ?? 'Đang cập nhật';
}
