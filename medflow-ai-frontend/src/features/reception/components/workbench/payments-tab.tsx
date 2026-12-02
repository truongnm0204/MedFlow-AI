import { RefreshCw } from 'lucide-react';

import { Alert } from '@/shared/ui/alert';
import { Button } from '@/shared/ui/button';
import { Spinner } from '@/shared/ui/spinner';

import type { WorkbenchEntry } from '../../types/workbench.types';

interface PaymentsTabProps {
  rows: WorkbenchEntry[];
  payableDataAvailable: boolean;
  loading: boolean;
  errorText?: string | null;
  onRetry: () => void;
  onOpen: (row: WorkbenchEntry) => void;
}

function formatVnd(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return `${value.toLocaleString('vi-VN')} VNĐ`;
}

export function PaymentsTab({
  rows,
  payableDataAvailable,
  loading,
  errorText,
  onRetry,
  onOpen,
}: PaymentsTabProps) {
  if (loading) {
    return (
      <div
        role="status"
        className="flex items-center justify-center gap-2 rounded-xl border border-border bg-canvas px-4 py-10 text-xs font-medium text-sub"
      >
        <Spinner className="h-4 w-4" />
        Đang tải công nợ theo lượt...
      </div>
    );
  }

  if (errorText) {
    return (
      <div className="space-y-3">
        <Alert tone="error">{errorText}</Alert>
        <Button variant="secondary" size="sm" type="button" onClick={onRetry}>
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Thử lại
        </Button>
      </div>
    );
  }

  if (!payableDataAvailable) {
    return (
      <div
        data-testid="payments-gap"
        className="space-y-2 rounded-xl border border-dashed border-border bg-canvas px-4 py-8 text-center"
      >
        <p className="text-xs font-semibold text-ink">
          Chưa có dữ liệu công nợ theo lượt từ máy chủ.
        </p>
        <p className="text-[11px] leading-relaxed text-sub">
          Tab chỉ hiển thị khi API hàng đợi trả trường unpaidCount / unpaidAmount. Không suy số tiền
          từ dữ liệu khác.
        </p>
      </div>
    );
  }

  if (rows.length === 0) {
    return (
      <p
        data-testid="payments-empty"
        className="rounded-xl border border-dashed border-border bg-canvas px-4 py-10 text-center text-xs text-sub"
      >
        Không có lượt nào còn khoản chưa thu.
      </p>
    );
  }

  return (
    <div className="overflow-hidden rounded-xl border border-border">
      <div
        aria-hidden="true"
        className="hidden grid-cols-[minmax(0,2fr)_minmax(0,1.2fr)_minmax(0,1.4fr)_90px_120px] gap-3 border-b border-border bg-canvas px-4 py-2 text-[10px] font-bold uppercase tracking-wide text-sub md:grid"
      >
        <span>Bệnh nhân</span>
        <span>Mã lượt</span>
        <span>Phòng</span>
        <span className="text-right">Chưa thu</span>
        <span className="text-right">Số tiền</span>
      </div>
      <ul className="divide-y divide-border">
        {rows.map(({ entry, servicePoint }) => (
          <li key={entry.id}>
            <button
              type="button"
              onClick={() => onOpen({ entry, servicePoint })}
              aria-label={`Mở công nợ ${entry.patientName}`}
              className="grid w-full grid-cols-1 items-center gap-2 px-4 py-3 text-left transition-colors hover:bg-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/40 md:grid-cols-[minmax(0,2fr)_minmax(0,1.2fr)_minmax(0,1.4fr)_90px_120px] md:gap-3"
            >
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold text-ink">{entry.patientName}</div>
                <div className="truncate text-[11px] text-sub">{entry.patientCode}</div>
              </div>
              <div className="truncate font-mono text-xs text-navy">{entry.visitCode}</div>
              <div className="truncate text-[11px] text-sub">
                {entry.roomCode} • {entry.roomName}
              </div>
              <div className="text-xs font-bold text-rose-700 md:text-right">
                {entry.unpaidCount ?? '—'} khoản
              </div>
              <div className="font-mono text-xs font-semibold text-ink md:text-right">
                {formatVnd(entry.unpaidAmount)}
              </div>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
