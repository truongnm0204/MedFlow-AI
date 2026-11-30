import { useState } from 'react';
import { CalendarClock, CheckCircle2, ShieldCheck, Stethoscope, UserCheck } from 'lucide-react';

import { ReturnCoordinationModal } from '@/features/reception/components/return-coordination-modal';
import { useArriveReturnSchedule } from '@/features/return-schedule/hooks/use-return-schedules';
import { getErrorMessage } from '@/shared/lib/get-error-message';
import { Alert } from '@/shared/ui/alert';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Modal } from '@/shared/ui/modal';

import {
  SCAN_STATE_FALLBACK_MESSAGES,
  SCAN_STATE_LABELS,
  SCAN_TARGET_TYPE_LABELS,
  type ScanResolveResponse,
  type ScanResolveState,
} from '../types/scan.types';

type BadgeTone = 'sky' | 'emerald' | 'amber' | 'rose' | 'slate';

const STATE_TONES: Record<ScanResolveState, BadgeTone> = {
  ACTIVE: 'emerald',
  PROCESSED: 'sky',
  EXPIRED: 'amber',
  REVOKED: 'rose',
  UNKNOWN: 'slate',
};

const STATUS_TONES: Record<string, BadgeTone> = {
  SCHEDULED: 'sky',
  RESCHEDULED: 'amber',
  ARRIVED: 'emerald',
  NO_SHOW: 'rose',
  INCOMPLETE: 'rose',
  CANCELLED: 'slate',
};

