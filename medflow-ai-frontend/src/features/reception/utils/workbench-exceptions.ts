import { blockedReasonLabel } from '@/shared/lib/status-label';

import type {
  ExaminationQueueEntryDto,
  ExaminationQueueIneligibleReason,
} from '../types/examination-queue.types';
import type {
  WorkbenchAppointment,
  WorkbenchEntry,
  WorkbenchException,
} from '../types/workbench.types';

const INELIGIBLE_LABEL: Record<ExaminationQueueIneligibleReason, string> = {
  NOT_ARRIVED: 'Bệnh nhân chưa đến',
  LEFT: 'Bệnh nhân đã rời khu chờ',
  BLOCKED: 'Đang giữ chỗ theo giờ hẹn',
  AWAITING_RESULTS: 'Đang chờ kết quả CLS',
};

function queueExceptionReason(entry: ExaminationQueueEntryDto): string | null {
  if (entry.blockedReason) return blockedReasonLabel(entry.blockedReason);
  if (entry.ineligibleReason) return INELIGIBLE_LABEL[entry.ineligibleReason];
  if (entry.presenceStatus === 'NOT_ARRIVED') return 'Bệnh nhân chưa có mặt';
  if (entry.presenceStatus === 'LEFT') return 'Bệnh nhân đã rời khu chờ';
  if (entry.status === 'SKIPPED') return 'Lượt đã bị qua số';
  if (entry.arrivalClass === 'LATE') return 'Bệnh nhân đến muộn';
  if (
    entry.status === 'COMPLETED' &&
    typeof entry.unpaidCount === 'number' &&
    entry.unpaidCount > 0
  ) {
    return `${entry.unpaidCount} khoản phí còn chưa thu`;
  }
  return null;
}

export function buildExceptionRows(
  appointments: WorkbenchAppointment[],
  queueEntries: WorkbenchEntry[],
): WorkbenchException[] {
  const queueRows: WorkbenchException[] = queueEntries.flatMap(({ entry, servicePoint }) => {
    const reason = queueExceptionReason(entry);
    if (!reason) return [];
    return [
      {
        id: `queue-${entry.id}`,
        kind: 'queue',
        patientName: entry.patientName,
        patientCode: entry.patientCode,
        visitCode: entry.visitCode,
        roomName: `${entry.roomCode} • ${entry.roomName}`,
        reason,
        entry,
        servicePoint,
        appointment: null,
      },
    ];
  });

  const appointmentRows: WorkbenchException[] = appointments.flatMap((row) => {
    const state = row.timing?.state;
    if (row.appointment.status !== 'BOOKED') return [];
    if (state === 'expired') {
      return [
        {
          id: `appointment-${row.appointment.appointmentId}`,
          kind: 'appointment' as const,
          patientName: row.appointment.patientName,
          patientCode: row.appointment.patientCode,
          visitCode: null,
          roomName: row.appointment.roomName ?? '—',
          reason: 'Đã quá hạn khung giờ hẹn',
          entry: null,
          servicePoint: null,
          appointment: row,
        },
      ];
    }
    if (row.isLate) {
      const minutes = row.lateMinutes;
      return [
        {
          id: `appointment-${row.appointment.appointmentId}`,
          kind: 'appointment' as const,
          patientName: row.appointment.patientName,
          patientCode: row.appointment.patientCode,
          visitCode: null,
          roomName: row.appointment.roomName ?? '—',
          reason: minutes ? `Đến muộn ${minutes} phút` : 'Bệnh nhân đến muộn',
          entry: null,
          servicePoint: null,
          appointment: row,
        },
      ];
    }
    return [];
  });

  return [...appointmentRows, ...queueRows];
}
