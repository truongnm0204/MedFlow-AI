import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, BadgeCheck, Banknote, QrCode, RefreshCw } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';

import { useVisitPaymentSettlement } from '@/features/payment/hooks/use-visit-payment-settlement';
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
import type { CheckInExaminationFee } from '../types/checkin.types';
import { resolveExaminationFee, type ExaminationFeeState } from '../utils/examination-fee';
import { CheckInExamFeeCashModal } from './checkin-exam-fee-cash-modal';

interface CheckInExamFeeStepProps {
  visitIdOrCode: string;
  patientName: string;
  patientCode?: string;
  /** Contract fix/exam-fee-gate: ưu tiên cờ BE; null/thiếu mới đọc visit charges (legacy). */
  isExaminationFeePaid?: boolean | null;
  examinationFee?: CheckInExaminationFee | null;
  /** Phụ huynh dùng cờ này để khoá nút chuyển sang Chờ khám/routing. */
  onGateChange: (ready: boolean, reason: string | null) => void;
  /** Sau khi thu tiền thành công (QR/cash) để phụ huynh refetch check-in result/journey. */
  onPaid?: () => void;
}

/**
 * Thứ tự nguồn trạng thái:
 * 1. `isExaminationFeePaid === true` -> đã trả.
 * 2. `isExaminationFeePaid === false` -> chưa trả; tiền ưu tiên `examinationFee.amount`,
 *    thiếu mới rơi về charge EXAMINATION (legacy).
 * 3. null/thiếu -> đọc visit charges như trước.
 * Không suy "đã trả" từ `unpaidAmount` của khoản khác.
 */
function resolveCheckInFeeState(
  chargesFee: ExaminationFeeState,
  isExaminationFeePaid: boolean | null | undefined,
  examinationFee: CheckInExaminationFee | null | undefined,
  settledLocally: boolean,
): ExaminationFeeState {
  if (settledLocally || isExaminationFeePaid === true) {
    return { kind: 'paid', amount: 0, chargeIds: [], reason: null };
  }
  if (isExaminationFeePaid !== false) return chargesFee;

  const amount =
    examinationFee?.outstandingAmount ??
    examinationFee?.amount ??
    (chargesFee.kind === 'unpaid' ? chargesFee.amount : null);
  if (amount === null) {
    return { kind: 'unknown', amount: 0, chargeIds: [], reason: 'Chưa có dữ liệu phí khám' };
  }

  const rawChargeId = examinationFee?.chargeId;
  const numericChargeId =
    typeof rawChargeId === 'number' && Number.isFinite(rawChargeId)
      ? rawChargeId
      : typeof rawChargeId === 'string' && rawChargeId.trim()
        ? Number(rawChargeId)
        : null;
  const chargeIds =
    chargesFee.chargeIds.length > 0
      ? chargesFee.chargeIds
      : numericChargeId !== null && Number.isFinite(numericChargeId)
        ? [numericChargeId]
        : [];

  return { kind: 'unpaid', amount, chargeIds, reason: 'Chưa thanh toán phí khám' };
}

/**
 * Bước thu phí khám ngay sau check-in. Không bịa trạng thái: đọc đúng dòng
 * EXAMINATION từ visit charges; thiếu dữ liệu thì khoá và báo gap.
 */
export function CheckInExamFeeStep({
  visitIdOrCode,
  patientName,
  patientCode,
  isExaminationFeePaid,
  examinationFee,
  onGateChange,
  onPaid,
}: CheckInExamFeeStepProps) {
  const [qrOpen, setQrOpen] = useState(false);
  const [cashOpen, setCashOpen] = useState(false);
  const [settledLocally, setSettledLocally] = useState(false);
  const queryClient = useQueryClient();

  const chargesQuery = useVisitPaymentSettlement(
    visitIdOrCode,
    ['reception-visit-charges', visitIdOrCode],
    fetchReceptionVisitChargesApi,
    {
      enabled: Boolean(visitIdOrCode),
      additionalInvalidateKeys: [
        ['reception', 'examination-queue'],
        ['reception', 'dashboard-summary'],
        ['visit-charges', visitIdOrCode],
        ['appointments'],
      ],
    },
  );

  const chargesFee = resolveExaminationFee(chargesQuery.data, chargesQuery.isError);
  const fee = resolveCheckInFeeState(
    chargesFee,
    isExaminationFeePaid,
    examinationFee,
    settledLocally,
  );
  const ready = fee.kind === 'paid';

  useEffect(() => {
    onGateChange(ready, ready ? null : (fee.reason ?? 'Đang kiểm tra phí khám...'));
  }, [onGateChange, ready, fee.reason]);

  const refetchCharges = chargesQuery.refetch;
  const refetch = useCallback(() => {
    void refetchCharges();
  }, [refetchCharges]);

  const handlePaid = useCallback(() => {
    setSettledLocally(true);
    void refetchCharges();
    void queryClient.invalidateQueries({ queryKey: ['visit-charges', visitIdOrCode] });
    void queryClient.invalidateQueries({ queryKey: ['reception-visit-charges', visitIdOrCode] });
    void queryClient.invalidateQueries({ queryKey: ['appointments'] });
    onPaid?.();
  }, [onPaid, queryClient, refetchCharges, visitIdOrCode]);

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
          onPaid={handlePaid}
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
          onPaid={handlePaid}
        />
      ) : null}

      {patientCode ? (
        <p className="mt-2 font-mono text-[10px] text-sub">Mã bệnh nhân: {patientCode}</p>
      ) : null}
    </section>
  );
}
