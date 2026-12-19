import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { CalendarClock, CheckCircle2, Sparkles, UserCheck, X, XCircle } from 'lucide-react';

import {
  formatCheckInCloseLabel,
  formatCheckInOpenLabel,
  isCheckInWindowLocked,
} from '@/shared/lib/late-recovery';
import { resolveArrivalTiming } from '@/shared/lib/appointment-timing';
import { useServerToday } from '@/shared/hooks/use-server-today';
import { Alert } from '@/shared/ui/alert';
import { Button } from '@/shared/ui/button';
import { toast } from '@/shared/ui/toast';

import { fetchCheckInResult } from '../api/reception.api';
import { checkInSchema } from '../schemas/checkin.schema';
import { isChildUnderSix } from '@/shared/lib/priority';
import type {
  CheckInFormData,
  CheckInSuccessResult,
  ScheduledCheckInAppointment,
} from '../types/checkin.types';
import type { ReassignSlotResult } from '../types/reassign-slot.types';
import {
  applyReassignResultToCheckIn,
  buildCheckInActionContext,
  isReassignableCheckInConflict,
  resolveCheckInErrorMessage,
} from '../utils/appointment-change';
import { resolveLateArrival } from '../utils/late-arrival';
import { CancelConfirmModal } from './cancel-confirm-modal';
import { CheckInAppointmentSummary } from './checkin-appointment-summary';
import { CheckInExamFeeStep } from './checkin-exam-fee-step';
import { CheckInResultContent } from './checkin-result-modal';
import { CheckInFormSection } from './checkin-form-section';
import { LateArrivalWarning } from './late-arrival-warning';
import { ReassignSlotModal } from './reassign-slot-modal';

interface CheckInModalProps {
  isOpen: boolean;
  onClose: () => void;
  appointment: ScheduledCheckInAppointment | null;
  onSubmit: (form: CheckInFormData) => Promise<CheckInSuccessResult>;
  onSuccess?: (result: CheckInSuccessResult) => void;
  onGoToRouting?: (result: CheckInSuccessResult) => void;
  /** Lịch hẹn vừa được đổi ca — trang cha có thể đồng bộ lại target. */
  onReassigned?: (appointment: ScheduledCheckInAppointment) => void;
  /** Lịch hẹn vừa bị huỷ tại quầy. */
  onCancelled?: (appointment: ScheduledCheckInAppointment) => void;
  /** Mở lộ trình lượt khám sau khi check-in thành công (điều hướng theo vai trò ở trang cha). */
  onViewJourney?: (result: CheckInSuccessResult) => void;
}

/** Contract A2: prefill CHILD_UNDER_6 theo năm sinh khi bệnh nhân dưới 6 tuổi (lễ tân vẫn sửa được). */
function buildInitialFormState(appointment: ScheduledCheckInAppointment | null): CheckInFormData {
  return {
    // Contract A3: Reason của lịch hẹn điền sẵn, lễ tân vẫn sửa được.
    reasonForVisit: appointment?.reason?.trim() ?? '',
    isIdentityVerified: false,
    priority: appointment && isChildUnderSix(appointment.birthYear) ? 'CHILD_UNDER_6' : 'NORMAL',
    priorityVerificationConfirmed: false,
    lateArrivalConfirmed: false,
  };
}

