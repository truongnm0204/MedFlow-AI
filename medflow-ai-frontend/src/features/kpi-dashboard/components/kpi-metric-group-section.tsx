import type { KpiMetricGroup } from '../kpi-metrics';
import { KpiDonutChart } from './kpi-donut-chart';
import { KpiStatCard } from './kpi-stat-card';

interface KpiMetricGroupSectionProps {
  group: KpiMetricGroup;
}

export function KpiMetricGroupSection({ group }: KpiMetricGroupSectionProps) {
  const cards = group.metrics.filter((metric) => metric.kind !== 'percent');
  const rates = group.metrics.filter((metric) => metric.kind === 'percent');

  return (
    <section className="space-y-3" aria-label={group.title}>
      <div>
        <h2 className="text-sm font-bold text-ink">{group.title}</h2>
        <p className="mt-0.5 text-xs text-sub">{group.description}</p>
      </div>

      {cards.length > 0 && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {cards.map((metric) => (
            <KpiStatCard key={metric.key} metric={metric} />
          ))}
        </div>
      )}

      {rates.length > 0 && (
        <div className="grid gap-3 md:grid-cols-2">
          {rates.map((metric) => (
            <KpiDonutChart key={metric.key} metric={metric} />
          ))}
        </div>
      )}
    </section>
  );
}
