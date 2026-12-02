import type { ReactNode } from 'react';

import { Badge } from '@/shared/ui/badge';
import { Card } from '@/shared/ui/card';

import { formatGeneratedAtLocal, formatIsoDate } from '../kpi-format';
import type { KpiRange } from '../types';

interface KpiRangeSummaryProps {
  range: KpiRange;
  details?: ReactNode;
}

export function KpiRangeSummary({ range, details }: KpiRangeSummaryProps) {
  const periodLabel = range.period === 'WEEK' ? 'Kỳ tuần' : 'Kỳ ngày';

  return (
    <Card className="space-y-2 p-4" data-testid="kpi-range-summary">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="sky">{periodLabel}</Badge>
        <span className="font-mono text-xs font-semibold text-ink">
          {formatIsoDate(range.fromDate)} – {formatIsoDate(range.toDate)}
        </span>
        <span className="text-xs text-sub" title={`UTC: ${range.generatedAtUtc}`}>
          Cập nhật {formatGeneratedAtLocal(range.generatedAtLocal)} (giờ server)
        </span>
        <Badge tone="amber">PROVISIONAL API</Badge>
      </div>
      {details && <div className="text-xs text-sub">{details}</div>}
    </Card>
  );
}
