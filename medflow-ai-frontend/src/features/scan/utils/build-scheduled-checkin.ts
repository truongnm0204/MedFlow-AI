import type {
  ReceptionAppointmentDetail,
  ScheduledCheckInAppointment,
} from '@/features/reception/types/checkin.types';
import {
  buildScheduledCheckInFromDetail,
  formatAppointmentDateLabel,
} from '@/features/reception/utils/appointment-detail';

import type { ScanResolveTarget } from '../types/scan.types';

/**
 * Build `ScheduledCheckInAppointment` từ chi tiết lịch hẹn cho lễ tân
 * (`GET /reception/appointments/{idOrCode}`).
 * Target quét AP thiếu PII nên field rỗng fallback chuỗi rỗng (hoặc target khi có).
 */
export function buildScheduledCheckInAppointment(
  detail: ReceptionAppointmentDetail,
  target: ScanResolveTarget,
): ScheduledCheckInAppointment {
  return buildScheduledCheckInFromDetail(detail, {
    appointmentCode: target.appointmentCode ?? undefined,
    patientCode: target.patientCode ?? undefined,
    patientName: target.patientName ?? undefined,
    roomName: target.roomName ?? undefined,
    time: target.scheduledTimeRange ?? undefined,
    date: formatAppointmentDateLabel(target.scheduledAt),
    scheduledAt: target.scheduledAt,
    timeRange: target.scheduledTimeRange,
    checkInOpensAt: target.checkInOpensAt,
  });
}
