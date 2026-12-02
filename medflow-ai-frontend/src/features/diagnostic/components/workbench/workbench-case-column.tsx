import { useState } from 'react';

import { CreateReturnScheduleModal } from '@/features/return-schedule/components/create-return-schedule-modal';
import { ReasonModal } from '@/shared/components/journey';
import { Alert } from '@/shared/ui/alert';

import type {
  DiagnosticQueueEntryItemDto,
  DiagnosticResultEntryItemDto,
} from '../../types/diagnostic.types';
import { useDiagnosticWorkbenchCase } from '../../hooks/use-diagnostic-workbench-case';
import { WorkbenchCaseHeader } from './workbench-case-header';
import { WorkbenchResultPanel } from './workbench-result-panel';
import { WorkbenchStepper } from './workbench-stepper';

interface WorkbenchCaseColumnProps {
  selectedOrderCode: string | null;
  selectedEntry: DiagnosticQueueEntryItemDto | null;
  fallbackOrder: DiagnosticResultEntryItemDto | null;
  allEntries: DiagnosticQueueEntryItemDto[];
  canWriteResult: boolean;
  canReassign: boolean;
  onOpenJourney: () => void;
  onPrint: () => void;
  onOpenPdf: (url: string) => void;
  onDirtyChange: (dirty: boolean) => void;
}

export function WorkbenchCaseColumn({
  selectedOrderCode,
  selectedEntry,
  fallbackOrder,
  allEntries,
  canWriteResult,
  canReassign,
  onOpenJourney,
  onPrint,
  onOpenPdf,
  onDirtyChange,
}: WorkbenchCaseColumnProps) {
  const [returnScheduleOpen, setReturnScheduleOpen] = useState(false);
  const {
    detailQuery,
    activeOrder,
    caseView,
    step,
    primary,
    disabledReason,
    hasResult,
    isBusy,
    actionError,
    actionNotice,
    reasonModal,
    setReasonModal,
    runReasonAction,
    restoreTurn,
    enterResult,
    updateResult,
    handlePrimary,
  } = useDiagnosticWorkbenchCase({
    selectedOrderCode,
    selectedEntry,
    fallbackOrder,
    canWriteResult,
    allEntries,
    onDirtyChange,
  });

  const openOldResult = () => {
    const url =
      activeOrder?.reportFileUrl ||
      activeOrder?.versions?.find((version) => version.reportFileUrl)?.reportFileUrl ||
      '';
    if (url) {
      onOpenPdf(url);
      return;
    }
    document.getElementById('workbench-result-panel')?.scrollIntoView({ behavior: 'smooth' });
    document.querySelector<HTMLElement>('#result-text')?.focus();
  };

  return (
    <div className="space-y-3">
      {actionError ? <Alert tone="error">{actionError}</Alert> : null}
      {actionNotice ? (
        <div role="status">
          <Alert tone="success">{actionNotice}</Alert>
        </div>
      ) : null}

      <WorkbenchCaseHeader caseView={caseView} onOpenJourney={onOpenJourney} />
      <WorkbenchStepper
        step={step}
        primary={primary}
        disabledReason={disabledReason}
        busy={isBusy}
        onPrimary={handlePrimary}
        entry={selectedEntry}
        canReassign={canReassign}
        hasResult={hasResult}
        onMissedTurn={() => setReasonModal('missed')}
        onCancel={() => setReasonModal('cancel')}
        onRestore={() => void restoreTurn()}
        onPrint={onPrint}
        onViewResult={openOldResult}
      />
      <WorkbenchResultPanel
        order={activeOrder}
        clinicalContext={detailQuery.data?.clinicalContext ?? null}
        versions={detailQuery.data?.versions}
        statusHistory={detailQuery.data?.statusHistory}
        isLoading={detailQuery.isFetching}
        error={detailQuery.error}
        onRetry={() => void detailQuery.refetch()}
        hasResultWritePermission={canWriteResult}
        isSubmitting={isBusy}
        onEnterResult={enterResult}
        onUpdateResult={updateResult}
        onDirtyChange={onDirtyChange}
        onOpenPdf={onOpenPdf}
        onCreateReturnSchedule={() => setReturnScheduleOpen(true)}
      />

      <CreateReturnScheduleModal
        open={returnScheduleOpen}
        onClose={() => setReturnScheduleOpen(false)}
        prefill={
          activeOrder
            ? {
                visitId: String(activeOrder.visitId),
                diagnosticOrderId: String(activeOrder.orderId),
              }
            : null
        }
      />
      <ReasonModal
        open={reasonModal !== null}
        title={
          reasonModal === 'cancel'
            ? 'Từ chối / không thực hiện chỉ định'
            : 'Đánh dấu bệnh nhân qua lượt'
        }
        label="Lý do"
        confirmText={reasonModal === 'cancel' ? 'Xác nhận không thực hiện' : 'Xác nhận qua lượt'}
        minLength={5}
        busy={isBusy}
        onClose={() => setReasonModal(null)}
        onConfirm={(reason) => void runReasonAction(reason)}
      />
    </div>
  );
}
