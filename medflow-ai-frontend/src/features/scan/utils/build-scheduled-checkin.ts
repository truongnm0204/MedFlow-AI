import type {
  ReceptionAppointmentDetail,
  ScheduledCheckInAppointment,
} from '@/features/reception/types/checkin.types';

import type { ScanResolveTarget } from '../types/scan.types';

const GENDERS: Record<string, ScheduledCheckInAppointment['gender']> = {
  MALE: 'MALE',
  FEMALE: 'FEMALE',
  OTHER: 'OTHER',
};

/** ISO → nhãn ngày tiếng Việt; rỗng/hỏng trả chuỗi rỗng. */
function formatScheduledDate(iso?: string | null): string {
  if (!iso) return '';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed.toLocaleDateString('vi-VN', {
    weekday: 'long',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

/**
 * Build `ScheduledCheckInAppointment` từ chi tiết lịch hẹn cho lễ tân
 * (`GET /reception/appointments/{idOrCode}`).
 * `identityCard` đã được backend che — hiển thị nguyên, lễ tân đối chiếu giấy tờ thật.
 * Target quét AP thiếu PII nên field rỗng fallback chuỗi rỗng (hoặc target khi có).
 */
export function buildScheduledCheckInAppointment(
  detail: ReceptionAppointmentDetail,
  target: ScanResolveTarget,
): ScheduledCheckInAppointment {
  return {
    id: String(detail.appointmentId),
    appointmentId: detail.appointmentId,
    appointmentCode: detail.appointmentCode || target.appointmentCode || `#${detail.appointmentId}`,
    patientCode: detail.patientCode || target.patientCode || '',
    patientName: detail.patientName || target.patientName || '',
    gender: GENDERS[detail.gender] ?? 'OTHER',
    birthYear: detail.birthYear ?? 0,
    identityCard: detail.identityCard?.trim() ?? '',
    phoneNumber: detail.phoneNumber?.trim() ?? '',
    doctorName: detail.doctorName,
    department: detail.department,
    roomName: detail.roomName || target.roomName || '',
    time: detail.timeRange || target.scheduledTimeRange || '',
    date: formatScheduledDate(detail.scheduledAt) || formatScheduledDate(target.scheduledAt),
    status: detail.status === 'CHECKED_IN' ? 'CHECKED_IN' : 'BOOKED',
    rescheduleRequired: detail.rescheduleRequired === true,
  };
}
