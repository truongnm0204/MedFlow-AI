import type { ScheduledCheckInAppointment } from '../types/checkin.types';
import type { PatientSearchResultItem } from '../types/patient-search.types';
import type { WorkbenchAppointment } from '../types/workbench.types';

export function toScheduledCheckIn(
  row: WorkbenchAppointment,
  todayLabel: string,
): ScheduledCheckInAppointment {
  const appointment = row.appointment;
  return {
    id: String(appointment.appointmentId),
    appointmentId: appointment.appointmentId,
    appointmentCode: appointment.appointmentCode ?? `#${appointment.appointmentId}`,
    patientCode: appointment.patientCode,
    patientName: appointment.patientName,
    gender: 'OTHER',
    birthYear: 0,
    identityCard: '',
    dateOfBirth: null,
    phoneNumber: appointment.phone ?? '',
    doctorName: appointment.doctorName ?? '',
    department: appointment.departmentName ?? '',
    roomName: appointment.roomName ?? '',
    time: row.timeLabel,
    date: row.dateLabel || todayLabel,
    status: appointment.status === 'CHECKED_IN' ? 'CHECKED_IN' : 'BOOKED',
    appointmentDate: row.appointmentDate,
    scheduledAt: row.scheduledAt,
    timeRange: row.timing ? row.timeLabel : null,
    lateAfter: row.lateAfter,
    slotEndsAt: row.slotEndsAt,
    checkInOpensAt: row.checkInOpensAt,
    checkInClosesAt: row.checkInClosesAt,
    checkInWindowClosed: row.checkInWindowClosed,
  };
}

export function toSearchCheckIn(
  patient: PatientSearchResultItem,
  todayLabel: string,
): ScheduledCheckInAppointment | null {
  const appointment = patient.todayAppointment;
  if (!appointment) return null;
  const birthYear = Number.parseInt(patient.dateOfBirth.slice(0, 4), 10);
  return {
    id: patient.id,
    appointmentId: Number(appointment.id),
    appointmentCode: `#${appointment.id}`,
    patientCode: patient.patientCode,
    patientName: patient.fullName,
    gender: patient.gender,
    birthYear: Number.isFinite(birthYear) ? birthYear : 0,
    identityCard: patient.identityCard,
    dateOfBirth: patient.dateOfBirth || null,
    phoneNumber: patient.phoneNumber,
    doctorName: appointment.doctorName,
    department: appointment.department,
    roomName: appointment.roomName,
    time: appointment.time,
    date: todayLabel,
    status: appointment.status === 'CHECKED_IN' ? 'CHECKED_IN' : 'BOOKED',
    appointmentDate: appointment.appointmentDate ?? null,
    scheduledAt: appointment.scheduledAt ?? null,
    timeRange: appointment.timeRange ?? appointment.time,
    lateAfter: appointment.lateAfter,
    slotEndsAt: appointment.slotEndsAt,
    checkInOpensAt: appointment.checkInOpensAt,
    checkInClosesAt: appointment.checkInClosesAt,
    checkInWindowClosed: appointment.checkInWindowClosed,
  };
}
