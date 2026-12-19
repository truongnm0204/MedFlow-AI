import { Megaphone } from 'lucide-react';
import { useId, useState } from 'react';

import { Alert } from '@/shared/ui/alert';
import { Button } from '@/shared/ui/button';
import { Modal } from '@/shared/ui/modal';
import { toast } from '@/shared/ui/toast';

import { useCallQueueEntryMutation } from '../hooks/use-doctor-assigned-queue';
import type { DoctorAssignedQueueEntryDto } from '../types/doctor-assigned-queue.types';
import {
  MANUAL_CALL_NOTE_MAX_LENGTH,
  resolveManualCallAvailability,
  resolveManualCallErrorMessage,
} from '../utils/doctor-assigned-queue-entry';

export interface ManualCallQueueEntryControlProps {
  entry: DoctorAssignedQueueEntryDto;
}

/**
 * Nút "Gọi" từng lượt + modal xác nhận có ghi chú.
 * DTO hàng đợi không có `canCall`, nên chỉ khóa theo trạng thái đã biết;
 * server vẫn là nguồn quyết định cuối (409 khi chưa trả phí/không còn gọi được).
 */
export function ManualCallQueueEntryControl({ entry }: ManualCallQueueEntryControlProps) {
  const noteId = useId();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [errorText, setErrorText] = useState<string | null>(null);
  const [noteError, setNoteError] = useState<string | null>(null);
  const callMutation = useCallQueueEntryMutation();
  const availability = resolveManualCallAvailability(entry);

  const close = () => {
    setOpen(false);
    setErrorText(null);
    setNoteError(null);
  };

  const handleConfirm = async () => {
    const trimmedNote = note.trim();
    if (trimmedNote.length > MANUAL_CALL_NOTE_MAX_LENGTH) {
      setNoteError(`Ghi chú tối đa ${MANUAL_CALL_NOTE_MAX_LENGTH} ký tự.`);
      return;
    }
    setNoteError(null);
    setErrorText(null);
    try {
      const result = await callMutation.mutateAsync({
        idOrCode: entry.id,
        note: trimmedNote || undefined,
      });
      const ticketNo = result.ticketNo || entry.ticketNo || '—';
      const roomName = result.room.name ?? entry.roomName ?? '—';
      toast.success(`Đã gọi ${ticketNo} – Phòng ${roomName}`);
      setNote('');
      setOpen(false);
    } catch (error) {
      const message = resolveManualCallErrorMessage(error);
      setErrorText(message);
      // Hàng đợi realtime có thể thay thế/xóa dòng entry (QueueChanged refetch) làm unmount
      // cả dialog trước khi bác sĩ đọc lỗi — toast đảm bảo lỗi không bao giờ bị nuốt mất.
      toast.error(message);
    }
  };

  return (
    <>
      <span className="inline-flex items-center gap-1.5">
        <button
          type="button"
          disabled={!availability.canCall}
          title={availability.disabledReason ?? undefined}
          aria-label={`Gọi bệnh nhân ${entry.patientName} (phiếu ${entry.ticketNo})`}
          onClick={(event) => {
            event.stopPropagation();
            if (!availability.canCall) return;
            setErrorText(null);
            setNoteError(null);
            setOpen(true);
          }}
          onKeyDown={(event) => event.stopPropagation()}
          className="inline-flex items-center gap-1 rounded-lg border border-border bg-white px-2.5 py-1 text-xs font-semibold text-navy transition-colors hover:bg-canvas disabled:cursor-not-allowed disabled:opacity-60"
        >
          <Megaphone className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
          <span>Gọi</span>
        </button>
        {availability.disabledReason && (
          <span className="text-[10px] font-medium text-sub">{availability.disabledReason}</span>
        )}
      </span>

      <Modal open={open} onClose={close} maxWidth="max-w-md">
        <div className="space-y-4 p-6">
          <div>
            <h2 className="text-sm font-bold text-navy">Gọi bệnh nhân vào phòng</h2>
            <p className="mt-1 text-xs text-sub">
              Phiếu <span className="font-mono font-bold text-navy">{entry.ticketNo}</span> •{' '}
              {entry.patientName} • {entry.roomName}
            </p>
          </div>

          <label className="block text-xs font-semibold text-ink" htmlFor={noteId}>
            Ghi chú (tùy chọn)
          </label>
          <textarea
            id={noteId}
            value={note}
            onChange={(event) => {
              setNote(event.target.value);
              setNoteError(null);
            }}
            rows={3}
            maxLength={MANUAL_CALL_NOTE_MAX_LENGTH}
            placeholder="Ví dụ: gọi bệnh nhân vào phòng 102"
            className="w-full rounded-xl border border-border bg-white px-3 py-2 text-xs text-ink placeholder:text-sub focus:border-primary focus:outline-none"
          />
          {noteError && (
            <p role="alert" className="text-[11px] font-semibold text-rose-600">
              {noteError}
            </p>
          )}

          {errorText && (
            <div role="alert">
              <Alert tone="error">{errorText}</Alert>
            </div>
          )}

          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={close}
              disabled={callMutation.isPending}
            >
              Hủy
            </Button>
            <Button
              type="button"
              size="sm"
              loading={callMutation.isPending}
              onClick={() => void handleConfirm()}
            >
              Xác nhận gọi
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}
