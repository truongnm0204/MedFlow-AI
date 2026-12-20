import { Check } from 'lucide-react';

import type { ConsultationWorkspaceResponseDto } from '../types/consultation-workspace.types';
import { activeDiagnosticOrders } from '../utils/diagnostic-order-status';
import type { StepGate, WorkbenchStepDefinition } from '../utils/workbench-step';

export interface WorkbenchStepperProps {
  steps: readonly WorkbenchStepDefinition[];
  currentStep: number;
  viewedStep: number;
  gates: Record<number, StepGate>;
  examCompleted?: boolean;
  /** Workspace đang xem — dùng để ẩn bước 3 "Chờ kết quả" khi ca không có CLS nào. */
  workspace?: ConsultationWorkspaceResponseDto | null;
  onSelectStep: (step: number) => void;
}

/**
 * Thanh bước của ca đang chọn: đúng MỘT bước current (theo dữ liệu BE).
 * Bước đã qua bấm lại để xem; bước chưa đủ dữ liệu bị khoá kèm lý do.
 * Bước 3 "Chờ kết quả" ẩn khi ca không có chỉ định CLS nào — khám xong kết luận luôn được.
 */
export function WorkbenchStepper({
  steps,
  currentStep,
  viewedStep,
  gates,
  examCompleted = true,
  workspace,
  onSelectStep,
}: WorkbenchStepperProps) {
  const hasAnyOrder =
    activeDiagnosticOrders(workspace?.clinicalContext.diagnosticOrders ?? []).length > 0;
  const visibleSteps = steps.filter((step) => step.id !== 'results' || hasAnyOrder);
  return (
    <ol aria-label="Các bước xử lý ca khám" className="flex flex-wrap items-stretch gap-1.5">
      {visibleSteps.map((step) => {
        const stepNo = steps.indexOf(step) + 1;
        const isCurrent = stepNo === currentStep;
        const isDone = stepNo < currentStep && (stepNo !== 1 || examCompleted);
        const isViewed = stepNo === viewedStep && !isCurrent;
        const gate = gates[stepNo] ?? { enabled: true, disabledReason: null };
        const canView = stepNo <= currentStep && gate.enabled;
        return (
          <li key={step.id} className="min-w-0 flex-1">
            <button
              type="button"
              aria-current={isCurrent ? 'step' : undefined}
              aria-pressed={isViewed}
              data-testid={`workbench-step-${step.id}`}
              disabled={!canView}
              title={!canView ? (gate.disabledReason ?? undefined) : undefined}
              onClick={() => onSelectStep(stepNo)}
              className={`flex w-full items-center gap-2 rounded-xl border px-3 py-2 text-left text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-60 ${
                isCurrent
                  ? 'border-primary bg-primary text-white shadow-sm'
                  : isViewed
                    ? 'border-primary/40 bg-primary/5 text-primary'
                    : isDone
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                      : 'border-border bg-white text-sub'
              }`}
            >
              <span
                aria-hidden="true"
                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[10px] font-bold ${
                  isDone
                    ? 'border-emerald-600 bg-emerald-600 text-white'
                    : isCurrent
                      ? 'border-white/50 bg-white/20 text-white'
                      : 'border-border bg-white'
                }`}
              >
                {isDone ? <Check className="h-3 w-3" /> : stepNo}
              </span>
              <span className="truncate">{step.label}</span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}
