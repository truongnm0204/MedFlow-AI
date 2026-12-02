import { AlertTriangle, CreditCard, RefreshCw, Stethoscope, UserRound } from 'lucide-react';

import { Alert } from '@/shared/ui/alert';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Card, CardContent, CardHeader } from '@/shared/ui/card';

import { formatVnd } from '@/features/payment/utils/payment-format';

import { MedicineChargePanel } from '../components/medicine-charge-panel';
import { paymentLabel, paymentTone } from '../dispense-workbench.logic';
import type {
  DispenseContext,
  DispensePaymentInfo,
  DispenseQueueItem,
} from '../types/dispense-workbench.types';

interface StepReviewPaymentProps {
  queueItem: DispenseQueueItem | null;
  context?: DispenseContext;
  payment: DispensePaymentInfo;
  isUnpriced: boolean;
  canCollectPayment: boolean;
  visitId: string;
  isLoading: boolean;
  isError: boolean;
  errorMessage?: string;
  nextLockReason: string | null;
  onRetry: () => void;
  onPaymentChecked: () => void;
  onNext: () => void;
}

/** Bước 1 — kiểm tra đơn, thanh toán theo KHOẢN THUỐC; UNPRICED không coi là miễn phí. */
export function StepReviewPayment({
  queueItem,
  context,
  payment,
  isUnpriced,
  canCollectPayment,
  visitId,
  isLoading,
  isError,
  errorMessage,
  nextLockReason,
  onRetry,
  onPaymentChecked,
  onNext,
}: StepReviewPaymentProps) {
  if (isLoading) {
    return (
      <p
        role="status"
        className="rounded-2xl border border-border bg-white p-6 text-center text-xs text-sub"
      >
        Đang tải thông tin đơn thuốc...
      </p>
    );
  }

  if (isError || !context) {
    return (
      <div role="alert" className="space-y-3">
        <Alert tone="error">{errorMessage || 'Không thể tải thông tin đơn thuốc.'}</Alert>
        <Button type="button" variant="secondary" size="sm" onClick={onRetry}>
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Thử lại
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-wrap items-center justify-between gap-2 py-3.5">
          <div className="flex items-center gap-2">
            <UserRound className="h-4 w-4 text-primary" aria-hidden="true" />
            <h2 className="text-sm font-bold text-navy">1. Kiểm tra đơn &amp; thanh toán</h2>
          </div>
          <Badge tone={paymentTone(payment)}>{paymentLabel(payment)}</Badge>
        </CardHeader>
        <CardContent className="space-y-3 text-xs">
          <div className="grid grid-cols-1 gap-3 rounded-xl border border-border bg-canvas p-3.5 sm:grid-cols-2">
            <div>
              <p className="text-sub">Bệnh nhân</p>
              <p className="font-bold text-navy">
                {context.patient.fullName || queueItem?.patientName || 'Chưa cập nhật'}
              </p>
              <p className="font-mono text-[11px] text-sub">
                {context.patient.patientCode || '—'} • STT quầy: {queueItem?.ticketNo || '—'}
              </p>
            </div>
            <div>
              <p className="text-sub">Lượt khám</p>
              <p className="font-mono font-semibold text-ink">
                {context.visitCode || visitId || '—'}
              </p>
              <p className="text-[11px] text-sub">
                <Stethoscope className="mr-1 inline h-3.5 w-3.5 text-primary" aria-hidden="true" />
                Mã đơn: {context.prescriptionCode || queueItem?.prescriptionCode || '—'}
              </p>
              <p className="text-[11px] text-sub">
                {context.doctorName || 'Chưa cập nhật bác sĩ'}
                {context.departmentRoom ? ` • ${context.departmentRoom}` : ''}
              </p>
            </div>
          </div>

          <ul className="divide-y divide-border rounded-xl border border-border">
            {context.items.map((item) => (
              <li
                key={`${item.prescriptionItemId ?? item.orderIndex}`}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-ink">
                    {String(item.orderIndex).padStart(2, '0')}. {item.drugName}
                  </p>
                  <p className="text-[11px] text-sub">{item.dosageForm}</p>
                  <p className="text-[11px] text-sky-700">{item.usageInstruction || '—'}</p>
                </div>
                <span className="font-mono font-bold text-navy">
                  {item.prescribedQty} {item.unit}
                </span>
              </li>
            ))}
          </ul>

          <div className="space-y-1.5 rounded-xl border border-border px-3.5 py-3">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-sub">
                <CreditCard className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                Tiền thuốc
              </span>
              <span className="font-mono font-bold text-navy">{formatVnd(payment.total)}</span>
            </div>
            <div className="flex items-center justify-between text-[11px] text-sub">
              <span>Đã thu</span>
              <span className="font-mono">{formatVnd(payment.paid)}</span>
            </div>
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-ink">Còn phải thu</span>
              <span className="font-mono text-base font-black text-primary">
                {formatVnd(payment.unpaid)}
              </span>
            </div>
          </div>

          {isUnpriced && (
            <Alert tone="error">
              <span className="flex items-center gap-1.5 font-bold">
                <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                Chưa có giá — báo bộ phận bảng giá
              </span>
            </Alert>
          )}
        </CardContent>
      </Card>

      {!isUnpriced && canCollectPayment && visitId && (
        <MedicineChargePanel
          visitIdOrCode={visitId}
          rxCode={context.prescriptionCode}
          onPaymentChecked={onPaymentChecked}
        />
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border bg-white px-4 py-3">
        <span className="text-[11px] font-semibold text-sub">
          {nextLockReason
            ? `Chưa thể sang bước 2: ${nextLockReason}`
            : 'Đủ điều kiện sang bước soạn thuốc.'}
        </span>
        <Button type="button" onClick={onNext} disabled={Boolean(nextLockReason)}>
          Tiếp tục soạn thuốc
        </Button>
      </div>
    </div>
  );
}
