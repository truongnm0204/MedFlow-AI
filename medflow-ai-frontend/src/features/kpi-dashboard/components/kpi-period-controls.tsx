import { RefreshCw } from 'lucide-react';

import { Button } from '@/shared/ui/button';

import type { KpiPeriod } from '../types';

interface KpiPeriodControlsProps {
  period: KpiPeriod;
  date: string;
  todayIso: string;
  todayLabel: string;
  isRefreshing: boolean;
  onPeriodChange: (period: KpiPeriod) => void;
  onDateChange: (date: string) => void;
  onRefresh: () => void;
}

const PERIOD_OPTIONS: Array<{ value: KpiPeriod; label: string }> = [
  { value: 'DAY', label: 'Ngày' },
  { value: 'WEEK', label: 'Tuần' },
];

export function KpiPeriodControls({
  period,
  date,
  todayIso,
  todayLabel,
  isRefreshing,
  onPeriodChange,
  onDateChange,
  onRefresh,
}: KpiPeriodControlsProps) {
  return (
    <div className="flex flex-wrap items-end gap-3" data-testid="kpi-period-controls">
      <div role="group" aria-label="Chọn kỳ KPI" className="flex flex-col gap-1.5">
        <span className="text-[11px] font-semibold tracking-wide text-sub uppercase">Kỳ</span>
        <div className="inline-flex rounded-lg border border-border bg-white p-0.5 shadow-2xs">
          {PERIOD_OPTIONS.map((option) => {
            const isActive = option.value === period;
            return (
              <button
                key={option.value}
                type="button"
                aria-pressed={isActive}
                onClick={() => onPeriodChange(option.value)}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                  isActive
                    ? 'bg-primary text-white shadow-2xs'
                    : 'text-sub hover:bg-slate-50 hover:text-ink'
                }`}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      </div>

      <label className="flex flex-col gap-1.5">
        <span className="text-[11px] font-semibold tracking-wide text-sub uppercase">Ngày neo</span>
        <input
          type="date"
          value={date}
          onChange={(event) => onDateChange(event.target.value)}
          aria-label="Ngày neo KPI"
          className="rounded-lg border border-border bg-white px-3 py-1.5 text-xs text-ink shadow-2xs focus:ring-2 focus:ring-primary/40 focus:outline-none"
        />
      </label>

      <Button variant="secondary" size="sm" onClick={() => onDateChange(todayIso)}>
        Hôm nay ({todayLabel})
      </Button>

      <Button variant="secondary" size="sm" loading={isRefreshing} onClick={onRefresh}>
        <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />
        Làm mới
      </Button>

      <p className="basis-full text-[10px] text-sub sm:basis-auto">
        Để trống ngày = hôm nay theo giờ server. API dùng giờ bệnh viện (Asia/Ho_Chi_Minh).
      </p>
    </div>
  );
}
