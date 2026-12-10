import { useState } from 'react';
import { ArrowLeft, CheckCircle2, FileWarning, ShieldCheck, XCircle } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { getRoleLandingRoute } from '@/features/auth/utils/role-landing';
import { AdminPortalShell } from '@/shared/components/layout/admin-portal-shell';
import { getErrorMessage } from '@/shared/lib/get-error-message';
import { Alert } from '@/shared/ui/alert';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { Modal } from '@/shared/ui/modal';
import { toast } from '@/shared/ui/toast';

import { ReceptionSidebar } from '@/features/reception/components/reception-sidebar';

import { FamilyLinkVerifyList } from '../components/family-link-verify-list';
import {
  useApproveIdentityClaimMutation,
  useIdentityClaimQueueQuery,
  usePendingFamilyLinksQuery,
  useRejectFamilyLinkMutation,
  useRejectIdentityClaimMutation,
  useVerifyFamilyLinkMutation,
} from '../hooks/use-identity-claims';
import type { StaffIdentityClaim, StaffPendingFamilyLink } from '../types/identity-claim.types';

type QueueTab = 'PENDING' | 'NEEDS_RECONCILIATION' | 'FAMILY_LINKS';
type RejectTarget =
  | { kind: 'claim'; item: StaffIdentityClaim }
  | { kind: 'family'; item: StaffPendingFamilyLink }
  | null;

const TAB_LABELS: Record<QueueTab, string> = {
  PENDING: 'Chờ xác minh',
  NEEDS_RECONCILIATION: 'Cần đối soát',
  FAMILY_LINKS: 'Liên kết người thân',
};

