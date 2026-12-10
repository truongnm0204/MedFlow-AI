import { useState } from 'react';
import { ArrowLeft, CheckCircle2, FileWarning, ShieldCheck, Users, XCircle } from 'lucide-react';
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

import {
  useApproveIdentityClaimMutation,
  useIdentityClaimQueueQuery,
  usePendingFamilyLinksQuery,
  useRejectFamilyLinkMutation,
  useRejectIdentityClaimMutation,
  useVerifyFamilyLinkMutation,
} from '../hooks/use-identity-claims';
import type { PendingFamilyLinkReview, StaffIdentityClaim } from '../types/identity-claim.types';

type QueueTab = 'PENDING' | 'NEEDS_RECONCILIATION' | 'FAMILY_LINKS';

const TAB_LABELS: Record<QueueTab, string> = {
  PENDING: 'Chờ xác minh',
  NEEDS_RECONCILIATION: 'Cần đối soát',
  FAMILY_LINKS: 'Liên kết người thân',
};

const RELATIONSHIP_LABELS: Record<string, string> = {
  CHILD: 'Con',
  SON: 'Con trai',
  DAUGHTER: 'Con gái',
  SPOUSE: 'Vợ / Chồng',
  PARENT: 'Bố / Mẹ',
  OTHER: 'Người thân khác',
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
  const [rejecting, setRejecting] = useState<StaffIdentityClaim | null>(null);
  const [rejectingFamilyLink, setRejectingFamilyLink] = useState<PendingFamilyLinkReview | null>(
    null,
  );
  const [reason, setReason] = useState('');

  const claimStatusParam = tab === 'FAMILY_LINKS' ? undefined : tab;
  const queueQuery = useIdentityClaimQueueQuery(claimStatusParam);
  const familyLinksQuery = usePendingFamilyLinksQuery(tab === 'FAMILY_LINKS');
  const approve = useApproveIdentityClaimMutation();
  const reject = useRejectIdentityClaimMutation();
  const verifyFamilyLink = useVerifyFamilyLinkMutation();
  const rejectFamilyLink = useRejectFamilyLinkMutation();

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

  const handleReject = async () => {
    if (reason.trim().length < 5) return;
    if (rejecting) {
      try {
        await reject.mutateAsync({ claimId: rejecting.claimId, reason: reason.trim() });
        toast.success('Đã từ chối yêu cầu.');
        setRejecting(null);
        setReason('');
      } catch {
        // lỗi hiển thị qua reject.error
      }
      return;
    }
    if (rejectingFamilyLink) {
      try {
        await rejectFamilyLink.mutateAsync({
          linkId: rejectingFamilyLink.linkId,
          reason: reason.trim(),
        });
        toast.success('Đã từ chối liên kết người thân.');
        setRejectingFamilyLink(null);
        setReason('');
      } catch {
        // lỗi hiển thị qua rejectFamilyLink.error
      }
    }
  };

  const handleVerifyFamilyLink = async (link: PendingFamilyLinkReview) => {
    try {
      await verifyFamilyLink.mutateAsync(link.linkId);
      toast.success('Đã xác minh liên kết người thân.');
    } catch {
      // lỗi hiển thị qua verifyFamilyLink.error
    }
  };

  const queueContent = (
    <>
      <main className="mx-auto w-full max-w-5xl flex-1 space-y-5 p-6">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Trạng thái yêu cầu">
          {(Object.keys(TAB_LABELS) as QueueTab[]).map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              onClick={() => setTab(key)}
              className={`rounded-full border px-4 py-1.5 text-xs font-semibold transition-colors ${
                tab === key
                  ? 'border-primary bg-primary text-white'
                  : 'border-border bg-white text-sub hover:bg-canvas'
              }`}
            >
              {TAB_LABELS[key]}
            </button>
          ))}
        </div>

        {approve.isError ? <Alert tone="error">{getErrorMessage(approve.error)}</Alert> : null}
        {reject.isError ? <Alert tone="error">{getErrorMessage(reject.error)}</Alert> : null}
        {verifyFamilyLink.isError ? (
          <Alert tone="error">{getErrorMessage(verifyFamilyLink.error)}</Alert>
        ) : null}
        {rejectFamilyLink.isError ? (
          <Alert tone="error">{getErrorMessage(rejectFamilyLink.error)}</Alert>
        ) : null}
        {tab === 'FAMILY_LINKS' ? (
          familyLinksQuery.isError ? (
            <Alert tone="error">{getErrorMessage(familyLinksQuery.error)}</Alert>
          ) : familyLinksQuery.isPending ? (
            <Card className="p-8 text-center text-sm text-sub">
              Đang tải hàng đợi liên kết người thân…
            </Card>
          ) : (familyLinksQuery.data ?? []).length === 0 ? (
            <Card className="flex flex-col items-center gap-2 p-10 text-center">
              <CheckCircle2 className="h-7 w-7 text-emerald-600" aria-hidden="true" />
              <p className="text-sm font-semibold text-ink">
                Không có liên kết người thân chờ xác minh
              </p>
              <p className="text-xs text-sub">Hàng đợi liên kết người thân đang trống.</p>
            </Card>
          ) : (
            <div className="space-y-3">
              {familyLinksQuery.data!.map((link) => (
                <Card key={link.linkId} className="p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Users className="h-4 w-4 text-primary" aria-hidden="true" />
                        <p className="text-sm font-bold text-ink">
                          {link.memberFullName}{' '}
                          <span className="font-mono text-xs text-sub">
                            ({link.memberPatientCode})
                          </span>
                        </p>
                        <Badge tone="sky">
                          {RELATIONSHIP_LABELS[link.relationship.toUpperCase()] ??
                            link.relationship}
                        </Badge>
                      </div>
                      <p className="mt-1 text-xs text-sub">
                        Chủ hộ: <strong className="text-ink">{link.ownerFullName}</strong> (
                        <span className="font-mono">{link.ownerPatientCode}</span>)
                        {link.memberBirthDate ? ` • Ngày sinh: ${link.memberBirthDate}` : ''}
                      </p>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        <Badge tone={link.hasVerifiedIdentity ? 'emerald' : 'slate'}>
                          {link.hasVerifiedIdentity ? 'Đã có CCCD mã hóa' : 'Chưa có CCCD'}
                        </Badge>
                        <Badge tone={link.memberCreatedByOwner ? 'sky' : 'amber'}>
                          {link.memberCreatedByOwner
                            ? 'Chủ hộ tạo mới'
                            : link.existingPatientMatched
                              ? 'Đối chiếu hồ sơ có sẵn'
                              : 'Chờ đối chiếu'}
                        </Badge>
                        {link.existingPatientMatched ? (
                          <>
                            <Badge tone={link.fullNameMatched ? 'emerald' : 'rose'}>
                              {link.fullNameMatched ? 'Khớp họ tên' : 'Lệch họ tên'}
                            </Badge>
                            <Badge tone={link.birthDateMatched ? 'emerald' : 'rose'}>
                              {link.birthDateMatched ? 'Khớp ngày sinh' : 'Lệch ngày sinh'}
                            </Badge>
                          </>
                        ) : null}
                      </div>
                      {link.submittedAt ? (
                        <p className="mt-1.5 text-xs text-sub">
                          Gửi lúc {formatDateTime(link.submittedAt)}
                        </p>
                      ) : null}
                    </div>
                    <Badge tone="amber">Chờ xác minh</Badge>
                  </div>

                  <div className="mt-4 flex flex-wrap gap-2 border-t border-border pt-4">
                    <Button
                      type="button"
                      variant="primary"
                      size="md"
                      loading={verifyFamilyLink.isPending}
                      onClick={() => void handleVerifyFamilyLink(link)}
                    >
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                      Xác minh liên kết
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="md"
                      onClick={() => {
                        setRejecting(null);
                        setRejectingFamilyLink(link);
                        setReason('');
                      }}
                    >
                      <XCircle className="h-4 w-4" aria-hidden="true" />
                      Từ chối
                    </Button>
                  </div>
                </Card>
              ))}
            </div>
          )
        ) : queueQuery.isError ? (
          <Alert tone="error">{getErrorMessage(queueQuery.error)}</Alert>
        ) : null}

        {tab !== 'FAMILY_LINKS' &&
          (queueQuery.isPending ? (
            <Card className="p-8 text-center text-sm text-sub">Đang tải hàng đợi…</Card>
          ) : (queueQuery.data ?? []).length === 0 ? (
            <Card className="flex flex-col items-center gap-2 p-10 text-center">
              <CheckCircle2 className="h-7 w-7 text-emerald-600" aria-hidden="true" />
              <p className="text-sm font-semibold text-ink">Không có yêu cầu nào</p>
              <p className="text-xs text-sub">
                Hàng đợi {TAB_LABELS[tab].toLowerCase()} đang trống.
              </p>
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
                          setRejectingFamilyLink(null);
                          setRejecting(claim);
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
                          setRejectingFamilyLink(null);
                          setRejecting(claim);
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
          ))}
      </main>

      <Modal
        open={rejecting !== null || rejectingFamilyLink !== null}
        onClose={() => {
          setRejecting(null);
          setRejectingFamilyLink(null);
        }}
        maxWidth="max-w-md"
      >
        <h2 className="text-sm font-bold text-ink">
          {rejectingFamilyLink
            ? `Từ chối liên kết người thân ${rejectingFamilyLink.memberFullName}`
            : `Từ chối yêu cầu #${rejecting?.claimId}`}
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
          <Button
            type="button"
            variant="secondary"
            size="md"
            onClick={() => {
              setRejecting(null);
              setRejectingFamilyLink(null);
            }}
          >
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
