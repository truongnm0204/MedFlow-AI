import { Card } from '@/shared/ui/card';

import { formatPercent } from '../kpi-format';
import type { KpiMetric } from '../kpi-metrics';

interface KpiDonutChartProps {
  metric: KpiMetric;
  /** Nhãn đọc màn hình; mặc định dùng label của metric. */
  ariaLabel?: string;
}

const RADIUS = 42;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

export function KpiDonutChart({ metric, ariaLabel }: KpiDonutChartProps) {
  const hasValue = metric.value !== null;
  const percent = metric.value ?? 0;
  const clamped = Math.min(100, Math.max(0, percent));
  const dashOffset = CIRCUMFERENCE - (clamped / 100) * CIRCUMFERENCE;
  const readableLabel = ariaLabel ?? metric.label;

  return (
    <Card className="flex flex-col gap-3 p-4" data-testid="kpi-donut-card">
      <p className="text-[11px] font-semibold tracking-wide text-sub uppercase">{metric.label}</p>

      <div className="flex items-center gap-4">
        <div className="relative h-24 w-24 shrink-0">
          <svg
            viewBox="0 0 100 100"
            className="h-24 w-24"
            role="img"
            aria-label={`${readableLabel}: ${hasValue ? formatPercent(percent) : '—'}`}
          >
            <circle
              cx="50"
              cy="50"
              r={RADIUS}
              fill="none"
              stroke="currentColor"
              strokeWidth="10"
              className="text-slate-100"
            />
            <circle
              cx="50"
              cy="50"
              r={RADIUS}
              fill="none"
              stroke="currentColor"
              strokeWidth="10"
              strokeLinecap="round"
              strokeDasharray={CIRCUMFERENCE}
              strokeDashoffset={dashOffset}
              transform="rotate(-90 50 50)"
              className="text-primary transition-[stroke-dashoffset] duration-500"
            />
          </svg>
          <span className="absolute inset-0 flex items-center justify-center text-lg font-bold tabular-nums text-ink">
            {hasValue ? formatPercent(percent) : '—'}
          </span>
        </div>

        <div className="min-w-0 space-y-1">
          {metric.secondary && <p className="text-xs font-semibold text-ink">{metric.secondary}</p>}
          {metric.hint && <p className="text-[10px] leading-relaxed text-sub">{metric.hint}</p>}
        </div>
      </div>
    </Card>
  );
}
