import { ClipboardList, Link2 } from 'lucide-react';

import { VISIT_PURPOSE_OPTIONS } from '../constants/visit-purpose';
import type { VisitPurpose } from '../constants/visit-purpose';

interface VisitPurposeFieldProps {
  value: VisitPurpose | '';
  onChange: (value: VisitPurpose | '') => void;
  followUpOfVisitId?: number;
  onFollowUpOfVisitIdChange: (value: number | undefined) => void;
  errors?: Record<string, string>;
  idPrefix?: string;
}

export function VisitPurposeField({
  value,
  onChange,
  followUpOfVisitId,
  onFollowUpOfVisitIdChange,
  errors = {},
  idPrefix = 'visit',
}: VisitPurposeFieldProps) {
  const selectId = `${idPrefix}-purpose`;
  const followUpId = `${idPrefix}-follow-up-of-visit`;
  const showFollowUp = value === 'FOLLOW_UP';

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
        Bỏ trống để hệ thống tự phân loại theo lịch sử khám của bệnh nhân.
      </p>
      {errors.visitPurpose && (
        <p className="text-[11px] font-medium text-rose-600">{errors.visitPurpose}</p>
      )}

      {showFollowUp && (
        <div className="mt-2 space-y-1 rounded-xl border border-sky-200 bg-sky-50/60 p-3">
          <label
            htmlFor={followUpId}
            className="flex items-center gap-1.5 text-xs font-bold text-sky-900"
          >
            <Link2 className="h-3.5 w-3.5 text-sky-600" aria-hidden="true" />
            <span>Mã lượt khám cũ</span>
          </label>
          <input
            id={followUpId}
            type="number"
            min={1}
            step={1}
            value={followUpOfVisitId ?? ''}
            onChange={(event) => {
              const parsed = Number.parseInt(event.target.value, 10);
              onFollowUpOfVisitIdChange(Number.isFinite(parsed) && parsed > 0 ? parsed : undefined);
            }}
            placeholder="Ví dụ: 1024"
            className={`h-9 w-full rounded-lg border bg-white px-3 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:outline-hidden focus:ring-2 focus:ring-sky-500 ${
              errors.followUpOfVisitId ? 'border-rose-400' : 'border-sky-200'
            }`}
          />
          <p className="text-[11px] text-sky-800">
            ID lượt khám trước đó dùng để liên kết tái khám. Hệ thống cũng tự liên kết tới lượt khám
            hoàn tất gần nhất của bệnh nhân.
          </p>
          {errors.followUpOfVisitId && (
            <p className="text-[11px] font-medium text-rose-600">{errors.followUpOfVisitId}</p>
          )}
        </div>
      )}
    </div>
  );
}
