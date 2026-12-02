import { Check, SkipForward } from 'lucide-react';
import { Link } from 'react-router-dom';

import type { VisitTimelineAudience } from '@/features/appointment/api/visit-timeline.api';
import { useVisitTimelineQuery } from '@/features/appointment/hooks/use-visit-timeline';
import type { VisitTimelineStageState } from '@/features/appointment/types/visit-timeline.types';

export type PatientJourneyAudience = 'patient' | 'reception' | 'doctor' | 'diagnostic' | 'pharmacy';

/** BE chỉ chốt 4 alias API timeline; KTV CLS và dược dùng alias `staff`. */
const API_AUDIENCE: Record<PatientJourneyAudience, VisitTimelineAudience> = {
  patient: 'patient',
  reception: 'reception',
  doctor: 'doctor',
  diagnostic: 'staff',
  pharmacy: 'staff',
};

const TIMELINE_ROUTE: Record<PatientJourneyAudience, (id: string) => string> = {
  patient: (id) => `/patient/visits/${encodeURIComponent(id)}/timeline`,
  reception: (id) => `/reception/visits/${encodeURIComponent(id)}/timeline`,
  doctor: (id) => `/doctor/visits/${encodeURIComponent(id)}/timeline`,
  diagnostic: (id) => `/visits/${encodeURIComponent(id)}/timeline`,
  pharmacy: (id) => `/visits/${encodeURIComponent(id)}/timeline`,
};

const CIRCLE_CLASS: Record<VisitTimelineStageState, string> = {
  DONE: 'border-emerald-600 bg-emerald-600 text-white',
  CURRENT: 'border-primary bg-primary text-white ring-4 ring-primary/15',
  UPCOMING: 'border-border bg-white text-sub',
  SKIPPED: 'border-border bg-slate-100 text-slate-400',
};

const LABEL_CLASS: Record<VisitTimelineStageState, string> = {
  DONE: 'text-ink',
  CURRENT: 'font-bold text-primary',
  UPCOMING: 'text-sub',
  SKIPPED: 'text-slate-400 line-through',
};

const CONNECTOR_CLASS: Record<VisitTimelineStageState, string> = {
  DONE: 'bg-emerald-500',
  CURRENT: 'bg-primary/30',
  UPCOMING: 'bg-border',
  SKIPPED: 'bg-border',
};

export interface PatientJourneyStripProps {
  visitIdOrCode?: string | null;
  audience: PatientJourneyAudience;
  compact?: boolean;
  className?: string;
}

/**
 * Dải lộ trình 12 bước dùng chung cho mọi vai.
 * Trạng thái lấy nguyên từ timeline BE: DONE / CURRENT / UPCOMING / SKIPPED — FE không suy luận.
 */
export function PatientJourneyStrip({
  visitIdOrCode,
  audience,
  compact = false,
  className = '',
}: PatientJourneyStripProps) {
  const visitId = visitIdOrCode?.trim() ?? '';
  const { data, isPending, isError } = useVisitTimelineQuery(visitId, API_AUDIENCE[audience]);

  if (!visitId) return null;

  if (isPending) {
    return (
      <div
        role="status"
        aria-label="Đang tải lộ trình lượt khám"
        data-testid="patient-journey-strip-skeleton"
        className={`rounded-xl border border-border bg-white p-3 ${className}`}
      >
        <div className="h-3 w-1/3 animate-pulse rounded bg-slate-200" />
        <div className="mt-2 h-8 w-full animate-pulse rounded bg-slate-100" />
      </div>
    );
  }

  if (isError || !data || data.stages.length === 0) return null;

  return (
    <Link
      to={TIMELINE_ROUTE[audience](data.visitCode || visitId)}
      aria-label="Mở chi tiết lộ trình lượt khám"
      data-testid="patient-journey-strip"
      className={`block rounded-xl border border-border bg-white p-3 transition-colors hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${className}`}
    >
      <p
        className={`mb-2 flex items-center justify-between gap-2 font-semibold text-sub ${
          compact ? 'text-[10px] uppercase tracking-wide' : 'text-xs'
        }`}
      >
        <span>Lộ trình lượt khám</span>
        <span className="font-mono text-[10px] font-bold text-primary">{data.visitCode}</span>
      </p>

      <ol className="flex items-start gap-0 overflow-x-auto pb-1" aria-label="Các bước lượt khám">
        {data.stages.map((stage, index) => (
          <li
            key={`${stage.code}-${index}`}
            data-testid={`journey-stage-${stage.code}`}
            data-state={stage.state}
            className={`flex shrink-0 items-start gap-1 ${
              compact ? 'min-w-[68px]' : 'min-w-[92px]'
            }`}
          >
            <span className="flex min-w-0 flex-col items-center gap-1">
              <span
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[10px] font-bold ${CIRCLE_CLASS[stage.state]}`}
                aria-hidden="true"
              >
                {stage.state === 'DONE' ? (
                  <Check className="h-3.5 w-3.5" />
                ) : stage.state === 'SKIPPED' ? (
                  <SkipForward className="h-3.5 w-3.5" />
                ) : (
                  index + 1
                )}
              </span>
              <span
                className={`max-w-[84px] text-center leading-tight ${LABEL_CLASS[stage.state]} ${
                  compact ? 'text-[10px]' : 'text-[11px]'
                }`}
              >
                {stage.label}
              </span>
            </span>
            {index < data.stages.length - 1 ? (
              <span
                aria-hidden="true"
                className={`mt-3 h-0.5 min-w-3 flex-1 ${CONNECTOR_CLASS[stage.state]}`}
              />
            ) : null}
          </li>
        ))}
      </ol>
    </Link>
  );
}
