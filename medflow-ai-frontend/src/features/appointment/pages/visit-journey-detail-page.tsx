import { ArrowLeft, ArrowRight, ChevronRight, Home, MapPin, RefreshCw, Route } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';

import { AppHeader } from '@/shared/components/layout/app-header';
import { PatientFooter } from '@/shared/components/layout/patient-footer';
import { getErrorMessage } from '@/shared/lib/get-error-message';
import { visitStatusLabel } from '@/shared/lib/status-label';
import { Alert } from '@/shared/ui/alert';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';

import {
  VisitTimelineDiagnostics,
  VisitTimelineStepper,
} from '../components/visit-timeline-stepper';
import type { VisitTimelineAudience } from '../api/visit-timeline.api';
import { VISIT_TIMELINE_POLL_MS, useVisitTimelineQuery } from '../hooks/use-visit-timeline';
import type { VisitTimelineStageDto } from '../types/visit-timeline.types';

function findCurrentStage(stages: VisitTimelineStageDto[]) {
  const index = stages.findIndex((stage) => stage.state === 'CURRENT');
  return index >= 0 ? { stage: stages[index], index } : null;
}

function findNextStage(stages: VisitTimelineStageDto[]) {
  const current = findCurrentStage(stages);
  const candidates = current ? stages.slice(current.index + 1) : stages;
  return candidates.find((stage) => stage.state === 'UPCOMING') ?? null;
}

/**
 * Màn chi tiết lượt khám.
 *
 * BE chốt 4 alias cùng payload (patient/reception/doctor/staff); `audience` quyết định alias
 * và được truyền từ route theo vai trò. Shape chuẩn hóa tại `schemas/visit-timeline.schema.ts`.
 * Không dùng mock/fallback giả trong đường chạy thật.
 */
export interface VisitJourneyDetailPageProps {
  /** Vai trò người xem -> chọn path API tương ứng; mặc định 'patient' cho cổng bệnh nhân. */
  audience?: VisitTimelineAudience;
}

