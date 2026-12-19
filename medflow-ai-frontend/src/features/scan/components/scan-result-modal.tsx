import { useState } from 'react';
import { CalendarClock, CheckCircle2, ShieldCheck, Stethoscope, UserCheck } from 'lucide-react';
import { useNavigate } from 'react-router-dom';

import { fetchReceptionAppointmentDetailApi } from '@/features/reception/api/reception.api';
import { CancelConfirmModal } from '@/features/reception/components/cancel-confirm-modal';
import { CheckInModal } from '@/features/reception/components/checkin-modal';
import { ReassignSlotModal } from '@/features/reception/components/reassign-slot-modal';
import { ReturnCoordinationModal } from '@/features/reception/components/return-coordination-modal';
import { useCheckInMutation } from '@/features/reception/hooks/use-reception-api';
import type { ScheduledCheckInAppointment } from '@/features/reception/types/checkin.types';
import type {
  AppointmentActionContext,
  ReassignSlotResult,
} from '@/features/reception/types/reassign-slot.types';
import { isAppointmentNoShowError } from '@/features/reception/utils/appointment-change';
import { useArriveReturnSchedule } from '@/features/return-schedule/hooks/use-return-schedules';
import { useServerToday } from '@/shared/hooks/use-server-today';
import { resolveArrivalTiming } from '@/shared/lib/appointment-timing';
import { getErrorMessage } from '@/shared/lib/get-error-message';
import { Alert } from '@/shared/ui/alert';
import { ArrivalStatusPanel } from '@/shared/ui/arrival-status-panel';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Modal } from '@/shared/ui/modal';
import { toast } from '@/shared/ui/toast';

import {
  SCAN_PRESENCE_STATE_LABELS,
  SCAN_STATE_FALLBACK_MESSAGES,
  SCAN_STATE_LABELS,
  SCAN_TARGET_TYPE_LABELS,
  type ScanResolveResponse,
  type ScanResolveState,
} from '../types/scan.types';
import { buildScheduledCheckInAppointment } from '../utils/build-scheduled-checkin';
import { formatScanDateTime } from '../utils/format-scan-datetime';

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

function toTimeMs(iso?: string | null): number | null {
  if (!iso) return null;
  const parsed = new Date(iso).getTime();
  return Number.isNaN(parsed) ? null : parsed;
}

const DT_CLASS = 'text-[10px] font-semibold uppercase tracking-wide text-sub';
const DD_CLASS = 'mt-0.5 font-semibold text-ink';
const DD_MONO_CLASS = 'mt-0.5 font-mono text-xs font-semibold text-ink';

export interface ScanResultModalProps {
  open: boolean;
  result: ScanResolveResponse | null;
  onClose: () => void;
}

/**
 * Modal kết quả quét mã. Mã hết hạn/đã xử lý vẫn trả 200: hiển thị lý do, không có hành động.
 * - RETURN_SCHEDULE: "Bệnh nhân đã đến" + điều phối khám kết luận.
 * - APPOINTMENT ACTIVE: "Check-in bệnh nhân" — tải chi tiết lịch hẹn rồi mở `CheckInModal`.
 * - VISIT / DIAGNOSTIC_ORDER: chỉ xem.
 */
export function ScanResultModal({ open, result, onClose }: ScanResultModalProps) {
  if (!result) return null;
  // key theo mã: mỗi lần quét reset trạng thái arrived/coordination/check-in của lần trước.
  return <ScanResultModalContent key={result.code} open={open} result={result} onClose={onClose} />;
}

interface ScanResultModalContentProps {
  open: boolean;
  result: ScanResolveResponse;
  onClose: () => void;
}

