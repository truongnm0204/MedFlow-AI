import { ArrowRight, MapPin } from 'lucide-react';

import type { VisitTimelineDto, VisitTimelineStageDto } from '../types/visit-timeline.types';

function findCurrentStage(stages: VisitTimelineStageDto[]) {
  const index = stages.findIndex((stage) => stage.state === 'CURRENT');
  return index >= 0 ? { stage: stages[index], index } : null;
}

function findNextStage(stages: VisitTimelineStageDto[]) {
  const current = findCurrentStage(stages);
  const candidates = current ? stages.slice(current.index + 1) : stages;
  return candidates.find((stage) => stage.state === 'UPCOMING') ?? null;
}

interface VisitJourneySummaryProps {
  data: VisitTimelineDto | undefined;
  stages: VisitTimelineStageDto[];
}

/** Tóm tắt giai đoạn hiện tại + bước tiếp theo; dùng trong màn lộ trình lượt khám. */
export function VisitJourneySummary({ data, stages }: VisitJourneySummaryProps) {
  const current = findCurrentStage(stages);
  const nextStage = findNextStage(stages);
  const finalDoneStage = [...stages].reverse().find((stage) => stage.state === 'DONE') ?? null;

  return (
    <section
      data-testid="visit-timeline-summary"
      aria-label="Tóm tắt lộ trình lượt khám"
      className="grid grid-cols-1 gap-3 rounded-2xl border border-sky-200 bg-sky-50/40 p-5 shadow-xs sm:grid-cols-2"
    >
      <div>
        <p className="text-[10px] font-bold uppercase tracking-wider text-sub">
          Giai đoạn hiện tại
        </p>
        <p className="mt-1 text-lg font-extrabold text-primary">
          {current
            ? current.stage.label
            : data?.isTerminal
              ? 'Lượt khám đã hoàn tất'
              : 'Đang cập nhật'}
        </p>
        {current?.stage.note ? (
          <p className="mt-1 text-xs leading-relaxed text-sub">{current.stage.note}</p>
        ) : null}
        {current?.stage.location ? (
          <p className="mt-1 flex items-center gap-1.5 text-xs font-semibold text-sub">
            <MapPin className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
            <span>{current.stage.location}</span>
          </p>
        ) : null}
        {!current && data?.isTerminal && finalDoneStage ? (
          <p className="mt-1 text-xs text-sub">Giai đoạn cuối: {finalDoneStage.label}</p>
        ) : null}
      </div>

      <div className="rounded-xl border border-sky-100 bg-white p-3">
        <p className="text-[10px] font-bold uppercase tracking-wider text-sub">Bước tiếp theo</p>
        {nextStage ? (
          <div data-testid="visit-timeline-next-action">
            <p className="mt-0.5 flex items-center gap-1 text-sm font-bold text-primary">
              <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{nextStage.label}</span>
            </p>
            {nextStage.location ? (
              <p className="mt-0.5 flex items-start gap-1 text-[11px] text-sub">
                <MapPin className="mt-0.5 h-3 w-3 shrink-0 text-primary" aria-hidden="true" />
                <span>{nextStage.location}</span>
              </p>
            ) : null}
            {nextStage.note ? (
              <p className="mt-0.5 text-[11px] leading-relaxed text-sub">{nextStage.note}</p>
            ) : null}
          </div>
        ) : (
          <p className="mt-0.5 text-xs text-sub">
            {data?.isTerminal
              ? 'Không còn bước nào cần thực hiện.'
              : 'Vui lòng chờ hướng dẫn tiếp theo từ nhân viên y tế.'}
          </p>
        )}
      </div>
    </section>
  );
}
