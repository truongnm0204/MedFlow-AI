import { FileSearch, ShieldAlert } from 'lucide-react';

import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Modal } from '@/shared/ui/modal';

import {
  type PaymentExceptionDto,
  paymentExceptionCategoryLabel,
  paymentExceptionStatusLabel,
  refundMethodLabel,
} from '../types/payment-exception.types';
import { formatPaidAt, formatVnd } from '@/features/payment/utils/payment-format';

interface PaymentExceptionDetailModalProps {
  open: boolean;
  exception: PaymentExceptionDto | null;
  onClose: () => void;
  onResolve?: (exception: PaymentExceptionDto) => void;
}

function DetailField({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[10px] font-semibold uppercase tracking-wide text-sub">{label}</dt>
      <dd className="mt-0.5 break-words font-semibold text-ink">{value}</dd>
    </div>
  );
}

export function PaymentExceptionDetailModal({
  open,
  exception,
  onClose,
  onResolve,
}: PaymentExceptionDetailModalProps) {
  if (!exception) return null;

  const isOpen = exception.status === 'OPEN';

  return (
    <Modal open={open} onClose={onClose} maxWidth="max-w-2xl">
      <div className="max-h-[90vh] space-y-4 overflow-y-auto p-6" aria-label="Chi tiết ngoại lệ">
        <div className="flex items-start justify-between gap-3 pr-8">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-amber-200 bg-amber-50 text-amber-700">
              <ShieldAlert className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-base font-bold text-navy">Chi tiết ngoại lệ thanh toán</h2>
              <p className="font-mono text-xs font-semibold text-primary">
                {exception.exceptionCode}
              </p>
            </div>
          </div>
          <Badge tone={isOpen ? 'amber' : 'emerald'}>
            {paymentExceptionStatusLabel(exception.status)}
          </Badge>
        </div>

        <dl className="grid grid-cols-1 gap-3 rounded-xl border border-border bg-canvas p-4 text-xs sm:grid-cols-2">
          <DetailField
            label="Phân loại"
            value={paymentExceptionCategoryLabel(exception.category)}
          />
          <DetailField
            label="Số tiền"
            value={`${formatVnd(exception.amount)} (${exception.currency})`}
          />
          <DetailField label="Lượt khám" value={exception.visitCode ?? '—'} />
          <DetailField
            label="Khoản phí"
            value={exception.visitChargeId !== null ? `#${exception.visitChargeId}` : '—'}
          />
          <DetailField label="Thanh toán" value={exception.paymentCode ?? '—'} />
          <DetailField label="Cổng thanh toán" value={exception.gatewayExternalId ?? '—'} />
          <DetailField label="Mở lúc" value={formatPaidAt(exception.openedAt)} />
          <DetailField label="Người mở" value={exception.openedByStaffName ?? '—'} />
          <div className="sm:col-span-2">
            <DetailField label="Lý do" value={exception.reason} />
          </div>
          {exception.resolvedAt ? (
            <>
              <DetailField label="Xử lý lúc" value={formatPaidAt(exception.resolvedAt)} />
              <DetailField label="Người xử lý" value={exception.resolvedByStaffName ?? '—'} />
              <DetailField
                label="Hình thức hoàn"
                value={refundMethodLabel(exception.resolutionMethod)}
              />
              <DetailField label="Số tiền hoàn" value={formatVnd(exception.refundAmount)} />
              <DetailField label="Mã chứng từ" value={exception.refundReceiptCode ?? '—'} />
              <DetailField label="Hoàn lúc" value={formatPaidAt(exception.refundedAt)} />
              <div className="sm:col-span-2">
                <DetailField label="Ghi chú xử lý" value={exception.resolutionNote ?? '—'} />
              </div>
            </>
          ) : null}
        </dl>

        <div className="flex items-start gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-[11px] text-slate-700">
          <FileSearch className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
          <span>
            Giao dịch gốc và chứng từ cổng thanh toán không bị xóa. Mọi thao tác hoàn tiền được lưu
            vết trên ngoại lệ để đối soát.
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-border pt-4">
          <Button type="button" variant="secondary" onClick={onClose}>
            Đóng
          </Button>
          {isOpen && onResolve ? (
            <Button type="button" variant="primary" onClick={() => onResolve(exception)}>
              Xử lý hoàn tiền
            </Button>
          ) : null}
        </div>
      </div>
    </Modal>
  );
}
