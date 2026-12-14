import { ArrowRight, CheckCircle2 } from 'lucide-react';
import { Link } from 'react-router-dom';

import { NextActionButton } from '@/shared/components/journey';
import { Card, CardContent } from '@/shared/ui/card';

import {
  WORKBENCH_STEPS,
  workbenchStepState,
  type WorkbenchPrimaryAction,
  type WorkbenchStepId,
} from '../../lib/diagnostic-workbench';
import type { DiagnosticQueueEntryItemDto } from '../../types/diagnostic.types';
import { WorkbenchOtherActions } from './workbench-other-actions';

interface WorkbenchStepperProps {
  step: WorkbenchStepId | null;
  primary: WorkbenchPrimaryAction | null;
  disabledReason: string | null;
  busy: boolean;
  onPrimary: () => void;
  entry: DiagnosticQueueEntryItemDto | null;
  canReassign: boolean;
  hasResult: boolean;
  onMissedTurn: () => void;
  onCancel: () => void;
  onRestore: () => void;
  onPrint: () => void;
  onViewResult: () => void;
}

export function WorkbenchStepper({
  step,
  primary,
  disabledReason,
  busy,
  onPrimary,
  entry,
  canReassign,
  hasResult,
  onMissedTurn,
  onCancel,
  onRestore,
  onPrint,
  onViewResult,
}: WorkbenchStepperProps) {
  const currentIndex = step ? WORKBENCH_STEPS.findIndex((item) => item.id === step) : -1;
  const currentHint = currentIndex >= 0 ? WORKBENCH_STEPS[currentIndex].hint : null;

  return (
    <Card data-testid="workbench-stepper">
      <CardContent className="space-y-4 p-4">
        <ol
          aria-label="Các bước xử lý cận lâm sàng"
          className="flex items-start gap-1 overflow-x-auto pb-1"
        >
          {WORKBENCH_STEPS.map((item, index) => {
            const state = workbenchStepState(item.id, step);
            return (
              <li
                key={item.id}
                data-testid={`workbench-step-${item.id}`}
                data-state={state}
                aria-current={state === 'CURRENT' ? 'step' : undefined}
                className="flex min-w-[92px] shrink-0 items-start gap-1"
              >
                <span className="flex min-w-0 flex-col items-center gap-1">
                  <span
                    className={`flex h-6 w-6 items-center justify-center rounded-full border text-[10px] font-bold ${
                      state === 'DONE'
                        ? 'border-emerald-600 bg-emerald-600 text-white'
                        : state === 'CURRENT'
                          ? 'border-primary bg-primary text-white ring-4 ring-primary/15'
                          : 'border-border bg-white text-sub'
                    }`}
                    aria-hidden="true"
                  >
                    {state === 'DONE' ? <CheckCircle2 className="h-3.5 w-3.5" /> : index + 1}
                  </span>
                  <span
                    className={`max-w-[88px] text-center text-[10px] leading-tight ${
                      state === 'CURRENT'
                        ? 'font-bold text-primary'
                        : state === 'DONE'
                          ? 'text-ink'
                          : 'text-sub'
                    }`}
                  >
                    {item.label}
                  </span>
                </span>
                {index < WORKBENCH_STEPS.length - 1 ? (
                  <span
                    aria-hidden="true"
                    className={`mt-3 h-0.5 min-w-3 flex-1 ${
                      state === 'DONE' ? 'bg-emerald-500' : 'bg-border'
                    }`}
                  />
                ) : null}
              </li>
            );
          })}
        </ol>

        <div className="flex flex-wrap items-start justify-between gap-3">
          {primary ? (
            <div className="min-w-0 flex-1">
              <NextActionButton
                label={busy ? 'Đang xử lý...' : primary.label}
                description={currentHint ?? undefined}
                disabled={busy}
                disabledReason={disabledReason}
                onClick={onPrimary}
                size="lg"
              />
              {entry?.orderStatus?.trim().toUpperCase() === 'ORDERED' ? (
                <div className="mt-2">
                  <Link
                    to={
                      entry.orderCode
                        ? `/diagnostic/orders/${encodeURIComponent(entry.orderCode)}/review`
                        : '/diagnostic/orders/review'
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs font-semibold text-primary transition-colors hover:bg-sky-100"
                  >
                    <span>Mở trang xác nhận chỉ định</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </div>
              ) : null}
            </div>
          ) : (
            <p className="flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              Đã hoàn tất các bước kỹ thuật và kết quả.
            </p>
          )}

          <WorkbenchOtherActions
            entry={entry}
            canReassign={canReassign}
            hasResult={hasResult}
            busy={busy}
            onMissedTurn={onMissedTurn}
            onCancel={onCancel}
            onRestore={onRestore}
            onPrint={onPrint}
            onViewResult={onViewResult}
          />
        </div>
      </CardContent>
    </Card>
  );
}
