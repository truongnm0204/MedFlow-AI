import { ArrowLeft, RefreshCw, Route } from 'lucide-react';
import { Link } from 'react-router-dom';

import { getErrorMessage } from '@/shared/lib/get-error-message';
import { visitStatusLabel } from '@/shared/lib/status-label';
import { Alert } from '@/shared/ui/alert';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';

import { VISIT_TIMELINE_POLL_MS } from '../hooks/use-visit-timeline';
import type { VisitTimelineDto } from '../types/visit-timeline.types';
import { VisitJourneySummary } from './visit-journey-summary';
import { VisitTimelineDiagnostics } from './visit-timeline-diagnostics';
import { VisitTimelineStepper } from './visit-timeline-stepper';

interface VisitJourneyDetailContentProps {
  visitIdOrCode: string;
  data: VisitTimelineDto | undefined;
  isPending: boolean;
  isError: boolean;
  error: unknown;
  isFetching: boolean;
  onRefresh: () => void;
  /** Nguồn quay lại: danh sách lượt khám (bệnh nhân) hoặc hàng đợi lễ tân/bác sĩ. */
  backTo: string;
  backLabel: string;
}

/** Thân màn lộ trình lượt khám — dùng chung cho cổng bệnh nhân, lễ tân và bác sĩ. */
export function VisitJourneyDetailContent({
  visitIdOrCode,
  data,
  isPending,
  isError,
  error,
  isFetching,
  onRefresh,
  backTo,
  backLabel,
}: VisitJourneyDetailContentProps) {
  const stages = data?.stages ?? [];
  const visitCode = data?.visitCode || visitIdOrCode;
  const hasStages = stages.length > 0;

  return (
    <>
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to={backTo}
              className="inline-flex items-center gap-1 text-xs font-semibold text-sub transition-colors hover:text-primary"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{backLabel}</span>
            </Link>
          </div>
          <h1 className="mt-1 text-2xl font-extrabold text-ink sm:text-3xl">Chi tiết lượt khám</h1>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-sub">
            <span>
              Mã lượt khám:{' '}
              <span className="font-mono font-bold text-ink">{visitCode || 'Chưa xác định'}</span>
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
          onClick={onRefresh}
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          <span>Làm mới</span>
        </Button>
      </div>

      <div data-testid="visit-journey-detail-page">
        {isPending ? (
          <div role="status" className="rounded-2xl border border-border bg-white p-8 shadow-xs">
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
            <Button variant="primary" size="md" type="button" onClick={onRefresh}>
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
              onClick={onRefresh}
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              <span>Thử lại</span>
            </Button>
          </div>
        ) : (
          <>
            <VisitJourneySummary data={data} stages={stages} />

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
    </>
  );
}
