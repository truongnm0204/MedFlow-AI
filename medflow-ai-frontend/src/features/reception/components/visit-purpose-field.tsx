import { ClipboardList } from 'lucide-react';

import { VISIT_PURPOSE_OPTIONS } from '../constants/visit-purpose';
import type { VisitPurpose } from '../constants/visit-purpose';

interface VisitPurposeFieldProps {
  value: VisitPurpose | '';
  onChange: (value: VisitPurpose | '') => void;
  errors?: Record<string, string>;
  idPrefix?: string;
}

export function VisitPurposeField({
  value,
  onChange,
  errors = {},
  idPrefix = 'visit',
}: VisitPurposeFieldProps) {
  const selectId = `${idPrefix}-purpose`;

  return (
    <div className="space-y-1.5">
      <label
        htmlFor={selectId}
        className="flex items-center gap-1.5 text-xs font-bold text-slate-800"
      >
        <ClipboardList className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
        <span>Mục đích lượt khám</span>
      </label>
      <select
        id={selectId}
        value={value}
        onChange={(event) => onChange(event.target.value as VisitPurpose | '')}
        className={`h-10 w-full rounded-xl border bg-white px-3 text-xs text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-primary ${
          errors.visitPurpose ? 'border-rose-400' : 'border-slate-200'
        }`}
      >
        <option value="">Tự động xác định</option>
        {VISIT_PURPOSE_OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <p className="text-[11px] text-slate-500">
        Bỏ trống để hệ thống tự phân loại theo lịch sử khám của bệnh nhân. Với tái khám, hệ thống tự
        liên kết tới lượt khám hoàn tất gần nhất.
      </p>
      {errors.visitPurpose && (
        <p className="text-[11px] font-medium text-rose-600">{errors.visitPurpose}</p>
      )}
    </div>
  );
}
