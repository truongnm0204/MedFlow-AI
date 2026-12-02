import { useMemo, useState } from 'react';
import { ChevronDown } from 'lucide-react';

import type { VisitTimelineStageDto } from '../types/visit-timeline.types';
import {
  collectSkippedStages,
  groupTimelineStages,
  resolveFocusStageCodes,
} from '../utils/visit-timeline-groups';
import { VisitTimelineBar } from './visit-timeline-bar';
import { VisitTimelineDetailPanel, type TimelineSelection } from './visit-timeline-detail-panel';
import { VisitTimelineMobileList } from './visit-timeline-mobile-list';

interface VisitTimelineStepperProps {
  stages: VisitTimelineStageDto[];
}

/**
 * Lộ trình lượt khám: thanh ngang 4 cụm trên desktop, timeline dọc trên mobile.
 * Bấm bước/cụm chỉ mở panel chi tiết, không đổi route.
 */
export function VisitTimelineStepper({ stages }: VisitTimelineStepperProps) {
  const [selection, setSelection] = useState<TimelineSelection | null>(null);
  const clusters = useMemo(() => groupTimelineStages(stages), [stages]);
  const focusCodes = useMemo(() => resolveFocusStageCodes(stages), [stages]);
  const skipped = useMemo(() => collectSkippedStages(stages), [stages]);

  return (
    <div data-testid="visit-timeline-stepper" data-layout="clusters">
      <VisitTimelineBar
        clusters={clusters}
        focusCodes={focusCodes}
        onSelectStage={(stage) => setSelection({ type: 'stage', stage })}
        onSelectCluster={(cluster) => setSelection({ type: 'cluster', cluster })}
      />
      <VisitTimelineMobileList
        stages={stages}
        focusCodes={focusCodes}
        onSelectStage={(stage) => setSelection({ type: 'stage', stage })}
      />

      {skipped.length > 0 ? (
        <div className="mt-3 flex justify-end">
          <button
            type="button"
            data-testid="visit-timeline-skipped-chip"
            onClick={() => setSelection({ type: 'skipped', stages: skipped })}
            className="inline-flex items-center gap-1 rounded-full border border-border bg-slate-50 px-3 py-1 text-[11px] font-semibold text-sub transition-colors hover:bg-slate-100 hover:text-ink"
          >
            <ChevronDown className="h-3 w-3" aria-hidden="true" />
            Bỏ qua {skipped.length} bước
          </button>
        </div>
      ) : null}

      <VisitTimelineDetailPanel
        selection={selection}
        onClose={() => setSelection(null)}
        onSelectStage={(stage) => setSelection({ type: 'stage', stage })}
      />
    </div>
  );
}
