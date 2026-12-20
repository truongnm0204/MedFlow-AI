import {
  AlertTriangle,
  CheckCircle2,
  FileEdit,
  Megaphone,
  Play,
  ShieldAlert,
  SkipForward,
  UserCheck,
  X,
} from 'lucide-react';
import { useEffect } from 'react';
import { createPortal } from 'react-dom';

import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { HoldBadges } from '@/shared/ui/hold-badges';

import type { DiagnosticQueueEntryItemDto } from '../types/diagnostic.types';
import {
  formatQueueTime,
  myRoomQueueResultEntryTarget,
  queuePaymentLabel,
  queueStatusTone,
  type MyRoomQueueActionId,
  type MyRoomQueueActionView,
} from '../lib/diagnostic-my-room-queue';

interface DiagnosticMyRoomQueueDrawerProps {
  entry: DiagnosticQueueEntryItemDto;
  actions: MyRoomQueueActionView[];
  isSubmitting: boolean;
  /** Lỗi thao tác gần nhất (server từ chối…) — hiển thị ngay trong drawer vì banner
   * trang chính bị drawer che khuất, tránh nuốt lỗi im lặng. */
  actionError?: string | null;
  onClose: () => void;
  onAction: (actionId: MyRoomQueueActionId) => void;
  onOpenBlockingEntry: (entryKey: string) => void;
  onEnterResult: (target: string) => void;
}

const ACTION_ICONS = {
  ready: UserCheck,
  call: Megaphone,
  start: Play,
  complete: CheckCircle2,
  'missed-turn': SkipForward,
} satisfies Record<MyRoomQueueActionId, typeof UserCheck>;

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="font-semibold text-sub">{label}</dt>
      <dd className="mt-0.5 text-ink">{value}</dd>
    </div>
  );
}

