import { Clock, MapPin } from 'lucide-react';

import { Badge } from '@/shared/ui/badge';

import type {
  VisitTimelineDiagnosticDto,
  VisitTimelineStageDto,
  VisitTimelineStageState,
} from '../types/visit-timeline.types';
import { formatTimelineTime } from '../utils/visit-timeline-format';
import type { TimelineCluster } from '../utils/visit-timeline-groups';
import type { TimelineSelection } from './visit-timeline-detail-panel';

const STATE_LABEL: Record<VisitTimelineStageState, string> = {
  DONE: 'Đã hoàn tất',
  CURRENT: 'Đang diễn ra',
  UPCOMING: 'Chưa diễn ra',
  SKIPPED: 'Bỏ qua',
};

const STATE_TONE: Record<VisitTimelineStageState, 'emerald' | 'sky' | 'slate' | 'amber'> = {
  DONE: 'emerald',
  CURRENT: 'sky',
  UPCOMING: 'slate',
  SKIPPED: 'amber',
};

export function timelineSelectionTitle(selection: TimelineSelection): string {
  if (selection.type === 'stage') return selection.stage.label;
  if (selection.type === 'cluster') return selection.cluster.label;
  return `Bỏ qua ${selection.stages.length} bước`;
}

export function StageDetail({ stage }: { stage: VisitTimelineStageDto }) {
  const started = formatTimelineTime(stage.startedAt);
  const completed = formatTimelineTime(stage.completedAt);

  return (
    <div className="space-y-4">
      <Badge tone={STATE_TONE[stage.state]}>{STATE_LABEL[stage.state]}</Badge>

      <dl className="space-y-2 text-sm">
        {started ? <DetailRow icon={<Clock />} label="Bắt đầu" value={started} /> : null}
        {completed ? <DetailRow label="Hoàn tất" value={completed} /> : null}
        {!started && !completed ? (
          <DetailRow icon={<Clock />} label="Thời gian" value="Chưa ghi nhận giờ" />
        ) : null}
        {stage.location ? (
          <DetailRow icon={<MapPin />} label="Địa điểm" value={stage.location} />
        ) : null}
      </dl>

      {stage.note ? (
        <div className="rounded-xl border border-border bg-canvas/70 p-3">
          <p className="text-[10px] font-bold uppercase tracking-wider text-sub">Ghi chú</p>
          <p className="mt-1 text-sm leading-relaxed text-ink">{stage.note}</p>
        </div>
      ) : null}

      {stage.diagnostics.length > 0 ? (
        <section aria-label="Chỉ định cận lâm sàng của bước">
          <h3 className="text-xs font-extrabold text-ink">
            Chỉ định cận lâm sàng ({stage.diagnostics.length})
          </h3>
          <ul className="mt-2 space-y-2">
            {stage.diagnostics.map((diagnostic, index) => (
              <DiagnosticItem
                key={diagnostic.orderId ?? `${stage.code}-${diagnostic.serviceCode ?? index}`}
                diagnostic={diagnostic}
              />
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

export function ClusterDetail({
  cluster,
  onSelectStage,
}: {
  cluster: TimelineCluster;
  onSelectStage: (stage: VisitTimelineStageDto) => void;
}) {
  return (
    <div className="space-y-4">
      <p className="text-sm leading-relaxed text-sub">{cluster.description}</p>
      <ul className="space-y-2">
        {cluster.items.map(({ stage, index }) => (
          <li key={`${stage.code}-${index}`}>
            <button
              type="button"
              onClick={() => onSelectStage(stage)}
              className="flex w-full items-start justify-between gap-2 rounded-xl border border-border bg-white p-3 text-left transition-colors hover:bg-canvas"
            >
              <span className="min-w-0">
                <span className="block text-sm font-bold text-ink">{stage.label}</span>
                <span className="mt-0.5 block text-[11px] text-sub">
                  {STATE_LABEL[stage.state]}
                </span>
              </span>
              <Badge tone={STATE_TONE[stage.state]}>{STATE_LABEL[stage.state]}</Badge>
            </button>
          </li>
        ))}
      </ul>
      {cluster.skipped.length > 0 ? (
        <p className="text-[11px] text-sub">
          {cluster.skipped.length} bước bỏ qua trong cụm này được gộp ở chip "Bỏ qua".
        </p>
      ) : null}
    </div>
  );
}

export function SkippedDetail({ stages }: { stages: VisitTimelineStageDto[] }) {
  return (
    <ul className="space-y-2">
      {stages.map((stage, index) => (
        <li
          key={`${stage.code}-${index}`}
          className="rounded-xl border border-border bg-canvas/60 p-3"
        >
          <p className="text-sm font-bold text-ink">{stage.label}</p>
          {stage.note ? <p className="mt-1 text-[11px] text-sub">{stage.note}</p> : null}
        </li>
      ))}
    </ul>
  );
}

function DetailRow({
  icon,
  label,
  value,
}: {
  icon?: React.ReactNode;
  label: string;
  value: string;
}) {
  return (
    <div className="flex items-start gap-2">
      {icon ? (
        <span className="mt-0.5 text-primary" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      <div className="min-w-0">
        <dt className="text-[10px] font-bold uppercase tracking-wider text-sub">{label}</dt>
        <dd className="text-sm text-ink">{value}</dd>
      </div>
    </div>
  );
}

function DiagnosticItem({ diagnostic }: { diagnostic: VisitTimelineDiagnosticDto }) {
  const code = diagnostic.orderCode ?? diagnostic.serviceCode;
  return (
    <li
      data-testid="visit-timeline-panel-diagnostic"
      data-progress={diagnostic.progressLabel}
      className="rounded-xl border border-border bg-canvas/60 p-3"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-bold text-ink">{diagnostic.serviceName}</p>
          {code ? <p className="font-mono text-[10px] text-sub">{code}</p> : null}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {diagnostic.paymentLabel ? (
            <Badge tone={diagnostic.paymentTone}>{diagnostic.paymentLabel}</Badge>
          ) : null}
          <Badge tone={diagnostic.progressTone}>{diagnostic.progressLabel}</Badge>
        </div>
      </div>
      {diagnostic.roomName || diagnostic.roomLocation || diagnostic.roomCode ? (
        <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-sub">
          <MapPin className="h-3 w-3 shrink-0 text-primary" aria-hidden="true" />
          {diagnostic.roomName ? <span>{diagnostic.roomName}</span> : null}
          {diagnostic.roomLocation ? <span>{diagnostic.roomLocation}</span> : null}
          {diagnostic.roomCode ? <span className="font-mono">{diagnostic.roomCode}</span> : null}
        </p>
      ) : null}
    </li>
  );
}
