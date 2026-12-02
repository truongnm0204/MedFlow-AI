import { ShieldCheck, UserCheck } from 'lucide-react';
import { useState } from 'react';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { getErrorMessage } from '@/shared/lib/get-error-message';
import { Alert } from '@/shared/ui/alert';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';

import {
  approvalStatusBadge,
  requiresTwoPersonApproval,
  resolveApprovalRoleForAction,
} from '../../lib/diagnostic-result-approval';
import type {
  DiagnosticResultApprovalRole,
  DiagnosticResultEntryItemDto,
} from '../../types/diagnostic.types';
import { DiagnosticResultApprovalModal } from '../diagnostic-result-approval-modal';

interface WorkbenchVerifyListProps {
  items: DiagnosticResultEntryItemDto[];
  selectedOrderCode: string | null;
  isLoading: boolean;
  error: unknown;
  onSelect: (orderCode: string) => void;
  onRetry: () => void;
}

interface QuickApproveTarget {
  orderCode: string;
  role: DiagnosticResultApprovalRole;
}

export function WorkbenchVerifyList({
  items,
  selectedOrderCode,
  isLoading,
  error,
  onSelect,
  onRetry,
}: WorkbenchVerifyListProps) {
  const authUser = useAuthStore((state) => state.user);
  const [approveTarget, setApproveTarget] = useState<QuickApproveTarget | null>(null);

  if (isLoading) {
    return (
      <p
        role="status"
        className="rounded-xl border border-border bg-canvas px-3 py-6 text-center text-xs text-sub"
      >
        Đang tải danh sách chờ duyệt...
      </p>
    );
  }

  if (error) {
    return (
      <div className="space-y-2">
        <Alert tone="error">
          {getErrorMessage(error, 'Không tải được danh sách kết quả chờ duyệt.')}
        </Alert>
        <Button type="button" variant="secondary" size="sm" onClick={onRetry}>
          Thử lại
        </Button>
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div
        data-testid="workbench-verify-empty"
        className="rounded-xl border border-dashed border-border bg-canvas px-4 py-6 text-center text-xs text-sub"
      >
        Không có kết quả nào đang chờ bạn duyệt.
      </div>
    );
  }

  return (
    <>
      <ul data-testid="workbench-verify-list" className="space-y-1.5">
        {items.map((item) => {
          const isSelected =
            item.orderCode.toUpperCase() === (selectedOrderCode ?? '').toUpperCase();
          const progress = item.approvalProgress;
          const showApproval = requiresTwoPersonApproval(item);
          const badge = approvalStatusBadge(item.resultStatus, item.isResultFinalized);
          const required = progress?.required ?? 0;
          const done = progress?.done ?? 0;
          const hasVerify = done >= 1;
          const role = resolveApprovalRoleForAction(required, hasVerify, false);
          const actorCode = authUser?.staffCode?.trim().toUpperCase() ?? '';
          const enteredByActor = Boolean(
            actorCode && item.enteredByStaffCode?.trim().toUpperCase() === actorCode,
          );
          const canApprove = progress?.canApprove === true && !enteredByActor;
          const disabledReason = enteredByActor
            ? 'Bạn không thể tự duyệt kết quả mình nhập.'
            : !canApprove
              ? 'Bạn không có quyền duyệt kết quả này.'
              : null;
          const showQuickApprove =
            showApproval && Boolean(progress) && !item.isResultFinalized && done < required;

          return (
            <li key={item.orderCode} className="space-y-1">
              <button
                type="button"
                onClick={() => onSelect(item.orderCode)}
                data-testid={`workbench-verify-row-${item.orderCode}`}
                className={`w-full rounded-xl border px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
                  isSelected
                    ? 'border-primary bg-sky-50/80 shadow-sm'
                    : 'border-border bg-white hover:border-primary/40 hover:bg-canvas/70'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[10px] font-semibold text-sub">
                    {item.orderCode}
                  </span>
                  <Badge tone={badge.tone}>
                    <ShieldCheck className="mr-1 h-3 w-3" aria-hidden="true" />
                    {badge.label}
                  </Badge>
                </div>
                <p className="mt-1 truncate text-xs font-bold text-ink">{item.patient.fullName}</p>
                <p className="truncate text-[11px] text-sub">{item.serviceName}</p>
                <p className="mt-0.5 truncate text-[10px] text-sub">
                  Người nhập: {item.enteredByStaffName || '—'}
                  {item.ticketNo ? ` • STT ${item.ticketNo}` : ''}
                </p>
                {showApproval && progress ? (
                  <p className="mt-1 text-[10px] font-semibold text-ink">
                    Đã duyệt {done}/{required}
                  </p>
                ) : null}
              </button>

              {showQuickApprove ? (
                <div className="flex flex-wrap items-center gap-2 px-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={!canApprove}
                    onClick={() => setApproveTarget({ orderCode: item.orderCode, role })}
                    data-testid={`workbench-verify-approve-${item.orderCode}`}
                  >
                    <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{role === 'FINALIZE' ? 'Chốt kết quả' : 'Duyệt (kiểm tra)'}</span>
                  </Button>
                  {disabledReason ? (
                    <span
                      className="text-[10px] text-sub"
                      data-testid={`workbench-verify-reason-${item.orderCode}`}
                    >
                      {disabledReason}
                    </span>
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>

      <DiagnosticResultApprovalModal
        open={Boolean(approveTarget)}
        orderCode={approveTarget?.orderCode ?? ''}
        role={approveTarget?.role ?? 'VERIFY'}
        onClose={() => setApproveTarget(null)}
        onApproved={() => setApproveTarget(null)}
      />
    </>
  );
}