function formatDateTime(value: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function ReceptionIdentityClaimPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const user = useAuthStore((s) => s.user);
  const isAdminRoute = location.pathname.startsWith('/admin');
  const backRoute = getRoleLandingRoute(user?.roles);
  const [tab, setTab] = useState<QueueTab>('PENDING');
  const [rejecting, setRejecting] = useState<RejectTarget>(null);
  const [reason, setReason] = useState('');

  const isFamilyTab = tab === 'FAMILY_LINKS';
  const pendingClaimsQuery = useIdentityClaimQueueQuery('PENDING', true);
  const reconciliationClaimsQuery = useIdentityClaimQueueQuery('NEEDS_RECONCILIATION', true);
  const queueQuery =
    tab === 'NEEDS_RECONCILIATION' ? reconciliationClaimsQuery : pendingClaimsQuery;
  const familyLinksQuery = usePendingFamilyLinksQuery(true);
  const approve = useApproveIdentityClaimMutation();
  const reject = useRejectIdentityClaimMutation();
  const verifyFamilyLink = useVerifyFamilyLinkMutation();
  const rejectFamilyLink = useRejectFamilyLinkMutation();

  const tabCounts: Record<QueueTab, number | undefined> = {
    PENDING: pendingClaimsQuery.data?.length,
    NEEDS_RECONCILIATION: reconciliationClaimsQuery.data?.length,
    FAMILY_LINKS: familyLinksQuery.data?.length,
  };

  const handleApprove = async (claim: StaffIdentityClaim) => {
    try {
      const result = await approve.mutateAsync(claim.claimId);
      toast.success(
        result.status === 'NEEDS_RECONCILIATION'
          ? 'Hồ sơ cần đối soát trước khi liên kết.'
          : 'Đã liên kết hồ sơ.',
      );
    } catch {
      // lỗi hiển thị qua approve.error
    }
  };

  const handleApproveFamilyLink = async (link: StaffPendingFamilyLink) => {
    try {
      await verifyFamilyLink.mutateAsync(link.linkId);
      toast.success(`Đã xác minh liên kết người thân ${link.memberFullName}.`);
    } catch {
      // lỗi hiển thị qua verifyFamilyLink.error
    }
  };

  const handleReject = async () => {
    if (!rejecting || reason.trim().length < 5) return;
    try {
      if (rejecting.kind === 'claim') {
        await reject.mutateAsync({ claimId: rejecting.item.claimId, reason: reason.trim() });
        toast.success('Đã từ chối yêu cầu.');
      } else {
        await rejectFamilyLink.mutateAsync({
          linkId: rejecting.item.linkId,
          reason: reason.trim(),
        });
        toast.success('Đã từ chối liên kết người thân.');
      }
      setRejecting(null);
      setReason('');
    } catch {
      // lỗi hiển thị qua reject.error hoặc rejectFamilyLink.error
    }
  };

  const queueContent = (
    <>
      <main className="mx-auto w-full max-w-5xl flex-1 space-y-5 p-6">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Trạng thái yêu cầu">
          {(Object.keys(TAB_LABELS) as QueueTab[]).map((key) => {
            const count = tabCounts[key];
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                onClick={() => setTab(key)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-4 py-1.5 text-xs font-semibold transition-colors ${
                  tab === key
                    ? 'border-primary bg-primary text-white'
                    : 'border-border bg-white text-sub hover:bg-canvas'
                }`}
              >
                <span>{TAB_LABELS[key]}</span>
                {typeof count === 'number' ? (
                  <span
                    className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                      tab === key
                        ? 'bg-white/20 text-white'
                        : count > 0
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-canvas text-sub'
                    }`}
                  >
                    {count}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>

        {approve.isError ? <Alert tone="error">{getErrorMessage(approve.error)}</Alert> : null}
        {reject.isError ? <Alert tone="error">{getErrorMessage(reject.error)}</Alert> : null}
        {verifyFamilyLink.isError ? (
          <Alert tone="error">{getErrorMessage(verifyFamilyLink.error)}</Alert>
        ) : null}
        {rejectFamilyLink.isError ? (
          <Alert tone="error">{getErrorMessage(rejectFamilyLink.error)}</Alert>
        ) : null}
        {!isFamilyTab && queueQuery.isError ? (
          <Alert tone="error">{getErrorMessage(queueQuery.error)}</Alert>
        ) : null}
        {isFamilyTab && familyLinksQuery.isError ? (
          <Alert tone="error">{getErrorMessage(familyLinksQuery.error)}</Alert>
        ) : null}

        {isFamilyTab ? (
          <FamilyLinkVerifyList
            links={familyLinksQuery.data ?? []}
            isPending={familyLinksQuery.isPending}
            isApproving={verifyFamilyLink.isPending}
            onApprove={(link) => void handleApproveFamilyLink(link)}
            onReject={(link) => {
              setRejecting({ kind: 'family', item: link });
              setReason('');
            }}
          />
        ) : queueQuery.isPending ? (
          <Card className="p-8 text-center text-sm text-sub">Đang tải hàng đợi…</Card>
        ) : (queueQuery.data ?? []).length === 0 ? (
          <Card className="flex flex-col items-center gap-2 p-10 text-center">
            <CheckCircle2 className="h-7 w-7 text-emerald-600" aria-hidden="true" />
            <p className="text-sm font-semibold text-ink">Không có yêu cầu nào</p>
            <p className="text-xs text-sub">Hàng đợi {TAB_LABELS[tab].toLowerCase()} đang trống.</p>
          </Card>
        ) : (
          <div className="space-y-3">
            {queueQuery.data!.map((claim) => (
              <Card key={claim.claimId} className="p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-mono text-sm font-bold text-ink">
                      Hồ sơ: {claim.requestedPatientCode}
                    </p>
                    <p className="mt-1 text-xs text-sub">
                      Yêu cầu #{claim.claimId} • gửi {formatDateTime(claim.createdAt)}
                    </p>
                    <p className="mt-0.5 text-xs text-sub">
                      Hết hạn {formatDateTime(claim.expiresAt)} • cơ sở #{claim.hospitalId}
                    </p>
                  </div>
                  <Badge tone={claim.status === 'PENDING' ? 'amber' : 'sky'}>
                    {TAB_LABELS[claim.status as QueueTab] ?? 'Không xác định'}
                  </Badge>
                </div>

                {claim.status === 'PENDING' ? (
                  <div className="mt-4 flex flex-wrap gap-2 border-t border-border pt-4">
                    <Button
                      type="button"
                      variant="primary"
                      size="md"
                      loading={approve.isPending}
                      onClick={() => void handleApprove(claim)}
                    >
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                      Phê duyệt
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="md"
                      onClick={() => {
                        setRejecting({ kind: 'claim', item: claim });
                        setReason('');
                      }}
                    >
                      <XCircle className="h-4 w-4" aria-hidden="true" />
                      Từ chối
                    </Button>
                  </div>
                ) : (
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
                    <p className="flex items-center gap-1.5 text-xs text-amber-700">
                      <FileWarning className="h-4 w-4" aria-hidden="true" />
                      Hồ sơ cần bộ phận quản lý hồ sơ đối soát trước khi liên kết.
                    </p>
                    <Button
                      type="button"
                      variant="secondary"
                      size="md"
                      onClick={() => {
                        setRejecting({ kind: 'claim', item: claim });
                        setReason('');
                      }}
                    >
                      <XCircle className="h-4 w-4" aria-hidden="true" />
                      Từ chối
                    </Button>
                  </div>
                )}
              </Card>
            ))}
          </div>
        )}
      </main>

      <Modal open={rejecting !== null} onClose={() => setRejecting(null)} maxWidth="max-w-md">
        <h2 className="text-sm font-bold text-ink">
          {rejecting?.kind === 'family'
            ? `Từ chối liên kết ${rejecting.item.memberFullName}`
            : `Từ chối yêu cầu #${rejecting?.item.claimId}`}
        </h2>
        <p className="mt-1 text-xs text-sub">
          Lý do sẽ được gửi tới bệnh nhân. Không nhập thông tin CCCD hay dữ liệu bệnh án.
        </p>
        <label className="mt-4 block">
          <span className="mb-1 block text-xs font-semibold text-ink">Lý do từ chối</span>
          <textarea
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            rows={4}
            maxLength={500}
            className="w-full rounded-lg border border-border px-3 py-2 text-sm focus-visible:ring-2 focus-visible:ring-primary"
            placeholder="Tối thiểu 5 ký tự"
          />
        </label>
        <div className="mt-4 flex justify-end gap-2">
          <Button type="button" variant="secondary" size="md" onClick={() => setRejecting(null)}>
            Hủy
          </Button>
          <Button
            type="button"
            variant="danger"
            size="md"
            loading={reject.isPending || rejectFamilyLink.isPending}
            disabled={reason.trim().length < 5}
            onClick={() => void handleReject()}
          >
            Từ chối
          </Button>
        </div>
      </Modal>
    </>
  );

  if (isAdminRoute) {
    return (
      <AdminPortalShell activeTab="Xác minh hồ sơ" breadcrumbText="Xác minh liên kết hồ sơ">
        {queueContent}
      </AdminPortalShell>
    );
  }

  return (
    <div className="flex min-h-screen bg-canvas font-sans text-ink antialiased">
      <ReceptionSidebar />

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 items-center justify-between border-b border-border bg-white px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => navigate(backRoute)}
              aria-label="Quay lại bảng điều khiển"
              className="rounded-xl p-2 text-sub transition-colors hover:bg-canvas hover:text-ink"
            >
              <ArrowLeft className="h-5 w-5" aria-hidden="true" />
            </button>
            <div>
              <div className="text-sm font-bold text-ink">Xác minh liên kết hồ sơ</div>
              <div className="text-[11px] text-sub">Đối chiếu giấy tờ trước khi phê duyệt</div>
            </div>
          </div>
          <ShieldCheck className="h-5 w-5 text-primary" aria-hidden="true" />
        </header>

        {queueContent}
      </div>
    </div>
  );
}
