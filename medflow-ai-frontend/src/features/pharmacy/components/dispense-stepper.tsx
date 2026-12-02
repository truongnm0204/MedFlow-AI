import { Check, Lock } from 'lucide-react';

import type { DispenseStepDescriptor } from '../types/dispense-workbench.types';

interface DispenseStepperProps {
  steps: DispenseStepDescriptor[];
  activeStep: number;
  onSelectStep: (stepId: number) => void;
}

/** Thanh 4 bước giữ ngữ cảnh đơn; bước khoá luôn hiển thị lý do. */
export function DispenseStepper({ steps, activeStep, onSelectStep }: DispenseStepperProps) {
  const activeLocked = steps.find((step) => step.id === activeStep)?.locked ?? false;
  const activeReason = steps.find((step) => step.id === activeStep)?.lockReason;

  return (
    <div className="space-y-2">
      <ol className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Các bước cấp phát">
        {steps.map((step) => {
          const isActive = step.id === activeStep;
          const isDone = step.id < activeStep && !step.locked;
          const reasonId = `dispense-step-reason-${step.id}`;
          return (
            <li key={step.id} className="min-w-0">
              <button
                type="button"
                onClick={() => !step.locked && onSelectStep(step.id)}
                disabled={step.locked}
                aria-current={isActive ? 'step' : undefined}
                aria-describedby={step.locked && step.lockReason ? reasonId : undefined}
                title={step.locked ? (step.lockReason ?? 'Bước bị khoá') : step.description}
                className={`flex w-full items-center gap-2 rounded-xl border px-2.5 py-2 text-left transition-colors ${
                  isActive
                    ? 'border-primary bg-primary text-white shadow-2xs'
                    : step.locked
                      ? 'cursor-not-allowed border-border bg-canvas text-sub'
                      : 'border-border bg-white text-ink hover:border-slate-300'
                }`}
              >
                <span
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-mono text-[10px] font-bold ${
                    isActive
                      ? 'bg-white/20 text-white'
                      : isDone
                        ? 'bg-emerald-100 text-emerald-700'
                        : 'bg-slate-100 text-sub'
                  }`}
                >
                  {isDone ? <Check className="h-3 w-3" aria-hidden="true" /> : step.id}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[11px] leading-tight font-bold">{step.label}</span>
                </span>
                {step.locked && <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />}
              </button>
              {step.locked && step.lockReason && (
                <p id={reasonId} className="mt-1 px-1 text-[10px] leading-tight text-amber-700">
                  {step.lockReason}
                </p>
              )}
            </li>
          );
        })}
      </ol>
      {activeLocked && activeReason && (
        <p role="status" className="text-[11px] font-semibold text-amber-700">
          Bước hiện tại bị khoá: {activeReason}
        </p>
      )}
    </div>
  );
}
