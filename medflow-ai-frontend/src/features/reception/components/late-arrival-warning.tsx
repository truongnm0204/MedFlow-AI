import { AlertTriangle } from 'lucide-react';

import { formatLateRecoveryNotice } from '@/shared/lib/late-recovery';

import type { LateArrivalInfo } from '../utils/late-arrival';
import { formatLateArrivalWarning } from '../utils/late-arrival';

interface LateArrivalWarningProps {
  info: LateArrivalInfo;
  checked: boolean;
  onChange: (checked: boolean) => void;
  error?: string;
}

/** Cảnh báo + xác nhận bắt buộc khi bệnh nhân đến muộn quá ân hạn nhưng còn trong slot. */
export function LateArrivalWarning({ info, checked, onChange, error }: LateArrivalWarningProps) {
  return (
    <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 space-y-2.5">
      <div className="flex items-start gap-2">
        <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
        <div className="space-y-1">
          <p className="text-xs font-bold text-amber-900">{formatLateArrivalWarning(info)}</p>
          <p className="text-[11px] text-amber-800">
            Bệnh nhân vẫn được giữ số thứ tự nhưng không còn ưu tiên theo giờ hẹn. Sau hạn chót hệ
            thống ghi nhận vắng mặt.
          </p>
          <p className="text-[11px] font-semibold text-amber-900">{formatLateRecoveryNotice()}.</p>
        </div>
      </div>

      <label className="flex items-start gap-2.5 cursor-pointer rounded-lg bg-white/70 border border-amber-200 p-2.5">
        <input
          id="lateArrivalConfirmed"
          type="checkbox"
          checked={checked}
          onChange={(event) => onChange(event.target.checked)}
          className="w-4 h-4 rounded text-amber-600 border-amber-300 focus:ring-amber-500 mt-0.5"
        />
        <span className="text-xs font-semibold text-amber-900">
          Tôi xác nhận bệnh nhân đến muộn và đã được thông báo mất ưu tiên giờ hẹn{' '}
          <span className="text-rose-500">*</span>
        </span>
      </label>

      {error ? (
        <p className="text-[11px] text-rose-600 font-semibold flex items-center gap-1">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          {error}
        </p>
      ) : null}
    </div>
  );
}
