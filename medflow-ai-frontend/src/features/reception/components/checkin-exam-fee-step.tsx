import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, BadgeCheck, Banknote, QrCode, RefreshCw } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';

import { PaymentQrModal } from '@/shared/components/journey';
import { formatVnd } from '@/features/payment/utils/payment-format';
import { getErrorMessage } from '@/shared/lib/get-error-message';
import { Alert } from '@/shared/ui/alert';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Spinner } from '@/shared/ui/spinner';

import {
  fetchReceptionVisitChargesApi,
  generateReceptionQrPaymentApi,
} from '../api/reception-cash-payment.api';
import { resolveExaminationFee } from '../utils/examination-fee';
import { CheckInExamFeeCashModal } from './checkin-exam-fee-cash-modal';

interface CheckInExamFeeStepProps {
  visitIdOrCode: string;
  patientName: string;
  patientCode?: string;
  /** Phụ huynh dùng cờ này để khoá nút chuyển sang Chờ khám/routing. */
  onGateChange: (ready: boolean, reason: string | null) => void;
}

/**
 * Bước thu phí khám ngay sau check-in. Không bịa trạng thái: đọc đúng dòng
 * EXAMINATION từ visit charges; thiếu dữ liệu thì khoá và báo gap.
 */
export function CheckInExamFeeStep({
  visitIdOrCode,
  patientName,
  patientCode,
  onGateChange,
}: CheckInExamFeeStepProps) {
  const [qrOpen, setQrOpen] = useState(false);
  const [cashOpen, setCashOpen] = useState(false);

  const chargesQuery = useQuery({
    queryKey: ['reception-visit-charges', visitIdOrCode],
    queryFn: () => fetchReceptionVisitChargesApi(visitIdOrCode),
    enabled: Boolean(visitIdOrCode),
    retry: false,
    refetchInterval: (query) => {
      const fee = resolveExaminationFee(query.state.data);
      return fee.kind === 'paid' ? false : 5000;
    },
  });

  const fee = resolveExaminationFee(chargesQuery.data, chargesQuery.isError);
  const ready = fee.kind === 'paid';

  useEffect(() => {
    onGateChange(ready, ready ? null : (fee.reason ?? 'Đang kiểm tra phí khám...'));
  }, [onGateChange, ready, fee.reason]);

  const refetch = useCallback(() => {
    void chargesQuery.refetch();
  }, [chargesQuery]);

  return (
    <section
      data-testid="checkin-exam-fee-step"
      aria-label="Phí khám tại check-in"
      className="mx-auto max-w-lg rounded-2xl border border-border bg-white p-4 text-left"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-extrabold text-ink">Phí khám</h3>
          <p className="mt-0.5 text-[11px] text-sub">
            Bắt buộc thanh toán trước khi chuyển sang Chờ khám.
          </p>
        </div>
        <Badge tone={fee.kind === 'paid' ? 'emerald' : fee.kind === 'unpaid' ? 'amber' : 'slate'}>
          {fee.kind === 'paid'
            ? 'Đã thanh toán'
            : fee.kind === 'unpaid'
              ? 'Chưa thanh toán'
              : fee.kind === 'loading'
                ? 'Đang kiểm tra'
                : 'Thiếu dữ liệu'}
        </Badge>
      </div>

      {fee.kind === 'loading' ? (
        <div
          role="status"
          className="mt-3 flex items-center gap-2 rounded-xl border border-border bg-canvas px-3 py-2 text-xs font-semibold text-sub"
        >
          <Spinner className="h-3.5 w-3.5" />
          Đang kiểm tra phí khám...
        </div>
      ) : null}

      {fee.kind === 'unknown' ? (
        <div data-testid="checkin-exam-fee-unknown" className="mt-3 space-y-2">
          <Alert tone="warning">
            <span className="font-bold">Chưa có dữ liệu phí khám. </span>
            Không thể chuyển sang Chờ khám cho đến khi có khoản phí khám.
            {chargesQuery.isError ? ` ${getErrorMessage(chargesQuery.error)}` : ''}
          </Alert>
          <Button variant="secondary" size="sm" type="button" onClick={refetch}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Kiểm tra lại
          </Button>
        </div>
      ) : null}

      {fee.kind === 'paid' ? (
        <div
          data-testid="checkin-exam-fee-paid"
          className="mt-3 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2.5 text-xs font-semibold text-emerald-800"
        >
          <BadgeCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
          Đã thanh toán phí khám. Có thể chuyển sang Chờ khám.
        </div>
      ) : null}

      {fee.kind === 'unpaid' ? (
        <div data-testid="checkin-exam-fee-unpaid" className="mt-3 space-y-3">
          <div className="flex items-center justify-between rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2.5">
            <span className="flex items-center gap-1.5 text-xs font-bold text-amber-800">
              <AlertTriangle className="h-4 w-4" aria-hidden="true" />
              Chưa thanh toán phí khám
            </span>
            <span className="text-sm font-extrabold text-ink">{formatVnd(fee.amount)}</span>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" size="sm" type="button" onClick={() => setQrOpen(true)}>
              <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
              Thanh toán QR
            </Button>
            <Button variant="secondary" size="sm" type="button" onClick={() => setCashOpen(true)}>
              <Banknote className="h-3.5 w-3.5" aria-hidden="true" />
              Thu tiền mặt
            </Button>
          </div>
        </div>
      ) : null}

      {fee.kind === 'unpaid' && qrOpen ? (
        <PaymentQrModal
          open
          title="Thanh toán phí khám"
          amount={fee.amount}
          visitChargeIds={fee.chargeIds}
          visitIdOrCode={visitIdOrCode}
          loadCharges={fetchReceptionVisitChargesApi}
          createQrPayment={generateReceptionQrPaymentApi}
          onClose={() => setQrOpen(false)}
          onPaid={refetch}
        />
      ) : null}

      {fee.kind === 'unpaid' && cashOpen ? (
        <CheckInExamFeeCashModal
          open
          visitIdOrCode={visitIdOrCode}
          patientName={patientName}
          amount={fee.amount}
          chargeIds={fee.chargeIds}
          onClose={() => setCashOpen(false)}
          onPaid={refetch}
        />
      ) : null}

      {patientCode ? (
        <p className="mt-2 font-mono text-[10px] text-sub">Mã bệnh nhân: {patientCode}</p>
      ) : null}
    </section>
  );
}
