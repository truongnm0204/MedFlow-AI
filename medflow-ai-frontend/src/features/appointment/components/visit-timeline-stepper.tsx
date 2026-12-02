import { Check, MapPin } from 'lucide-react';

import { Badge } from '@/shared/ui/badge';

import type { VisitTimelineStageDto, VisitTimelineStageState } from '../types/visit-timeline.types';
import { resolveStageTimeLine } from '../utils/visit-timeline-format';

const CIRCLE_CLASS_BY_STATE: Record<VisitTimelineStageState, string> = {
  DONE: 'border-emerald-600 bg-emerald-600 text-white',
  CURRENT: 'border-primary bg-primary text-white ring-4 ring-sky-100',
  UPCOMING: 'border-border bg-white text-sub',
  SKIPPED: 'border-slate-200 bg-slate-100 text-slate-400',
};

const LABEL_CLASS_BY_STATE: Record<VisitTimelineStageState, string> = {
  DONE: 'text-ink',
  CURRENT: 'text-primary',
  UPCOMING: 'text-sub',
  SKIPPED: 'text-slate-400 line-through',
};

const CONNECTOR_CLASS_BY_STATE: Record<VisitTimelineStageState, string> = {
  DONE: 'bg-emerald-300',
  CURRENT: 'bg-sky-200',
  UPCOMING: 'bg-border',
  SKIPPED: 'bg-slate-200',
};

interface VisitTimelineStepperProps {
  stages: VisitTimelineStageDto[];
}

/**
 * Thanh tiến trình theo timeline lượt khám.
 * Mobile xếp dọc; từ breakpoint md trở lên xếp ngang để thấy toàn cảnh các giai đoạn.
 */
export function VisitTimelineStepper({ stages }: VisitTimelineStepperProps) {
  return (
    <ol data-testid="visit-timeline-stepper" className="flex flex-col md:flex-row md:items-start">
      {stages.map((stage, index) => {
        const nextStage = stages[index + 1];
        const isCurrent = stage.state === 'CURRENT';
        return (
          <li
            key={`${stage.code}-${index}`}
            data-testid={`visit-timeline-stage-${stage.code}`}
            data-state={stage.state}
            aria-current={isCurrent ? 'step' : undefined}
            className="relative flex gap-3 pb-7 last:pb-0 md:flex-1 md:flex-col md:items-center md:gap-2 md:pb-0 md:text-center"
          >
            {nextStage ? (
              <span
                aria-hidden="true"
                className={`absolute left-4 top-9 bottom-0 w-0.5 md:bottom-auto md:left-1/2 md:-right-1/2 md:top-4 md:h-0.5 md:w-auto ${
                  CONNECTOR_CLASS_BY_STATE[nextStage.state]
                }`}
              />
            ) : null}

            <div
              className={`relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border text-xs font-extrabold ${
                CIRCLE_CLASS_BY_STATE[stage.state]
              }`}
            >
              {stage.state === 'DONE' ? (
                <Check className="h-4 w-4" aria-hidden="true" />
              ) : (
                <span aria-hidden="true">{index + 1}</span>
              )}
            </div>

            <div className="min-w-0 md:max-w-[13rem]">
              <p className={`text-sm font-bold ${LABEL_CLASS_BY_STATE[stage.state]}`}>
                {stage.label}
              </p>
              <p
                className={`mt-0.5 text-[11px] font-semibold ${
                  isCurrent ? 'text-primary' : 'text-sub'
                }`}
              >
                {resolveStageTimeLine(stage)}
              </p>
              {stage.location ? (
                <p className="mt-0.5 flex items-start gap-1 text-[11px] text-sub md:justify-center">
                  <MapPin className="mt-0.5 h-3 w-3 shrink-0 text-primary" aria-hidden="true" />
                  <span>{stage.location}</span>
                </p>
              ) : null}
              {stage.note ? (
                <p className="mt-1 text-[11px] leading-relaxed text-sub">{stage.note}</p>
              ) : null}
              {isCurrent ? (
                <Badge tone="sky" className="mt-1.5">
                  Đang diễn ra
                </Badge>
              ) : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

interface VisitTimelineDiagnosticsProps {
  stages: VisitTimelineStageDto[];
}

/** Mở rộng giai đoạn CLS thành từng chỉ định con cùng trạng thái thanh toán/kỹ thuật. */
export function VisitTimelineDiagnostics({ stages }: VisitTimelineDiagnosticsProps) {
  const groups = stages.filter((stage) => stage.diagnostics.length > 0);
  if (groups.length === 0) return null;

  return (
    <section
      data-testid="visit-timeline-diagnostics"
      aria-label="Chi tiết chỉ định cận lâm sàng"
      className="mt-6 rounded-2xl border border-border bg-white p-5 shadow-xs"
    >
      <h2 className="text-sm font-extrabold text-ink">Chỉ định cận lâm sàng</h2>
      <div className="mt-3 space-y-4">
        {groups.map((stage) => (
          <div key={stage.code}>
            <p className="text-[11px] font-bold uppercase tracking-wider text-sub">{stage.label}</p>
            <ul className="mt-2 space-y-2">
              {stage.diagnostics.map((diagnostic, index) => {
                const code = diagnostic.orderCode ?? diagnostic.serviceCode;
                return (
                  <li
                    key={diagnostic.orderId ?? `${stage.code}-${code ?? index}`}
                    data-testid="visit-timeline-diagnostic"
                    data-progress={diagnostic.progressLabel}
                    className="rounded-xl border border-border bg-canvas/60 px-4 py-3"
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
                        {diagnostic.roomCode ? (
                          <span className="font-mono">{diagnostic.roomCode}</span>
                        ) : null}
                      </p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}
