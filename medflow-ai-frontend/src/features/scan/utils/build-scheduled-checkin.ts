import { getNow } from '@/shared/lib/server-clock';

import type { AppointmentListItem } from '@/features/appointment/types/appointment-list.types';

import type { ScheduledCheckInAppointment } from '@/features/reception/types/checkin.types';

import type { ScanResolveTarget } from '../types/scan.types';

const GENDER_BY_LABEL: Record<string, ScheduledCheckInAppointment['gender']> = {
  nam: 'MALE',
  nữ: 'FEMALE',
  khác: 'OTHER',
};

function parseBirthYear(detail: AppointmentListItem): number | null {
  const explicitYear = detail.patientBirthYearLabel?.match(/\b(19|20)\d{2}\b/);
  if (explicitYear) return Number(explicitYear[0]);

  const dateYear = detail.patientBirthDateLabel?.match(/\b(19|20)\d{2}\b/);
  if (dateYear) return Number(dateYear[0]);

  const age = detail.patientBirthDateLabel?.match(/(\d{1,3})\s*tuổi/i);
  if (age) return getNow().getFullYear() - Number(age[1]);

  return null;
}

/** Giới tính chỉ có trong nhãn `... • Nam`; DTO chi tiết lịch hẹn không có field gender riêng. */
function parseGender(detail: AppointmentListItem): ScheduledCheckInAppointment['gender'] {
  const label = detail.patientBirthDateLabel?.split('•').pop()?.trim().toLowerCase();
  return (label && GENDER_BY_LABEL[label]) || 'OTHER';
}

/**
 * Build `ScheduledCheckInAppointment` từ lịch hẹn chi tiết (`GET /appointments/{idOrCode}`).
 * Target quét AP thiếu giấy tờ/SĐT nên fallback chuỗi rỗng — lễ tân đối chiếu trực tiếp.
 */
export function buildScheduledCheckInAppointment(
  detail: AppointmentListItem,
  target: ScanResolveTarget,
): ScheduledCheckInAppointment {
  const numericId = Number.parseInt(detail.id, 10);
  const appointmentId =
    target.appointmentId ?? (Number.isFinite(numericId) ? numericId : undefined);

  return {
    id: String(appointmentId ?? detail.id),
    appointmentId,
    appointmentCode:
      detail.appointmentCode || target.appointmentCode || `#${appointmentId ?? detail.id}`,
    patientCode: detail.patientCode || target.patientCode || '',
    patientName: detail.patientName || target.patientName || '',
    gender: parseGender(detail),
    birthYear: parseBirthYear(detail) ?? 0,
    identityCard: detail.patientNationalId?.trim() ?? '',
    phoneNumber: detail.patientPhone?.trim() ?? '',
    doctorName: detail.doctorName,
    department: detail.departmentName,
    roomName: detail.roomName || target.roomName || '',
    time: detail.scheduledTimeRange || target.scheduledTimeRange || '',
    date: detail.scheduledDateFullLabel || detail.scheduledDate,
    status: detail.status === 'CHECKED_IN' ? 'CHECKED_IN' : 'BOOKED',
  };
}
