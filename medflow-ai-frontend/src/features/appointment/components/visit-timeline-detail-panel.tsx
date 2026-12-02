import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

import type { VisitTimelineStageDto } from '../types/visit-timeline.types';
import type { TimelineCluster } from '../utils/visit-timeline-groups';
import { ClusterDetail, SkippedDetail, StageDetail } from './visit-timeline-panel-sections';

export type TimelineSelection =
  | { type: 'stage'; stage: VisitTimelineStageDto }
  | { type: 'cluster'; cluster: TimelineCluster }
  | { type: 'skipped'; stages: VisitTimelineStageDto[] };

function selectionTitle(selection: TimelineSelection): string {
  if (selection.type === 'stage') return selection.stage.label;
  if (selection.type === 'cluster') return selection.cluster.label;
  return `Bỏ qua ${selection.stages.length} bước`;
}

interface VisitTimelineDetailPanelProps {
  selection: TimelineSelection | null;
  onClose: () => void;
  onSelectStage: (stage: VisitTimelineStageDto) => void;
}

/** Panel chi tiết: drawer phải trên desktop, sheet dưới trên mobile. Không đổi route. */
export function VisitTimelineDetailPanel({
  selection,
  onClose,
  onSelectStage,
}: VisitTimelineDetailPanelProps) {
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!selection) return;
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [selection, onClose]);

  if (!selection) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-navy/50 backdrop-blur-sm md:items-stretch md:justify-end"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="visit-timeline-panel-title"
        data-testid="visit-timeline-panel"
        onClick={(event) => event.stopPropagation()}
        className="relative flex max-h-[85dvh] w-full flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl md:ml-auto md:h-full md:max-h-none md:w-[26rem] md:rounded-none md:rounded-l-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-wider text-sub">Chi tiết bước</p>
            <h2
              id="visit-timeline-panel-title"
              className="mt-0.5 text-base font-extrabold leading-6 text-ink"
            >
              {selectionTitle(selection)}
            </h2>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Đóng chi tiết"
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4">
          {selection.type === 'stage' ? <StageDetail stage={selection.stage} /> : null}
          {selection.type === 'cluster' ? (
            <ClusterDetail cluster={selection.cluster} onSelectStage={onSelectStage} />
          ) : null}
          {selection.type === 'skipped' ? <SkippedDetail stages={selection.stages} /> : null}
        </div>
      </div>
    </div>,
    document.body,
  );
}
