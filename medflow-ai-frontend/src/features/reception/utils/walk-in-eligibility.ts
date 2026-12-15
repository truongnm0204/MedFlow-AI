import type {
  ExaminationQueueEntryDto,
  ExaminationQueueResponseDto,
} from '../types/examination-queue.types';

/** Lý do chặn tạo lượt vãng lai khi bệnh nhân đã có lịch hẹn/lượt khám hôm nay. */
export type WalkInBlockKind = 'CHECKED_IN' | 'IN_PROGRESS' | 'NOT_CHECKED_IN' | 'ACTIVE_VISIT';

const DONE_STATUSES: Record<string, true> = {
  DONE: true,
  COMPLETED: true,
  CANCELLED: true,
  NO_SHOW: true,
  CANCELLED_REFUND_PENDING: true,
};

const IN_PROGRESS_STATUSES: Record<string, true> = {
  IN_PROGRESS: true,
  IN_CONSULTATION: true,
};

/** ARRIVED/WAITING/READY/CALLED đều là bệnh nhân đã có mặt trong lượt khám hôm nay. */
const CHECKED_IN_STATUSES: Record<string, true> = {
  ARRIVED: true,
  CHECKED_IN: true,
  WAITING: true,
  READY: true,
  CALLED: true,
};

const ACTIVE_QUEUE_STATUSES: Record<string, true> = {
  WAITING: true,
  READY: true,
  CALLED: true,
  IN_PROGRESS: true,
};

export const WALK_IN_BLOCK_MESSAGES: Record<WalkInBlockKind, string> = {
  CHECKED_IN:
    'Bệnh nhân đã check-in và đang chờ khám hôm nay. Không thể tạo thêm lượt vãng lai để tránh trùng lượt.',
  IN_PROGRESS:
    'Bệnh nhân đang trong lượt khám hôm nay. Không thể tạo thêm lượt vãng lai để tránh trùng lượt.',
  NOT_CHECKED_IN:
    'Bệnh nhân đã có lịch hẹn hôm nay nhưng chưa check-in. Vui lòng check-in theo lịch hẹn thay vì tạo lượt vãng lai.',
  ACTIVE_VISIT:
    'Bệnh nhân đang có lượt khám hoạt động trong hàng đợi hôm nay. Không thể tạo lượt vãng lai mới.',
};

function upper(value: string | null | undefined): string {
  return value?.trim().toUpperCase() ?? '';
}

interface AppointmentStatusInput {
  status?: string | null;
  visitStatus?: string | null;
  hasVisit?: boolean;
}

/**
 * Phân loại lịch hẹn hôm nay của bệnh nhân.
 * Trả `null` khi lịch hẹn/lượt khám đã kết thúc (được phép tạo lượt vãng lai mới).
 */
export function classifyWalkInAppointment(input: AppointmentStatusInput): WalkInBlockKind | null {
  const status = upper(input.status);
  const visitStatus = upper(input.visitStatus);

  if (DONE_STATUSES[status] === true || DONE_STATUSES[visitStatus] === true) return null;
  if (IN_PROGRESS_STATUSES[status] === true || IN_PROGRESS_STATUSES[visitStatus] === true) {
    return 'IN_PROGRESS';
  }
  if (
    CHECKED_IN_STATUSES[status] === true ||
    CHECKED_IN_STATUSES[visitStatus] === true ||
    input.hasVisit === true
  ) {
    return 'CHECKED_IN';
  }

  // Có lịch hẹn nhưng chưa check-in (BOOKED/CONFIRMED/PENDING...).
  return 'NOT_CHECKED_IN';
}

function isActiveMatchingEntry(
  entry: ExaminationQueueEntryDto,
  normalizedPatientCode: string,
): boolean {
  if (upper(entry.patientCode) !== normalizedPatientCode) return false;
  if (ACTIVE_QUEUE_STATUSES[upper(entry.status)] !== true) return false;
  if (upper(entry.presenceStatus) === 'LEFT') return false;
  return true;
}

/** Lượt khám đang hoạt động trong hàng đợi khám hôm nay (kể cả chưa phân buồng) của đúng bệnh nhân. */
export function findActiveQueueEntry(
  data: ExaminationQueueResponseDto | undefined,
  patientCode: string,
): ExaminationQueueEntryDto | null {
  const normalizedPatientCode = upper(patientCode);
  if (!normalizedPatientCode) return null;

  for (const servicePoint of data?.servicePoints ?? []) {
    for (const entry of servicePoint.entries ?? []) {
      if (isActiveMatchingEntry(entry, normalizedPatientCode)) {
        return entry;
      }
    }
  }

  for (const entry of data?.unroutedEntries ?? []) {
    if (isActiveMatchingEntry(entry, normalizedPatientCode)) {
      return entry;
    }
  }

  return null;
}