export function CheckInModal({
  isOpen,
  onClose,
  appointment,
  onSubmit,
  onSuccess,
  onGoToRouting,
  onReassigned,
  onCancelled,
  onViewJourney,
}: CheckInModalProps) {
  const [formData, setFormData] = useState<CheckInFormData>(() =>
    buildInitialFormState(appointment),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [successResult, setSuccessResult] = useState<CheckInSuccessResult | null>(null);
  const [examFeeGate, setExamFeeGate] = useState<{ ready: boolean; reason: string | null }>({
    ready: false,
    reason: 'Đang kiểm tra phí khám...',
  });
  const handleExamFeeGate = useCallback((ready: boolean, reason: string | null) => {
    setExamFeeGate((prev) =>
      prev.ready === ready && prev.reason === reason ? prev : { ready, reason },
    );
  }, []);
  /** Lịch hẹn hiệu lực trong form — đổi ca xong thay thế tại chỗ để check-in lại ngay. */
  const [effectiveAppointment, setEffectiveAppointment] =
    useState<ScheduledCheckInAppointment | null>(appointment);
  const [conflictMessage, setConflictMessage] = useState<string | null>(null);
  const [reassignNotice, setReassignNotice] = useState<string | null>(null);
  const [reassignOpen, setReassignOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);

  useEffect(() => {
    setEffectiveAppointment(appointment);
    setFormData(buildInitialFormState(appointment));
    setErrors({});
    setConflictMessage(null);
    setReassignNotice(null);
    setReassignOpen(false);
    setCancelOpen(false);
    setExamFeeGate({ ready: false, reason: 'Đang kiểm tra phí khám...' });
  }, [appointment]);

  const { now } = useServerToday();
  if (!isOpen || !effectiveAppointment) return null;
  const activeAppointment = effectiveAppointment;
  const arrivalTiming = resolveArrivalTiming(
    {
      lateAfter: activeAppointment.lateAfter,
      slotEndsAt: activeAppointment.slotEndsAt,
      checkInOpensAt: activeAppointment.checkInOpensAt,
      scheduledAt: activeAppointment.scheduledAt,
      appointmentDate: activeAppointment.appointmentDate,
      timeRange: activeAppointment.timeRange,
    },
    now.getTime(),
  );
  // Cửa sổ đóng: BE báo checkInWindowClosed, hoặc timing client suy ra đã qua slotEndsAt.
  const windowClosed =
    activeAppointment.checkInWindowClosed === true || arrivalTiming?.state === 'expired';
  const needsSlotAction =
    conflictMessage !== null || activeAppointment.rescheduleRequired === true || windowClosed;
  const lateArrival = resolveLateArrival({
    lateAfter: activeAppointment.lateAfter,
    slotEndsAt: activeAppointment.slotEndsAt,
    scheduledAt: activeAppointment.scheduledAt,
    appointmentDate: activeAppointment.appointmentDate,
    timeRange: activeAppointment.timeRange,
  });
  const requiresLateConfirmation = lateArrival?.isLate === true;
  const checkInOpensLabel = formatCheckInOpenLabel(activeAppointment.checkInOpensAt);
  const checkInLocked = isCheckInWindowLocked(activeAppointment.checkInOpensAt);
  const checkInClosesLabel = formatCheckInCloseLabel(
    activeAppointment.checkInClosesAt ?? activeAppointment.slotEndsAt,
  );
  const closesClock = checkInClosesLabel?.replace('Check-in đóng lúc ', '') ?? null;

  const handleFieldChange = (partial: Partial<CheckInFormData>) => {
    setFormData((prev) => ({ ...prev, ...partial }));
    // Clear error for changed keys
    setErrors((prev) => {
      const next = { ...prev };
      for (const key of Object.keys(partial)) {
        delete next[key];
      }
      return next;
    });
  };

  const handleSubmit = async () => {
    const parseResult = checkInSchema.safeParse(formData);
    const fieldErrors: Record<string, string> = {};

    if (!parseResult.success) {
      for (const issue of parseResult.error.issues) {
        const path = issue.path[0] as string;
        if (path && !fieldErrors[path]) {
          fieldErrors[path] = issue.message;
        }
      }
    }

    if (requiresLateConfirmation && formData.lateArrivalConfirmed !== true) {
      fieldErrors.lateArrivalConfirmed = 'Bắt buộc xác nhận bệnh nhân đến muộn trước khi check-in';
    }

    if (!parseResult.success || Object.keys(fieldErrors).length > 0) {
      setErrors(fieldErrors);
      return;
    }

    setErrors({});
    setIsSubmitting(true);
    setConflictMessage(null);

    try {
      const result = await onSubmit(formData);
      setExamFeeGate({ ready: false, reason: 'Đang kiểm tra phí khám...' });
      setSuccessResult(result);
      onSuccess?.(result);
    } catch (error) {
      const message = resolveCheckInErrorMessage(error, activeAppointment);
      setErrors({ form: message });
      setConflictMessage(isReassignableCheckInConflict(error) ? message : null);
      // Toast sống ngoài vòng đời modal: realtime refetch (SignalR) thay/xoá dòng có thể
      // unmount modal trước khi lễ tân đọc lỗi — toast giữ thông báo không bị nuốt.
      toast.error(message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleReassigned = (result: ReassignSlotResult) => {
    const updated = applyReassignResultToCheckIn(activeAppointment, result);
    setEffectiveAppointment(updated);
    setConflictMessage(null);
    setErrors({});
    setReassignNotice(
      `Đã đổi sang ${result.slot.doctorName} lúc ${result.timeRange ?? result.slot.timeRange}. Vui lòng kiểm tra lại thông tin và xác nhận check-in.`,
    );
    onReassigned?.(updated);
  };

  const handleCancelled = () => {
    onCancelled?.(activeAppointment);
    handleClose();
  };

  const handleClose = () => {
    setFormData(buildInitialFormState(activeAppointment));
    setErrors({});
    setSuccessResult(null);
    setConflictMessage(null);
    setReassignNotice(null);
    setReassignOpen(false);
    setCancelOpen(false);
    setExamFeeGate({ ready: false, reason: 'Đang kiểm tra phí khám...' });
    setEffectiveAppointment(appointment);
    onClose();
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="checkin-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6"
    >
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs transition-opacity"
        onClick={handleClose}
        aria-hidden="true"
      />

      {/* Modal Dialog */}
      <div className="relative w-full max-w-2xl bg-white rounded-3xl shadow-2xl border border-border overflow-hidden z-10 flex flex-col max-h-[90vh] animate-in fade-in zoom-in-95 duration-200">
        {/* Header */}
        <div className="bg-gradient-to-r from-emerald-50 via-white to-emerald-50/50 p-6 border-b border-border flex items-start justify-between">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-emerald-100 text-emerald-700 border border-emerald-200 flex items-center justify-center shadow-xs">
              <UserCheck className="w-6 h-6" aria-hidden="true" />
            </div>
            <div>
              <div className="text-xs font-bold text-emerald-700 tracking-wide uppercase">
                Tiếp Nhận Ngoại Trú • Quầy Lễ Tân
              </div>
              <h2 id="checkin-modal-title" className="text-lg font-bold text-ink mt-0.5">
                Xác Nhận Check-in Lịch Hẹn Khám
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Đóng hộp thoại check-in"
            className="p-2 rounded-xl text-sub hover:text-ink hover:bg-slate-100 transition-colors"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Content Body */}
        <div className="p-6 overflow-y-auto space-y-6">
          {successResult ? (
            /* Success Screen (#73) */
            <div className="space-y-4">
              <CheckInResultContent
                result={successResult}
                onClose={handleClose}
                onViewJourney={onViewJourney ? () => onViewJourney(successResult) : undefined}
                beforeActions={
                  <CheckInExamFeeStep
                    visitIdOrCode={successResult.visitCode ?? successResult.visitId}
                    patientName={successResult.patientName}
                    patientCode={successResult.patientCode}
                    isExaminationFeePaid={successResult.isExaminationFeePaid}
                    examinationFee={successResult.examinationFee}
                    onGateChange={handleExamFeeGate}
                    onPaid={() => {
                      void fetchCheckInResult(
                        String(activeAppointment.appointmentId ?? activeAppointment.id),
                      )
                        .then(setSuccessResult)
                        .catch(() => undefined);
                    }}
                  />
                }
              />
              {onGoToRouting ? (
                <div className="flex flex-col items-end gap-1">
                  <Button
                    size="sm"
                    disabled={!examFeeGate.ready}
                    title={
                      !examFeeGate.ready
                        ? (examFeeGate.reason ?? 'Chưa thanh toán phí khám')
                        : undefined
                    }
                    onClick={() => {
                      if (!examFeeGate.ready) return;
                      onGoToRouting(successResult);
                    }}
                  >
                    Điều phối bác sĩ
                  </Button>
                  {!examFeeGate.ready ? (
                    <p
                      data-testid="checkin-routing-disabled-reason"
                      role="status"
                      className="text-[11px] font-semibold text-amber-700"
                    >
                      {examFeeGate.reason ?? 'Chưa thanh toán phí khám'}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : (
            /* Form screen */
            <>
              {errors.form ? (
                <div role="alert">
                  <Alert tone="error">{errors.form}</Alert>
                </div>
              ) : null}
              {windowClosed && !conflictMessage ? (
                <Alert tone="warning">
                  {closesClock
                    ? `Đã hết thời gian check-in (đóng lúc ${closesClock}) — vui lòng đổi ca/bác sĩ khác hoặc hủy lịch hẹn.`
                    : 'Đã hết thời gian check-in — vui lòng đổi ca/bác sĩ khác hoặc hủy lịch hẹn.'}
                </Alert>
              ) : null}
              {needsSlotAction ? (
                <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3">
                  <p className="mr-auto text-xs font-semibold text-amber-800">
                    {conflictMessage
                      ? 'Lịch hẹn cần đổi bác sĩ/ca hoặc huỷ trước khi tiếp tục.'
                      : windowClosed
                        ? 'Cửa sổ check-in đã đóng. Vui lòng đổi bác sĩ/ca khác còn giờ hoặc huỷ lịch hẹn.'
                        : 'Bác sĩ/ca hiện tại không khả dụng. Vui lòng đổi bác sĩ/ca khác hoặc huỷ lịch hẹn.'}
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => setReassignOpen(true)}
                  >
                    <CalendarClock className="w-3.5 h-3.5" aria-hidden="true" />
                    Đổi bác sĩ / ca khác
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="danger"
                    onClick={() => setCancelOpen(true)}
                  >
                    <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                    Huỷ lịch hẹn
                  </Button>
                </div>
              ) : null}
              {reassignNotice ? <Alert tone="success">{reassignNotice}</Alert> : null}
              {checkInOpensLabel ? (
                <p className="text-xs font-semibold text-sub">{checkInOpensLabel}</p>
              ) : null}
              {checkInClosesLabel && !windowClosed ? (
                <p className="text-xs font-semibold text-sub">{checkInClosesLabel}</p>
              ) : null}
              {requiresLateConfirmation && lateArrival ? (
                <LateArrivalWarning
                  info={lateArrival}
                  checked={formData.lateArrivalConfirmed === true}
                  onChange={(checked) => handleFieldChange({ lateArrivalConfirmed: checked })}
                  error={errors.lateArrivalConfirmed}
                />
              ) : null}
              {/* Summary of scheduled appointment */}
              <CheckInAppointmentSummary appointment={activeAppointment} />

              {/* Reason for visit, priority and identity verification */}
              <CheckInFormSection
                formData={formData}
                onChange={handleFieldChange}
                errors={errors}
              />
            </>
          )}
        </div>

        {/* Footer (only when not in success view) */}
        {!successResult && (
          <div className="p-5 border-t border-border bg-slate-50 flex items-center justify-between gap-3">
            <div className="text-xs text-sub hidden sm:flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-amber-500" aria-hidden="true" />
              <span>Kiểm tra kỹ CCCD trước khi kích hoạt STT</span>
            </div>
            <div className="flex items-center gap-3 w-full sm:w-auto justify-end">
              <Button variant="secondary" size="sm" onClick={handleClose}>
                Hủy bỏ
              </Button>
              <div className="flex flex-col items-end gap-1">
                <Button
                  variant="primary"
                  size="sm"
                  loading={isSubmitting}
                  disabled={checkInLocked || windowClosed || !formData.isIdentityVerified}
                  title={
                    !formData.isIdentityVerified
                      ? 'Cần đối chiếu giấy tờ tùy thân trước khi check-in'
                      : undefined
                  }
                  onClick={handleSubmit}
                  className="gap-2"
                >
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                  Xác nhận Check-in & Cấp STT
                </Button>
                {!formData.isIdentityVerified && !windowClosed && !checkInLocked ? (
                  <p
                    data-testid="checkin-identity-required-hint"
                    role="status"
                    className="text-[11px] font-semibold text-amber-700"
                  >
                    Cần đối chiếu giấy tờ tùy thân (CCCD/VNeID) trước khi cấp STT.
                  </p>
                ) : null}
                {windowClosed ? (
                  <p
                    data-testid="checkin-window-closed-reason"
                    role="status"
                    className="text-[11px] font-semibold text-amber-700"
                  >
                    {closesClock
                      ? `Đã hết giờ check-in (đóng lúc ${closesClock}) — đổi ca khác hoặc hủy lịch hẹn.`
                      : 'Đã hết giờ check-in — đổi ca khác hoặc hủy lịch hẹn.'}
                  </p>
                ) : null}
              </div>
            </div>
          </div>
        )}
      </div>

      {reassignOpen ? (
        <ReassignSlotModal
          open
          onClose={() => setReassignOpen(false)}
          appointment={buildCheckInActionContext(activeAppointment)}
          onReassigned={handleReassigned}
        />
      ) : null}

      {cancelOpen ? (
        <CancelConfirmModal
          open
          onClose={() => setCancelOpen(false)}
          appointment={buildCheckInActionContext(activeAppointment)}
          onCancelled={handleCancelled}
        />
      ) : null}
    </div>,
    document.body,
  );
}
