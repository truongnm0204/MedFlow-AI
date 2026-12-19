import { useState } from 'react';
import { Banknote } from 'lucide-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';

import { formatVnd } from '@/features/payment/utils/payment-format';
import { getErrorMessage } from '@/shared/lib/get-error-message';
import { Alert } from '@/shared/ui/alert';
import { Button } from '@/shared/ui/button';
import { Modal } from '@/shared/ui/modal';
import { toast } from '@/shared/ui/toast';

import { collectReceptionCashPaymentApi } from '../api/reception-cash-payment.api';

interface CheckInExamFeeCashModalProps {
  open: boolean;
  visitIdOrCode: string;
  patientName: string;
  amount: number;
  chargeIds: number[];
  onClose: () => void;
  onPaid: () => void;
}

function newIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `cash-exam-${crypto.randomUUID()}`;
  }
  return `cash-exam-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Thu tiền mặt phí khám ngay tại bước check-in, dùng đúng visitChargeIds của dòng EXAMINATION. */
export function CheckInExamFeeCashModal({
  open,
  visitIdOrCode,
  patientName,
  amount,
  chargeIds,
  onClose,
  onPaid,
}: CheckInExamFeeCashModalProps) {
  const queryClient = useQueryClient();
  const [errorText, setErrorText] = useState<string | null>(null);
  const [idempotencyKey] = useState(newIdempotencyKey);

  const collectMutation = useMutation({
    mutationFn: () =>
      collectReceptionCashPaymentApi(visitIdOrCode, {
        visitChargeIds: chargeIds,
        idempotencyKey,
        notes: 'Thu phí khám tại quầy check-in',
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ['reception-visit-charges', visitIdOrCode],
      });
      onPaid();
      onClose();
    },
    onError: (error) => {
      const message = getErrorMessage(error, 'Không thu được tiền mặt.');
      setErrorText(message);
      // Toast sống ngoài vòng đời modal — realtime refetch unmount không nuốt lỗi.
      toast.error(message);
    },
  });

  return (
    <Modal open={open} onClose={onClose} maxWidth="max-w-md">
      <div className="space-y-4 p-6">
        <div className="flex items-center gap-2.5">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-amber-200 bg-amber-50 text-amber-700">
            <Banknote className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-base font-bold text-ink">Thu tiền mặt phí khám</h2>
            <p className="text-xs text-sub">{patientName}</p>
          </div>
        </div>

        <div className="rounded-xl border border-border bg-canvas p-4 text-sm">
          <div className="flex items-center justify-between">
            <span className="text-sub">Số tiền thu</span>
            <span className="text-lg font-extrabold text-ink">{formatVnd(amount)}</span>
          </div>
          <p className="mt-1 font-mono text-[11px] text-sub">Lượt khám: {visitIdOrCode}</p>
        </div>

        {errorText ? <Alert tone="error">{errorText}</Alert> : null}

        <div className="flex justify-end gap-2">
          <Button variant="secondary" size="sm" type="button" onClick={onClose}>
            Huỷ
          </Button>
          <Button
            variant="primary"
            size="sm"
            type="button"
            loading={collectMutation.isPending}
            onClick={() => {
              setErrorText(null);
              collectMutation.mutate();
            }}
          >
            Xác nhận đã thu tiền
          </Button>
        </div>
      </div>
    </Modal>
  );
}
