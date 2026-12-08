import type {
  ReceptionAppointmentDetail,
  ScheduledCheckInAppointment,
} from '../types/checkin.types';

const GENDERS: Record<string, ScheduledCheckInAppointment['gender']> = {
  MALE: 'MALE',
  FEMALE: 'FEMALE',
  OTHER: 'OTHER',
};

/** ISO → nhãn ngày tiếng Việt; rỗng/hỏng trả chuỗi rỗng. */
export function formatAppointmentDateLabel(iso?: string | null): string {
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
 * `fallback` dùng cho luồng quét QR (target thiếu PII) hoặc danh sách tìm kiếm.
 */
export function buildScheduledCheckInFromDetail(
  detail: ReceptionAppointmentDetail,
  fallback: Partial<ScheduledCheckInAppointment> = {},
): ScheduledCheckInAppointment {
  return {
    id: String(detail.appointmentId),
    appointmentId: detail.appointmentId,
    appointmentCode:
      detail.appointmentCode || fallback.appointmentCode || `#${detail.appointmentId}`,
    patientCode: detail.patientCode || fallback.patientCode || '',
    patientName: detail.patientName || fallback.patientName || '',
    gender: GENDERS[detail.gender] ?? fallback.gender ?? 'OTHER',
    birthYear: detail.birthYear ?? fallback.birthYear ?? 0,
    identityCard: detail.identityCard?.trim() || fallback.identityCard || '',
    phoneNumber: detail.phoneNumber?.trim() || fallback.phoneNumber || '',
    doctorName: detail.doctorName || fallback.doctorName || '',
    department: detail.department || fallback.department || '',
    roomName: detail.roomName || fallback.roomName || '',
    time: detail.timeRange || fallback.time || '',
    date: formatAppointmentDateLabel(detail.scheduledAt) || fallback.date || '',
    status: detail.status === 'CHECKED_IN' ? 'CHECKED_IN' : 'BOOKED',
    rescheduleRequired: detail.rescheduleRequired === true,
    reason: detail.reason?.trim() || fallback.reason?.trim() || null,
    appointmentDate: detail.appointmentDate ?? fallback.appointmentDate ?? null,
    dateOfBirth: detail.dateOfBirth ?? fallback.dateOfBirth ?? null,
    scheduledAt: detail.scheduledAt ?? fallback.scheduledAt ?? null,
    timeRange: detail.timeRange?.trim() || fallback.timeRange || null,
    // Giữ nguyên undefined khi DTO cũ không trả trường; resolver coi undefined/null
    // đều là "không có slot" nên không cảnh báo muộn.
    lateAfter: detail.lateAfter === undefined ? fallback.lateAfter : detail.lateAfter,
    slotEndsAt: detail.slotEndsAt === undefined ? fallback.slotEndsAt : detail.slotEndsAt,
    checkInOpensAt:
      detail.checkInOpensAt === undefined ? fallback.checkInOpensAt : detail.checkInOpensAt,
    checkInClosesAt:
      detail.checkInClosesAt === undefined ? fallback.checkInClosesAt : detail.checkInClosesAt,
    checkInWindowClosed:
      detail.checkInWindowClosed === undefined
        ? fallback.checkInWindowClosed
        : detail.checkInWindowClosed,
  };
}
