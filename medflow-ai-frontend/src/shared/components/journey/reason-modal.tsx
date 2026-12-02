import { useId, useState } from 'react';

import { Alert } from '@/shared/ui/alert';
import { Button } from '@/shared/ui/button';
import { Modal } from '@/shared/ui/modal';

export interface ReasonModalProps {
  open: boolean;
  title: string;
  description?: string;
  label: string;
  placeholder?: string;
  confirmText: string;
  minLength?: number;
  maxLength?: number;
  busy?: boolean;
  errorMessage?: string;
  onClose: () => void;
  onConfirm: (reason: string) => void;
}

/**
 * Modal nhập lý do dùng chung: huỷ lịch, qua lượt, không lấy thuốc, từ chối CLS.
 * Chỉ gửi lý do đã trim và đủ độ dài tối thiểu; nút xác nhận khoá khi chưa đủ.
 */
export function ReasonModal({
  open,
  title,
  description,
  label,
  placeholder,
  confirmText,
  minLength = 5,
  maxLength = 500,
  busy = false,
  errorMessage,
  onClose,
  onConfirm,
}: ReasonModalProps) {
  const [reason, setReason] = useState('');
  const [prevOpen, setPrevOpen] = useState(open);
  const inputId = useId();
  const titleId = useId();
  const hintId = useId();

  // Mở lại modal = phiên nhập mới; reset ngay trong render thay vì effect.
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) setReason('');
  }

  const trimmed = reason.trim();
  const tooShort = trimmed.length < minLength;
  const canSubmit = !busy && !tooShort;
  const lengthLabel = `${reason.length}/${maxLength}`;

  return (
    <Modal open={open} onClose={onClose} maxWidth="max-w-md">
      <form
        className="space-y-4 p-6"
        onSubmit={(event) => {
          event.preventDefault();
          if (canSubmit) onConfirm(trimmed);
        }}
      >
        <div className="space-y-1 pr-6">
          <h2 id={titleId} className="text-base font-bold text-ink">
            {title}
          </h2>
          {description ? <p className="text-xs leading-relaxed text-sub">{description}</p> : null}
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor={inputId}
            className="text-xs font-semibold uppercase tracking-wide text-ink"
          >
            {label}
          </label>
          <textarea
            id={inputId}
            value={reason}
            rows={4}
            maxLength={maxLength}
            placeholder={placeholder}
            aria-describedby={hintId}
            onChange={(event) => setReason(event.target.value)}
            className="w-full resize-none rounded-lg border border-border bg-white px-3.5 py-3 text-sm text-ink shadow-sm placeholder:text-sub/70 focus:outline-none focus:ring-2 focus:ring-primary/40"
          />
          <div className="flex items-center justify-between gap-2 text-[11px] text-sub">
            <span id={hintId}>Tối thiểu {minLength} ký tự.</span>
            <span className="font-mono">{lengthLabel}</span>
          </div>
        </div>

        {errorMessage ? <Alert tone="error">{errorMessage}</Alert> : null}

        <div className="flex justify-end gap-2 pt-1">
          <Button variant="secondary" size="md" type="button" disabled={busy} onClick={onClose}>
            Hủy
          </Button>
          <Button variant="primary" size="md" type="submit" disabled={!canSubmit} loading={busy}>
            {confirmText}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
