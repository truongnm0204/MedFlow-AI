import { Ban, FileText, X } from 'lucide-react';
import { useEffect } from 'react';

import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';

import { paymentLabel, paymentTone } from '../dispense-workbench.logic';
import type { DispenseContext, DispenseQueueItem } from '../types/dispense-workbench.types';
import type { PreparePrescriptionContext } from '../types/prepare-medicine.types';

interface DispenseOrderDrawerProps {
  open: boolean;
  item: DispenseQueueItem | null;
  context?: DispenseContext;
  prepare?: PreparePrescriptionContext;
  canMarkNotCollected?: boolean;
  onMarkNotCollected?: () => void;
  onClose: () => void;
}

/** Drawer chi tiết đơn — chỉ đọc dữ liệu đã có, thao tác đóng đơn do page truyền vào. */
export function DispenseOrderDrawer({
  open,
  item,
  context,
  prepare,
  canMarkNotCollected = false,
  onMarkNotCollected,
  onClose,
}: DispenseOrderDrawerProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const items = prepare?.items ?? [];
  const payment = context?.payment ?? item?.payment;

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true">
      <button
        type="button"
        aria-label="Đóng chi tiết đơn"
        onClick={onClose}
        className="absolute inset-0 bg-navy/40 backdrop-blur-[1px]"
      />
      <aside className="relative flex h-full w-full max-w-md flex-col overflow-y-auto bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-bold text-ink">
              <FileText className="h-4 w-4 text-primary" aria-hidden="true" />
              Chi tiết đơn thuốc
            </h2>
            <p className="mt-0.5 font-mono text-[11px] text-sub">
              {item?.prescriptionCode || context?.prescriptionCode || 'Chưa chọn đơn'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="rounded-lg p-1.5 text-sub transition-colors hover:bg-slate-100 hover:text-ink"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {!item ? (
          <p className="px-5 py-6 text-xs text-sub">Chưa chọn đơn thuốc.</p>
        ) : (
          <div className="space-y-4 px-5 py-4 text-xs">
            <div className="grid grid-cols-2 gap-3 rounded-xl border border-border bg-canvas p-3.5">
              <div>
                <p className="text-sub">Bệnh nhân</p>
                <p className="font-bold text-navy">{item.patientName}</p>
                <p className="font-mono text-[11px] text-sub">STT: {item.ticketNo || '—'}</p>
              </div>
              <div>
                <p className="text-sub">Lượt khám</p>
                <p className="font-mono font-semibold text-ink">{item.visitId ?? '—'}</p>
                <p className="text-[11px] text-sub">Mã đơn: {item.prescriptionCode}</p>
              </div>
              <div>
                <p className="text-sub">Thanh toán thuốc</p>
                {payment && <Badge tone={paymentTone(payment)}>{paymentLabel(payment)}</Badge>}
              </div>
              <div>
                <p className="text-sub">Trạng thái cấp phát</p>
                <p className="font-semibold text-navy">{context?.status || '—'}</p>
              </div>
            </div>

            {context?.stock.shortages.length ? (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] font-semibold text-rose-700">
                Thiếu tồn kho: {context.stock.shortages.map((s) => s.drugName).join(', ')}
              </div>
            ) : null}

            <div>
              <h3 className="mb-2 font-bold text-navy">Danh sách thuốc ({items.length})</h3>
              {items.length === 0 ? (
                <p className="text-sub">Chưa tải được chi tiết dòng thuốc.</p>
              ) : (
                <ul className="divide-y divide-border rounded-xl border border-border">
                  {items.map((line) => (
                    <li key={line.id} className="px-3 py-2.5">
                      <div className="font-semibold text-ink">{line.drugName}</div>
                      <div className="text-[11px] text-sub">
                        {line.dosageForm} • SL kê {line.prescribedQty} {line.unit}
                      </div>
                      <div className="font-mono text-[11px] text-primary">
                        Lô {line.selectedBatchCode || 'chưa chọn'} • {line.usageInstruction}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {canMarkNotCollected && onMarkNotCollected ? (
              <div className="rounded-xl border border-rose-200 bg-rose-50/60 p-3">
                <p className="font-bold text-ink">Người bệnh không lấy thuốc tại viện</p>
                <p className="mt-0.5 text-[11px] text-sub">
                  Đóng đơn sau khi đã/đang soạn thuốc. Thao tác này không thể hoàn tác.
                </p>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="mt-2 border-rose-200 text-danger hover:bg-rose-50"
                  onClick={onMarkNotCollected}
                >
                  <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                  Không lấy thuốc tại viện
                </Button>
              </div>
            ) : null}
          </div>
        )}
      </aside>
    </div>
  );
}