function ScanResultModalContent({ open, result, onClose }: ScanResultModalContentProps) {
  const navigate = useNavigate();
  const arriveMutation = useArriveReturnSchedule();
  const checkInMutation = useCheckInMutation();
  const [arrived, setArrived] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [coordinationOpen, setCoordinationOpen] = useState(false);
  const [checkInAppointment, setCheckInAppointment] = useState<ScheduledCheckInAppointment | null>(
    null,
  );
  const [detailLoading, setDetailLoading] = useState(false);
  const [checkedIn, setCheckedIn] = useState(false);
  const [slotChanged, setSlotChanged] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const [noShowDetected, setNoShowDetected] = useState(false);
  const [reassignOpen, setReassignOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  // Giờ server tự cập nhật (sync + tick 30s): mốc đúng giờ/muộn/quá giờ không bị kẹt.
  const { now } = useServerToday();

  const target = result.target;
  const state = result.state;
  const isReturnSchedule = result.type === 'RETURN_SCHEDULE';
  const isAppointment = result.type === 'APPOINTMENT';
  const isVisit = result.type === 'VISIT';
  const isDiagnosticOrder = result.type === 'DIAGNOSTIC_ORDER';
  // Lịch hẹn đã bị ghi nhận vắng mặt: target.status NO_SHOW hoặc check-in trả 409
  // APPOINTMENT_NO_SHOW. Cả hai đều không check-in được, chỉ còn walk-in / đặt lịch mới.
  const isAppointmentNoShow =
    isAppointment && (noShowDetected || target?.status?.trim().toUpperCase() === 'NO_SHOW');

  const nowMs = now.getTime();
  const arrivalTiming = isAppointment
    ? resolveArrivalTiming(
        {
          lateAfter: target?.lateAfter,
          slotEndsAt: target?.slotEndsAt,
          checkInOpensAt: target?.checkInOpensAt,
          scheduledAt: target?.scheduledAt,
          timeRange: target?.scheduledTimeRange,
        },
        nowMs,
      )
    : null;
  const isCheckInLocked = arrivalTiming?.state === 'not-open';
  const isSlotExpired = isAppointmentNoShow || arrivalTiming?.state === 'expired';
  const showArrivalStatus =
    isAppointment &&
    (state === 'ACTIVE' || isAppointmentNoShow) &&
    !checkedIn &&
    !cancelled &&
    !slotChanged;

  const canArrive =
    isReturnSchedule &&
    state === 'ACTIVE' &&
    result.allowedActions.includes('ARRIVE') &&
    !arrived &&
    Boolean(target?.scheduleCode);

  const showCheckInAction =
    isAppointment &&
    state === 'ACTIVE' &&
    result.allowedActions.includes('CHECKIN') &&
    !checkedIn &&
    !slotChanged &&
    !cancelled &&
    !isAppointmentNoShow &&
    !isSlotExpired &&
    Boolean(target);
  const canCheckIn = showCheckInAction && !isCheckInLocked;

  const appointmentActionContext: AppointmentActionContext | null =
    target && isAppointment && (target.appointmentId || target.appointmentCode)
      ? {
          idOrCode: String(target.appointmentId ?? target.appointmentCode ?? ''),
          appointmentCode: target.appointmentCode,
          patientName: target.patientName,
          patientCode: target.patientCode,
          doctorName: null,
          timeRange: target.scheduledTimeRange,
          appointmentDate: target.scheduledAt,
          serviceId: null,
          serviceName: target.serviceName,
        }
      : null;

  const canManageAppointment = canCheckIn && appointmentActionContext !== null;

  const scheduledReturnMs = toTimeMs(target?.scheduledReturnAt);
  const expectedResultMs = toTimeMs(target?.expectedResultAt);
  const beforeExpected =
    state === 'ACTIVE' && expectedResultMs !== null && nowMs < expectedResultMs;
  const beforeScheduled =
    state === 'ACTIVE' && scheduledReturnMs !== null && nowMs < scheduledReturnMs;

  const handleArrive = () => {
    if (!target?.scheduleCode) return;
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
          const message = getErrorMessage(
            error,
            'Không thể ghi nhận bệnh nhân đến. Vui lòng thử lại.',
          );
          setActionError(message);
          // Toast sống ngoài vòng đời modal — quét tiếp/đóng modal không nuốt mất lỗi.
          toast.error(message);
        },
      },
    );
  };

  const handleStartCheckIn = async () => {
    if (!target) return;
    const idOrCode = String(target.appointmentId ?? target.appointmentCode ?? '');
    if (!idOrCode) {
      setActionError('Mã lịch hẹn không hợp lệ. Vui lòng in lại phiếu hẹn.');
      return;
    }
    setActionError(null);
    setDetailLoading(true);
    try {
      const detail = await fetchReceptionAppointmentDetailApi(idOrCode);
      setCheckInAppointment(buildScheduledCheckInAppointment(detail, target));
    } catch (error) {
      const message = getErrorMessage(
        error,
        'Không thể tải thông tin lịch hẹn để check-in. Vui lòng thử lại.',
      );
      setActionError(message);
      toast.error(message);
    } finally {
      setDetailLoading(false);
    }
  };

  const handleReassigned = (result: ReassignSlotResult) => {
    setSlotChanged(true);
    setActionError(null);
    setSuccessMessage(
      `Đã đổi lịch hẹn sang ${result.doctorName ?? result.slot.doctorName} lúc ${
        result.timeRange ?? result.slot.timeRange
      }. Vui lòng quét mã QR mới của lịch hẹn để check-in.`,
    );
  };

  const handleCancelled = () => {
    setCancelled(true);
    setActionError(null);
    setSuccessMessage('Đã huỷ lịch hẹn tại quầy.');
  };

  const handleGoWalkIn = () => {
    const patientCode = target?.patientCode?.trim();
    const query = patientCode ? `?patientCode=${encodeURIComponent(patientCode)}` : '';
    onClose();
    navigate(`/reception/walk-in${query}`);
  };

  const handleGoBooking = () => {
    onClose();
    navigate('/booking');
  };

  return (
    <>
      {/* Form check-in nằm trên: ẩn hộp kết quả trong lúc mở form, mở lại khi đóng form. */}
      <Modal open={open && !checkInAppointment} onClose={onClose} maxWidth="max-w-xl">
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
                <Badge tone={STATUS_TONES[target.status?.trim().toUpperCase() ?? ''] ?? 'slate'}>
                  {target.statusLabel || '—'}
                </Badge>
              </div>

              <dl className="mt-3 grid grid-cols-1 gap-x-4 gap-y-3 rounded-xl border border-border bg-canvas p-4 text-sm sm:grid-cols-2">
                <div>
                  <dt className={DT_CLASS}>Mã bệnh nhân</dt>
                  <dd className={DD_MONO_CLASS}>{target.patientCode ?? '—'}</dd>
                </div>
                <div>
                  <dt className={DT_CLASS}>Họ tên</dt>
                  <dd className={DD_CLASS}>{target.patientName ?? '—'}</dd>
                </div>

                {isReturnSchedule && (
                  <>
                    <div>
                      <dt className={DT_CLASS}>Mã lượt khám</dt>
                      <dd className={DD_MONO_CLASS}>{target.visitCode ?? '—'}</dd>
                    </div>
                    <div>
                      <dt className={DT_CLASS}>Mã phiếu hẹn</dt>
                      <dd className={DD_MONO_CLASS}>{target.scheduleCode || '—'}</dd>
                    </div>
                    <div>
                      <dt className={DT_CLASS}>Giờ hẹn quay lại</dt>
                      <dd className={`${DD_CLASS} flex items-center gap-1.5`}>
                        <CalendarClock className="h-3.5 w-3.5 text-sub" aria-hidden="true" />
                        {formatScanDateTime(target.scheduledReturnAt)}
                      </dd>
                    </div>
                    <div>
                      <dt className={DT_CLASS}>Dự kiến có kết quả</dt>
                      <dd className={DD_CLASS}>{formatScanDateTime(target.expectedResultAt)}</dd>
                    </div>
                  </>
                )}

                {isAppointment && (
                  <>
                    <div>
                      <dt className={DT_CLASS}>Mã lịch hẹn</dt>
                      <dd className={DD_MONO_CLASS}>{target.appointmentCode ?? '—'}</dd>
                    </div>
                    <div>
                      <dt className={DT_CLASS}>Dịch vụ</dt>
                      <dd className={DD_CLASS}>{target.serviceName ?? '—'}</dd>
                    </div>
                    <div>
                      <dt className={DT_CLASS}>Phòng khám</dt>
                      <dd className={DD_CLASS}>{target.roomName ?? '—'}</dd>
                    </div>
                    <div>
                      <dt className={DT_CLASS}>Giờ hẹn khám</dt>
                      <dd className={`${DD_CLASS} flex items-center gap-1.5`}>
                        <CalendarClock className="h-3.5 w-3.5 text-sub" aria-hidden="true" />
                        <span>{formatScanDateTime(target.scheduledAt)}</span>
                        {target.scheduledTimeRange && (
                          <span className="font-mono text-xs text-sub">
                            ({target.scheduledTimeRange})
                          </span>
                        )}
                      </dd>
                    </div>
                  </>
                )}

                {isVisit && (
                  <>
                    <div>
                      <dt className={DT_CLASS}>Mã lượt khám</dt>
                      <dd className={DD_MONO_CLASS}>{target.visitCode ?? '—'}</dd>
                    </div>
                    <div>
                      <dt className={DT_CLASS}>Hiện diện</dt>
                      <dd className={DD_CLASS}>
                        {(target.presenceState &&
                          SCAN_PRESENCE_STATE_LABELS[target.presenceState]) ||
                          target.presenceState ||
                          '—'}
                      </dd>
                    </div>
                    <div>
                      <dt className={DT_CLASS}>Bác sĩ phụ trách</dt>
                      <dd className={DD_CLASS}>{target.assignedDoctorDisplay ?? '—'}</dd>
                    </div>
                    <div>
                      <dt className={DT_CLASS}>Phòng khám</dt>
                      <dd className={DD_CLASS}>{target.roomName ?? '—'}</dd>
                    </div>
                  </>
                )}

                {isDiagnosticOrder && (
                  <>
                    <div>
                      <dt className={DT_CLASS}>Mã chỉ định</dt>
                      <dd className={DD_MONO_CLASS}>{target.orderCode ?? '—'}</dd>
                    </div>
                    <div>
                      <dt className={DT_CLASS}>Dịch vụ cận lâm sàng</dt>
                      <dd className={DD_CLASS}>{target.serviceName ?? '—'}</dd>
                    </div>
                    <div>
                      <dt className={DT_CLASS}>Điểm thực hiện</dt>
                      <dd className={DD_CLASS}>{target.servicePointName ?? '—'}</dd>
                    </div>
                    <div>
                      <dt className={DT_CLASS}>Phòng</dt>
                      <dd className={DD_CLASS}>{target.roomName ?? '—'}</dd>
                    </div>
                    <div>
                      <dt className={DT_CLASS}>Số thứ tự</dt>
                      <dd className={DD_MONO_CLASS}>{target.queueTicketNo ?? '—'}</dd>
                    </div>
                    <div>
                      <dt className={DT_CLASS}>Mã lượt khám</dt>
                      <dd className={DD_MONO_CLASS}>{target.visitCode ?? '—'}</dd>
                    </div>
                  </>
                )}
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

              {showArrivalStatus && (
                <div className="mt-3" role="status">
                  <ArrivalStatusPanel
                    timing={arrivalTiming}
                    noShow={isAppointmentNoShow}
                    checkInAt={now}
                    onWalkIn={handleGoWalkIn}
                    onBookNew={handleGoBooking}
                  />
                </div>
              )}

              {(beforeExpected || beforeScheduled) && (
                <div className="mt-3">
                  <Alert tone="warning">
                    <p className="font-semibold">Bệnh nhân đến sớm hơn lịch hẹn</p>
                    {beforeExpected && (
                      <p className="mt-1">
                        Chưa đến thời gian dự kiến có kết quả (
                        {formatScanDateTime(target.expectedResultAt)}
                        ). Vui lòng kiểm tra kết quả trước khi tiếp nhận.
                      </p>
                    )}
                    {beforeScheduled && (
                      <p className="mt-1">
                        Giờ hẹn quay lại là {formatScanDateTime(target.scheduledReturnAt)} — vẫn có
                        thể xác nhận nếu bệnh nhân đã có mặt.
                      </p>
                    )}
                  </Alert>
                </div>
              )}
            </>
          )}

          {(actionError || (detailLoading && !checkInAppointment)) && (
            <div className="mt-3" role="alert">
              {actionError ? (
                <Alert tone="error">{actionError}</Alert>
              ) : (
                <Alert tone="info">Đang tải thông tin lịch hẹn để check-in…</Alert>
              )}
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
            {showCheckInAction && (
              <Button
                type="button"
                size="sm"
                loading={detailLoading}
                disabled={isCheckInLocked}
                onClick={() => void handleStartCheckIn()}
              >
                <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                Check-in bệnh nhân
              </Button>
            )}
            {canManageAppointment && (
              <>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setReassignOpen(true)}
                >
                  Đổi bác sĩ / ca khác
                </Button>
                <Button
                  type="button"
                  variant="danger"
                  size="sm"
                  onClick={() => setCancelOpen(true)}
                >
                  Huỷ lịch hẹn
                </Button>
              </>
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

      {/* Chỉ mở form khi hộp kết quả còn mở: đóng kết quả từ ngoài (ScanPanel đặt result=null)
          unmount cả nội dung nên form cũng đóng — không còn modal check-in mồ côi. */}
      {open && checkInAppointment && (
        <CheckInModal
          isOpen
          onClose={() => setCheckInAppointment(null)}
          appointment={checkInAppointment}
          onSubmit={async (form) => {
            try {
              return await checkInMutation.mutateAsync({
                appointmentIdOrCode: String(
                  checkInAppointment.appointmentId ?? checkInAppointment.id,
                ),
                form,
              });
            } catch (error) {
              // 409 APPOINTMENT_NO_SHOW: đóng form check-in, hộp kết quả chuyển sang
              // thông báo vắng mặt + lối tắt walk-in / đặt lịch mới.
              if (isAppointmentNoShowError(error)) {
                setNoShowDetected(true);
                setCheckInAppointment(null);
              }
              throw error;
            }
          }}
          onSuccess={(checkInResult) => {
            setCheckedIn(true);
            // Đóng form ngay khi thành công để hộp kết quả hiện thông báo + STT, không bị che.
            setCheckInAppointment(null);
            setSuccessMessage(
              checkInResult.ticketNo
                ? `Đã check-in bệnh nhân ${checkInAppointment.patientName} (${checkInAppointment.patientCode}) — STT ${checkInResult.ticketNo}.`
                : `Đã check-in bệnh nhân ${checkInAppointment.patientName} (${checkInAppointment.patientCode}) — chờ thanh toán phí khám để cấp STT.`,
            );
          }}
        />
      )}

      {appointmentActionContext && reassignOpen ? (
        <ReassignSlotModal
          open
          onClose={() => setReassignOpen(false)}
          appointment={appointmentActionContext}
          onReassigned={handleReassigned}
        />
      ) : null}
      {appointmentActionContext && cancelOpen ? (
        <CancelConfirmModal
          open
          onClose={() => setCancelOpen(false)}
          appointment={appointmentActionContext}
          onCancelled={handleCancelled}
        />
      ) : null}
    </>
  );
}
