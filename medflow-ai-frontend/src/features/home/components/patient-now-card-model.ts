import type { AppointmentListItem } from '@/features/appointment/types/appointment-list.types';

const TERMINAL_STEPS: Record<string, true> = {
  COMPLETED: true,
  CANCELLED: true,
  NO_SHOW: true,
};
const TERMINAL_APPOINTMENT_STATUSES: Record<string, true> = {
  CANCELLED: true,
  NO_SHOW: true,
};
export const WAITING_STEPS: Record<string, true> = {
  EXAM_PAYMENT_PENDING: true,
  WAITING_CONSULTATION: true,
  AWAITING_RESULTS: true,
  RETURN_CONSULTATION: true,
};

/** Lượt đang chạy = có journey và bước hiện tại chưa kết thúc. */
export function pickRunningAppointment(
  items: AppointmentListItem[] | undefined,
): AppointmentListItem | null {
  return (
    items?.find((item) => {
      const step = item.journey?.currentStep?.trim().toUpperCase() ?? '';
      return (
        Boolean(item.journey) &&
        step.length > 0 &&
        !TERMINAL_STEPS[step] &&
        !TERMINAL_APPOINTMENT_STATUSES[item.status]
      );
    }) ?? null
  );
}
