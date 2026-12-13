import { blockedReasonLabel } from '@/shared/lib/status-label';

import type {
  DiagnosticQueueEntryItemDto,
  DiagnosticResultEntryItemDto,
} from '../types/diagnostic.types';

export type WorkbenchStepId = 'call' | 'start' | 'complete' | 'result' | 'verify';

export interface WorkbenchStep {
  id: WorkbenchStepId;
  label: string;
  hint: string;
}

export const WORKBENCH_STEPS: readonly WorkbenchStep[] = [
  { id: 'call', label: 'Gọi', hint: 'Mời bệnh nhân vào phòng thực hiện' },
  { id: 'start', label: 'Bắt đầu', hint: 'Bắt đầu thực hiện kỹ thuật' },
  { id: 'complete', label: 'Hoàn tất kỹ thuật', hint: 'Kết thúc thực hiện, giải phóng phòng' },
  { id: 'result', label: 'Nhập KQ + PDF', hint: 'Nhập kết quả và đính kèm tài liệu' },
  { id: 'verify', label: 'Gửi duyệt', hint: 'Gửi hoặc duyệt kết quả theo quy trình' },
];

/** Lý do khoá duy nhất khi backend không trả field lý do nào. */
export const WORKBENCH_NO_DATA_REASON = 'Chưa có dữ liệu để thực hiện';

export interface WorkbenchStepInput {
  queueStatus?: string | null;
  orderStatus?: string | null;
  resultStatus?: string | null;
  isResultFinalized?: boolean | null;
}

function upper(value?: string | null): string {
  return (value ?? '').trim().toUpperCase();
}

export function priorityLabel(value?: string | null): string {
  const normalized = upper(value);
  if (normalized === 'STAT') return 'Cấp cứu';
  if (normalized === 'URGENT') return 'Khẩn';
  if (normalized === 'NORMAL') return 'Bình thường';
  return value?.trim() || '—';
}

/**
 * Bước hiện tại suy từ trạng thái hàng đợi + trạng thái kết quả do BE trả.
 * `null` = mọi bước đã xong (FINALIZED/VERIFIED).
 */
export function deriveWorkbenchStep(input: WorkbenchStepInput): WorkbenchStepId | null {
  const result = upper(input.resultStatus) || 'NONE';
  if (input.isResultFinalized || result === 'FINALIZED' || result === 'VERIFIED') return null;

  const queue = upper(input.queueStatus);
  if (queue === 'READY' || queue === 'WAITING' || queue === 'RESERVED') return 'call';
  if (queue === 'CALLED') return 'start';
  if (queue === 'IN_PROGRESS') return 'complete';

  if (result === 'DRAFT' || result === 'PRELIMINARY' || result === 'PENDING_VERIFY') {
    return 'verify';
  }

  const order = upper(input.orderStatus);
  if (queue === 'COMPLETED' || order === 'COMPLETED') return 'result';
  if (order === 'IN_PROGRESS') return 'complete';
  if (order === 'CONFIRMED' || order === 'ORDERED') return 'call';
  if (result === 'NONE' || result === 'PERFORMED_AWAITING_RESULT') return 'result';
  return queue || order ? 'result' : null;
}

export function workbenchStepState(
  stepId: WorkbenchStepId,
  current: WorkbenchStepId | null,
): 'DONE' | 'CURRENT' | 'UPCOMING' {
  if (!current) return 'DONE';
  const currentIndex = WORKBENCH_STEPS.findIndex((step) => step.id === current);
  const index = WORKBENCH_STEPS.findIndex((step) => step.id === stepId);
  if (index < currentIndex) return 'DONE';
  if (index === currentIndex) return 'CURRENT';
  return 'UPCOMING';
}

export type WorkbenchPrimaryKind =
  | 'confirm'
  | 'ready'
  | 'call'
  | 'start'
  | 'complete'
  | 'result'
  | 'verify';

export interface WorkbenchPrimaryAction {
  kind: WorkbenchPrimaryKind;
  label: string;
}

const QUEUE_ACTION_ID: Partial<Record<WorkbenchPrimaryKind, string>> = {
  ready: 'receive',
  call: 'call',
  start: 'start',
  complete: 'complete',
};

