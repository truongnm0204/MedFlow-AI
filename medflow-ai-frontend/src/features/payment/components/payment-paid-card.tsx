import { CheckCircle2, ReceiptText } from 'lucide-react';

import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';

import { formatPaidAt, formatVnd } from '../utils/payment-format';

interface PaymentPaidCardProps {
  amount: number | null;
  paidAt: string | null;
  reference: string | null;
  onViewReceipt?: () => void;
}

export function PaymentPaidCard({
  amount,
  paidAt,
  reference,
  onViewReceipt,
}: PaymentPaidCardProps) {
  return (
    <Card className="p-6">
      <div className="flex items-start gap-3">
        <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-emerald-600" aria-hidden="true" />
        <div>
          <h2 className="text-lg font-extrabold text-ink">Đã thanh toán</h2>
          <p className="mt-1 text-sm text-sub">
            Hệ thống đã nhận được khoản chuyển khoản cho lượt khám này.
          </p>
        </div>
      </div>

      <dl className="mt-5 grid gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 sm:grid-cols-2">
        <div>
          <dt className="text-[11px] font-semibold uppercase tracking-wide text-emerald-800">
            Số tiền
          </dt>
          <dd className="mt-0.5 text-lg font-extrabold text-emerald-900">{formatVnd(amount)}</dd>
        </div>
        <div>
          <dt className="text-[11px] font-semibold uppercase tracking-wide text-emerald-800">
            Thời điểm
          </dt>
          <dd className="mt-0.5 text-sm font-semibold text-emerald-900">{formatPaidAt(paidAt)}</dd>
        </div>
        {reference ? (
          <div className="sm:col-span-2">
            <dt className="text-[11px] font-semibold uppercase tracking-wide text-emerald-800">
              Mã giao dịch ngân hàng
            </dt>
            <dd className="mt-0.5 truncate font-mono text-xs font-semibold text-emerald-900">
              {reference}
            </dd>
          </div>
        ) : null}
      </dl>

      {onViewReceipt ? (
        <div className="mt-4 flex justify-end">
          <Button type="button" variant="secondary" size="sm" onClick={onViewReceipt}>
            <ReceiptText className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Xem biên nhận</span>
          </Button>
        </div>
      ) : null}
    </Card>
  );
}
