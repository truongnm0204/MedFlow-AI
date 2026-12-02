import { useState } from 'react';
import { Ban } from 'lucide-react';
import { z } from 'zod';

import { Modal } from '@/shared/ui/modal';

const notCollectedSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(5, 'Vui lòng nhập lý do không lấy thuốc (tối thiểu 5 ký tự).')
    .max(500, 'Lý do không được vượt quá 500 ký tự.'),
  note: z
    .string()
    .trim()
    .max(500, 'Ghi chú không được vượt quá 500 ký tự.')
    .optional()
    .transform((value) => value || null),
});

interface NotCollectedModalProps {
  open: boolean;
  prescriptionCode?: string | null;
  isSubmitting?: boolean;
  errorMessage?: string | null;
  onClose: () => void;
  onSubmit: (reason: string, note: string | null) => void;
}

/** Modal lý do "Không lấy thuốc tại viện" — dùng chung cổng bệnh nhân và workbench dược. */
export function NotCollectedModal({
  open,
  prescriptionCode,
  isSubmitting = false,
  errorMessage = null,
  onClose,
  onSubmit,
}: NotCollectedModalProps) {
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);

  const close = () => {
    if (isSubmitting) return;
    setReason('');
    setNote('');
    setValidationError(null);
    onClose();
  };

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = notCollectedSchema.safeParse({ reason, note });
    if (!parsed.success) {
      setValidationError(parsed.error.issues[0]?.message ?? 'Vui lòng nhập lý do hợp lệ.');
      return;
    }
    setValidationError(null);
    onSubmit(parsed.data.reason, parsed.data.note);
  };

  return (
    <Modal open={open} onClose={close} maxWidth="max-w-lg">
      <form onSubmit={handleSubmit} noValidate className="p-6" data-testid="not-collected-modal">
        <div className="flex items-start gap-3 border-b border-border pb-4 pr-8">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-danger">
            <Ban className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-lg font-extrabold text-ink">Xác nhận không lấy thuốc tại viện</h2>
            <p className="mt-0.5 text-xs text-sub">
              Đơn thuốc:{' '}
              <span className="font-mono font-bold text-ink">{prescriptionCode || '—'}</span>
            </p>
          </div>
        </div>

        <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 text-xs text-amber-900">
          Sau khi xác nhận, đơn thuốc được đóng và không thể phát thuốc. Vui lòng ghi rõ lý do để
          lưu vết.
        </div>

        <div className="mt-4">
          <label htmlFor="not-collected-reason" className="block text-xs font-bold text-ink">
            Lý do không lấy thuốc <span className="text-danger">*</span>
          </label>
          <textarea
            id="not-collected-reason"
            rows={3}
            maxLength={500}
            value={reason}
            onChange={(event) => {
              setReason(event.target.value);
              if (validationError) setValidationError(null);
            }}
            placeholder="Nhập lý do (tối thiểu 5 ký tự)..."
            className="mt-1.5 w-full rounded-xl border border-border bg-white p-3 text-xs text-ink placeholder:text-slate-400 focus:border-primary focus:outline-none"
          />
          {validationError ? (
            <p role="alert" className="mt-1.5 text-xs font-semibold text-danger">
              {validationError}
            </p>
          ) : null}
        </div>

        <div className="mt-3">
          <label htmlFor="not-collected-note" className="block text-xs font-bold text-ink">
            Ghi chú (tuỳ chọn)
          </label>
          <textarea
            id="not-collected-note"
            rows={2}
            maxLength={500}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="Thông tin bổ sung cho nhà thuốc..."
            className="mt-1.5 w-full rounded-xl border border-border bg-white p-3 text-xs text-ink placeholder:text-slate-400 focus:border-primary focus:outline-none"
          />
        </div>

        {errorMessage ? (
          <p
            role="alert"
            className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-xs font-semibold text-danger"
          >
            {errorMessage}
          </p>
        ) : null}

        <div className="mt-5 flex items-center justify-end gap-3 border-t border-border pt-4">
          <button
            type="button"
            onClick={close}
            disabled={isSubmitting}
            className="rounded-xl border border-border bg-white px-4 py-2 text-xs font-bold text-ink transition-colors hover:bg-canvas disabled:opacity-60"
          >
            Quay lại
          </button>
          <button
            type="submit"
            disabled={isSubmitting}
            className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white transition-colors hover:bg-rose-700 disabled:opacity-60"
          >
            {isSubmitting ? 'Đang cập nhật...' : 'Xác nhận không lấy thuốc'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
