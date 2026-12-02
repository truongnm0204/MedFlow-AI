import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { DiagnosticAssignmentSlipModal } from '@/features/diagnostic/components/diagnostic-assignment-slip-modal';
import { useRoleAccess } from '@/features/auth/hooks/use-role-access';
import { PatientDrawer } from '@/shared/components/journey';
import { UnsavedChangesModal, useUnsavedChanges } from '@/shared/hooks/use-unsaved-changes';
import { getErrorMessage } from '@/shared/lib/get-error-message';
import { Alert } from '@/shared/ui/alert';

import { DiagnosticSidebar } from '../components/diagnostic-sidebar';
import { WorkbenchCaseColumn } from '../components/workbench/workbench-case-column';
import { WorkbenchHeader } from '../components/workbench/workbench-header';
import { WorkbenchJourneyDrawer } from '../components/workbench/workbench-journey-drawer';
import { WorkbenchPdfDrawer } from '../components/workbench/workbench-pdf-drawer';
import { WorkbenchQueuePanel } from '../components/workbench/workbench-queue-panel';
import { useDiagnosticWorkbenchQueue } from '../hooks/use-diagnostic-workbench-queue';

export function DiagnosticWorkbenchPage() {
  const [searchParams] = useSearchParams();
  const { hasPermission } = useRoleAccess();
  const [selectedOrderCode, setSelectedOrderCode] = useState<string | null>(() => {
    const initial = searchParams.get('order') ?? searchParams.get('orderCode') ?? '';
    return initial.trim() || null;
  });
  const [queueDrawerOpen, setQueueDrawerOpen] = useState(false);
  const [journeyOpen, setJourneyOpen] = useState(false);
  const [pdfUrl, setPdfUrl] = useState('');
  const [slipOpen, setSlipOpen] = useState(false);
  const [isResultDirty, setIsResultDirty] = useState(false);
  const { isBlocked, confirmNavigation, cancelNavigation, guardAction } =
    useUnsavedChanges(isResultDirty);

  const queue = useDiagnosticWorkbenchQueue();
  const canReassign = hasPermission('DIAGNOSTIC_REROUTE');
  const firstEntry =
    queue.entries.find((entry) => entry.orderCode) ??
    queue.allEntries.find((entry) => entry.orderCode) ??
    queue.verifyItems.find((item) => item.orderCode);
  const resolvedOrderCode = selectedOrderCode ?? firstEntry?.orderCode ?? null;
  const selectedEntry = useMemo(
    () =>
      queue.allEntries.find(
        (entry) => entry.orderCode?.toUpperCase() === (resolvedOrderCode ?? '').toUpperCase(),
      ) ?? null,
    [queue.allEntries, resolvedOrderCode],
  );
  const fallbackOrder =
    queue.verifyItems.find(
      (item) => item.orderCode.toUpperCase() === (resolvedOrderCode ?? '').toUpperCase(),
    ) ?? null;

  const selectOrder = (orderCode: string) => {
    if (!orderCode || orderCode.toUpperCase() === (resolvedOrderCode ?? '').toUpperCase()) return;
    guardAction(() => {
      setIsResultDirty(false);
      setSelectedOrderCode(orderCode);
    });
  };

  const queuePanel = (
    <WorkbenchQueuePanel
      tabs={queue.tabs}
      activeTab={queue.activeTab}
      onTabChange={queue.setTab}
      loading={queue.boardQuery.isPending}
      errorText={
        queue.boardQuery.isError
          ? getErrorMessage(queue.boardQuery.error, 'Không thể tải hàng đợi phòng cận lâm sàng.')
          : undefined
      }
      onRetry={() => void queue.boardQuery.refetch()}
      entries={queue.entries}
      selectedOrderCode={resolvedOrderCode}
      onSelectOrder={selectOrder}
      total={queue.boardQuery.data?.total ?? queue.entries.length}
      page={queue.page}
      pageSize={queue.boardQuery.data?.pageSize ?? 20}
      onPageChange={queue.setPage}
      keyword={queue.keyword}
      onKeywordChange={queue.setKeyword}
      onRefresh={() => void queue.boardQuery.refetch()}
      isRefreshing={queue.boardQuery.isFetching}
      verify={{
        items: queue.verifyItems,
        isLoading: queue.verifyQuery.isPending,
        error: queue.verifyQuery.error,
        onRetry: () => void queue.verifyQuery.refetch(),
      }}
    />
  );

  return (
    <div className="flex min-h-screen bg-canvas font-sans text-ink antialiased">
      <DiagnosticSidebar
        staffName={queue.user?.fullName ?? undefined}
        departmentName={queue.boardQuery.data?.departmentName ?? 'Khối Cận lâm sàng'}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <WorkbenchHeader
          facilityName={
            queue.boardQuery.data?.facilityName || queue.boardQuery.data?.hospitalName || ''
          }
          departmentName={queue.boardQuery.data?.departmentName || 'Khoa Cận lâm sàng'}
          points={queue.assignedPoints.map((point) => ({
            ...point,
            count: queue.pointCount(point.id),
          }))}
          pointValue={queue.effectivePointId}
          allPointsLabel={`Tất cả phòng của tôi${
            queue.allPointsCount != null ? ` • ${queue.allPointsCount} chờ` : ''
          }`}
          onPointChange={queue.setPoint}
          onOpenQueue={() => setQueueDrawerOpen(true)}
        />

        <main className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-6">
          {queue.assignmentQuery.isError ? (
            <Alert tone="error">
              {getErrorMessage(
                queue.assignmentQuery.error,
                'Không tải được phạm vi phòng đang phụ trách.',
              )}
            </Alert>
          ) : null}
          {!queue.assignmentQuery.isPending &&
          !queue.assignmentQuery.isError &&
          !queue.isAssigned ? (
            <Alert tone="warning">
              Tài khoản chưa được phân công phòng/điểm cận lâm sàng. Danh sách sẽ trống cho tới khi
              quản trị cơ sở phân công.
            </Alert>
          ) : null}

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(320px,380px)_minmax(0,1fr)]">
            <div className="hidden xl:block">{queuePanel}</div>
            <WorkbenchCaseColumn
              selectedOrderCode={resolvedOrderCode}
              selectedEntry={selectedEntry}
              fallbackOrder={fallbackOrder}
              allEntries={queue.allEntries}
              canWriteResult={queue.canWriteResult}
              canReassign={canReassign}
              onOpenJourney={() => setJourneyOpen(true)}
              onPrint={() => setSlipOpen(true)}
              onOpenPdf={setPdfUrl}
              onDirtyChange={setIsResultDirty}
            />
          </div>
        </main>
      </div>

      <PatientDrawer
        open={queueDrawerOpen}
        onClose={() => setQueueDrawerOpen(false)}
        title="Hàng đợi phòng tôi"
      >
        {queuePanel}
      </PatientDrawer>
      <WorkbenchJourneyDrawer
        open={journeyOpen}
        visitCode={selectedEntry?.visitCode ?? fallbackOrder?.visitCode ?? ''}
        patientName={selectedEntry?.patientName ?? fallbackOrder?.patient.fullName ?? ''}
        onClose={() => setJourneyOpen(false)}
      />
      <WorkbenchPdfDrawer
        open={Boolean(pdfUrl)}
        url={pdfUrl}
        subtitle={resolvedOrderCode ?? undefined}
        onClose={() => setPdfUrl('')}
      />
      <DiagnosticAssignmentSlipModal
        open={slipOpen}
        visitIdOrCode={selectedEntry?.visitCode ?? fallbackOrder?.visitCode ?? null}
        onClose={() => setSlipOpen(false)}
      />
      <UnsavedChangesModal open={isBlocked} onStay={cancelNavigation} onLeave={confirmNavigation} />
    </div>
  );
}
