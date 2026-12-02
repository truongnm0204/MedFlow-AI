import type { AppointmentJourneyDto } from '../types/appointment-journey.types';
import { normalizeAppointmentJourney } from '../utils/appointment-journey-normalize';
import { fetchAppointmentDetailByIdApi } from './appointment-detail.api';

/**
 * Đọc journey từ endpoint chi tiết lịch hẹn.
 *
 * Contract CHỐT: `GET /appointments/{id}` trả field `journey` (null khi chưa có visit). Hàm trả
 * `null` khi response chưa có để UI giữ nguyên trạng thái cũ; khi BE bổ sung endpoint journey
 * riêng, chỉ cần thay phần gọi API tại đây.
 */
export async function fetchAppointmentJourneyApi(
  appointmentId: string,
): Promise<AppointmentJourneyDto | null> {
  const appointment = await fetchAppointmentDetailByIdApi(appointmentId);
  return appointment.journey ? normalizeAppointmentJourney(appointment.journey) : null;
}
