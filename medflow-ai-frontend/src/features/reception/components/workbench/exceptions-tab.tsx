import { RefreshCw } from 'lucide-react';

import { Alert } from '@/shared/ui/alert';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Spinner } from '@/shared/ui/spinner';

import type { WorkbenchException } from '../../types/workbench.types';

interface ExceptionsTabProps {
  rows: WorkbenchException[];
  loading: boolean;
  errorText?: string | null;
  onRetry: () => void;
  onOpen: (row: WorkbenchException) => void;
}

export function ExceptionsTab({ rows, loading, errorText, onRetry, onOpen }: ExceptionsTabProps) {
  if (loading) {
    return (
      <div
        role="status"
        className="flex items-center justify-center gap-2 rounded-xl border border-border bg-canvas px-4 py-10 text-xs font-medium text-sub"
      >
        <Spinner className="h-4 w-4" />
        Đang tải danh sách ngoại lệ...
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

  return (
    <div className="space-y-4">
      {rows.length === 0 ? (
        <p
          data-testid="exceptions-empty"
          className="rounded-xl border border-dashed border-border bg-canvas px-4 py-10 text-center text-xs text-sub"
        >
          Không có ca nào cần xử lý.
        </p>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border">
          {rows.map((row) => (
            <li key={row.id}>
              <button
                type="button"
                onClick={() => onOpen(row)}
                aria-label={`Mở ngoại lệ của ${row.patientName}`}
                className="grid w-full grid-cols-1 items-center gap-2 px-4 py-3 text-left transition-colors hover:bg-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/40 md:grid-cols-[110px_minmax(0,2fr)_minmax(0,2fr)_auto] md:gap-3"
              >
                <Badge tone={row.kind === 'appointment' ? 'amber' : 'rose'}>
                  {row.kind === 'appointment' ? 'Lịch hẹn' : 'Hàng đợi'}
                </Badge>
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold text-ink">{row.patientName}</div>
                  <div className="truncate text-[11px] text-sub">
                    {row.patientCode} • {row.visitCode ?? 'Chưa có lượt'}
                  </div>
                </div>
                <div className="min-w-0">
                  <div className="truncate text-xs font-medium text-rose-700">{row.reason}</div>
                  <div className="truncate text-[11px] text-sub">{row.roomName}</div>
                </div>
                <span className="text-[11px] font-bold text-primary md:text-right">
                  Mở để xử lý
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      <section
        aria-label="Ngoại lệ thanh toán"
        data-testid="payment-exceptions-gap"
        className="rounded-xl border border-dashed border-border bg-canvas px-4 py-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-bold text-ink">Ngoại lệ thanh toán</h3>
          <Badge tone="slate">Chưa có nguồn dữ liệu</Badge>
        </div>
        <p className="mt-1 text-[11px] leading-relaxed text-sub">
          API ngoại lệ thanh toán hiện chỉ mở cho quản trị viên (/admin/payment-exceptions). Bàn lễ
          tân chưa có danh sách riêng nên không hiển thị số liệu ước đoán.
        </p>
      </section>
    </div>
  );
}
