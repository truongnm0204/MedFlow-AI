import { useMutation, useQueryClient } from '@tanstack/react-query';
import { QrCode, Stethoscope, UserCheck } from 'lucide-react';
import { useState, type FormEvent } from 'react';

import { getErrorMessage } from '@/shared/lib/get-error-message';
import { Alert } from '@/shared/ui/alert';
import { Button } from '@/shared/ui/button';
import { Modal } from '@/shared/ui/modal';
import { toast } from '@/shared/ui/toast';

import { confirmVisitPresenceApi } from '../api/return-coordination.api';
import type {
  ConfirmVisitPresenceResponse,
  VisitQueueEnrollmentTicketDto,
} from '../types/return-coordination.types';

export interface ConfirmVisitPresenceTarget {
  visitCode: string;
  patientName?: string | null;
  ticketNo?: string | null;
  roomCode?: string | null;
}

export interface ConfirmVisitPresenceModalProps {
  open: boolean;
  target: ConfirmVisitPresenceTarget;
  onClose: () => void;
  onConfirmed: (ticket: VisitQueueEnrollmentTicketDto) => void;
}

type PresenceMethod = 'QR' | 'NURSE';

const NOTE_MAX_LENGTH = 500;

const METHOD_OPTIONS: ReadonlyArray<{
  value: PresenceMethod;
  label: string;
  description: string;
  icon: typeof QrCode;
}> = [
  {
    value: 'QR',
    label: 'Quét QR tại phòng',
    description: 'Bệnh nhân quét mã QR tại phòng khám để xác nhận đã đến.',
    icon: QrCode,
  },
  {
    value: 'NURSE',
    label: 'Điều dưỡng xác nhận',
    description: 'Điều dưỡng/lễ tân xác nhận trực tiếp bệnh nhân đang có mặt tại phòng.',
    icon: Stethoscope,
  },
];

export function ConfirmVisitPresenceModal({
  open,
  target,
  onClose,
  onConfirmed,
}: ConfirmVisitPresenceModalProps) {
  const queryClient = useQueryClient();
  const [method, setMethod] = useState<PresenceMethod>('QR');
  const [note, setNote] = useState('');

  const mutation = useMutation<
    ConfirmVisitPresenceResponse,
    unknown,
    { method: PresenceMethod; note?: string }
  >({
    mutationFn: (payload) => confirmVisitPresenceApi(target.visitCode, payload),
    onSuccess: (ticket) => {
      void queryClient.invalidateQueries({ queryKey: ['reception', 'examination-queue'] });
      void queryClient.invalidateQueries({ queryKey: ['return-coordination-context'] });
      void queryClient.invalidateQueries({ queryKey: ['queue-entry-status', target.visitCode] });
      toast.success(
        `Đã xác nhận có mặt cho ${target.patientName ?? 'bệnh nhân'} tại phòng${
          target.roomCode ? ` ${target.roomCode}` : ''
        }.`,
        'Xác nhận có mặt',
      );
      onConfirmed(ticket);
    },
    onError: (error) => {
      // Toast sống ngoài vòng đời modal — realtime refetch unmount không nuốt lỗi.
      toast.error(
        getErrorMessage(error, 'Không thể xác nhận có mặt. Vui lòng thử lại.'),
        'Xác nhận có mặt thất bại',
      );
    },
  });

  const noteTooLong = note.length > NOTE_MAX_LENGTH;
  const apiError = mutation.isError
    ? getErrorMessage(mutation.error, 'Không thể xác nhận có mặt. Vui lòng thử lại.')
    : null;

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (noteTooLong) return;
    const trimmed = note.trim();
    mutation.mutate({ method, note: trimmed ? trimmed : undefined });
  }

  return (
    <Modal open={open} onClose={onClose} maxWidth="max-w-lg">
      <form
        onSubmit={handleSubmit}
        noValidate
        aria-labelledby="confirm-visit-presence-title"
        className="space-y-4 p-6"
      >
        <header>
          <h2
            id="confirm-visit-presence-title"
            className="flex items-center gap-2 text-lg font-bold text-navy"
          >
            <UserCheck className="h-5 w-5 text-primary" aria-hidden="true" />
            <span>Xác nhận bệnh nhân có mặt</span>
          </h2>
          <p className="mt-0.5 text-xs text-sub">
            {target.patientName ? `${target.patientName} • ` : ''}
            STT <span className="font-mono font-bold">{target.ticketNo ?? '—'}</span>
            {target.roomCode ? ` • Phòng ${target.roomCode}` : ''} — lượt quay lại chỉ được gọi sau
            khi xác nhận có mặt.
          </p>
        </header>

        {apiError ? (
          <div role="alert">
            <Alert tone="error">{apiError}</Alert>
          </div>
        ) : null}

        <fieldset>
          <legend className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-navy">
            Phương thức xác nhận
          </legend>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {METHOD_OPTIONS.map((option) => {
              const Icon = option.icon;
              const selected = method === option.value;
              return (
                <label
                  key={option.value}
                  className={`flex cursor-pointer flex-col gap-1 rounded-xl border p-3 text-left transition-colors ${
                    selected
                      ? 'border-primary bg-sky-50/70 ring-2 ring-primary/30'
                      : 'border-border bg-white hover:border-primary/60'
                  }`}
                >
                  <span className="flex items-center gap-2 text-sm font-bold text-ink">
                    <input
                      type="radio"
                      name="presence-method"
                      value={option.value}
                      checked={selected}
                      onChange={() => setMethod(option.value)}
                      className="size-4"
                    />
                    <Icon className="h-4 w-4 text-primary" aria-hidden="true" />
                    {option.label}
                  </span>
                  <span className="text-[11px] leading-relaxed text-sub">{option.description}</span>
                </label>
              );
            })}
          </div>
        </fieldset>

        <div>
          <label
            htmlFor="presence-note"
            className="mb-1 block text-xs font-semibold uppercase tracking-wide text-navy"
          >
            Ghi chú (tùy chọn)
          </label>
          <textarea
            id="presence-note"
            value={note}
            onChange={(event) => setNote(event.target.value)}
            rows={2}
            aria-invalid={noteTooLong}
            className="w-full rounded-lg border border-border bg-canvas px-3 py-2 text-sm text-ink"
            placeholder="vd: Bệnh nhân quét QR tại cửa phòng 102"
          />
          <div className="mt-1 flex items-center justify-between text-[11px]">
            <span className={noteTooLong ? 'font-semibold text-rose-600' : 'text-sub'}>
              {noteTooLong ? 'Ghi chú tối đa 500 ký tự.' : 'Tối đa 500 ký tự.'}
            </span>
            <span className="font-mono text-sub">
              {note.length}/{NOTE_MAX_LENGTH}
            </span>
          </div>
        </div>

        <div className="flex justify-end gap-2 border-t border-border pt-3">
          <Button type="button" variant="ghost" onClick={onClose}>
            Đóng
          </Button>
          <Button type="submit" disabled={noteTooLong} loading={mutation.isPending}>
            <UserCheck className="h-4 w-4" aria-hidden="true" />
            Xác nhận có mặt
          </Button>
        </div>
      </form>
    </Modal>
  );
}
