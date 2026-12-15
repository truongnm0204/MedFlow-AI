import { resolveArrivalTiming } from '@/shared/lib/appointment-timing';

import type { ExaminationQueueResponseDto } from '../types/examination-queue.types';
import type { PatientSearchResultItem } from '../types/patient-search.types';
import type { ReceptionUpcomingAppointment } from '../types/reception.types';
import type { WorkbenchAppointment, WorkbenchEntry } from '../types/workbench.types';
import {
  formatScheduledClock,
  isAppointmentLate,
  resolveAppointmentDateLabel,
  resolveAppointmentLateMinutes,
} from './queue-datetime';

export function flattenQueueEntries(
  data: ExaminationQueueResponseDto | undefined,
): WorkbenchEntry[] {
  const routed = (data?.servicePoints ?? []).flatMap((servicePoint) =>
    (servicePoint.entries ?? []).map((entry) => ({ entry, servicePoint })),
  );
  const unrouted = (data?.unroutedEntries ?? []).map((entry) => ({
    entry,
    servicePoint: null,
  }));
  return [...routed, ...unrouted];
}

export function buildWorkbenchAppointments(
  appointments: ReceptionUpcomingAppointment[],
  patientRows: PatientSearchResultItem[],
  nowMs: number,
  todayLabel: string,
): WorkbenchAppointment[] {
  return appointments.map((appointment) => {
    const todayAppointment = patientRows.find(
      (row) => row.todayAppointment?.id === String(appointment.appointmentId),
    )?.todayAppointment;
    const scheduledAt = appointment.scheduledAt;
    const timing = todayAppointment
      ? resolveArrivalTiming(
          {
            lateAfter: todayAppointment.lateAfter,
            slotEndsAt: todayAppointment.slotEndsAt,
            checkInOpensAt: todayAppointment.checkInOpensAt,
            scheduledAt: todayAppointment.scheduledAt ?? scheduledAt,
            appointmentDate: todayAppointment.appointmentDate,
            timeRange: todayAppointment.timeRange,
          },
          nowMs,
        )
      : null;
    return {
      appointment,
      scheduledAt,
      appointmentDate: todayAppointment?.appointmentDate ?? scheduledAt?.slice(0, 10) ?? null,
      timeLabel: formatScheduledClock(scheduledAt) || todayAppointment?.time || '—',
      dateLabel: resolveAppointmentDateLabel(
        {
          appointmentDate: todayAppointment?.appointmentDate,
          scheduledAt,
        },
        todayLabel,
      ),
      lateAfter: todayAppointment?.lateAfter ?? null,
      slotEndsAt: todayAppointment?.slotEndsAt ?? null,
      checkInOpensAt: todayAppointment?.checkInOpensAt ?? null,
      checkInClosesAt: todayAppointment?.checkInClosesAt ?? null,
      checkInWindowClosed: todayAppointment?.checkInWindowClosed ?? null,
      timing,
      isLate: isAppointmentLate({
        isLate: todayAppointment?.isLate,
        lateMinutes: todayAppointment?.lateMinutes,
      }),
      lateMinutes: resolveAppointmentLateMinutes({
        lateMinutes: todayAppointment?.lateMinutes,
        isLate: todayAppointment?.isLate,
      }),
      ticketNo: null,
    };
  });
}

function isTodayAppointment(row: WorkbenchAppointment, todayIso: string): boolean {
  const date = row.appointmentDate ?? row.scheduledAt?.slice(0, 10) ?? null;
  return date === null || date === todayIso;
}

export function buildCheckInRows(
  appointments: WorkbenchAppointment[],
  queueEntries: WorkbenchEntry[],
  todayIso: string,
): WorkbenchAppointment[] {
  return appointments
    .filter(
      (row) =>
        (row.appointment.status === 'BOOKED' || row.appointment.status === 'CHECKED_IN') &&
        isTodayAppointment(row, todayIso),
    )
    .map((row) => ({
      ...row,
      ticketNo:
        queueEntries.find((item) => item.entry.patientCode === row.appointment.patientCode)?.entry
          .ticketNo ?? null,
    }))
    .sort((a, b) => (a.scheduledAt ?? '').localeCompare(b.scheduledAt ?? ''));
}

export function buildPaymentRows(queueEntries: WorkbenchEntry[]): WorkbenchEntry[] {
  return queueEntries.filter(
    (item) => typeof item.entry.unpaidCount === 'number' && item.entry.unpaidCount > 0,
  );
}

export function hasUnpaidData(queueEntries: WorkbenchEntry[]): boolean {
  return queueEntries.some((item) => typeof item.entry.unpaidCount === 'number');
}
