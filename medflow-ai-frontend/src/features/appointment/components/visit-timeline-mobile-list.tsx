import { Check, MapPin } from 'lucide-react';

import { Badge } from '@/shared/ui/badge';

import type { VisitTimelineStageDto } from '../types/visit-timeline.types';
import { resolveStageTimeLine } from '../utils/visit-timeline-format';
import { shouldShowLocation } from '../utils/visit-timeline-groups';

const CIRCLE_CLASS_BY_STATE: Record<string, string> = {
  DONE: 'border-emerald-600 bg-emerald-600 text-white',
  CURRENT: 'border-primary bg-primary text-white ring-4 ring-sky-100',
  UPCOMING: 'border-border bg-white text-sub',
};

interface VisitTimelineMobileListProps {
  stages: VisitTimelineStageDto[];
  focusCodes: Set<string>;
  onSelectStage: (stage: VisitTimelineStageDto) => void;
}

/**
 * Timeline dọc cho mobile: icon trái, nội dung phải, giữ đúng thứ tự thời gian.
 * Bước SKIPPED không nằm trong danh sách (được gộp ở chip "Bỏ qua N bước").
 */
export function VisitTimelineMobileList({
  stages,
  focusCodes,
  onSelectStage,
}: VisitTimelineMobileListProps) {
  const visible = stages.filter((stage) => stage.state !== 'SKIPPED');

  return (
    <ol
      data-testid="visit-timeline-mobile-list"
      data-layout="vertical"
      aria-label="Tiến trình lượt khám theo chiều dọc"
      className="flex flex-col md:hidden"
    >
      {visible.map((stage, index) => {
        const isCurrent = stage.state === 'CURRENT';
        const isLast = index === visible.length - 1;
        return (
          <li
            key={`${stage.code}-${index}`}
            data-testid={`visit-timeline-mobile-stage-${stage.code}`}
            data-state={stage.state}
            aria-current={isCurrent ? 'step' : undefined}
            className="relative flex gap-3"
          >
            <span className="flex flex-col items-center">
              <span
                aria-hidden="true"
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border text-[11px] font-extrabold ${
                  CIRCLE_CLASS_BY_STATE[stage.state] ?? CIRCLE_CLASS_BY_STATE.UPCOMING
                }`}
              >
                {stage.state === 'DONE' ? <Check className="h-4 w-4" /> : index + 1}
              </span>
              {!isLast ? (
                <span
                  aria-hidden="true"
                  className={`mt-1 w-0.5 flex-1 ${
                    stage.state === 'DONE' ? 'bg-emerald-200' : 'bg-border'
                  }`}
                />
              ) : null}
            </span>

            <button
              type="button"
              onClick={() => onSelectStage(stage)}
              title={stage.label}
              className={`mb-3 min-w-0 flex-1 rounded-xl border p-3 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/40 ${
                isCurrent ? 'border-sky-300 bg-sky-50/70' : 'border-border bg-white hover:bg-canvas'
              }`}
            >
              <span
                className={`block line-clamp-2 text-sm font-bold leading-5 ${
                  isCurrent ? 'text-primary' : 'text-ink'
                }`}
              >
                {stage.label}
              </span>
              {isCurrent && resolveStageTimeLine(stage) === 'Đang diễn ra' ? null : (
                <span className="mt-0.5 block text-[11px] font-semibold text-sub">
                  {resolveStageTimeLine(stage)}
                </span>
              )}
              {shouldShowLocation(stage, focusCodes) ? (
                <span
                  data-testid={`visit-timeline-mobile-location-${stage.code}`}
                  className="mt-1 flex items-start gap-1 text-[11px] leading-4 text-sub"
                >
                  <MapPin className="mt-0.5 h-3 w-3 shrink-0 text-primary" aria-hidden="true" />
                  <span className="line-clamp-2">{stage.location}</span>
                </span>
              ) : null}
              {isCurrent ? (
                <span
                  data-testid={`visit-timeline-mobile-current-badge-${stage.code}`}
                  className="mt-1.5 block"
                >
                  <Badge tone="sky">Đang diễn ra</Badge>
                </span>
              ) : null}
            </button>
          </li>
        );
      })}
    </ol>
  );
}
