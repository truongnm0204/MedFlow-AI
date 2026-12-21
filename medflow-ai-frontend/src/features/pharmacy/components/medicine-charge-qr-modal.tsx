import { CheckCircle2, Clock, QrCode, RefreshCw } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { Alert } from '@/shared/ui/alert';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Modal } from '@/shared/ui/modal';

import type {
  QrPaymentIssueKind,
  VisitChargesResponse,
} from '@/features/payment/types/payment.types';
import { formatCountdown, formatVnd } from '@/features/payment/utils/payment-format';
import { useRemainingMs } from '@/features/payment/hooks/use-remaining-ms';
import type { VisitPaymentSettlementQuery } from '@/features/payment/hooks/use-visit-payment-settlement';

import { useGeneratePharmacyQrMutation } from '../hooks/use-pharmacy-charges';

interface MedicineChargeQrModalProps {
  visitIdOrCode: string;
  rxCode?: string;
  chargeIds: number[];
  totalDue: number;
  /** Query charges dùng chung của panel (realtime + polling fallback). */
  chargesQuery: VisitPaymentSettlementQuery | { data?: VisitChargesResponse };
  onClose: () => void;
  /** Tải lại danh sách khoản thu; trả về true khi đã hết khoản phải thu. */
  onCheckPayment: () => Promise<boolean>;
}

const ISSUE_KIND_LABELS: Record<QrPaymentIssueKind, string> = {
  CREATED: 'Đã tạo mã mới',
  ADOPTED: 'Dùng mã đang chờ',
  REUSED: 'Dùng lại mã đang chờ',
  ALREADY_PAID: 'Đã thanh toán',
};

function createQrIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `qr-${crypto.randomUUID()}`;
  }
  return `qr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function MedicineChargeQrModal({
  visitIdOrCode,
  rxCode,
  chargeIds,
  totalDue,
  chargesQuery,
  onClose,
  onCheckPayment,
}: MedicineChargeQrModalProps) {
  const [idempotencyKey] = useState(createQrIdempotencyKey);
  const [isChecking, setIsChecking] = useState(false);
  const mutation = useGeneratePharmacyQrMutation(visitIdOrCode, rxCode);
  const startedRef = useRef(false);
  const qr = mutation.data;
  const error = mutation.error;

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    if (chargeIds.length === 0) return;
    mutation.mutate({ visitChargeIds: chargeIds, idempotencyKey });
    // Chỉ tạo mã một lần khi mở modal; các lần làm mới dùng nút riêng.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const normalizedStatus = qr?.status?.trim().toUpperCase() ?? '';

  // Trạng thái PAID derive từ charges (webhook cập nhật qua realtime/polling),
  // KHÔNG từ snapshot qr.status — snapshot không bao giờ đổi sau khi tạo mã.
  const chargesSettlementPaid = useMemo(() => {
    const data = chargesQuery.data;
    if (!data) return false;
    if (data.settlementStatus === 'PAID') return true;
    const targetIds = new Set(chargeIds);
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
  }, [chargesQuery.data, chargeIds]);

  const isAlreadyPaid =
    qr?.issueKind === 'ALREADY_PAID' || normalizedStatus === 'PAID' || chargesSettlementPaid;
  const expiresAtMs = useMemo(() => {
    if (!qr?.expiresAtLocal) return null;
    const parsed = new Date(qr.expiresAtLocal).getTime();
    return Number.isNaN(parsed) ? null : parsed;
  }, [qr?.expiresAtLocal]);
  const remainingMs = useRemainingMs(expiresAtMs);
  const isExpired = expiresAtMs !== null && remainingMs === 0;
  const canRenderQr =
    Boolean(qr?.qrPayload?.trim()) &&
    normalizedStatus === 'PENDING' &&
    !isExpired &&
    !isAlreadyPaid;

  const handleRetry = () => {
    if (chargeIds.length === 0) return;
    mutation.mutate({ visitChargeIds: chargeIds, idempotencyKey });
  };

  const handleCheckPayment = async () => {
    setIsChecking(true);
    try {
      await onCheckPayment();
    } finally {
      setIsChecking(false);
    }
  };

  return (
    <Modal open onClose={onClose} maxWidth="max-w-lg">
      <div className="border-b border-border px-6 py-4 pr-14">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-1.5 text-sm font-bold text-ink">
            <QrCode className="h-4 w-4 text-primary" aria-hidden="true" />
            <span>Mã QR thanh toán tiền thuốc</span>
          </h2>
          {qr ? (
            <Badge tone={isAlreadyPaid ? 'emerald' : isExpired ? 'slate' : 'amber'}>
              {isAlreadyPaid ? 'ĐÃ THANH TOÁN' : isExpired ? 'MÃ ĐÃ HẾT HẠN' : 'CHỜ THANH TOÁN'}
            </Badge>
          ) : null}
        </div>
        <p className="mt-0.5 text-xs text-sub">
          Bệnh nhân quét mã để chuyển khoản đủ {formatVnd(totalDue)} cho tiền thuốc.
        </p>
      </div>

      <div className="space-y-4 px-6 py-5">
        {mutation.isPending ? (
          <p role="status" className="py-8 text-center text-xs text-sub">
            Đang tạo mã QR thanh toán...
          </p>
        ) : null}

        {!mutation.isPending && error ? (
          <div role="alert" className="space-y-3">
            <Alert tone="error">{error.message}</Alert>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="gap-1.5"
                onClick={handleRetry}
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Thử tạo lại mã</span>
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => void handleCheckPayment()}
                loading={isChecking}
              >
                Kiểm tra lại danh sách khoản thu
              </Button>
            </div>
          </div>
        ) : null}

        {qr && !mutation.isPending && !error ? (
          <>
            {isAlreadyPaid ? (
              <Alert tone="success">
                <span className="font-semibold">
                  Các khoản tiền thuốc đã được thanh toán {formatVnd(qr.amount)}.
                </span>{' '}
                Mã phiếu thu {qr.paymentCode ?? chargesQuery.data?.paymentCode ?? '—'}. Có thể đóng
                cửa sổ này và bàn giao thuốc.
              </Alert>
            ) : (
              <div className="grid gap-5 sm:grid-cols-[184px_1fr] sm:items-start">
                <div className="mx-auto flex flex-col items-center gap-2">
                  {canRenderQr ? (
                    <div
                      role="img"
                      aria-label={`Mã QR thanh toán ${qr.paymentCode}`}
                      className="rounded-2xl border border-border bg-white p-3"
                    >
                      <QRCodeSVG value={qr.qrPayload} size={184} level="M" marginSize={0} />
                    </div>
                  ) : (
                    <div className="flex h-[210px] w-[192px] flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-canvas p-4 text-center text-xs text-sub">
                      <Clock className="mb-2 h-6 w-6" aria-hidden="true" />
                      <span className="font-semibold text-navy">Mã QR không còn hiệu lực quét</span>
                      <span className="mt-1 text-[11px]">
                        Vui lòng kiểm tra thanh toán hoặc tạo mã mới.
                      </span>
                    </div>
                  )}
                  <p className="text-xs font-semibold text-sub">VietQR • {qr.bankBin}</p>
                </div>

                <div className="space-y-3">
                  <div className="rounded-xl border border-border bg-canvas px-4 py-3">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-sub">
                      Số tiền cần thanh toán
                    </p>
                    <p className="mt-0.5 text-2xl font-extrabold text-ink">
                      {formatVnd(qr.amount)}
                    </p>
                  </div>

                  <dl className="divide-y divide-border text-xs">
                    <div className="flex items-start justify-between gap-3 py-2">
                      <dt className="text-sub">Chủ tài khoản</dt>
                      <dd className="text-right font-semibold text-ink">{qr.accountName}</dd>
                    </div>
                    <div className="flex items-start justify-between gap-3 py-2">
                      <dt className="text-sub">Số tài khoản</dt>
                      <dd className="font-mono font-semibold text-ink">{qr.accountNumber}</dd>
                    </div>
                    <div className="flex items-start justify-between gap-3 py-2">
                      <dt className="text-sub">Nội dung chuyển khoản</dt>
                      <dd className="text-right font-mono font-bold text-ink">
                        {qr.transferContent}
                      </dd>
                    </div>
                    <div className="flex items-start justify-between gap-3 py-2">
                      <dt className="text-sub">Mã phiếu thu</dt>
                      <dd className="font-mono font-semibold text-ink">{qr.paymentCode}</dd>
                    </div>
                  </dl>

                  <p
                    className={`flex items-center gap-1.5 text-xs font-semibold ${
                      isExpired ? 'text-danger' : 'text-emerald-700'
                    }`}
                    aria-live="polite"
                  >
                    <Clock className="h-4 w-4" aria-hidden="true" />
                    {expiresAtMs === null
                      ? 'Mã có hiệu lực đến khi được thanh toán hoặc thay thế.'
                      : isExpired
                        ? 'Mã QR đã hết hiệu lực. Vui lòng tạo mã mới.'
                        : `Mã hết hạn sau ${formatCountdown(remainingMs)}`}
                  </p>

                  {qr.issueKind === 'REUSED' || qr.issueKind === 'ADOPTED' ? (
                    <p className="text-[11px] text-sub">
                      {ISSUE_KIND_LABELS[qr.issueKind]}: hệ thống đang dùng lại mã QR chờ thanh toán
                      trước đó cho các khoản thuốc này.
                    </p>
                  ) : null}
                </div>
              </div>
            )}

            {qr.allocations && qr.allocations.length > 0 && !isAlreadyPaid ? (
              <div className="rounded-xl border border-border bg-canvas px-3.5 py-2.5 text-xs">
                <p className="font-semibold text-navy">Phân bổ theo khoản thuốc</p>
                <ul className="mt-1.5 space-y-1">
                  {qr.allocations.map((alloc) => (
                    <li
                      key={alloc.visitChargeId}
                      className="flex items-center justify-between gap-2 text-sub"
                    >
                      <span className="truncate">
                        {alloc.serviceName ?? `#${alloc.visitChargeId}`}
                      </span>
                      <span className="shrink-0 font-mono font-semibold text-ink">
                        {formatVnd(alloc.allocatedAmount)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border px-6 py-4">
        <Button type="button" variant="secondary" size="sm" onClick={onClose}>
          Đóng
        </Button>
        {!qr || error ? null : (
          <Button
            type="button"
            variant="primary"
            size="sm"
            className="gap-1.5"
            loading={isChecking}
            onClick={() => void handleCheckPayment()}
          >
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            <span>Kiểm tra thanh toán</span>
          </Button>
        )}
      </div>
    </Modal>
  );
}
