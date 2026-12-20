import {
  ChevronDown,
  FileText,
  Printer,
  RotateCcw,
  ShieldOff,
  SkipForward,
  Split,
} from 'lucide-react';
import { useId, useState } from 'react';

import { blockedReasonLabel } from '@/shared/lib/status-label';

import { orderConfirmationGateReason } from '../../lib/diagnostic-queue-action-gating';
import { WORKBENCH_NO_DATA_REASON } from '../../lib/diagnostic-workbench';
import type { DiagnosticQueueEntryItemDto } from '../../types/diagnostic.types';
import { WorkbenchMenuItem } from './workbench-menu-item';

interface WorkbenchOtherActionsProps {
  entry: DiagnosticQueueEntryItemDto | null;
  canReassign: boolean;
  hasResult: boolean;
  busy: boolean;
  onMissedTurn: () => void;
  onCancel: () => void;
  onRestore: () => void;
  onPrint: () => void;
  onViewResult: () => void;
}

function disabledReasonFor(entry: DiagnosticQueueEntryItemDto | null, actionId: string) {
  if (!entry) return WORKBENCH_NO_DATA_REASON;
  const action = entry.allowedActions?.find((item) => item.id === actionId);
  return (
    action?.disabledReason?.trim() ||
    entry.disabledReason?.trim() ||
    entry.ineligibleReason?.trim() ||
    (entry.blockedReason ? blockedReasonLabel(entry.blockedReason) : null) ||
    WORKBENCH_NO_DATA_REASON
  );
}

export function WorkbenchOtherActions({
  entry,
  canReassign,
  hasResult,
  busy,
  onMissedTurn,
  onCancel,
  onRestore,
  onPrint,
  onViewResult,
}: WorkbenchOtherActionsProps) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const close = () => setOpen(false);
  // Phiếu chưa xác nhận: khoá Qua lượt kèm lý do giống nút Gọi — một số phiên bản BE
  // chỉ gate canCall/canStart mà bỏ sót canSkip → nút bật nhưng server từ chối khi bấm.
  const skipReason = entry
    ? (orderConfirmationGateReason(entry) ??
      (entry.canSkip ? null : disabledReasonFor(entry, 'missed-turn')))
    : WORKBENCH_NO_DATA_REASON;
  const cancelReason = entry?.canCancel ? null : disabledReasonFor(entry, 'cancel');

  return (
    <div className="relative" data-testid="workbench-other-actions">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((value) => !value)}
        className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-white px-3 py-2 text-xs font-semibold text-navy transition-colors hover:bg-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
      >
        <span>Khác</span>
        <ChevronDown
          className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`}
          aria-hidden="true"
        />
      </button>

      {open ? (
        <div
          id={menuId}
          role="menu"
          aria-label="Thao tác khác"
          className="absolute right-0 z-30 mt-1 w-64 rounded-xl border border-border bg-white p-1.5 shadow-lg"
        >
          <WorkbenchMenuItem
            icon={SkipForward}
            label="Qua lượt"
            reason={skipReason}
            disabled={busy || Boolean(skipReason)}
            testId="workbench-action-missed-turn"
            onClick={() => {
              close();
              onMissedTurn();
            }}
          />
          {entry?.canRestore || entry?.status === 'SKIPPED' ? (
            <WorkbenchMenuItem
              icon={RotateCcw}
              label="Khôi phục lượt"
              disabled={busy || !entry?.canRestore}
              testId="workbench-action-restore-turn"
              onClick={() => {
                close();
                onRestore();
              }}
            />
          ) : null}
          <WorkbenchMenuItem
            icon={ShieldOff}
            label="Từ chối / không thực hiện"
            reason={cancelReason}
            disabled={busy || Boolean(cancelReason)}
            testId="workbench-action-cancel"
            onClick={() => {
              close();
              onCancel();
            }}
          />
          <WorkbenchMenuItem
            icon={Printer}
            label="In phiếu chỉ định"
            testId="workbench-action-print"
            onClick={() => {
              close();
              onPrint();
            }}
          />
          <WorkbenchMenuItem
            icon={FileText}
            label="Xem kết quả cũ"
            reason={hasResult ? null : 'Chưa có kết quả cho chỉ định này.'}
            disabled={!hasResult}
            testId="workbench-action-view-result"
            onClick={() => {
              close();
              onViewResult();
            }}
          />
          <WorkbenchMenuItem
            icon={Split}
            label="Chuyển phòng (Điều phối)"
            reason={canReassign ? null : 'Cần quyền điều phối CLS (DIAGNOSTIC_REROUTE).'}
            disabled={!canReassign}
            href={
              canReassign && entry
                ? `/diagnostic/queue/${encodeURIComponent(entry.formattedQueueEntryId)}`
                : undefined
            }
            testId="workbench-action-reassign"
            onClick={close}
          />
          <WorkbenchMenuItem
            icon={SkipForward}
            label="Backfill sớm"
            reason="Safe Backfill chỉ áp dụng cho hàng đợi phòng khám, không áp dụng CLS."
            disabled
            testId="workbench-action-backfill"
          />
        </div>
      ) : null}
    </div>
  );
}
