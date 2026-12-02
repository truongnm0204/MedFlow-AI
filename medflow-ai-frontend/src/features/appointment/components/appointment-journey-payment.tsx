import { useQueryClient } from '@tanstack/react-query';
import { QrCode, Wallet } from 'lucide-react';
import { useState } from 'react';

import { formatVnd } from '@/features/payment/utils/payment-format';
import { PaymentQrModal } from '@/shared/components/journey';

import type { AppointmentJourneyPaymentDto } from '../types/appointment-journey.types';

const STAGE_LABELS: Record<string, string> = {
  EXAM: 'phí khám',
  CLS: 'cận lâm sàng',
  MEDICINE: 'tiền thuốc',
};

interface AppointmentJourneyPaymentBlockProps {
  payment: AppointmentJourneyPaymentDto;
  visitCode: string;
  className?: string;
}

/**
 * Khối "Cần thanh toán" của journey — chỉ đọc `payment` BE tính sẵn.
 *
 * Không tự suy stage/số tiền từ charges; nếu `qrAvailable=false` thì hiện `reason` thay vì nút.
 * Thanh toán xong invalidate timeline/journey/charges để BE kịp cấp STT CLS/thuốc.
 */
export function AppointmentJourneyPaymentBlock({
  payment,
  visitCode,
  className = '',
}: AppointmentJourneyPaymentBlockProps) {
  const queryClient = useQueryClient();
  const [qrOpen, setQrOpen] = useState(false);
  const visit = visitCode.trim();
  const outstanding = payment.outstandingAmount > 0 ? payment.outstandingAmount : 0;
  const qrChargeIds = payment.charges
    .filter((charge) => charge.canPayByQr)
    .map((charge) => charge.chargeId);
  const canPay = payment.qrAvailable && outstanding > 0 && qrChargeIds.length > 0 && Boolean(visit);
  const reason = payment.reason?.trim() ?? '';
  const stageLabel = (payment.stage && STAGE_LABELS[payment.stage]) || 'viện phí';

  const handlePaid = () => {
    void queryClient.invalidateQueries({ queryKey: ['visit-charges', visitCode] });
    void queryClient.invalidateQueries({ queryKey: ['visits', 'timeline'] });
    void queryClient.invalidateQueries({ queryKey: ['appointments'] });
    void queryClient.invalidateQueries({ queryKey: ['appointment'] });
  };

  // Không còn gì phải trả thì ẩn cả khối, không hiện 0đ.
  if (outstanding <= 0) return null;

  return (
    <div
      data-testid="journey-payment"
      className={`mt-3 rounded-xl border border-amber-200 bg-amber-50/60 p-3 ${className}`}
    >
      <p
        data-testid="journey-payment-title"
        className="flex items-center gap-1.5 text-xs font-extrabold text-ink"
      >
        <Wallet className="h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden="true" />
        <span>Cần thanh toán {stageLabel}</span>
      </p>

      {payment.charges.length > 0 ? (
        <ul className="mt-1.5 space-y-1 text-[11px]">
          {payment.charges.map((charge) => {
            const name =
              charge.serviceName?.trim() || charge.chargeType.trim() || 'Khoản phí chưa đặt tên';
            return (
              <li
                key={charge.chargeId}
                data-testid="journey-payment-charge"
                className="flex items-baseline justify-between gap-2"
              >
                <span className="min-w-0 truncate font-semibold text-ink">{name}</span>
                {charge.outstandingAmount > 0 ? (
                  <span className="shrink-0 font-mono text-xs font-bold text-ink">
                    {formatVnd(charge.outstandingAmount)}
                  </span>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}

      {outstanding > 0 ? (
        <p
          data-testid="journey-payment-total"
          className="mt-2 flex items-center justify-between border-t border-amber-200 pt-2 text-[11px] font-semibold text-sub"
        >
          <span>Tổng còn phải trả</span>
          <span className="font-mono text-sm font-extrabold text-ink">
            {formatVnd(outstanding)}
          </span>
        </p>
      ) : null}

      {canPay ? (
        <button
          type="button"
          data-testid="journey-payment-pay"
          onClick={() => setQrOpen(true)}
          className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-xs font-bold text-white transition-colors hover:bg-primary-dark sm:w-auto"
        >
          <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Thanh toán QR</span>
        </button>
      ) : reason ? (
        <p
          data-testid="journey-payment-reason"
          className="mt-2 text-[11px] font-medium text-amber-800"
        >
          {reason}
        </p>
      ) : null}

      {canPay ? (
        <PaymentQrModal
          open={qrOpen}
          title={`Thanh toán ${stageLabel}`}
          amount={outstanding}
          visitChargeIds={qrChargeIds}
          visitIdOrCode={visit}
          qrEndpoint={payment.qrEndpoint}
          onClose={() => setQrOpen(false)}
          onPaid={handlePaid}
        />
      ) : null}
    </div>
  );
}
