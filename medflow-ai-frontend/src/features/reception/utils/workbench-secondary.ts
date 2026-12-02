import type {
  SecondaryActionContext,
  WorkbenchAppointment,
  WorkbenchSecondaryAction,
  WorkbenchSelection,
} from '../types/workbench.types';
import { toAppointmentContext } from './workbench-context';
import { entryActions } from './workbench-secondary-queue';

export type { SecondaryActionContext } from '../types/workbench.types';

function appointmentActions(
  row: WorkbenchAppointment,
  context: SecondaryActionContext,
): WorkbenchSecondaryAction[] {
  const isBookable = row.appointment.status === 'BOOKED';
  const appointment = toAppointmentContext(row);
  const actions: WorkbenchSecondaryAction[] = [
    {
      label: 'Đổi ca / bác sĩ',
      disabledReason: isBookable ? null : 'Lịch hẹn không còn ở trạng thái đặt chỗ.',
      onSelect: () => context.openDialog({ kind: 'reassign', appointment }),
    },
    {
      label: 'Huỷ lịch hẹn',
      disabledReason: isBookable ? null : 'Lịch hẹn không còn ở trạng thái đặt chỗ.',
      onSelect: () => context.openDialog({ kind: 'cancel-appointment', appointment }),
    },
    {
      label: 'Cập nhật hồ sơ',
      onSelect: () =>
        context.openDialog({ kind: 'edit-patient', patientCode: row.appointment.patientCode }),
    },
  ];
  if (row.timing?.state === 'expired') {
    actions.push({
      label: 'Tạo lượt khám vãng lai',
      onSelect: () => context.onWalkIn(row.appointment.patientCode),
    });
  }
  return actions;
}

export function buildSecondaryActions(
  selection: WorkbenchSelection,
  context: SecondaryActionContext,
): WorkbenchSecondaryAction[] {
  switch (selection.kind) {
    case 'appointment':
      return appointmentActions(selection.row, context);
    case 'queue':
    case 'payment':
      return entryActions(selection.entry, selection.servicePoint, context);
    case 'exception':
      return selection.row.appointment
        ? appointmentActions(selection.row.appointment, context)
        : selection.row.entry
          ? entryActions(selection.row.entry, selection.row.servicePoint, context)
          : [];
    default:
      return [];
  }
}