function formatDateTimeLabel(iso?: string | null): string {
  if (!iso) return '—';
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

function toTimeMs(iso?: string | null): number | null {
  if (!iso) return null;
  const parsed = new Date(iso).getTime();
  return Number.isNaN(parsed) ? null : parsed;
}

export interface ScanResultModalProps {
  open: boolean;
  result: ScanResolveResponse | null;
  onClose: () => void;
}

/**
 * Modal kết quả quét mã (QR-1). Mã hết hạn/đã xử lý vẫn trả 200: hiển thị lý do, không có hành động.
 * Hành động "Bệnh nhân đã đến" dùng lại endpoint arrive sẵn có theo `scheduleCode`.
 */
export function ScanResultModal({ open, result, onClose }: ScanResultModalProps) {
  if (!result) return null;
  // key theo mã: mỗi lần quét reset trạng thái arrived/coordination của lần trước.
  return <ScanResultModalContent key={result.code} open={open} result={result} onClose={onClose} />;
}

interface ScanResultModalContentProps {
  open: boolean;
  result: ScanResolveResponse;
  onClose: () => void;
}

function ScanResultModalContent({ open, result, onClose }: ScanResultModalContentProps) {
  const arriveMutation = useArriveReturnSchedule();
  const [arrived, setArrived] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [coordinationOpen, setCoordinationOpen] = useState(false);
  const [now] = useState(() => Date.now());

  const target = result.target;
  const state = result.state;
  const canArrive =
    state === 'ACTIVE' && result.allowedActions.includes('ARRIVE') && !arrived && Boolean(target);

  const scheduledReturnMs = toTimeMs(target?.scheduledReturnAt);
  const expectedResultMs = toTimeMs(target?.expectedResultAt);
  const beforeExpected = state === 'ACTIVE' && expectedResultMs !== null && now < expectedResultMs;
  const beforeScheduled =
    state === 'ACTIVE' && scheduledReturnMs !== null && now < scheduledReturnMs;

  const handleArrive = () => {
    if (!target) return;
    setActionError(null);
    setSuccessMessage(null);
    arriveMutation.mutate(
      { idOrCode: target.scheduleCode },
      {
        onSuccess: () => {
          setArrived(true);
          setSuccessMessage(`Đã ghi nhận bệnh nhân quay lại theo hẹn (${target.scheduleCode}).`);
        },
        onError: (error) => {
          setActionError(
            getErrorMessage(error, 'Không thể ghi nhận bệnh nhân đến. Vui lòng thử lại.'),
          );
        },
      },
    );
  };

  return (
    <>
      <Modal open={open} onClose={onClose} maxWidth="max-w-xl">
        <div className="max-h-[90vh] overflow-y-auto p-6">
          <div className="border-b border-border pb-4 pr-8">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-bold text-navy">Kết quả quét mã</h2>
              <Badge tone={STATE_TONES[state]}>{SCAN_STATE_LABELS[state]}</Badge>
            </div>
            <p className="mt-1 font-mono text-xs font-semibold tracking-wide text-sub">
              {result.code}
            </p>
          </div>

          {state !== 'ACTIVE' && (
            <div className="mt-4" role="alert">
              <Alert tone={state === 'REVOKED' || state === 'UNKNOWN' ? 'error' : 'warning'}>
                {result.stateMessage ?? SCAN_STATE_FALLBACK_MESSAGES[state]}
              </Alert>
            </div>
          )}

          {target && (
            <>
              <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-sub">
                <span className="font-semibold text-ink">
                  {SCAN_TARGET_TYPE_LABELS[result.type]}
                </span>
                <Badge tone={STATUS_TONES[target.status?.trim().toUpperCase()] ?? 'slate'}>
                  {target.statusLabel || target.status || '—'}
                </Badge>
              </div>

              <dl className="mt-3 grid grid-cols-1 gap-x-4 gap-y-3 rounded-xl border border-border bg-canvas p-4 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-sub">
                    Mã bệnh nhân
                  </dt>
                  <dd className="mt-0.5 font-mono text-xs font-semibold text-ink">
                    {target.patientCode ?? '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-sub">
                    Họ tên
                  </dt>
                  <dd className="mt-0.5 font-semibold text-ink">{target.patientName ?? '—'}</dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-sub">
                    Mã lượt khám
                  </dt>
                  <dd className="mt-0.5 font-mono text-xs font-semibold text-ink">
                    {target.visitCode ?? '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-sub">
                    Mã phiếu hẹn
                  </dt>
                  <dd className="mt-0.5 font-mono text-xs font-semibold text-ink">
                    {target.scheduleCode || '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-sub">
                    Giờ hẹn quay lại
                  </dt>
                  <dd className="mt-0.5 flex items-center gap-1.5 font-semibold text-ink">
                    <CalendarClock className="h-3.5 w-3.5 text-sub" aria-hidden="true" />
                    {formatDateTimeLabel(target.scheduledReturnAt)}
                  </dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-sub">
                    Dự kiến có kết quả
                  </dt>
                  <dd className="mt-0.5 font-semibold text-ink">
                    {formatDateTimeLabel(target.expectedResultAt)}
                  </dd>
                </div>
              </dl>

              <div className="mt-3">
                <Alert tone="info">
                  <span className="inline-flex items-start gap-1.5">
                    <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>
                      Đối chiếu giấy tờ tùy thân của bệnh nhân với họ tên và mã bệnh nhân trước khi
                      xác nhận.
                    </span>
                  </span>
                </Alert>
              </div>

              {(beforeExpected || beforeScheduled) && (
                <div className="mt-3">
                  <Alert tone="warning">
                    <p className="font-semibold">Bệnh nhân đến sớm hơn lịch hẹn</p>
                    {beforeExpected && (
                      <p className="mt-1">
                        Chưa đến thời gian dự kiến có kết quả (
                        {formatDateTimeLabel(target.expectedResultAt)}
                        ). Vui lòng kiểm tra kết quả trước khi tiếp nhận.
                      </p>
                    )}
                    {beforeScheduled && (
                      <p className="mt-1">
                        Giờ hẹn quay lại là {formatDateTimeLabel(target.scheduledReturnAt)} — vẫn có
                        thể xác nhận nếu bệnh nhân đã có mặt.
                      </p>
                    )}
                  </Alert>
                </div>
              )}
            </>
          )}

          {actionError && (
            <div className="mt-3" role="alert">
              <Alert tone="error">{actionError}</Alert>
            </div>
          )}

          {successMessage && (
            <div className="mt-3" role="status">
              <Alert tone="success">
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{successMessage}</span>
                </span>
              </Alert>
            </div>
          )}

          <div className="mt-5 flex flex-wrap items-center justify-end gap-2 border-t border-border pt-4">
            <Button type="button" variant="secondary" size="sm" onClick={onClose}>
              Đóng
            </Button>
            {canArrive && (
              <Button
                type="button"
                size="sm"
                loading={arriveMutation.isPending}
                onClick={handleArrive}
              >
                <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                Bệnh nhân đã đến
              </Button>
            )}
            {arrived && target?.visitCode && (
              <Button type="button" size="sm" onClick={() => setCoordinationOpen(true)}>
                <Stethoscope className="h-3.5 w-3.5" aria-hidden="true" />
                Điều phối khám kết luận
              </Button>
            )}
          </div>
        </div>
      </Modal>

      {target?.visitCode && (
        <ReturnCoordinationModal
          open={coordinationOpen}
          initialVisitCode={target.visitCode}
          onClose={() => setCoordinationOpen(false)}
        />
      )}
    </>
  );
}
