import { Banknote, CheckCircle2, RefreshCw } from 'lucide-react';
import { useState, type FormEvent } from 'react';

import { Alert } from '@/shared/ui/alert';
import { Button } from '@/shared/ui/button';
import { Input } from '@/shared/ui/input';
import { Modal } from '@/shared/ui/modal';

import { formatVnd } from '@/features/payment/utils/payment-format';

import { useCollectPharmacyCashMutation } from '../hooks/use-pharmacy-charges';

interface MedicineChargeCashModalProps {
  visitIdOrCode: string;
  rxCode?: string;
  chargeIds: number[];
  totalDue: number;
  onClose: () => void;
  /** Tải lại danh sách khoản thu; trả về true khi đã hết khoản phải thu. */
  onCheckPayment: () => Promise<boolean>;
}

function createIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function MedicineChargeCashModal({
  visitIdOrCode,
  rxCode,
  chargeIds,
  totalDue,
  onClose,
  onCheckPayment,
}: MedicineChargeCashModalProps) {
  const [notes, setNotes] = useState('');
  const [idempotencyKey] = useState(createIdempotencyKey);
  const [isChecking, setIsChecking] = useState(false);
  const mutation = useCollectPharmacyCashMutation(visitIdOrCode, rxCode);
  const result = mutation.data;
  const error = mutation.error;

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (mutation.isPending || chargeIds.length === 0) return;
    const trimmedNotes = notes.trim();
    mutation.mutate({
      visitChargeIds: chargeIds,
      idempotencyKey,
      ...(trimmedNotes ? { notes: trimmedNotes } : {}),
    });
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
    <Modal open onClose={onClose} maxWidth="max-w-md">
      <form onSubmit={handleSubmit}>
        <div className="border-b border-border px-6 py-4 pr-14">
          <h2 className="flex items-center gap-1.5 text-sm font-bold text-ink">
            <Banknote className="h-4 w-4 text-primary" aria-hidden="true" />
            <span>Thu tiền mặt tiền thuốc</span>
          </h2>
          <p className="mt-0.5 text-xs text-sub">
            Xác nhận đã nhận đủ tiền mặt cho {chargeIds.length} khoản thuốc trước khi bàn giao.
          </p>
        </div>

        <div className="space-y-4 px-6 py-5">
          <div className="rounded-xl border border-border bg-canvas px-4 py-3">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-sub">
              Số tiền cần thu
            </p>
            <p className="mt-0.5 text-2xl font-extrabold text-ink">{formatVnd(totalDue)}</p>
          </div>

          {result ? (
            <Alert tone="success">
              <p className="font-semibold">
                Đã thu {formatVnd(result.amount)} — mã phiếu thu {result.paymentCode}.
              </p>
              {result.isIdempotentReplay ? (
                <p className="mt-1">
                  Giao dịch đã được ghi nhận trước đó. Hệ thống phát lại kết quả, không thu lặp tiền
                  của bệnh nhân.
                </p>
              ) : (
                <p className="mt-1">Hệ thống đã ghi nhận thanh toán và mở khóa bàn giao thuốc.</p>
              )}
            </Alert>
          ) : (
            <>
              <label className="flex flex-col gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-700">
                  Ghi chú (không bắt buộc)
                </span>
                <Input
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  placeholder="Ví dụ: bệnh nhân thanh toán đủ tại quầy"
                  disabled={mutation.isPending}
                  maxLength={255}
                />
              </label>

              {error ? (
                <div role="alert">
                  <Alert tone="error">
                    <p>{error.message}</p>
                    <button
                      type="button"
                      onClick={() => void handleCheckPayment()}
                      disabled={isChecking}
                      className="mt-2 inline-flex items-center gap-1 text-[11px] font-semibold underline disabled:opacity-60"
                    >
                      <RefreshCw className="h-3 w-3" aria-hidden="true" />
                      <span>Kiểm tra lại danh sách khoản thu</span>
                    </button>
                  </Alert>
                </div>
              ) : null}
            </>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-border px-6 py-4">
          {result ? (
            <Button type="button" variant="primary" size="sm" onClick={onClose}>
              Đóng
            </Button>
          ) : (
            <>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={onClose}
                disabled={mutation.isPending}
              >
                Hủy
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="sm"
                loading={mutation.isPending}
                disabled={chargeIds.length === 0}
                className="gap-1.5"
              >
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                <span>Xác nhận thu tiền</span>
              </Button>
            </>
          )}
        </div>
      </form>
    </Modal>
  );
}
