import { ShieldCheck } from 'lucide-react';

import { getErrorMessage } from '@/shared/lib/get-error-message';
import { Alert } from '@/shared/ui/alert';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';

import type { DiagnosticResultEntryItemDto } from '../../types/diagnostic.types';

interface WorkbenchVerifyListProps {
  items: DiagnosticResultEntryItemDto[];
  selectedOrderCode: string | null;
  isLoading: boolean;
  error: unknown;
  onSelect: (orderCode: string) => void;
  onRetry: () => void;
}

export function WorkbenchVerifyList({
  items,
  selectedOrderCode,
  isLoading,
  error,
  onSelect,
  onRetry,
}: WorkbenchVerifyListProps) {
  if (isLoading) {
    return (
      <p
        role="status"
        className="rounded-xl border border-border bg-canvas px-3 py-6 text-center text-xs text-sub"
      >
        Đang tải danh sách chờ duyệt...
      </p>
    );
  }

  if (error) {
    return (
      <div className="space-y-2">
        <Alert tone="error">
          {getErrorMessage(error, 'Không tải được danh sách kết quả chờ duyệt.')}
        </Alert>
        <Button type="button" variant="secondary" size="sm" onClick={onRetry}>
          Thử lại
        </Button>
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div
        data-testid="workbench-verify-empty"
        className="rounded-xl border border-dashed border-border bg-canvas px-4 py-6 text-center text-xs text-sub"
      >
        Không có kết quả nào đang chờ bạn duyệt.
      </div>
    );
  }

  return (
    <ul data-testid="workbench-verify-list" className="space-y-1.5">
      {items.map((item) => {
        const isSelected = item.orderCode.toUpperCase() === (selectedOrderCode ?? '').toUpperCase();
        return (
          <li key={item.orderCode}>
            <button
              type="button"
              onClick={() => onSelect(item.orderCode)}
              data-testid={`workbench-verify-row-${item.orderCode}`}
              className={`w-full rounded-xl border px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
                isSelected
                  ? 'border-primary bg-sky-50/80 shadow-sm'
                  : 'border-border bg-white hover:border-primary/40 hover:bg-canvas/70'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[10px] font-semibold text-sub">
                  {item.orderCode}
                </span>
                <Badge tone="amber">
                  <ShieldCheck className="mr-1 h-3 w-3" aria-hidden="true" />
                  Chờ duyệt
                </Badge>
              </div>
              <p className="mt-1 truncate text-xs font-bold text-ink">{item.patient.fullName}</p>
              <p className="truncate text-[11px] text-sub">{item.serviceName}</p>
              <p className="mt-0.5 truncate text-[10px] text-sub">
                Người nhập: {item.enteredByStaffName || '—'}
                {item.ticketNo ? ` • STT ${item.ticketNo}` : ''}
              </p>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
