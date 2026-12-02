import { FileDown } from 'lucide-react';

import { getErrorMessage } from '@/shared/lib/get-error-message';
import { Alert } from '@/shared/ui/alert';
import { Button } from '@/shared/ui/button';
import { Card, CardContent } from '@/shared/ui/card';

import { DiagnosticResultEntryDetailPanel } from '../diagnostic-result-entry-detail-panel';
import type {
  DiagnosticOrderClinicalSummaryDto,
  DiagnosticResultEntryItemDto,
  DiagnosticResultHistoryItemDto,
  DiagnosticResultVersionItemDto,
  EnterDiagnosticResultRequest,
  UpdateDiagnosticResultRequest,
} from '../../types/diagnostic.types';

interface WorkbenchResultPanelProps {
  order: DiagnosticResultEntryItemDto | null;
  clinicalContext?: DiagnosticOrderClinicalSummaryDto | null;
  versions?: DiagnosticResultVersionItemDto[];
  statusHistory?: DiagnosticResultHistoryItemDto[];
  isLoading: boolean;
  error: unknown;
  onRetry: () => void;
  hasResultWritePermission: boolean;
  isSubmitting: boolean;
  onEnterResult: (
    orderCode: string,
    payload: EnterDiagnosticResultRequest,
  ) => Promise<boolean> | void;
  onUpdateResult: (
    orderCode: string,
    payload: UpdateDiagnosticResultRequest,
  ) => Promise<boolean> | void;
  onDirtyChange: (isDirty: boolean) => void;
  onOpenPdf: (url: string) => void;
  onCreateReturnSchedule: () => void;
}

export function WorkbenchResultPanel({
  order,
  clinicalContext,
  versions,
  statusHistory,
  isLoading,
  error,
  onRetry,
  hasResultWritePermission,
  isSubmitting,
  onEnterResult,
  onUpdateResult,
  onDirtyChange,
  onOpenPdf,
  onCreateReturnSchedule,
}: WorkbenchResultPanelProps) {
  if (isLoading && !order) {
    return (
      <Card>
        <CardContent className="py-8 text-center text-xs text-sub" role="status">
          Đang tải kết quả và điều kiện nhập kết quả...
        </CardContent>
      </Card>
    );
  }

  if (error && !order) {
    return (
      <Card>
        <CardContent className="space-y-2 py-4">
          <Alert tone="error">
            {getErrorMessage(error, 'Không tải được dữ liệu kết quả cận lâm sàng.')}
          </Alert>
          <Button type="button" variant="secondary" size="sm" onClick={onRetry}>
            Thử lại
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <section id="workbench-result-panel" className="space-y-2" aria-label="Kết quả cận lâm sàng">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-navy">Kết quả &amp; tài liệu</h3>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={!order}
            onClick={onCreateReturnSchedule}
            data-testid="workbench-create-return-schedule"
          >
            Lập phiếu hẹn trả KQ
          </Button>
          {order?.reportFileUrl ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => onOpenPdf(order.reportFileUrl!)}
              data-testid="workbench-open-pdf"
            >
              <FileDown className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Mở tệp PDF</span>
            </Button>
          ) : null}
        </div>
      </div>

      <DiagnosticResultEntryDetailPanel
        order={order}
        clinicalContext={clinicalContext ?? null}
        versions={versions}
        statusHistory={statusHistory}
        hasResultWritePermission={hasResultWritePermission}
        isSubmitting={isSubmitting}
        onEnterResult={onEnterResult}
        onUpdateResult={onUpdateResult}
        onDirtyChange={onDirtyChange}
      />
    </section>
  );
}
