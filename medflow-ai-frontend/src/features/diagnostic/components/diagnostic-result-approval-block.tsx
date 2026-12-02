import { ShieldCheck, UserCheck } from 'lucide-react';
import { useState } from 'react';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { Alert } from '@/shared/ui/alert';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';

import { useDiagnosticResultApprovals } from '../hooks/use-diagnostic-result-entry';
import {
  approvalRoleLabel,
  approvalStatusBadge,
  requiresTwoPersonApproval,
  resolveApprovalActorFlags,
  resolveApprovalRoleForAction,
} from '../lib/diagnostic-result-approval';
import type { DiagnosticResultEntryItemDto } from '../types/diagnostic-result-entry.types';
import { DiagnosticResultApprovalModal } from './diagnostic-result-approval-modal';

interface DiagnosticResultApprovalBlockProps {
  order: DiagnosticResultEntryItemDto;
  hasResultWritePermission: boolean;
}

function formatApprovalTime(iso?: string | null): string {
  if (!iso) return 'Chưa ghi nhận';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

/**
 * Khối duyệt 2 người (P2-E). Chỉ render khi dịch vụ bật luật 2 người
 * hoặc tiến độ duyệt có dữ liệu; dịch vụ 1 người giữ UI cũ.
 */
export function DiagnosticResultApprovalBlock({
  order,
  hasResultWritePermission,
}: DiagnosticResultApprovalBlockProps) {
  const authUser = useAuthStore((state) => state.user);
  const [modalOpen, setModalOpen] = useState(false);
  const shouldShow = requiresTwoPersonApproval(order);
  const approvalsQuery = useDiagnosticResultApprovals(order.orderCode, shouldShow);

  if (!shouldShow) return null;

  const status = approvalsQuery.data;
  const progress = status?.approvalProgress ?? order.approvalProgress ?? null;
  const required = Math.max(status?.requiredApprovals ?? progress?.required ?? 0, 0);
  const done = status?.doneApprovals ?? progress?.done ?? 0;
  const approvalItems = status?.approvals ?? [];
  const isFinalized = status?.isFinalized ?? order.isResultFinalized;
  const badge = approvalStatusBadge(status?.status ?? order.resultStatus, isFinalized);
  const flags = resolveApprovalActorFlags(order, approvalItems, {
    userId: authUser?.id,
    staffCode: authUser?.staffCode,
  });
  const role = resolveApprovalRoleForAction(required, flags.hasVerify, flags.hasFinalize);
  const canApprove = status?.approvalProgress.canApprove ?? progress?.canApprove ?? false;
  const canFinalize = status?.canFinalize ?? (required > 1 && flags.hasVerify);
  const actionAllowed = role === 'FINALIZE' ? canFinalize : canApprove;
  const actionEnabled =
    hasResultWritePermission &&
    !isFinalized &&
    actionAllowed &&
    !flags.actorApproved &&
    !flags.enteredByActor;
  const primaryLabel = role === 'FINALIZE' ? 'Chốt kết quả' : 'Duyệt (kiểm tra)';

  let disabledReason: string | null = null;
  if (!hasResultWritePermission) {
    disabledReason = 'Tài khoản chưa được cấp quyền duyệt kết quả cận lâm sàng.';
  } else if (isFinalized) {
    disabledReason = 'Kết quả đã được chốt.';
  } else if (flags.actorApproved) {
    disabledReason = 'Bạn đã duyệt kết quả này.';
  } else if (flags.enteredByActor) {
    disabledReason = 'Bạn không thể tự duyệt kết quả mình nhập';
  } else if (role === 'FINALIZE' && !canFinalize) {
    disabledReason =
      required > 1 && !flags.hasVerify
        ? 'Cần người thứ nhất duyệt (kiểm tra) trước khi chốt kết quả.'
        : 'Chưa đủ điều kiện chốt kết quả.';
  } else if (!actionAllowed) {
    disabledReason = 'Bạn không có quyền duyệt kết quả này';
  }

  return (
    <section
      aria-label="Duyệt kết quả cận lâm sàng"
      className="space-y-2.5 rounded-xl border border-border bg-white p-3.5"
      data-testid="result-approval-block"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-bold text-navy">
          <ShieldCheck className="h-4 w-4 text-primary" aria-hidden="true" />
          <span>Duyệt kết quả</span>
        </div>
        <span data-testid="result-approval-status">
          <Badge tone={badge.tone}>{badge.label}</Badge>
        </span>
      </div>

      <p className="text-[11px] font-semibold text-ink" data-testid="result-approval-progress">
        Đã duyệt {done}/{required}
      </p>

      {approvalsQuery.isError ? (
        <Alert tone="error">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>Không tải được danh sách người duyệt.</span>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void approvalsQuery.refetch()}
            >
              Thử lại
            </Button>
          </div>
        </Alert>
      ) : null}

      {approvalsQuery.isPending ? (
        <p role="status" className="text-[11px] text-sub">
          Đang tải danh sách người duyệt...
        </p>
      ) : approvalItems.length === 0 ? (
        <p className="text-[11px] text-sub">Chưa có ai duyệt kết quả này.</p>
      ) : (
        <ul className="space-y-1.5" data-testid="result-approval-list">
          {approvalItems.map((approval) => (
            <li
              key={`${approval.role}-${approval.approvalId}`}
              className="rounded-lg border border-border bg-canvas/70 px-2.5 py-2 text-[11px]"
            >
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={approval.role === 'FINALIZE' ? 'emerald' : 'sky'}>
                  {approvalRoleLabel(approval.role)}
                </Badge>
                <span className="font-semibold text-ink">
                  {approval.approverStaffName ?? 'Nhân viên cận lâm sàng'}
                </span>
                {approval.approverStaffCode ? (
                  <span className="font-mono text-[10px] text-sub">
                    {approval.approverStaffCode}
                  </span>
                ) : null}
                <span className="text-sub">{formatApprovalTime(approval.approvedAt)}</span>
              </div>
              {approval.note ? (
                <p className="mt-1 text-sub">
                  Ghi chú: <span className="italic text-ink">{approval.note}</span>
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {!isFinalized ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            disabled={!actionEnabled}
            onClick={() => setModalOpen(true)}
            data-testid="result-approval-primary-button"
          >
            <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{primaryLabel}</span>
          </Button>
          {disabledReason ? (
            <span className="text-[10px] text-sub" data-testid="result-approval-disabled-reason">
              {disabledReason}
            </span>
          ) : null}
        </div>
      ) : null}

      <DiagnosticResultApprovalModal
        open={modalOpen}
        orderCode={order.orderCode}
        role={role}
        onClose={() => setModalOpen(false)}
      />
    </section>
  );
}
