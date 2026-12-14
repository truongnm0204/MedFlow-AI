import { RefreshCw, Search, Ticket } from 'lucide-react';

import { Alert } from '@/shared/ui/alert';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Card, CardContent, CardHeader } from '@/shared/ui/card';

import {
  DISPENSE_PAYMENT_LABELS,
  DISPENSE_QUEUE_TAB_LABELS,
  type DispensePaymentFilter,
  type DispenseQueueCounts,
  type DispenseQueueItem,
  type DispenseQueueTab,
} from '../types/dispense-workbench.types';
import { toPrescriptionQueueEntry } from '../dispense-queue.mapper';
import { canRequestNewPharmacyTicket } from '../pharmacy-reticket.logic';
import { PharmacyQueueTable } from './pharmacy-queue-table';

const TAB_ORDER: DispenseQueueTab[] = [
  'ALL',
  'CHO_THANH_TOAN',
  'CHO_SOAN',
  'DANG_SOAN',
  'SAN_SANG_PHAT',
  'DA_PHAT',
];

function tabCount(tab: DispenseQueueTab, counts: DispenseQueueCounts, _total: number): number {
  if (tab === 'ALL') {
    return (
      counts.byTab.CHO_THANH_TOAN +
      counts.byTab.CHO_SOAN +
      counts.byTab.DANG_SOAN +
      counts.byTab.SAN_SANG_PHAT +
      counts.byTab.DA_PHAT
    );
  }
  return counts.byTab[tab];
}

interface DispenseQueuePanelProps {
  items: DispenseQueueItem[];
  counts: DispenseQueueCounts;
  activeTab: DispenseQueueTab;
  onTabChange: (tab: DispenseQueueTab) => void;
  paymentStatus: DispensePaymentFilter;
  onPaymentStatusChange: (status: DispensePaymentFilter) => void;
  keyword: string;
  onKeywordChange: (keyword: string) => void;
  page: number;
  pageSize: number;
  totalCount: number;
  onPageChange: (page: number) => void;
  selectedCode: string | null;
  onSelectOrder: (code: string) => void;
  isPending: boolean;
  isError: boolean;
  errorMessage?: string;
  onRetry: () => void;
  /** #1008 — mở modal xác nhận lấy số thuốc mới cho đơn có vé đã đóng. */
  onRequestReticket?: (item: DispenseQueueItem) => void;
}

/** Cột trái: tab trạng thái + số đếm theo counts.byTab, filter thanh toán, tìm kiếm. */
export function DispenseQueuePanel({
  items,
  counts,
  activeTab,
  onTabChange,
  paymentStatus,
  onPaymentStatusChange,
  keyword,
  onKeywordChange,
  page,
  pageSize,
  totalCount,
  onPageChange,
  selectedCode,
  onSelectOrder,
  isPending,
  isError,
  errorMessage,
  onRetry,
  onRequestReticket,
}: DispenseQueuePanelProps) {
  const totalPages = Math.max(1, Math.ceil(totalCount / Math.max(1, pageSize)));
  const entries = items.map((item) => toPrescriptionQueueEntry(item, activeTab));
  const selectedId = items.find((item) => item.prescriptionCode === selectedCode)?.id ?? null;

  return (
    <Card className="flex min-h-0 flex-col">
      <CardHeader className="space-y-3 py-3.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-ink">Hàng đợi đơn hôm nay</h2>
          <Badge tone="sky">{totalCount} đơn</Badge>
        </div>

        <div className="space-y-2">
          <div className="relative">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-sub"
            />
            <input
              type="search"
              value={keyword}
              onChange={(event) => onKeywordChange(event.target.value)}
              placeholder="Tìm mã đơn / tên BN / quét QR"
              aria-label="Tìm đơn cấp phát"
              className="h-8 w-full rounded-lg border border-border bg-canvas pr-2.5 pl-8 text-xs text-ink placeholder:text-slate-400 focus:border-primary focus:bg-white focus:outline-none"
            />
          </div>
          <select
            value={paymentStatus}
            onChange={(event) => onPaymentStatusChange(event.target.value as DispensePaymentFilter)}
            aria-label="Lọc trạng thái thanh toán"
            className="h-8 w-full rounded-lg border border-border bg-canvas px-2 text-xs text-ink focus:border-primary focus:bg-white focus:outline-none"
          >
            {(Object.keys(DISPENSE_PAYMENT_LABELS) as DispensePaymentFilter[]).map((value) => (
              <option key={value} value={value}>
                {DISPENSE_PAYMENT_LABELS[value]}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap gap-1" role="group" aria-label="Lọc trạng thái cấp phát">
          {TAB_ORDER.map((tab) => {
            const active = tab === activeTab;
            return (
              <button
                key={tab}
                type="button"
                aria-pressed={active}
                onClick={() => onTabChange(tab)}
                className={`rounded-lg border px-2 py-1 text-[11px] font-semibold whitespace-nowrap transition-colors ${
                  active
                    ? 'border-primary bg-primary text-white'
                    : 'border-border bg-white text-sub hover:bg-slate-50 hover:text-ink'
                }`}
              >
                {DISPENSE_QUEUE_TAB_LABELS[tab]} ({tabCount(tab, counts, totalCount)})
              </button>
            );
          })}
        </div>
      </CardHeader>

      <CardContent className="min-h-0 flex-1 space-y-3 overflow-y-auto">
        {isPending && (
          <p role="status" className="py-8 text-center text-xs text-sub">
            Đang tải hàng đợi đơn cấp phát...
          </p>
        )}

        {isError && (
          <div role="alert" className="space-y-3">
            <Alert tone="error">{errorMessage || 'Không thể tải hàng đợi đơn cấp phát.'}</Alert>
            <Button type="button" variant="secondary" size="sm" onClick={onRetry}>
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Thử lại
            </Button>
          </div>
        )}

        {!isPending && !isError && entries.length === 0 && (
          <p className="py-8 text-center text-xs text-sub">
            Không có đơn nào ở trạng thái này. Hãy chọn tab khác hoặc kiểm tra từ khóa.
          </p>
        )}

        {!isPending && !isError && entries.length > 0 && (
          <div className="space-y-2">
            <PharmacyQueueTable
              entries={entries}
              selectedPrescriptionId={selectedId}
              onSelectPrescription={(entry) => onSelectOrder(entry.prescriptionCode)}
            />
            {onRequestReticket
              ? items
                  .filter((item) => canRequestNewPharmacyTicket(item) && item.visitCode.trim())
                  .map((item) => (
                    <div
                      key={`reticket-${item.id}`}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50/60 px-3 py-2"
                      data-testid={`reticket-row-${item.prescriptionCode}`}
                    >
                      <span className="text-[11px] font-semibold text-amber-900">
                        Đơn {item.prescriptionCode} — vé hàng đợi đã đóng, cần số mới để phát thuốc.
                      </span>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => onRequestReticket(item)}
                      >
                        <Ticket className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Lấy số thuốc mới</span>
                      </Button>
                    </div>
                  ))
              : null}
          </div>
        )}
      </CardContent>

      {!isPending && !isError && (
        <div className="flex items-center justify-between border-t border-border px-6 py-2.5">
          <span className="text-[11px] text-sub">
            Trang {page}/{totalPages} • {totalCount} đơn
          </span>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={page <= 1}
              onClick={() => onPageChange(page - 1)}
            >
              Trước
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={page >= totalPages}
              onClick={() => onPageChange(page + 1)}
            >
              Sau
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}
