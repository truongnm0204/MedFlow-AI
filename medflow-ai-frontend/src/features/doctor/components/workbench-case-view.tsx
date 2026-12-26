import { useState, type ReactNode } from 'react';

import { NextActionButton } from '@/shared/components/journey';
import { Alert } from '@/shared/ui/alert';
import { Spinner } from '@/shared/ui/spinner';

import { WorkbenchCaseHeader } from './workbench-case-header';
import { WorkbenchConclusionStep } from './workbench-conclusion-step';
import { WorkbenchDiagnosticStep } from './workbench-diagnostic-step';
import { WorkbenchExamStep } from './workbench-exam-step';
import { WorkbenchResultsStep } from './workbench-results-step';
import { WorkbenchSignStep } from './workbench-sign-step';
import { WORKBENCH_STEPS, hasRecordedVitalSigns } from '../utils/workbench-step';
import { WorkbenchStepper } from './workbench-stepper';
import type { WorkbenchCaseController } from '../hooks/use-workbench-case';

export interface WorkbenchCaseViewProps {
  controller: WorkbenchCaseController;
  queuePanel: ReactNode;
  onOpenJourney: () => void;
  onPrintOrders: () => void;
  onOpenPaymentQr: () => void;
}

/** Hai cột: hàng đợi (desktop) + ca đang chọn với stepper và đúng panel của bước đang xem. */
export function WorkbenchCaseView({
  controller,
  queuePanel,
  onOpenJourney,
  onPrintOrders,
  onOpenPaymentQr,
}: WorkbenchCaseViewProps) {
  const { workspace, viewedStep } = controller;
  const [conclusionTab, setConclusionTab] = useState<'diagnosis' | 'prescription'>('diagnosis');
  const isSignFormOpen = viewedStep === WORKBENCH_STEPS.length && controller.signFormOpen;

  return (
    <main className="grid flex-1 grid-cols-1 gap-4 overflow-y-auto p-4 lg:p-6 xl:grid-cols-[340px_minmax(0,1fr)]">
      <aside className="hidden xl:block" aria-label="Hàng đợi của tôi">
        {queuePanel}
      </aside>

      <section className="min-w-0 space-y-3" aria-label="Ca đang khám">
        {!controller.selectedVisitCode ? (
          <div className="rounded-2xl border border-dashed border-border bg-white p-10 text-center text-sm text-sub">
            Chọn bệnh nhân trong hàng đợi để bắt đầu.
          </div>
        ) : controller.workspacePending ? (
          <div
            role="status"
            className="flex items-center justify-center gap-2 rounded-2xl border border-border bg-white p-12 text-xs font-medium text-sub"
          >
            <Spinner className="h-4 w-4 text-primary" />
            Đang tải ca khám...
          </div>
        ) : controller.workspaceError || !workspace ? (
          <div className="space-y-2">
            <Alert tone="error">
              {controller.workspaceError ?? 'Không thể tải dữ liệu ca khám.'}
            </Alert>
            <button
              type="button"
              onClick={controller.refetchWorkspace}
              className="rounded-lg border border-border bg-white px-3 py-1.5 text-xs font-semibold text-navy hover:bg-canvas"
            >
              Thử lại
            </button>
          </div>
        ) : (
          <>
            <WorkbenchCaseHeader workspace={workspace} onOpenJourney={onOpenJourney} />
            {controller.actionError ? <Alert tone="error">{controller.actionError}</Alert> : null}
            <WorkbenchStepper
              steps={WORKBENCH_STEPS}
              currentStep={controller.derivedStep}
              viewedStep={viewedStep}
              gates={controller.gates}
              examCompleted={hasRecordedVitalSigns(workspace.clinicalContext)}
              workspace={workspace}
              onSelectStep={controller.setViewedStep}
            />

            <div className="rounded-2xl border border-border bg-white p-4 shadow-sm">
              {viewedStep === 1 ? (
                <WorkbenchExamStep
                  workspace={workspace}
                  canWriteMedicalRecord={controller.canWriteMedicalRecord}
                  onDirtyChange={controller.setClinicalDirty}
                />
              ) : viewedStep === 2 ? (
                <WorkbenchDiagnosticStep
                  workspace={workspace}
                  canOrderDiagnostics={controller.canOrderDiagnostics}
                  onOpenPaymentQr={onOpenPaymentQr}
                  onPrintOrders={onPrintOrders}
                />
              ) : viewedStep === 3 ? (
                <WorkbenchResultsStep
                  visitCode={workspace.visit.visitCode}
                  canWriteMedicalRecord={controller.canWriteMedicalRecord}
                />
              ) : viewedStep === 4 ? (
                <WorkbenchConclusionStep
                  key={workspace.visit.visitCode}
                  workspace={workspace}
                  onReload={controller.refetchWorkspace}
                  onDirtyChange={controller.setDiagnosisDirty}
                  defaultTab={conclusionTab}
                  onOpenSign={() => {
                    controller.setViewedStep(5);
                    controller.setSignFormOpen(true);
                  }}
                />
              ) : (
                <WorkbenchSignStep
                  workspace={workspace}
                  canWriteMedicalRecord={controller.canWriteMedicalRecord}
                  formOpen={controller.signFormOpen}
                  onToggleForm={controller.setSignFormOpen}
                  onRefreshWorkspace={controller.refetchWorkspace}
                  onCompleted={controller.refetchWorkspace}
                  onOpenPrescription={() => {
                    setConclusionTab('prescription');
                    controller.setViewedStep(4);
                  }}
                />
              )}
            </div>

            {!isSignFormOpen && (
              <div className="sticky bottom-0 rounded-2xl border border-border bg-white p-3 shadow-sm">
                <NextActionButton
                  size="lg"
                  label={controller.primary.label}
                  disabledReason={controller.primary.disabledReason}
                  disabled={controller.openPending}
                  onClick={controller.primary.onClick}
                />
              </div>
            )}
          </>
        )}
      </section>
    </main>
  );
}
