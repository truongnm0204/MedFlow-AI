import { useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';

import { getErrorMessage } from '@/shared/lib/get-error-message';

import { fetchCheckInResult, fetchReceptionAppointmentDetailApi } from '../api/reception.api';
import type { WorkbenchDialog, WorkbenchSelection } from '../types/workbench.types';
import { buildScheduledCheckInFromDetail } from '../utils/appointment-detail';
import {
  resolveAppointmentPrimaryAction,
  resolveExceptionPrimaryAction,
  resolvePaymentPrimaryAction,
  resolveQueuePrimaryAction,
  type ResolvedPrimaryAction,
} from '../utils/workbench-actions';
import { toScheduledCheckIn } from '../utils/workbench-checkin';
import { toAppointmentContext } from '../utils/workbench-context';

const EMPTY_PRIMARY: ResolvedPrimaryAction = {
  label: 'Chọn một dòng',
  disabledReason: 'Chưa có dữ liệu để thực hiện',
  intent: { kind: 'none' },
};

interface UseWorkbenchPrimaryActionParams {
  selection: WorkbenchSelection | null;
  todayLabel: string;
  openDialog: (dialog: WorkbenchDialog) => void;
  onError: (message: string) => void;
}

export function useWorkbenchPrimaryAction({
  selection,
  todayLabel,
  openDialog,
  onError,
}: UseWorkbenchPrimaryActionParams) {
  const navigate = useNavigate();
  const primary = useMemo<ResolvedPrimaryAction>(() => {
    if (!selection) return EMPTY_PRIMARY;
    if (selection.kind === 'appointment') return resolveAppointmentPrimaryAction(selection.row);
    if (selection.kind === 'payment')
      return resolvePaymentPrimaryAction({ entry: selection.entry });
    if (selection.kind === 'queue') return resolveQueuePrimaryAction(selection.entry);
    if (selection.kind === 'exception') return resolveExceptionPrimaryAction(selection.row);
    return EMPTY_PRIMARY;
  }, [selection]);

  const handlePrimary = useCallback(() => {
    if (!selection) return;

    if (selection.kind === 'appointment') {
      if (primary.intent.kind === 'checkin') {
        const fallback = toScheduledCheckIn(selection.row, todayLabel);
        openDialog({ kind: 'checkin', appointment: fallback });
        void fetchReceptionAppointmentDetailApi(String(selection.row.appointment.appointmentId))
          .then((detail) =>
            openDialog({
              kind: 'checkin',
              appointment: buildScheduledCheckInFromDetail(detail, fallback),
            }),
          )
          .catch((error) => onError(getErrorMessage(error)));
      }
      if (primary.intent.kind === 'checkin-result') {
        const appointmentIdOrCode = String(selection.row.appointment.appointmentId);
        void fetchCheckInResult(appointmentIdOrCode)
          .then((result) => openDialog({ kind: 'checkin-result', result, appointmentIdOrCode }))
          .catch((error) => onError(getErrorMessage(error)));
      }
      return;
    }

    if (selection.kind === 'payment' && primary.intent.kind === 'cash') {
      openDialog({
        kind: 'cash',
        target: {
          visitIdOrCode: selection.entry.visitCode,
          patientName: selection.entry.patientName,
          patientCode: selection.entry.patientCode,
        },
      });
      return;
    }

    if (selection.kind === 'queue' && primary.intent.kind === 'queue-status') {
      openDialog({
        kind: 'queue-status',
        entry: selection.entry,
        initialTargetStatus: primary.intent.targetStatus,
      });
      return;
    }

    if (selection.kind === 'queue' && primary.intent.kind === 'confirm-presence') {
      openDialog({
        kind: 'confirm-presence',
        entryId: selection.entry.id,
        target: {
          visitCode: selection.entry.visitCode,
          patientName: selection.entry.patientName,
          ticketNo: selection.entry.ticketNo,
          roomCode: selection.entry.roomCode,
        },
      });
      return;
    }

    if (selection.kind === 'queue' && primary.intent.kind === 'assign-room') {
      openDialog({
        kind: 'assign-room',
        target: {
          visitIdOrCode: selection.entry.visitCode,
          patientCode: selection.entry.patientCode,
          patientName: selection.entry.patientName,
          currentRoomCode: selection.entry.roomCode,
          priority: selection.entry.priority,
          assignedDoctorName: selection.entry.doctorName,
          departmentName: selection.entry.departmentName,
        },
      });
      return;
    }

    if (selection.kind === 'queue' && primary.intent.kind === 'doctor-routing') {
      navigate(`/reception/routing?visitId=${encodeURIComponent(selection.entry.visitCode)}`);
      return;
    }

    if (selection.kind === 'exception') {
      if (primary.intent.kind === 'reassign' && selection.row.appointment) {
        openDialog({
          kind: 'reassign',
          appointment: toAppointmentContext(selection.row.appointment),
        });
      }
      const entry = selection.row.entry;
      if (primary.intent.kind === 'transfer' && entry) {
        openDialog({
          kind: 'transfer',
          target: {
            visitIdOrCode: entry.visitCode,
            patientCode: entry.patientCode,
            patientName: entry.patientName,
            currentRoomCode: entry.roomCode,
            ticketNo: entry.ticketNo,
            departmentName: entry.departmentName,
            assignedDoctorName: entry.doctorName,
          },
        });
      }
    }
  }, [selection, primary, todayLabel, openDialog, onError, navigate]);

  return { primary, handlePrimary };
}