export function VisitJourneyDetailPage({ audience = 'patient' }: VisitJourneyDetailPageProps = {}) {
  const { visitIdOrCode = '' } = useParams<{ visitIdOrCode: string }>();
  const { data, isPending, isError, error, refetch, isFetching } = useVisitTimelineQuery(
    visitIdOrCode,
    audience,
  );
  const stages = data?.stages ?? [];
  const current = findCurrentStage(stages);
  const nextStage = findNextStage(stages);
  const finalDoneStage = [...stages].reverse().find((stage) => stage.state === 'DONE') ?? null;
  const visitCode = data?.visitCode || visitIdOrCode;
  const hasStages = stages.length > 0;

  return (
    <div className="flex min-h-screen flex-col bg-canvas font-sans text-ink antialiased">
      <AppHeader />

      <main className="flex-1 pb-16 pt-5">
        <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8">
          <nav aria-label="Breadcrumb" className="mb-4 flex items-center gap-2 text-xs text-sub">
            <Link to="/" className="flex items-center gap-1.5 transition-colors hover:text-primary">
              <Home className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Trang chủ</span>
            </Link>
            <ChevronRight className="h-3.5 w-3.5 text-sub/60" aria-hidden="true" />
            <Link to="/patient/visits" className="transition-colors hover:text-primary">
              Lượt khám của tôi
            </Link>
            <ChevronRight className="h-3.5 w-3.5 text-sub/60" aria-hidden="true" />
            <span className="font-semibold text-primary">Lộ trình lượt khám</span>
          </nav>

          <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <Link
                  to="/patient/visits"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-sub transition-colors hover:text-primary"
                >
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Danh sách lượt khám</span>
                </Link>
              </div>
              <h1 className="mt-1 text-2xl font-extrabold text-ink sm:text-3xl">
                Chi tiết lượt khám
              </h1>
              <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-sub">
                <span>
                  Mã lượt khám:{' '}
                  <span className="font-mono font-bold text-ink">
                    {visitCode || 'Chưa xác định'}
                  </span>
                </span>
                {data?.visitStatus ? (
                  <Badge tone="sky">{visitStatusLabel(data.visitStatus)}</Badge>
                ) : null}
              </p>
            </div>
            <Button
              variant="secondary"
              size="md"
              type="button"
              loading={isFetching}
              disabled={isPending}
              onClick={() => void refetch()}
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              <span>Làm mới</span>
            </Button>
          </div>

          <div data-testid="visit-journey-detail-page">
            {isPending ? (
              <div
                role="status"
                className="rounded-2xl border border-border bg-white p-8 shadow-xs"
              >
                <p className="text-sm font-semibold text-ink">Đang tải lộ trình lượt khám...</p>
                <div className="mt-4 space-y-3" aria-hidden="true">
                  <div className="h-4 w-1/3 animate-pulse rounded bg-slate-100" />
                  <div className="h-20 animate-pulse rounded-xl bg-slate-50" />
                </div>
              </div>
            ) : isError ? (
              <div data-testid="visit-timeline-error" className="space-y-3">
                <Alert tone="error">
                  <span className="font-bold">Không thể tải lộ trình lượt khám. </span>
                  {getErrorMessage(error, 'Đã xảy ra lỗi khi kết nối máy chủ lộ trình.')}
                </Alert>
                <Button variant="primary" size="md" type="button" onClick={() => void refetch()}>
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                  <span>Thử lại</span>
                </Button>
              </div>
            ) : !hasStages ? (
              <div
                data-testid="visit-timeline-empty"
                className="rounded-2xl border border-border bg-white p-8 text-center shadow-xs"
              >
                <Route className="mx-auto h-8 w-8 text-sub" aria-hidden="true" />
                <p className="mt-2 text-sm font-bold text-ink">
                  Chưa có dữ liệu lộ trình cho lượt khám này
                </p>
                <p className="mt-1 text-xs text-sub">
                  Bệnh viện chưa ghi nhận giai đoạn nào. Vui lòng làm mới để kiểm tra lại.
                </p>
                <Button
                  variant="secondary"
                  size="md"
                  type="button"
                  className="mt-4"
                  onClick={() => void refetch()}
                >
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                  <span>Thử lại</span>
                </Button>
              </div>
            ) : (
              <>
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
                      <p className="mt-1 text-xs text-sub">
                        Giai đoạn cuối: {finalDoneStage.label}
                      </p>
                    ) : null}
                  </div>

                  <div className="rounded-xl border border-sky-100 bg-white p-3">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-sub">
                      Bước tiếp theo
                    </p>
                    {nextStage ? (
                      <div data-testid="visit-timeline-next-action">
                        <p className="mt-0.5 flex items-center gap-1 text-sm font-bold text-primary">
                          <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>{nextStage.label}</span>
                        </p>
                        {nextStage.location ? (
                          <p className="mt-0.5 flex items-start gap-1 text-[11px] text-sub">
                            <MapPin
                              className="mt-0.5 h-3 w-3 shrink-0 text-primary"
                              aria-hidden="true"
                            />
                            <span>{nextStage.location}</span>
                          </p>
                        ) : null}
                        {nextStage.note ? (
                          <p className="mt-0.5 text-[11px] leading-relaxed text-sub">
                            {nextStage.note}
                          </p>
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

                <section
                  aria-label="Tiến trình lượt khám"
                  className="mt-6 rounded-2xl border border-border bg-white p-5 shadow-xs"
                >
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-sm font-extrabold text-ink">Tiến trình lượt khám</h2>
                    {!data?.isTerminal ? (
                      <p
                        data-testid="visit-timeline-polling"
                        role="status"
                        className="text-[11px] text-sub"
                      >
                        Tự động cập nhật mỗi {Math.round(VISIT_TIMELINE_POLL_MS / 1000)} giây
                      </p>
                    ) : null}
                  </div>
                  <VisitTimelineStepper stages={stages} />
                </section>

                <VisitTimelineDiagnostics stages={stages} />
              </>
            )}
          </div>
        </div>
      </main>

      <PatientFooter />
    </div>
  );
}
