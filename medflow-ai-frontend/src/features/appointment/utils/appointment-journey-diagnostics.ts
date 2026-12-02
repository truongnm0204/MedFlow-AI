import type { AppointmentJourneyPendingDiagnosticDto } from '../types/appointment-journey.types';

const RESULT_READY_STATUSES: Record<string, true> = {
  COMPLETED: true,
  FINALIZED: true,
  VERIFIED: true,
};

const IN_PROGRESS_STATUSES: Record<string, true> = {
  IN_PROGRESS: true,
  PERFORMED_AWAITING_RESULT: true,
  PENDING_VERIFY: true,
  PRELIMINARY: true,
};

type DiagnosticGroupKey = 'in-progress' | 'next' | 'done';

const GROUP_LABELS: Record<DiagnosticGroupKey, string> = {
  'in-progress': 'Đang làm',
  next: 'Tiếp theo',
  done: 'Đã xong',
};

export interface DiagnosticGroup {
  key: DiagnosticGroupKey;
  label: string;
  items: AppointmentJourneyPendingDiagnosticDto[];
}

export function normalizeDiagnosticStatus(value: string | null | undefined): string {
  return value?.trim().toUpperCase() ?? '';
}

/** Chỉ định đã có kết quả — dùng cho link xem kết quả, suy từ orderStatus BE đã trả. */
export function hasDiagnosticResult(orderStatus: string | null | undefined): boolean {
  return RESULT_READY_STATUSES[normalizeDiagnosticStatus(orderStatus)] === true;
}

/** Phân nhóm hiển thị theo orderStatus; không tạo trạng thái mới ngoài dữ liệu BE trả. */
export function groupPendingDiagnostics(
  diagnostics: AppointmentJourneyPendingDiagnosticDto[],
): DiagnosticGroup[] {
  const groups: DiagnosticGroup[] = [
    { key: 'in-progress', label: GROUP_LABELS['in-progress'], items: [] },
    { key: 'next', label: GROUP_LABELS.next, items: [] },
    { key: 'done', label: GROUP_LABELS.done, items: [] },
  ];

  for (const diagnostic of diagnostics) {
    const status = normalizeDiagnosticStatus(diagnostic.orderStatus);
    const key: DiagnosticGroupKey = hasDiagnosticResult(status)
      ? 'done'
      : IN_PROGRESS_STATUSES[status]
        ? 'in-progress'
        : 'next';
    groups.find((group) => group.key === key)?.items.push(diagnostic);
  }

  return groups.filter((group) => group.items.length > 0);
}
