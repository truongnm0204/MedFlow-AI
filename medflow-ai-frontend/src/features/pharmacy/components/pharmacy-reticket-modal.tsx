import { useRef } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Ticket } from 'lucide-react';

import {
  enrollVisitQueueApi,
  QUEUE_ENROLLMENT_ERROR_LABELS,
  queueEnrollmentErrorCode,
} from '@/shared/api/queue-enrollments.api';
import { getErrorMessage } from '@/shared/lib/get-error-message';
import { Alert } from '@/shared/ui/alert';
import { Button } from '@/shared/ui/button';
import { Modal } from '@/shared/ui/modal';
import { toast } from '@/shared/ui/toast';

export interface PharmacyReticketTarget {
  visitCode: string;
  patientName?: string | null;
  oldTicketNo?: string | null;
}

export interface PharmacyReticketModalProps {
  open: boolean;
  target: PharmacyReticketTarget | null;
  onClose: () => void;
}

function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().slice(0, 48);
  }
  return `reticket-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * #1008 — Xác nhận lấy số thuốc mới cho đơn đã trả tiền, chưa phát, vé cũ đã đóng.
 * Idempotency key được giữ cố định cho cùng một visit trong phiên modal:
 * bấm 2 lần không sinh 2 vé (BE trả idempotentReplay).
 */
export function PharmacyReticketModal({ open, target, onClose }: PharmacyReticketModalProps) {
  const queryClient = useQueryClient();
  const idempotencyKeysRef = useRef<Record<string, string>>({});
  const mutation = useMutation({
    mutationFn: async (visitCode: string) => {
      if (!idempotencyKeysRef.current[visitCode]) {
        idempotencyKeysRef.current[visitCode] = generateIdempotencyKey();
      }
      return enrollVisitQueueApi(visitCode, {
        target: 'PHARMACY',
        note: 'Lấy số thuốc mới tại quầy nhà thuốc',
        idempotencyKey: idempotencyKeysRef.current[visitCode],
      });
    },
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['pharmacy', 'dispense-queue'] });
      void queryClient.invalidateQueries({ queryKey: ['pharmacy', 'dispense-context'] });
      void queryClient.invalidateQueries({ queryKey: ['appointment', 'journey'] });
      // Sau khi BE canonical theo queueType (#1111/#1112), queueNumber luôn đi kèm ticketNo
      // canonical (P###) — nhánh số trần là dead code, tuyệt đối không hiện số trần gây hiểu nhầm.
      // Đồng nhất nguyên tắc diagnosticOrderTicketLabel: không có vé canonical -> "Chưa cấp số".
      const ticket = res.ticketNo?.trim() || 'Chưa cấp số';
      toast.success(
        `Đã lấy số thuốc mới: STT ${ticket}${res.idempotentReplay ? ' (vé đã cấp trước đó)' : ''}.`,
        'Lấy số thuốc mới',
      );
      onClose();
    },
  });

  const errorCode = mutation.error ? queueEnrollmentErrorCode(mutation.error) : null;
  const errorMessage = mutation.isError
    ? ((errorCode ? QUEUE_ENROLLMENT_ERROR_LABELS[errorCode] : null) ??
      getErrorMessage(mutation.error, 'Không lấy được số thuốc mới. Vui lòng thử lại.'))
    : null;

  const handleConfirm = () => {
    const visitCode = target?.visitCode?.trim();
    if (!visitCode || mutation.isPending) return;
    mutation.mutate(visitCode);
  };

  return (
    <Modal open={open} onClose={onClose} maxWidth="max-w-md">
      <div className="space-y-4 p-6 font-sans text-ink">
        <div className="flex items-center gap-2">
          <Ticket className="h-5 w-5 text-primary" aria-hidden="true" />
          <h2 className="text-base font-bold text-navy">Lấy số thuốc mới</h2>
        </div>

        <p className="text-xs text-sub">
          Đơn thuốc của{' '}
          <strong className="text-ink">{target?.patientName?.trim() || 'bệnh nhân'}</strong> đã trả
          tiền nhưng vé hàng đợi cũ
          {target?.oldTicketNo?.trim() ? ` (${target.oldTicketNo.trim()})` : ''} đã đóng. Xác nhận
          lấy số mới tại quầy nhà thuốc để tiếp tục cấp phát.
        </p>

        {errorMessage ? <Alert tone="error">{errorMessage}</Alert> : null}

        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="secondary" size="sm" onClick={onClose}>
            Hủy
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            loading={mutation.isPending}
            onClick={handleConfirm}
          >
            <Ticket className="h-4 w-4" aria-hidden="true" />
            <span>Xác nhận lấy số mới</span>
          </Button>
        </div>
      </div>
    </Modal>
  );
}
