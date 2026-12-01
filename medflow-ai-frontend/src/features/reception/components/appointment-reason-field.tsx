import { Input } from '@/shared/ui/input';

import { CUSTOM_REASON_PRESET, type AppointmentReasonValue } from '../types/reassign-slot.types';

interface AppointmentReasonFieldProps {
  idPrefix: string;
  label: string;
  presets: readonly string[];
  value: AppointmentReasonValue;
  onChange: (value: AppointmentReasonValue) => void;
  disabled?: boolean;
  maxLength?: number;
  error?: string | null;
}

/** Chọn nhanh lý do + ô nhập khi chọn "Khác"; lý do "Khác" bắt buộc có nội dung. */
export function AppointmentReasonField({
  idPrefix,
  label,
  presets,
  value,
  onChange,
  disabled = false,
  maxLength = 500,
  error,
}: AppointmentReasonFieldProps) {
  const options = [...presets, CUSTOM_REASON_PRESET];
  const labelId = `${idPrefix}-reason-label`;

  return (
    <div className="space-y-2">
      <span
        id={labelId}
        className="block text-xs font-semibold uppercase tracking-wide text-slate-700"
      >
        {label} <span className="text-danger">*</span>
      </span>
      <div role="group" aria-labelledby={labelId} className="flex flex-wrap gap-2">
        {options.map((preset) => {
          const selected = value.preset === preset;
          return (
            <button
              key={preset}
              type="button"
              aria-pressed={selected}
              disabled={disabled}
              onClick={() => onChange({ ...value, preset })}
              className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                selected
                  ? 'border-primary bg-primary/10 text-primary'
                  : 'border-border bg-white text-ink hover:bg-canvas'
              }`}
            >
              {preset}
            </button>
          );
        })}
      </div>
      {value.preset === CUSTOM_REASON_PRESET ? (
        <Input
          id={`${idPrefix}-custom-reason`}
          label="Lý do cụ thể"
          value={value.customText}
          maxLength={maxLength}
          disabled={disabled}
          error={error ?? undefined}
          placeholder="Ví dụ: bác sĩ phải mổ cấp cứu, ca chiều đóng sớm…"
          onChange={(event) => onChange({ ...value, customText: event.target.value })}
        />
      ) : null}
    </div>
  );
}
