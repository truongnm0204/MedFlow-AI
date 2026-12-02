import { Card } from '@/shared/ui/card';

import { ensureHourlyPoints } from '../kpi-format';
import type { KpiHourlyPoint } from '../types';

interface KpiHourlyChartProps {
  title: string;
  description?: string;
  points: readonly KpiHourlyPoint[] | null | undefined;
  /** Đơn vị mỗi điểm giờ, ví dụ "ca/giờ" hoặc "lượt khám/giờ". */
  unitLabel: string;
}

const X_AXIS_HOURS = [0, 3, 6, 9, 12, 15, 18, 21, 23];

export function KpiHourlyChart({ title, description, points, unitLabel }: KpiHourlyChartProps) {
  const hours = ensureHourlyPoints(points);
  const maxCount = Math.max(1, ...hours.map((point) => point.count));
  const total = hours.reduce((sum, point) => sum + point.count, 0);

  return (
    <Card className="space-y-4 p-5" data-testid="kpi-hourly-chart">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold text-ink">{title}</h2>
          {description && <p className="mt-0.5 text-xs text-sub">{description}</p>}
        </div>
        <span className="rounded-md border border-border bg-canvas px-2 py-0.5 font-mono text-[10px] font-semibold text-sub">
          {unitLabel}
        </span>
      </div>

      <div
        role="group"
        aria-label={`${title}: ${total} ${unitLabel} trong 24 điểm giờ 00-23`}
        className="space-y-2"
      >
        <ol className="flex h-40 items-end gap-1">
          {hours.map((point) => (
            <li
              key={point.hour}
              className="flex h-full flex-1 flex-col justify-end"
              aria-label={`${point.label}: ${point.count} ${unitLabel}`}
              title={`${point.label}: ${point.count} ${unitLabel}`}
              data-testid="kpi-hourly-bar"
            >
              <span
                aria-hidden="true"
                className={`w-full rounded-t transition-[height] duration-300 ${
                  point.count > 0 ? 'bg-primary/80' : 'bg-slate-200'
                }`}
                style={{
                  height: `${(point.count / maxCount) * 100}%`,
                  minHeight: point.count > 0 ? 4 : 2,
                }}
              />
            </li>
          ))}
        </ol>

        <div className="flex justify-between font-mono text-[10px] text-sub" aria-hidden="true">
          {X_AXIS_HOURS.map((hour) => (
            <span key={hour}>{String(hour).padStart(2, '0')}</span>
          ))}
        </div>
      </div>

      {total === 0 && (
        <p className="text-xs text-sub">Chưa có dữ liệu theo giờ trong kỳ (24 điểm giờ).</p>
      )}
    </Card>
  );
}
