import { CalendarClock, CheckCircle2, Printer, UserX, XCircle } from 'lucide-react';
import { useState } from 'react';

import { getErrorMessage } from '@/shared/lib/get-error-message';
import { Alert } from '@/shared/ui/alert';
import { returnScheduleStatusLabel } from '@/shared/lib/status-label';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { HoldBadges } from '@/shared/ui/hold-badges';
import { Modal } from '@/shared/ui/modal';
import { toast } from '@/shared/ui/toast';

import {
  useArriveReturnSchedule,
  useCancelReturnSchedule,
  useNoShowReturnSchedule,
  useRescheduleReturnSchedule,
} from '../hooks/use-return-schedules';
import {
  cancelReturnScheduleSchema,
  rescheduleReturnScheduleSchema,
} from '../schemas/return-schedule.schema';
import {
  getCancelReturnScheduleErrorMessage,
  isActiveReturnScheduleStatus,
  isIncompleteReturnSchedule,
  type VisitReturnScheduleDto,
} from '../types/return-schedule.types';
import { IncompleteVisitBanner } from './incomplete-visit-banner';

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

function toDateTimeLocalInputValue(iso?: string | null): string {
  if (!iso) return '';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return '';
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${parsed.getFullYear()}-${pad(parsed.getMonth() + 1)}-${pad(parsed.getDate())}T${pad(
    parsed.getHours(),
  )}:${pad(parsed.getMinutes())}`;
}

const STATUS_BADGE_TONES: Record<string, 'sky' | 'emerald' | 'amber' | 'rose' | 'slate'> = {
  SCHEDULED: 'sky',
  RESCHEDULED: 'amber',
  ARRIVED: 'emerald',
  NO_SHOW: 'rose',
  INCOMPLETE: 'rose',
  CANCELLED: 'slate',
};

interface ReturnScheduleDetailModalProps {
  open: boolean;
  schedule: VisitReturnScheduleDto | null;
  onClose: () => void;
  /** Mở modal in phiếu Baseline IX.4 cho phiếu hẹn hiện tại. */
  onOpenPrint?: (schedule: VisitReturnScheduleDto) => void;
}

/**
 * Chi tiết phiếu hẹn trả kết quả + thao tác đổi lịch / ghi nhận đến / không đến.
 * CRITICAL: phiếu ở trạng thái Incomplete chỉ được HIỂN THỊ — không có bất kỳ hành động
 * "hoàn tất hồ sơ" hay force-complete nào trong toàn bộ modal này.
 */
export function ReturnScheduleDetailModal({
  open,
  schedule,
  onClose,
  onOpenPrint,
}: ReturnScheduleDetailModalProps) {
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const [rescheduleOpen, setRescheduleOpen] = useState(false);
  const [rescheduleForm, setRescheduleForm] = useState({
    scheduledReturnAt: '',
    expectedResultAt: '',
    reason: '',
  });
  const [rescheduleErrors, setRescheduleErrors] = useState<Record<string, string>>({});

  const [arriveOpen, setArriveOpen] = useState(false);
  const [arriveNote, setArriveNote] = useState('');

  const [noShowOpen, setNoShowOpen] = useState(false);
  const [noShowReason, setNoShowReason] = useState('');
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelForm, setCancelForm] = useState({ reason: '', note: '' });
  const [cancelErrors, setCancelErrors] = useState<Record<string, string>>({});

  const rescheduleMutation = useRescheduleReturnSchedule();
  const arriveMutation = useArriveReturnSchedule();
  const noShowMutation = useNoShowReturnSchedule();
  const cancelMutation = useCancelReturnSchedule();

  if (!schedule) {
    return null;
  }

  const isActive = isActiveReturnScheduleStatus(schedule.status);
  const incomplete = isIncompleteReturnSchedule(schedule);
  const isMutating =
    rescheduleMutation.isPending || arriveMutation.isPending || noShowMutation.isPending;
  const tone = STATUS_BADGE_TONES[schedule.status?.trim().toUpperCase()] ?? 'slate';

  const resetTransientState = () => {
    setActionError(null);
    setActionSuccess(null);
  };

  const openRescheduleForm = () => {
    resetTransientState();
    setRescheduleErrors({});
    setRescheduleForm({
      scheduledReturnAt: toDateTimeLocalInputValue(schedule.scheduledReturnAt),
      expectedResultAt: toDateTimeLocalInputValue(schedule.expectedResultAt),
      reason: '',
    });
    setRescheduleOpen(true);
  };

  const openArriveForm = () => {
    resetTransientState();
    setArriveNote('');
    setArriveOpen(true);
  };

  const openNoShowForm = () => {
    resetTransientState();
    setNoShowReason('');
    setNoShowOpen(true);
  };

  const openCancelForm = () => {
    resetTransientState();
    setCancelErrors({});
    setCancelForm({ reason: '', note: '' });
    setCancelOpen(true);
  };

  const handleRescheduleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    setRescheduleErrors({});
    setActionError(null);

    const parsed = rescheduleReturnScheduleSchema.safeParse(rescheduleForm);
    if (!parsed.success) {
      const fieldErrors: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = typeof issue.path[0] === 'string' ? issue.path[0] : '';
        if (key && !fieldErrors[key]) {
          fieldErrors[key] = issue.message;
        }
      }
      setRescheduleErrors(fieldErrors);
      return;
    }

    rescheduleMutation.mutate(
      {
        idOrCode: schedule.scheduleCode,
        payload: {
          scheduledReturnAt: new Date(parsed.data.scheduledReturnAt).toISOString(),
          ...(parsed.data.expectedResultAt
            ? { expectedResultAt: new Date(parsed.data.expectedResultAt).toISOString() }
            : {}),
          ...(parsed.data.reason?.trim() ? { reason: parsed.data.reason.trim() } : {}),
        },
      },
      {
        onSuccess: () => {
          setRescheduleOpen(false);
          setActionSuccess(`Đã đổi lịch hẹn cho phiếu ${schedule.scheduleCode}.`);
        },
        onError: (error) => {
          setRescheduleOpen(false);
          setActionError(getErrorMessage(error, 'Không thể đổi lịch hẹn. Vui lòng thử lại.'));
        },
      },
    );
  };

  const handleArriveSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    setActionError(null);
    arriveMutation.mutate(
      { idOrCode: schedule.scheduleCode, note: arriveNote.trim() || undefined },
      {
        onSuccess: () => {
          setArriveOpen(false);
          setActionSuccess(`Đã ghi nhận bệnh nhân quay lại theo hẹn (${schedule.scheduleCode}).`);
        },
        onError: (error) => {
          setArriveOpen(false);
          setActionError(
            getErrorMessage(error, 'Không thể ghi nhận bệnh nhân đến. Vui lòng thử lại.'),
          );
        },
      },
    );
  };

  const handleNoShowSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    setActionError(null);
    noShowMutation.mutate(
      { idOrCode: schedule.scheduleCode, reason: noShowReason.trim() || undefined },
      {
        onSuccess: () => {
          setNoShowOpen(false);
          setActionSuccess(`Đã đánh dấu bệnh nhân không quay lại (${schedule.scheduleCode}).`);
        },
        onError: (error) => {
          setNoShowOpen(false);
          setActionError(getErrorMessage(error, 'Không thể đánh dấu không đến. Vui lòng thử lại.'));
        },
      },
    );
  };

  const handleCancelSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    setCancelErrors({});
    setActionError(null);

    const parsed = cancelReturnScheduleSchema.safeParse(cancelForm);
    if (!parsed.success) {
      const fieldErrors: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = typeof issue.path[0] === 'string' ? issue.path[0] : '';
        if (key && !fieldErrors[key]) {
          fieldErrors[key] = issue.message;
        }
      }
      setCancelErrors(fieldErrors);
      return;
    }

    cancelMutation.mutate(
      {
        idOrCode: schedule.scheduleCode,
        payload: {
          reason: parsed.data.reason.trim(),
          ...(parsed.data.note?.trim() ? { note: parsed.data.note.trim() } : {}),
        },
      },
      {
        onSuccess: () => {
          setCancelOpen(false);
          toast.success(`Đã huỷ phiếu hẹn ${schedule.scheduleCode}.`);
          setActionSuccess(`Đã huỷ phiếu hẹn ${schedule.scheduleCode}.`);
        },
        onError: (error) => {
          setCancelOpen(false);
          setActionError(
            getCancelReturnScheduleErrorMessage(error) ??
              getErrorMessage(error, 'Không thể huỷ phiếu hẹn. Vui lòng thử lại.'),
          );
        },
      },
    );
  };

  const inputClass =
    'mt-1 w-full rounded-lg border border-border bg-white px-3 py-2 text-sm text-ink focus:border-primary focus:outline-none';
  const labelClass = 'block text-[11px] font-bold uppercase tracking-wider text-sub';

  return (
    <>
      <Modal
        open={open && !rescheduleOpen && !arriveOpen && !noShowOpen && !cancelOpen}
        onClose={onClose}
        maxWidth="max-w-2xl"
      >
        <div
          className="max-h-[90vh] overflow-y-auto p-6"
          aria-label="Chi tiết phiếu hẹn trả kết quả"
        >
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4 pr-8">
            <div>
              <h2 className="text-lg font-bold text-navy">Chi tiết phiếu hẹn trả kết quả</h2>
              <p className="mt-0.5 text-xs text-sub">
                Mã phiếu: <span className="font-mono font-bold">{schedule.scheduleCode}</span>
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <Badge tone={tone}>
                {schedule.statusLabel || returnScheduleStatusLabel(schedule.status)}
              </Badge>
              {incomplete && (
                <span data-testid="incomplete-badge">
                  <Badge tone="rose">Incomplete Visit</Badge>
                </span>
              )}
            </div>
          </div>

          <div className="mt-4 space-y-4">
            {incomplete && <IncompleteVisitBanner schedule={schedule} />}

            {actionError && (
              <div role="alert">
                <Alert tone="error">{actionError}</Alert>
              </div>
            )}
            {actionSuccess && (
              <div role="status">
                <Alert tone="success">{actionSuccess}</Alert>
              </div>
            )}

            <dl className="grid grid-cols-1 gap-x-4 gap-y-3 rounded-xl border border-border bg-canvas p-4 text-xs sm:grid-cols-2">
              <div>
                <dt className="text-[10px] font-bold uppercase tracking-wider text-sub">
                  Bệnh nhân
                </dt>
                <dd className="mt-0.5 font-semibold text-ink">
                  {schedule.patientName ?? '—'}{' '}
                  {schedule.patientCode ? (
                    <span className="font-mono text-[10px] text-sub">({schedule.patientCode})</span>
                  ) : null}
                </dd>
              </div>
              <div>
                <dt className="text-[10px] font-bold uppercase tracking-wider text-sub">
                  Mã lượt khám
                </dt>
                <dd className="mt-0.5 font-mono font-semibold text-ink">
                  {schedule.visitCode ?? '—'}
                </dd>
              </div>
              <div>
                <dt className="text-[10px] font-bold uppercase tracking-wider text-sub">
                  Phiếu chỉ định CLS
                </dt>
                <dd className="mt-0.5 font-mono font-semibold text-ink">
                  {schedule.diagnosticOrderCode ?? '—'}
                </dd>
              </div>
              <div>
                <dt className="text-[10px] font-bold uppercase tracking-wider text-sub">
                  Số lần đổi lịch
                </dt>
                <dd className="mt-0.5 font-mono font-semibold text-ink">
                  {schedule.rescheduleCount}
                </dd>
              </div>
              <div>
                <dt className="text-[10px] font-bold uppercase tracking-wider text-sub">
                  Thời gian dự kiến đủ kết quả
                </dt>
                <dd className="mt-0.5 font-semibold text-ink">
                  {formatDateTimeLabel(schedule.expectedResultAt)}
                </dd>
              </div>
              <div>
                <dt className="text-[10px] font-bold uppercase tracking-wider text-sub">
                  Thời gian hẹn quay lại
                </dt>
                <dd className="mt-0.5 font-semibold text-navy">
                  {formatDateTimeLabel(schedule.scheduledReturnAt)}
                </dd>
              </div>
              {(schedule.estimatedCallAt || schedule.holdExpiresAt) && (
                <div className="sm:col-span-2">
                  <dt className="text-[10px] font-bold uppercase tracking-wider text-sub">
                    Lượt quay lại bác sĩ
                  </dt>
                  <dd className="mt-1 flex flex-wrap gap-1.5">
                    <HoldBadges
                      estimatedCallAt={schedule.estimatedCallAt}
                      holdExpiresAt={schedule.holdExpiresAt}
                    />
                  </dd>
                </div>
              )}
              <div>
                <dt className="text-[10px] font-bold uppercase tracking-wider text-sub">
                  Hạn quay lại tối đa
                </dt>
                <dd className="mt-0.5 font-semibold text-ink">
                  {formatDateTimeLabel(schedule.incompleteDeadline)}
                </dd>
              </div>
              <div>
                <dt className="text-[10px] font-bold uppercase tracking-wider text-sub">
                  Nhân viên lập phiếu
                </dt>
                <dd className="mt-0.5 font-semibold text-ink">
                  {schedule.createdByStaffName ?? '—'}
                </dd>
              </div>
              <div>
                <dt className="text-[10px] font-bold uppercase tracking-wider text-sub">
                  Ghi nhận đến lúc
                </dt>
                <dd className="mt-0.5 font-semibold text-ink">
                  {formatDateTimeLabel(schedule.arrivedAt)}
                </dd>
              </div>
              <div>
                <dt className="text-[10px] font-bold uppercase tracking-wider text-sub">
                  Đánh dấu không đến lúc
                </dt>
                <dd className="mt-0.5 font-semibold text-ink">
                  {formatDateTimeLabel(schedule.noShowAt)}
                </dd>
              </div>
              {schedule.cancelledAt && (
                <div>
                  <dt className="text-[10px] font-bold uppercase tracking-wider text-sub">
                    Huỷ phiếu lúc
                  </dt>
                  <dd className="mt-0.5 font-semibold text-ink">
                    {formatDateTimeLabel(schedule.cancelledAt)}
                  </dd>
                </div>
              )}
              {schedule.cancelReason && (
                <div className="sm:col-span-2">
                  <dt className="text-[10px] font-bold uppercase tracking-wider text-sub">
                    Lý do huỷ phiếu
                  </dt>
                  <dd className="mt-0.5 whitespace-pre-line text-ink">{schedule.cancelReason}</dd>
                </div>
              )}
              {schedule.instructions && (
                <div className="sm:col-span-2">
                  <dt className="text-[10px] font-bold uppercase tracking-wider text-sub">
                    Hướng dẫn cho bệnh nhân
                  </dt>
                  <dd className="mt-0.5 whitespace-pre-line text-ink">{schedule.instructions}</dd>
                </div>
              )}
              {schedule.note && (
                <div className="sm:col-span-2">
                  <dt className="text-[10px] font-bold uppercase tracking-wider text-sub">
                    Ghi chú nội bộ
                  </dt>
                  <dd className="mt-0.5 whitespace-pre-line text-ink">{schedule.note}</dd>
                </div>
              )}
            </dl>

            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-4">
              <Button type="button" variant="secondary" size="sm" onClick={onClose}>
                Đóng
              </Button>
              {onOpenPrint && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => onOpenPrint(schedule)}
                >
                  <Printer className="h-4 w-4" aria-hidden="true" />
                  <span>In phiếu hẹn</span>
                </Button>
              )}
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={!isActive || isMutating}
                title={
                  isActive
                    ? 'Đổi thời gian hẹn quay lại'
                    : 'Chỉ phiếu đang hiệu lực mới được đổi lịch'
                }
                onClick={openRescheduleForm}
              >
                <CalendarClock className="h-4 w-4" aria-hidden="true" />
                <span>Đổi lịch</span>
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                disabled={!isActive || isMutating}
                title={
                  isActive
                    ? 'Ghi nhận bệnh nhân đã quay lại theo hẹn'
                    : 'Chỉ phiếu đang hiệu lực mới ghi nhận đến được'
                }
                onClick={openArriveForm}
              >
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                <span>Ghi nhận đến</span>
              </Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                disabled={!isActive || isMutating}
                title={
                  isActive
                    ? 'Đánh dấu bệnh nhân không quay lại'
                    : 'Chỉ phiếu đang hiệu lực mới đánh dấu không đến được'
                }
                onClick={openNoShowForm}
              >
                <UserX className="h-4 w-4" aria-hidden="true" />
                <span>Không đến</span>
              </Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                disabled={!isActive || isMutating}
                title={
                  isActive
                    ? 'Huỷ phiếu hẹn này (ghi audit lý do)'
                    : 'Chỉ phiếu đang hiệu lực (Đã lập/Đã đổi lịch) mới được huỷ'
                }
                onClick={openCancelForm}
              >
                <XCircle className="h-4 w-4" aria-hidden="true" />
                <span>Huỷ phiếu hẹn</span>
              </Button>
            </div>
          </div>
        </div>
      </Modal>

      {/* Reschedule modal */}
      <Modal
        open={open && rescheduleOpen}
        onClose={() => setRescheduleOpen(false)}
        maxWidth="max-w-lg"
      >
        <form
          onSubmit={handleRescheduleSubmit}
          className="space-y-4 p-6"
          aria-label="Đổi lịch hẹn quay lại"
          noValidate
        >
          <div className="border-b border-border pb-3 pr-8">
            <h3 className="text-base font-bold text-navy">Đổi lịch hẹn quay lại</h3>
            <p className="mt-0.5 text-xs text-sub">
              Phiếu <span className="font-mono font-bold">{schedule.scheduleCode}</span> — thời gian
              hẹn mới phải sau thời điểm hiện tại.
            </p>
          </div>

          <div>
            <label htmlFor="rs-reschedule-return-at" className={labelClass}>
              Thời gian hẹn quay lại mới (bắt buộc)
            </label>
            <input
              id="rs-reschedule-return-at"
              type="datetime-local"
              value={rescheduleForm.scheduledReturnAt}
              onChange={(e) =>
                setRescheduleForm((prev) => ({ ...prev, scheduledReturnAt: e.target.value }))
              }
              className={inputClass}
              aria-invalid={Boolean(rescheduleErrors.scheduledReturnAt)}
            />
            {rescheduleErrors.scheduledReturnAt && (
              <p className="mt-1 text-xs text-danger">{rescheduleErrors.scheduledReturnAt}</p>
            )}
          </div>

          <div>
            <label htmlFor="rs-reschedule-expected-at" className={labelClass}>
              Thời gian dự kiến đủ kết quả mới (tùy chọn)
            </label>
            <input
              id="rs-reschedule-expected-at"
              type="datetime-local"
              value={rescheduleForm.expectedResultAt}
              onChange={(e) =>
                setRescheduleForm((prev) => ({ ...prev, expectedResultAt: e.target.value }))
              }
              className={inputClass}
              aria-invalid={Boolean(rescheduleErrors.expectedResultAt)}
            />
            {rescheduleErrors.expectedResultAt && (
              <p className="mt-1 text-xs text-danger">{rescheduleErrors.expectedResultAt}</p>
            )}
          </div>

          <div>
            <label htmlFor="rs-reschedule-reason" className={labelClass}>
              Lý do đổi lịch (tùy chọn)
            </label>
            <textarea
              id="rs-reschedule-reason"
              rows={2}
              maxLength={500}
              value={rescheduleForm.reason}
              onChange={(e) => setRescheduleForm((prev) => ({ ...prev, reason: e.target.value }))}
              placeholder="VD: Bệnh nhân xin dời lịch do bận công việc..."
              className={`${inputClass} resize-y`}
            />
          </div>

          <div className="flex items-center justify-end gap-3 border-t border-border pt-4">
            <Button type="button" variant="secondary" onClick={() => setRescheduleOpen(false)}>
              Hủy bỏ
            </Button>
            <Button type="submit" variant="primary" loading={rescheduleMutation.isPending}>
              <CalendarClock className="h-4 w-4" aria-hidden="true" />
              <span>Xác nhận đổi lịch</span>
            </Button>
          </div>
        </form>
      </Modal>

      {/* Arrive modal */}
      <Modal open={open && arriveOpen} onClose={() => setArriveOpen(false)} maxWidth="max-w-md">
        <form
          onSubmit={handleArriveSubmit}
          className="space-y-4 p-6"
          aria-label="Ghi nhận bệnh nhân đến theo hẹn"
          noValidate
        >
          <div className="border-b border-border pb-3 pr-8">
            <h3 className="text-base font-bold text-navy">Ghi nhận bệnh nhân đến theo hẹn</h3>
            <p className="mt-0.5 text-xs text-sub">
              Xác nhận bệnh nhân đã quay lại nhận kết quả theo phiếu{' '}
              <span className="font-mono font-bold">{schedule.scheduleCode}</span>.
            </p>
          </div>

          <div>
            <label htmlFor="rs-arrive-note" className={labelClass}>
              Ghi chú (tùy chọn)
            </label>
            <textarea
              id="rs-arrive-note"
              rows={2}
              maxLength={500}
              value={arriveNote}
              onChange={(e) => setArriveNote(e.target.value)}
              placeholder="VD: Bệnh nhân đến nhận kết quả tại quầy tiếp đón..."
              className={`${inputClass} resize-y`}
            />
          </div>

          <div className="flex items-center justify-end gap-3 border-t border-border pt-4">
            <Button type="button" variant="secondary" onClick={() => setArriveOpen(false)}>
              Hủy bỏ
            </Button>
            <Button type="submit" variant="primary" loading={arriveMutation.isPending}>
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              <span>Xác nhận đã đến</span>
            </Button>
          </div>
        </form>
      </Modal>

      {/* No-show modal */}
      <Modal open={open && noShowOpen} onClose={() => setNoShowOpen(false)} maxWidth="max-w-md">
        <form
          onSubmit={handleNoShowSubmit}
          className="space-y-4 p-6"
          aria-label="Đánh dấu bệnh nhân không quay lại"
          noValidate
        >
          <div className="border-b border-border pb-3 pr-8">
            <h3 className="text-base font-bold text-navy">Đánh dấu bệnh nhân không quay lại</h3>
            <p className="mt-0.5 text-xs text-sub">
              Ghi nhận bệnh nhân không đến theo phiếu{' '}
              <span className="font-mono font-bold">{schedule.scheduleCode}</span>. Thao tác này kết
              thúc phiếu hẹn — nếu bệnh nhân quay lại sau, cần lập phiếu hẹn mới.
            </p>
          </div>

          <div>
            <label htmlFor="rs-noshow-reason" className={labelClass}>
              Lý do (tùy chọn)
            </label>
            <textarea
              id="rs-noshow-reason"
              rows={2}
              maxLength={500}
              value={noShowReason}
              onChange={(e) => setNoShowReason(e.target.value)}
              placeholder="VD: Liên hệ điện thoại không được, bệnh nhân xác nhận không quay lại..."
              className={`${inputClass} resize-y`}
            />
          </div>

          <div className="flex items-center justify-end gap-3 border-t border-border pt-4">
            <Button type="button" variant="secondary" onClick={() => setNoShowOpen(false)}>
              Hủy bỏ
            </Button>
            <Button type="submit" variant="danger" loading={noShowMutation.isPending}>
              <UserX className="h-4 w-4" aria-hidden="true" />
              <span>Xác nhận không đến</span>
            </Button>
          </div>
        </form>
      </Modal>

      {/* Cancel modal (#1007) */}
      <Modal open={open && cancelOpen} onClose={() => setCancelOpen(false)} maxWidth="max-w-md">
        <form
          onSubmit={handleCancelSubmit}
          className="space-y-4 p-6"
          aria-label="Huỷ phiếu hẹn trả kết quả"
          noValidate
        >
          <div className="border-b border-border pb-3 pr-8">
            <h3 className="text-base font-bold text-navy">Huỷ phiếu hẹn</h3>
            <p className="mt-0.5 text-xs text-sub">
              Huỷ phiếu <span className="font-mono font-bold">{schedule.scheduleCode}</span>. Thao
              tác này kết thúc phiếu hẹn và ghi audit — cần nhập lý do huỷ.
            </p>
          </div>

          <div>
            <label htmlFor="rs-cancel-reason" className={labelClass}>
              Lý do huỷ (bắt buộc)
            </label>
            <textarea
              id="rs-cancel-reason"
              rows={3}
              maxLength={500}
              value={cancelForm.reason}
              onChange={(e) => setCancelForm((prev) => ({ ...prev, reason: e.target.value }))}
              placeholder="VD: Bệnh nhân đã nhận kết quả trực tiếp, không cần quay lại..."
              className={`${inputClass} resize-y`}
              aria-invalid={Boolean(cancelErrors.reason)}
            />
            {cancelErrors.reason && (
              <p className="mt-1 text-xs text-danger">{cancelErrors.reason}</p>
            )}
          </div>

          <div>
            <label htmlFor="rs-cancel-note" className={labelClass}>
              Ghi chú nội bộ (tùy chọn)
            </label>
            <textarea
              id="rs-cancel-note"
              rows={2}
              maxLength={500}
              value={cancelForm.note}
              onChange={(e) => setCancelForm((prev) => ({ ...prev, note: e.target.value }))}
              placeholder="VD: Đã xác nhận qua điện thoại với người nhà bệnh nhân..."
              className={`${inputClass} resize-y`}
              aria-invalid={Boolean(cancelErrors.note)}
            />
            {cancelErrors.note && <p className="mt-1 text-xs text-danger">{cancelErrors.note}</p>}
          </div>

          <div className="flex items-center justify-end gap-3 border-t border-border pt-4">
            <Button type="button" variant="secondary" onClick={() => setCancelOpen(false)}>
              Hủy bỏ
            </Button>
            <Button type="submit" variant="danger" loading={cancelMutation.isPending}>
              <XCircle className="h-4 w-4" aria-hidden="true" />
              <span>Xác nhận huỷ phiếu</span>
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
