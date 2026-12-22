import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';

import { PaymentQrCard } from '@/features/payment/components/payment-qr-card';
import { useCreateQrPaymentMutation } from '@/features/payment/hooks/use-create-qr-payment';
import { useRemainingMs } from '@/features/payment/hooks/use-remaining-ms';
import { useVisitChargesQuery } from '@/features/payment/hooks/use-visit-charges';
import { useVisitPaymentSettlement } from '@/features/payment/hooks/use-visit-payment-settlement';
import type {
  GenerateQrPaymentRequest,
  QrPaymentResponseDto,
  VisitChargesResponseDto,
} from '@/features/payment/types/payment.types';
import { PAYMENT_QR_TTL_MS, formatVnd } from '@/features/payment/utils/payment-format';
import { apiClient } from '@/shared/lib/axios';
import { getErrorMessage } from '@/shared/lib/get-error-message';
import { getNowMs } from '@/shared/lib/server-clock';
import { Alert } from '@/shared/ui/alert';
import { Button } from '@/shared/ui/button';
import { Modal } from '@/shared/ui/modal';
import { Spinner } from '@/shared/ui/spinner';

export interface PaymentQrModalProps {
  open: boolean;
  title?: string;
  amount: number;
  visitChargeIds?: number[] | null;
  idempotencyKey?: string | null;
  /**
   * API hiện có sinh QR theo LƯỢT KHÁM (`/patients/visits/{idOrCode}/payments/qr`).
   * Thiếu mã lượt thì không thể gọi API — modal báo rõ thay vì bịa giao dịch.
   */
  visitIdOrCode?: string | null;
  /**
   * Endpoint BE trả trong `journey.payment.qrEndpoint` (vd `/api/v1/visits/{visitCode}/payments/qr`).
   * apiClient đã có base `/api/v1` nên modal bỏ prefix trước khi gọi; rỗng thì giữ endpoint mặc định.
   */
  qrEndpoint?: string | null;
  /** Nhân viên dùng endpoint reception; mặc định giữ endpoint bệnh nhân. */
  loadCharges?: (visitIdOrCode: string) => Promise<VisitChargesResponseDto>;
  createQrPayment?: (
    visitIdOrCode: string,
    input: GenerateQrPaymentRequest,
  ) => Promise<QrPaymentResponseDto>;
  onClose: () => void;
  onPaid: () => void;
}

async function missingStaffChargesFetcher(): Promise<VisitChargesResponseDto> {
  throw new Error('Thiếu loadCharges cho PaymentQrModal');
}

function createIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `qr-${crypto.randomUUID()}`;
  }
  return `qr-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Chỉ nhận path nội bộ; apiClient base đã là `/api/v1` nên bỏ prefix để khỏi lặp. */
function toRelativeQrPath(endpoint: string | null | undefined): string | null {
  const raw = endpoint?.trim();
  if (!raw || !raw.startsWith('/')) return null;
  return raw.replace(/^\/api\/v1(?=\/)/, '');
}

/**
 * Bọc QR VietQR sẵn có (PaymentQrCard) trong modal, dùng chung cho cổng BN/CLS/thuốc.
 * Tự tạo mã khi mở, tự đóng khi webhook/hệ thống báo đã trả.
 *
 * GAP: BE chỉ thanh toán theo danh sách `visitChargeIds` (từng khoản phí), không có API
 * thanh toán một số tiền tuỳ ý; muốn trả một phần phải chọn đúng khoản phí.
 */
export function PaymentQrModal({
  open,
  title = 'Thanh toán viện phí',
  amount,
  visitChargeIds,
  idempotencyKey,
  visitIdOrCode,
  qrEndpoint,
  loadCharges,
  createQrPayment,
  onClose,
  onPaid,
}: PaymentQrModalProps) {
  const visit = visitIdOrCode?.trim() ?? '';
  const patientChargesQuery = useVisitChargesQuery(visit, { enabled: open && !loadCharges });
  const staffChargesQuery = useVisitPaymentSettlement(
    visit,
    ['reception-visit-charges', visit],
    loadCharges ?? missingStaffChargesFetcher,
    {
      enabled: open && Boolean(visit) && Boolean(loadCharges),
      additionalInvalidateKeys: [
        ['visit-charges', visit],
        ['appointments'],
        ['visits', 'timeline'],
      ],
    },
  );
  const chargesQuery = loadCharges ? staffChargesQuery : patientChargesQuery;
  const createMutation = useCreateQrPaymentMutation(visit);
  const qrPath = toRelativeQrPath(qrEndpoint);
  const endpointMutation = useMutation({
    mutationFn: async (input: GenerateQrPaymentRequest) => {
      if (!qrPath) throw new Error('Thiếu endpoint thanh toán QR');
      const { data } = await apiClient.post<QrPaymentResponseDto>(qrPath, {
        visitChargeIds: input.visitChargeIds,
        idempotencyKey: input.idempotencyKey,
      });
      return data;
    },
  });
  const [staffCreating, setStaffCreating] = useState(false);
  const [qr, setQr] = useState<QrPaymentResponseDto | null>(null);
  const [expiresAt, setExpiresAt] = useState<number | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const startedRef = useRef(false);
  const paidNotifiedRef = useRef(false);
  const remainingMs = useRemainingMs(expiresAt);
  const isExpired = expiresAt !== null && remainingMs === 0;
  const isCreating = createQrPayment
    ? staffCreating
    : qrPath
      ? endpointMutation.isPending
      : createMutation.isPending;

  const startPayment = async () => {
    if (!visit || amount <= 0) return;
    setErrorText(null);
    const input: GenerateQrPaymentRequest = {
      visitChargeIds: visitChargeIds && visitChargeIds.length > 0 ? visitChargeIds : undefined,
      idempotencyKey: idempotencyKey?.trim() || createIdempotencyKey(),
    };
    try {
      let created: QrPaymentResponseDto;
      if (createQrPayment) {
        setStaffCreating(true);
        created = await createQrPayment(visit, input);
        setStaffCreating(false);
      } else if (qrPath) {
        created = await endpointMutation.mutateAsync(input);
      } else {
        created = await createMutation.mutateAsync(input);
      }
      if (created.status?.trim().toUpperCase() === 'PAID') {
        setQr(null);
        onPaid();
        onClose();
        return;
      }
      setQr(created);
      setExpiresAt(getNowMs() + PAYMENT_QR_TTL_MS);
    } catch (error) {
      setStaffCreating(false);
      startedRef.current = false;
      setErrorText(getErrorMessage(error, 'Không tạo được mã QR thanh toán. Vui lòng thử lại.'));
    }
  };

  useEffect(() => {
    if (!open) {
      startedRef.current = false;
      paidNotifiedRef.current = false;
      setQr(null);
      setExpiresAt(null);
      setErrorText(null);
      setStaffCreating(false);
      return;
    }
    if (!visit || amount <= 0 || startedRef.current) return;
    startedRef.current = true;
    void startPayment();
    // startPayment dùng đúng input của lần mở modal; không chạy lại theo identity của props.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, visit, amount]);

  // PAID suy ra từ charges server (settlementStatus/lineSettlementStatus), KHÔNG tin
  // snapshot qr.status lúc tạo. Với QR thanh toán một phần khoản phí (stage CLS...),
  // settlementStatus tổng của lượt vẫn có thể UNPAID nên phải xét đúng các khoản trong QR.
  const isSettlementPaid = useMemo(() => {
    if (qr?.status?.trim().toUpperCase() === 'PAID') return true;
    const data = chargesQuery.data;
    if (!data) return false;
    if (data.settlementStatus === 'PAID') return true;
    const allocatedIds = (qr?.allocations ?? [])
      .map((a) => a.visitChargeId)
      .filter((id): id is number => id != null);
    const targetIds =
      allocatedIds.length > 0 ? new Set(allocatedIds) : new Set(visitChargeIds ?? []);
    if (targetIds.size === 0) return false;
    const lines = data.charges.filter((l) => l.chargeId != null && targetIds.has(l.chargeId));
    if (lines.length === 0) return false;
    return lines.every((l) => {
      const settlement = (l.lineSettlementStatus ?? '').toUpperCase();
      if (['PAID', 'WAIVED', 'CANCELLED', 'PAID_NOT_PERFORMED'].includes(settlement)) {
        return true;
      }
      return (l.paymentStatus ?? '').toUpperCase() === 'PAID';
    });
  }, [chargesQuery.data, qr, visitChargeIds]);

  useEffect(() => {
    if (!open || paidNotifiedRef.current) return;
    if (!isSettlementPaid) return;
    paidNotifiedRef.current = true;
    onPaid();
    onClose();
  }, [open, isSettlementPaid, onPaid, onClose]);

  return (
    <Modal open={open} onClose={onClose} maxWidth="max-w-2xl">
      <div className="space-y-4 p-6">
        <div className="pr-6">
          <h2 className="text-base font-bold text-ink">{title}</h2>
          <p className="mt-0.5 text-xs text-sub">
            Số tiền cần thanh toán: <span className="font-bold text-ink">{formatVnd(amount)}</span>
          </p>
        </div>

        {!visit ? (
          <Alert tone="warning">
            Chưa xác định được lượt khám cho giao dịch này nên chưa thể tạo mã QR. Vui lòng liên hệ
            quầy thu ngân.
          </Alert>
        ) : amount <= 0 ? (
          <Alert tone="success">Không còn khoản phí nào cần thanh toán.</Alert>
        ) : qr ? (
          <PaymentQrCard qr={qr} remainingMs={remainingMs} isExpired={isExpired} />
        ) : isCreating ? (
          <div
            role="status"
            className="flex items-center justify-center gap-2 rounded-xl border border-border bg-canvas px-4 py-8 text-xs font-semibold text-sub"
          >
            <Spinner className="h-4 w-4" />
            Đang tạo mã QR thanh toán...
          </div>
        ) : null}

        {errorText ? <Alert tone="error">{errorText}</Alert> : null}

        {visit && amount > 0 && !qr && !isCreating ? (
          <div className="flex justify-end">
            <Button
              variant="primary"
              size="md"
              type="button"
              onClick={() => {
                if (startedRef.current) return;
                startedRef.current = true;
                void startPayment();
              }}
            >
              Tạo mã QR thanh toán
            </Button>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
