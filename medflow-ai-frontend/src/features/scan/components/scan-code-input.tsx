import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { ScanLine, Search } from 'lucide-react';

import { Button } from '@/shared/ui/button';

import { extractScanCode, INVALID_SCAN_CODE_MESSAGE } from '../utils/extract-scan-code';

export interface ScanCodeInputProps {
  /** Gọi khi đã trích được CODE hợp lệ. Input giữ khoá `readOnly` tới khi promise settle. */
  onScan: (code: string) => void | Promise<void>;
  /** Autofocus khi vào trang (mặc định bật). */
  autoFocus?: boolean;
  /** Khoá ô nhập từ bên ngoài (vd đang tải dữ liệu khác). */
  readOnly?: boolean;
  className?: string;
  inputId?: string;
  /** Thu gọn cho header nhiều nút (bảng điều khiển hàng đợi / CLS). */
  compact?: boolean;
}

const DUPLICATE_WINDOW_MS = 2_000;

function isEditableElement(element: Element | null): boolean {
  if (!element || !(element instanceof HTMLElement)) return false;
  return (
    element.tagName === 'INPUT' ||
    element.tagName === 'TEXTAREA' ||
    element.tagName === 'SELECT' ||
    element.isContentEditable
  );
}

/**
 * Ô "Quét mã" dùng chung cho máy quét USB (gõ như bàn phím + Enter).
 * - Autofocus; F2 đưa focus về ô, nhưng không giành focus khi modal đang mở hoặc đang gõ ô khác.
 * - Không khớp regex → báo lỗi và KHÔNG gọi API; chỉ trích CODE, không điều hướng theo URL quét được.
 * - Chống double-submit: khoá bằng ref + readOnly (giữ focus), bỏ qua cùng mã trong 2 giây, xong xoá ô.
 */
export const ScanCodeInput = forwardRef<HTMLInputElement, ScanCodeInputProps>(
  function ScanCodeInput(
    {
      onScan,
      autoFocus = true,
      readOnly = false,
      className = '',
      inputId = 'scan-code-input',
      compact = false,
    },
    forwardedRef,
  ) {
    const inputRef = useRef<HTMLInputElement>(null);
    const lockRef = useRef(false);
    const lastScanRef = useRef<{ code: string; at: number } | null>(null);
    const [value, setValue] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useImperativeHandle(forwardedRef, () => inputRef.current as HTMLInputElement, []);

    useEffect(() => {
      if (!autoFocus) return;
      if (document.querySelector('[role="dialog"]')) return;
      inputRef.current?.focus();
    }, [autoFocus]);

    useEffect(() => {
      const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key !== 'F2') return;
        // Không giành focus khi modal đang mở.
        if (document.querySelector('[role="dialog"]')) return;
        // Không giành focus khi nhân viên đang gõ ở ô khác.
        const active = document.activeElement;
        if (isEditableElement(active) && active !== inputRef.current) return;

        event.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
      };

      window.addEventListener('keydown', handleKeyDown);
      return () => window.removeEventListener('keydown', handleKeyDown);
    }, []);

    const handleSubmit = async (event: React.FormEvent) => {
      event.preventDefault();
      if (lockRef.current) return;

      const raw = value.trim();
      if (!raw) return;

      const code = extractScanCode(raw);
      if (!code) {
        setError(INVALID_SCAN_CODE_MESSAGE);
        inputRef.current?.select();
        return;
      }

      const now = Date.now();
      const last = lastScanRef.current;
      if (last && last.code === code && now - last.at < DUPLICATE_WINDOW_MS) {
        setValue('');
        return;
      }

      lockRef.current = true;
      lastScanRef.current = { code, at: now };
      setBusy(true);
      setError(null);
      try {
        await onScan(code);
      } finally {
        // "xong thì xoá ô" — kể cả khi tra cứu lỗi, lần quét sau vẫn sạch.
        setValue('');
        lockRef.current = false;
        setBusy(false);
      }
    };

    const locked = busy || readOnly;

    return (
      <div className={`relative ${compact ? 'w-72' : 'w-[21rem]'} max-w-full ${className}`}>
        <form className="flex items-end gap-2" onSubmit={(event) => void handleSubmit(event)}>
          <div className="min-w-0 flex-1">
            <label
              htmlFor={inputId}
              className="block text-[10px] font-semibold uppercase tracking-wide text-sub"
            >
              Quét mã
            </label>
            <div className="relative mt-1">
              <ScanLine
                className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                ref={inputRef}
                id={inputId}
                value={value}
                onChange={(event) => {
                  setValue(event.target.value);
                  if (error) setError(null);
                }}
                readOnly={locked}
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                enterKeyHint="search"
                placeholder="Quét / dán link phiếu (F2)"
                aria-label="Quét mã"
                aria-invalid={!!error}
                className={`h-9 w-full rounded-lg border bg-white pl-8 pr-2 font-mono text-[11px] text-ink shadow-sm placeholder:font-sans placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-primary/30
                  ${locked ? 'border-border bg-canvas text-sub' : 'border-border focus:border-primary'}
                  ${error ? 'border-danger focus:ring-danger/30' : ''}`}
              />
            </div>
          </div>
          <Button
            type="submit"
            size="sm"
            loading={busy}
            className="h-9 shrink-0 px-2.5"
            aria-label="Tra cứu mã"
            title="Tra cứu mã"
          >
            {!busy && <Search className="h-3.5 w-3.5" aria-hidden="true" />}
          </Button>
        </form>
        {error && (
          <p
            role="alert"
            className="absolute left-0 top-full z-20 mt-1 w-72 rounded-lg border border-rose-200 bg-white px-2.5 py-2 text-[11px] font-medium leading-snug text-rose-700 shadow-lg"
          >
            {error}
          </p>
        )}
      </div>
    );
  },
);
ScanCodeInput.displayName = 'ScanCodeInput';
