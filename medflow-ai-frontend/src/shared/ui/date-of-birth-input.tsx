import { Calendar } from 'lucide-react';
import { useEffect, useId, useState } from 'react';

import {
  formatIsoToVn,
  formatIsoToVnLong,
  isValidIsoDate,
  maskVnDateInput,
  parseVnToIso,
} from '@/shared/lib/dob';

interface DateOfBirthInputProps {
  id?: string;
  label?: string;
  /** Giá trị ISO `yyyy-MM-dd` (chuẩn gửi API). */
  value?: string;
  error?: string;
  required?: boolean;
  disabled?: boolean;
  onChange: (iso: string) => void;
  onBlur?: () => void;
  name?: string;
}

/**
 * Ô ngày sinh nhập theo `dd/MM/yyyy` CỐ ĐỊNH, không phụ thuộc locale trình duyệt
 * (khác `<input type="date">` hiển thị MM/dd trên en-US). Hiển thị dòng xác nhận
 * dạng chữ ngay dưới ô; giá trị trả ra `onChange` luôn là ISO `yyyy-MM-dd`.
 */
export function DateOfBirthInput({
  id,
  label = 'Ngày sinh',
  value = '',
  error,
  required,
  disabled,
  onChange,
  onBlur,
  name,
}: DateOfBirthInputProps) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const [text, setText] = useState(() => formatIsoToVn(value));

  // Đồng bộ khi giá trị ISO bên ngoài thay đổi (ví dụ mở form sửa hồ sơ).
  useEffect(() => {
    if (!value) return;
    if (value === parseVnToIso(text)) return;
    if (isValidIsoDate(value)) setText(formatIsoToVn(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const handleChange = (raw: string) => {
    const masked = maskVnDateInput(raw);
    setText(masked);
    onChange(parseVnToIso(masked) ?? '');
  };

  const internalIso = parseVnToIso(text);
  const confirmation = internalIso ? formatIsoToVnLong(internalIso) : '';

  return (
    <div className="flex w-full flex-col gap-2">
      {label && (
        <label
          htmlFor={inputId}
          className="text-xs font-semibold tracking-wide text-slate-700 uppercase"
        >
          {label}
        </label>
      )}
      <div className="relative">
        <span className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5 text-slate-400">
          <Calendar className="h-4 w-4" aria-hidden="true" />
        </span>
        <input
          id={inputId}
          name={name}
          type="text"
          inputMode="numeric"
          autoComplete="bday"
          placeholder="dd/mm/yyyy"
          required={required}
          disabled={disabled}
          value={text}
          onChange={(event) => handleChange(event.target.value)}
          onBlur={onBlur}
          aria-invalid={!!error}
          className={`w-full rounded-lg border bg-white py-3 pr-4 pl-10 text-sm text-slate-900 shadow-sm placeholder:text-slate-400 focus:ring-2 focus:outline-none focus:ring-primary/40 ${
            error ? 'border-danger focus:ring-danger/30' : 'border-border'
          }`}
        />
      </div>
      {error ? (
        <p className="text-xs text-danger">{error}</p>
      ) : (
        confirmation && <p className="text-xs text-slate-500">{confirmation}</p>
      )}
    </div>
  );
}