export function DiagnosticMyRoomQueueDrawer({
  entry,
  actions,
  isSubmitting,
  actionError = null,
  onClose,
  onAction,
  onOpenBlockingEntry,
  onEnterResult,
}: DiagnosticMyRoomQueueDrawerProps) {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const disabledActions = actions.filter((action) => !action.enabled);

  return createPortal(
    <div className="fixed inset-0 z-50" data-testid="my-room-queue-drawer">
      <button
        type="button"
        aria-label="Đóng chi tiết lượt hàng đợi"
        onClick={onClose}
        className="absolute inset-0 h-full w-full cursor-default bg-navy/35"
      />

      <aside
        role="dialog"
        aria-modal="false"
        aria-label={`Chi tiết lượt hàng đợi ${entry.ticketNo}`}
        aria-labelledby="my-room-queue-drawer-title"
        onClick={(event) => event.stopPropagation()}
        className="absolute inset-y-0 right-0 flex h-full w-full max-w-xl flex-col border-l border-border bg-white shadow-2xl"
      >
        <div className="flex items-start justify-between gap-4 border-b border-border px-6 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex h-7 items-center rounded-lg bg-navy px-2.5 font-mono text-sm font-bold text-white">
                {entry.ticketNo}
              </span>
              <Badge tone={queueStatusTone(entry.status)}>
                {entry.statusLabel || 'Không xác định'}
              </Badge>
              {entry.orderCode && (
                <span className="font-mono text-[10px] font-semibold text-sub">
                  Mã phiếu: {entry.orderCode}
                </span>
              )}
            </div>
            <h2
              id="my-room-queue-drawer-title"
              className="mt-1.5 truncate text-base font-bold text-ink"
            >
              {entry.patientName}
            </h2>
            <p className="text-[11px] text-sub">
              {entry.patientGenderLabel}
              {entry.patientAge ? ` • ${entry.patientAge} tuổi` : ''} •{' '}
              {entry.presenceStatusLabel || 'Chưa rõ hiện diện'}
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng ngăn chi tiết lượt hàng đợi"
            className="rounded-lg p-1.5 text-sub transition-colors hover:bg-canvas hover:text-ink focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-6">
          {entry.allergiesSummary && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-800">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
              <div>
                <div className="font-bold">Cảnh báo dị ứng / lưu ý an toàn</div>
                <div className="mt-0.5">{entry.allergiesSummary}</div>
              </div>
            </div>
          )}

          {(entry.isPaymentSettled === false || entry.blockedReason) && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900">
              <AlertTriangle
                className="mt-0.5 h-4 w-4 shrink-0 text-amber-600"
                aria-hidden="true"
              />
              <div>
                <div className="font-bold">Thanh toán: {queuePaymentLabel(entry)}</div>
                {entry.ineligibleReason && <div className="mt-0.5">{entry.ineligibleReason}</div>}
              </div>
            </div>
          )}

          <dl className="grid grid-cols-1 gap-3 rounded-xl border border-border bg-canvas p-4 text-xs sm:grid-cols-2">
            <DetailRow
              label="Dịch vụ"
              value={entry.serviceName || entry.categoryLabel || 'Chưa có thông tin'}
            />
            <DetailRow
              label="Nhóm cận lâm sàng"
              value={entry.categoryLabel || 'Chưa có thông tin'}
            />
            <DetailRow
              label="Phòng thực hiện"
              value={entry.roomName || entry.servicePointName || 'Chưa có thông tin'}
            />
            <DetailRow label="Điểm phục vụ" value={entry.servicePointName || 'Chưa có thông tin'} />
            <DetailRow label="Vị trí" value={entry.roomLocation || 'Chưa có thông tin'} />
            <DetailRow
              label="Bác sĩ chỉ định"
              value={entry.orderingDoctorName || 'Chưa có thông tin'}
            />
            <DetailRow label="Mức ưu tiên" value={entry.priorityLabel || 'Bình thường'} />
            <DetailRow label="Hiện diện" value={entry.presenceStatusLabel || 'Chưa có thông tin'} />
            <DetailRow label="Thanh toán" value={queuePaymentLabel(entry)} />
            <DetailRow label="Chờ dự kiến" value={entry.estimatedWaitLabel || 'Chưa có'} />
          </dl>

          {(entry.estimatedCallAt || entry.holdExpiresAt) && (
            <div className="flex flex-wrap items-center gap-1.5">
              <HoldBadges
                estimatedCallAt={entry.estimatedCallAt}
                holdExpiresAt={entry.holdExpiresAt}
              />
            </div>
          )}

          <div className="rounded-xl border border-border p-4 text-xs">
            <div className="mb-2 font-bold text-navy">Thời gian</div>
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <DetailRow label="Chỉ định" value={formatQueueTime(entry.orderedAt)} />
              <DetailRow label="Đến" value={formatQueueTime(entry.arrivedAt)} />
              <DetailRow label="Đã gọi" value={formatQueueTime(entry.calledAt)} />
              <DetailRow label="Bắt đầu" value={formatQueueTime(entry.startedAt)} />
              <DetailRow label="Hoàn tất" value={formatQueueTime(entry.completedAt)} />
            </dl>
          </div>

          {entry.blockedReason && entry.blockedReason !== 'UNPAID_DIAGNOSTIC_FEE' && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900">
              <div className="font-bold">Lưu ý điều phối</div>
              <div className="mt-0.5">{entry.ineligibleReason || entry.blockedReason}</div>
            </div>
          )}

          <div className="space-y-2.5 rounded-xl border border-border bg-canvas/70 p-3">
            <div className="text-xs font-bold text-navy">Thao tác điều phối</div>
            {actionError && (
              <div
                role="alert"
                data-testid="drawer-action-error"
                className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
              >
                {actionError}
              </div>
            )}
            {myRoomQueueResultEntryTarget(entry) && (
              <Button
                type="button"
                size="sm"
                variant="primary"
                className="mb-2 w-full"
                onClick={() => onEnterResult(myRoomQueueResultEntryTarget(entry)!)}
                data-testid="drawer-action-enter-result"
              >
                <FileEdit className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Nhập kết quả + PDF</span>
              </Button>
            )}
            <div className="grid grid-cols-2 gap-2">
              {actions.map((action) => {
                const Icon = ACTION_ICONS[action.id];
                return (
                  <Button
                    key={action.id}
                    type="button"
                    size="sm"
                    variant={
                      action.id === 'ready'
                        ? 'secondary'
                        : action.id === 'missed-turn'
                          ? 'danger'
                          : 'primary'
                    }
                    disabled={isSubmitting || !action.enabled}
                    title={!action.enabled ? (action.reason ?? undefined) : undefined}
                    aria-describedby={
                      !action.enabled ? `drawer-action-${action.id}-reason` : undefined
                    }
                    onClick={() => onAction(action.id)}
                    data-testid={`drawer-action-${action.id}`}
                  >
                    <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{action.label}</span>
                  </Button>
                );
              })}
            </div>

            {disabledActions.length > 0 && (
              <div
                data-testid="drawer-disabled-reasons"
                className="space-y-0.5 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-2 text-[11px] text-rose-700"
              >
                {disabledActions.map((action) => (
                  <div key={action.id}>
                    <p
                      id={`drawer-action-${action.id}-reason`}
                      data-testid={`drawer-action-${action.id}-reason`}
                    >
                      <span className="font-semibold">{action.label}:</span> {action.reason}
                    </p>
                    {action.blockingEntryKey && (
                      <button
                        type="button"
                        onClick={() => onOpenBlockingEntry(action.blockingEntryKey!)}
                        data-testid={`drawer-action-${action.id}-blocking-link`}
                        className="mt-0.5 text-left text-[11px] font-semibold text-primary underline underline-offset-2 hover:text-primary-dark"
                      >
                        Mở lượt đang chiếm điểm
                        {action.blockingEntryLabel ? ` (${action.blockingEntryLabel})` : ''}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </aside>
    </div>,
    document.body,
  );
}
