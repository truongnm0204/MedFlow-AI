import {
  Check,
  ClipboardList,
  FlaskConical,
  Pill,
  Stethoscope,
  TriangleAlert,
  MapPin,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

import { Badge } from '@/shared/ui/badge';

import type { VisitTimelineStageDto } from '../types/visit-timeline.types';
import {
  resolveShortLabel,
  shouldShowLocation,
  type TimelineCluster,
  type TimelineStageItem,
} from '../utils/visit-timeline-groups';
import { resolveStageTimeLine } from '../utils/visit-timeline-format';

const CLUSTER_ICON: Record<string, LucideIcon> = {
  INTAKE: ClipboardList,
  CONSULT: Stethoscope,
  DIAGNOSTIC: FlaskConical,
  MEDICATION: Pill,
  OTHER: TriangleAlert,
};

const CIRCLE_CLASS_BY_STATE: Record<string, string> = {
  DONE: 'border-emerald-600 bg-emerald-600 text-white',
  CURRENT: 'border-primary bg-primary text-white ring-4 ring-sky-100',
  UPCOMING: 'border-border bg-white text-sub',
};

const CLUSTER_BORDER_BY_STATE: Record<string, string> = {
  DONE: 'border-emerald-200 bg-emerald-50/30',
  CURRENT: 'border-sky-300 bg-sky-50/60',
  UPCOMING: 'border-border bg-white',
};

interface VisitTimelineBarProps {
  clusters: TimelineCluster[];
  focusCodes: Set<string>;
  onSelectStage: (stage: VisitTimelineStageDto) => void;
  onSelectCluster: (cluster: TimelineCluster) => void;
}

/** Thanh tiến trình ngang desktop: 4 cụm, mỗi bước chỉ icon + nhãn ngắn. */
export function VisitTimelineBar({
  clusters,
  focusCodes,
  onSelectStage,
  onSelectCluster,
}: VisitTimelineBarProps) {
  return (
    <ol
      data-testid="visit-timeline-bar"
      className="hidden gap-2 md:flex md:flex-row md:items-stretch"
      aria-label="Tiến trình 4 cụm"
    >
      {clusters.map((cluster) => {
        const Icon = CLUSTER_ICON[cluster.id] ?? TriangleAlert;
        const progress =
          cluster.totalCount > 0 ? (cluster.doneCount / cluster.totalCount) * 100 : 0;
        return (
          <li
            key={cluster.id}
            data-testid={`visit-timeline-cluster-${cluster.id}`}
            data-state={cluster.state}
            className={`flex min-w-0 flex-1 flex-col rounded-xl border p-2.5 ${
              CLUSTER_BORDER_BY_STATE[cluster.state] ?? CLUSTER_BORDER_BY_STATE.UPCOMING
            }`}
          >
            <button
              type="button"
              onClick={() => onSelectCluster(cluster)}
              title={`${cluster.label} — ${cluster.description}`}
              className="flex w-full min-w-0 items-center gap-2 rounded-lg text-left outline-none transition-colors hover:text-primary focus-visible:ring-2 focus-visible:ring-primary/40"
            >
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white text-primary ring-1 ring-border">
                <Icon className="h-4 w-4" aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-extrabold text-ink">
                  {cluster.label}
                </span>
                <span className="block text-[10px] font-semibold text-sub">
                  {cluster.doneCount}/{cluster.totalCount} bước
                </span>
              </span>
            </button>

            <span
              aria-hidden="true"
              className="mt-2 block h-1 overflow-hidden rounded-full bg-slate-100"
            >
              <span
                className={`block h-full rounded-full ${
                  cluster.state === 'DONE' ? 'bg-emerald-500' : 'bg-primary'
                }`}
                style={{ width: `${progress}%` }}
              />
            </span>

            <ul className="mt-2 space-y-1">
              {cluster.items.map((item) => (
                <li key={`${item.stage.code}-${item.index}`}>
                  <StageButton
                    item={item}
                    showLocation={shouldShowLocation(item.stage, focusCodes)}
                    onSelect={() => onSelectStage(item.stage)}
                  />
                </li>
              ))}
            </ul>
          </li>
        );
      })}
    </ol>
  );
}

interface StageButtonProps {
  item: TimelineStageItem;
  showLocation: boolean;
  onSelect: () => void;
}

function StageButton({ item, showLocation, onSelect }: StageButtonProps) {
  const { stage, index } = item;
  const isCurrent = stage.state === 'CURRENT';
  const label = resolveShortLabel(stage);
  return (
    <button
      type="button"
      data-testid={`visit-timeline-bar-stage-${stage.code}`}
      data-state={stage.state}
      aria-current={isCurrent ? 'step' : undefined}
      onClick={onSelect}
      title={`${stage.label} — ${resolveStageTimeLine(stage)}`}
      className="flex w-full min-w-0 items-start gap-2 rounded-lg px-1 py-1 text-left outline-none transition-colors hover:bg-white/80 focus-visible:ring-2 focus-visible:ring-primary/40"
    >
      <span
        aria-hidden="true"
        className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[9px] font-extrabold ${
          CIRCLE_CLASS_BY_STATE[stage.state] ?? CIRCLE_CLASS_BY_STATE.UPCOMING
        }`}
      >
        {stage.state === 'DONE' ? <Check className="h-3 w-3" /> : index + 1}
      </span>
      <span className="min-w-0 flex-1">
        <span
          className={`block line-clamp-2 text-[11px] font-bold leading-4 ${
            isCurrent ? 'text-primary' : 'text-ink'
          }`}
        >
          {label}
        </span>
        {isCurrent && resolveStageTimeLine(stage) === 'Đang diễn ra' ? null : (
          <span className="block truncate text-[10px] font-medium text-sub">
            {resolveStageTimeLine(stage)}
          </span>
        )}
        {showLocation ? (
          <span
            data-testid={`visit-timeline-bar-location-${stage.code}`}
            className="mt-0.5 flex items-start gap-1 text-[10px] leading-3 text-sub"
          >
            <MapPin className="mt-0.5 h-2.5 w-2.5 shrink-0 text-primary" aria-hidden="true" />
            <span className="line-clamp-2">{stage.location}</span>
          </span>
        ) : null}
        {isCurrent ? (
          <span
            data-testid={`visit-timeline-current-badge-${stage.code}`}
            className="mt-1 block max-w-full"
          >
            <Badge tone="sky" className="max-w-full">
              Đang diễn ra
            </Badge>
          </span>
        ) : null}
      </span>
    </button>
  );
}
