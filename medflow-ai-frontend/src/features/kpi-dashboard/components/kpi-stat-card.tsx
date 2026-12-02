import { Badge } from '@/shared/ui/badge';
import { Card } from '@/shared/ui/card';

import { KPI_UNITS, formatMetricValue } from '../kpi-format';
import type { KpiMetric } from '../kpi-metrics';

interface KpiStatCardProps {
  metric: KpiMetric;
}

export function KpiStatCard({ metric }: KpiStatCardProps) {
  const hasValue = metric.value !== null;
  const showUnit = hasValue && metric.unit !== KPI_UNITS.percent;

  return (
    <Card className="flex flex-col gap-1.5 p-4" data-testid="kpi-stat-card">
      <div className="flex items-start justify-between gap-2">
        <p className="text-[11px] font-semibold tracking-wide text-sub uppercase">{metric.label}</p>
        {metric.snapshot && <Badge tone="sky">Hiện tại</Badge>}
      </div>

      <div className="mt-1 flex items-baseline gap-1.5">
        <span className="text-2xl font-bold tabular-nums text-ink">
          {formatMetricValue(metric.value, metric.unit)}
        </span>
        {showUnit && <span className="text-xs font-semibold text-sub">{metric.unit}</span>}
      </div>

      {metric.secondary && <p className="text-[11px] font-medium text-sub">{metric.secondary}</p>}
      {metric.hint && <p className="text-[10px] leading-relaxed text-sub/80">{metric.hint}</p>}
    </Card>
  );
}
