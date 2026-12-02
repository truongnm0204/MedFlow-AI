import { useState } from 'react';

import { PatientDrawer } from '@/shared/components/journey';
import { getErrorMessage } from '@/shared/lib/get-error-message';
import { Alert } from '@/shared/ui/alert';
import { Spinner } from '@/shared/ui/spinner';

import { DiagnosticResultDetailPanel } from './diagnostic-result-detail-panel';
import { DiagnosticResultListCard } from './diagnostic-result-list-card';
import { DiagnosticResultsReviewForm } from './diagnostic-results-review-form';
import {
  useDiagnosticResultsReview,
  useReviewDiagnosticResults,
} from '../hooks/use-consultation-workspace';
import type { ReviewDiagnosticResultsInput } from '../schemas/review-diagnostic-results.schema';

export interface WorkbenchResultsStepProps {
  visitCode: string;
  canWriteMedicalRecord: boolean;
}

/** Bước Chờ kết quả: danh sách kết quả + phiếu chi tiết trong drawer + xác nhận đã xem xét. */
export function WorkbenchResultsStep({
  visitCode,
  canWriteMedicalRecord,
}: WorkbenchResultsStepProps) {
  const { data, isPending, isError, error, refetch } = useDiagnosticResultsReview(visitCode);
  const reviewMutation = useReviewDiagnosticResults();
  const [selectedOrderId, setSelectedOrderId] = useState<number | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const items = (data?.items ?? []).filter((item) => item.orderStatus !== 'CANCELLED');
  const selected = items.find((item) => item.orderId === selectedOrderId) ?? null;
  const readyOrderIds = items.filter((item) => item.isResultReady).map((item) => item.orderId);

  const handleReview = async (input: ReviewDiagnosticResultsInput): Promise<boolean> => {
    setNotice(null);
    setSubmitError(null);
    try {
      await reviewMutation.mutateAsync({
        idOrCode: visitCode,
        payload: {
          orderIds: input.orderIds,
          clinicalInterpretation: input.clinicalInterpretation || null,
        },
      });
      setNotice(
        `Đã ghi nhận xem xét ${input.orderIds.length} kết quả cận lâm sàng cho lượt khám ${visitCode}.`,
      );
      return true;
    } catch (error) {
      setSubmitError(getErrorMessage(error, 'Không thể ghi nhận xem xét kết quả cận lâm sàng.'));
      return false;
    }
  };

  if (isPending) {
    return (
      <div
        role="status"
        className="flex items-center justify-center gap-2 rounded-2xl border border-border bg-white p-10 text-xs font-medium text-sub"
      >
        <Spinner className="h-4 w-4 text-primary" />
        Đang tải kết quả cận lâm sàng...
      </div>
    );
  }

  if (isError || !data) {
    return (
      <div className="space-y-2">
        <Alert tone="error">
          {getErrorMessage(error, 'Không thể tải kết quả cận lâm sàng của lượt khám này.')}
        </Alert>
        <button
          type="button"
          onClick={() => void refetch()}
          className="rounded-lg border border-border bg-white px-3 py-1.5 text-xs font-semibold text-navy hover:bg-canvas"
        >
          Thử lại
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div
        role="status"
        data-testid="workbench-results-readiness"
        className={`rounded-xl border px-4 py-3 text-xs font-bold ${
          data.mandatoryPendingCount === 0
            ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
            : 'border-amber-200 bg-amber-50 text-amber-800'
        }`}
      >
        {data.readyResultsCount}/{data.totalOrdersCount} kết quả đã sẵn sàng
        {data.mandatoryPendingCount > 0
          ? ` • còn ${data.mandatoryPendingCount} kết quả bắt buộc chưa hoàn tất`
          : ' • đủ điều kiện kết luận'}
      </div>

      {notice ? <Alert tone="success">{notice}</Alert> : null}
      {submitError ? <Alert tone="error">{submitError}</Alert> : null}

      {items.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border bg-white p-8 text-center text-sm text-sub">
          Lượt khám chưa có chỉ định cận lâm sàng nào.
        </p>
      ) : (
        <section aria-label="Danh mục kết quả cận lâm sàng" className="space-y-3">
          {items.map((item, index) => (
            <DiagnosticResultListCard
              key={item.orderId}
              result={item}
              index={index + 1}
              isSelected={item.orderId === selectedOrderId && drawerOpen}
              onSelect={(orderId) => {
                setSelectedOrderId(orderId);
                setDrawerOpen(true);
              }}
            />
          ))}
        </section>
      )}

      {canWriteMedicalRecord && data.canAcknowledgeDiagnosticResults ? (
        <DiagnosticResultsReviewForm
          readyOrderIds={readyOrderIds}
          isSubmitting={reviewMutation.isPending}
          onSubmit={handleReview}
        />
      ) : data.disabledReason ? (
        <Alert tone="info">{data.disabledReason}</Alert>
      ) : null}

      <PatientDrawer
        open={drawerOpen && selected !== null}
        onClose={() => setDrawerOpen(false)}
        title="Phiếu kết quả cận lâm sàng"
        subtitle={selected ? `${selected.serviceName} • ${selected.orderCode}` : undefined}
      >
        {selected ? <DiagnosticResultDetailPanel result={selected} /> : null}
      </PatientDrawer>
    </div>
  );
}