export function pickWorkbenchPrimary(
  step: WorkbenchStepId | null,
  entry: DiagnosticQueueEntryItemDto | null,
  resultStatus?: string | null,
  orderStatus?: string | null,
): WorkbenchPrimaryAction | null {
  if (!step) return null;
  if (step === 'call') {
    if (upper(entry?.orderStatus ?? orderStatus) === 'ORDERED') {
      return { kind: 'confirm', label: 'Xác nhận phiếu chỉ định' };
    }
    if (entry?.canReceive && !entry.canCall) return { kind: 'ready', label: 'Xác nhận có mặt' };
    return { kind: 'call', label: 'Gọi bệnh nhân' };
  }
  if (step === 'start') return { kind: 'start', label: 'Bắt đầu thực hiện' };
  if (step === 'complete') return { kind: 'complete', label: 'Hoàn tất kỹ thuật' };
  if (step === 'result') return { kind: 'result', label: 'Nhập KQ + PDF' };
  return {
    kind: 'verify',
    label: upper(resultStatus) === 'PENDING_VERIFY' ? 'Duyệt & trả kết quả' : 'Gửi duyệt kết quả',
  };
}

function beReasonFromEntry(
  entry: DiagnosticQueueEntryItemDto,
  kind: WorkbenchPrimaryKind,
): string | null {
  const actionId = QUEUE_ACTION_ID[kind];
  const action = actionId ? entry.allowedActions?.find((item) => item.id === actionId) : undefined;
  return (
    action?.disabledReason?.trim() ||
    entry.ineligibleReason?.trim() ||
    entry.disabledReason?.trim() ||
    (entry.blockedReason ? blockedReasonLabel(entry.blockedReason) : null) ||
    null
  );
}

export interface WorkbenchDisabledContext {
  entry: DiagnosticQueueEntryItemDto | null;
  order: DiagnosticResultEntryItemDto | null;
  busyReason?: string | null;
  hasResultWritePermission?: boolean;
}

/**
 * Lý do khoá của nút chính: chỉ lấy field BE (allowedActions/disabledReason/ineligibleReason/
 * blockedReason) hoặc lý do điểm bận do board BE trả. Không tự suy lý do nghiệp vụ mới.
 */
export function resolveWorkbenchDisabledReason(
  action: WorkbenchPrimaryAction | null,
  context: WorkbenchDisabledContext,
): string | null {
  if (!action) return null;
  const { entry, order, busyReason, hasResultWritePermission = true } = context;

  if (action.kind === 'confirm') {
    const orderCode = entry?.orderCode?.trim() || order?.orderCode?.trim();
    if (!orderCode) return WORKBENCH_NO_DATA_REASON;
    if (
      entry?.isPaymentSettled === false ||
      upper(entry?.blockedReason) === 'UNPAID_DIAGNOSTIC_FEE'
    ) {
      return (
        (entry?.blockedReason ? blockedReasonLabel(entry.blockedReason) : null) ||
        entry?.ineligibleReason?.trim() ||
        entry?.disabledReason?.trim() ||
        'Chưa hoàn tất thanh toán dịch vụ cận lâm sàng.'
      );
    }
    return null;
  }

  if (
    action.kind === 'ready' ||
    action.kind === 'call' ||
    action.kind === 'start' ||
    action.kind === 'complete'
  ) {
    if (!entry) return WORKBENCH_NO_DATA_REASON;
    const canRun =
      action.kind === 'ready'
        ? entry.canReceive
        : action.kind === 'call'
          ? entry.canCall
          : action.kind === 'start'
            ? entry.canStart
            : entry.canComplete;
    if (canRun && !busyReason) return null;
    return busyReason?.trim() || beReasonFromEntry(entry, action.kind) || WORKBENCH_NO_DATA_REASON;
  }

  if (!hasResultWritePermission) {
    return 'Tài khoản chưa được cấp quyền nhập & trả kết quả cận lâm sàng.';
  }
  if (!order) return WORKBENCH_NO_DATA_REASON;

  if (action.kind === 'result') {
    return order.canEnterResult ? null : order.disabledReason?.trim() || WORKBENCH_NO_DATA_REASON;
  }

  const result = upper(order.resultStatus);
  if (result === 'PENDING_VERIFY') {
    return order.canFinalizeResult
      ? null
      : order.disabledReason?.trim() || WORKBENCH_NO_DATA_REASON;
  }
  return order.canEnterResult ? null : order.disabledReason?.trim() || WORKBENCH_NO_DATA_REASON;
}
