import { useState } from 'react';
import { TriangleAlert } from 'lucide-react';

import { Alert } from '@/shared/ui/alert';
import { Button } from '@/shared/ui/button';
import { Modal } from '@/shared/ui/modal';
import { toast } from '@/shared/ui/toast';

import { resolveCancelRequestError } from '../api/reassign-slot.api';
import { useCancelAppointmentMutation } from '../hooks/use-reassign-slot';
import type {
  AppointmentActionContext,
  AppointmentReasonValue,
  CancelAppointmentResult,
} from '../types/reassign-slot.types';
import {
  CANCEL_REASON_MAX_LENGTH,
  CANCEL_REASON_PRESETS,
  CUSTOM_REASON_PRESET,
} from '../types/reassign-slot.types';
import { resolveCancelReason } from '../utils/appointment-change';
import { AppointmentReasonField } from './appointment-reason-field';

const EMPTY_REASON: AppointmentReasonValue = { preset: '', customText: '' };

type Step = 'reason' | 'confirm' | 'success';

interface CancelConfirmModalProps {
  open: boolean;
  onClose: () => void;
  appointment: AppointmentActionContext | null;
  onCancelled?: (result: CancelAppointmentResult) => void;
}

/** Huỷ lịch hẹn tại quầy: bước 1 bắt buộc nhập lý do, bước 2 xác nhận cảnh báo. */
export function CancelConfirmModal({
  open,
  onClose,
  appointment,
  onCancelled,
}: CancelConfirmModalProps) {
  const mutation = useCancelAppointmentMutation();
  const [step, setStep] = useState<Step>('reason');
  const [reason, setReason] = useState<AppointmentReasonValue>(EMPTY_REASON);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const { reason: resolvedReason, error: reasonError } = resolveCancelReason(reason);

  const handleSubmit = () => {
    if (!appointment || !resolvedReason) return;
    setSubmitError(null);
    mutation.mutate(
      { appointmentIdOrCode: appointment.idOrCode, reason: resolvedReason },
      {
        onSuccess: (result) => {
          setStep('success');
          onCancelled?.(result);
        },
        onError: (error) => {
          const message = resolveCancelRequestError(error);
          setSubmitError(message);
          // Toast sống ngoài vòng đời modal — realtime refetch unmount không nuốt lỗi.
          toast.error(message);
        },
      },
    );
  };

  return (
    <Modal open={open} onClose={onClose} maxWidth="max-w-lg">
      <div className="space-y-5 p-6">
        <header className="space-y-1 border-b border-border pb-4 pr-8">
          <h2 className="text-lg font-bold text-navy">Huỷ lịch hẹn tại quầy</h2>
          <p className="text-xs text-sub">
            {step === 'success'
              ? 'Lịch hẹn đã được huỷ.'
              : `Bước ${step === 'reason' ? '1' : '2'}/2 — ${
                  step === 'reason' ? 'chọn lý do' : 'xác nhận huỷ'
                }`}
          </p>
        </header>

        {appointment ? (
          <section
            aria-label="Lịch hẹn sẽ huỷ"
            className="rounded-xl border border-border bg-canvas p-4 text-sm"
          >
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="font-mono text-xs font-semibold text-navy">
                {appointment.appointmentCode ?? appointment.idOrCode}
              </span>
              {appointment.patientName ? (
                <span className="font-semibold text-ink">{appointment.patientName}</span>
              ) : null}
            </div>
            <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-sub">
              {appointment.doctorName ? <span>Bác sĩ: {appointment.doctorName}</span> : null}
              {appointment.timeRange ? <span>Giờ hẹn: {appointment.timeRange}</span> : null}
              {appointment.appointmentDate ? (
                <span>Ngày: {appointment.appointmentDate}</span>
              ) : null}
            </div>
          </section>
        ) : null}

        {step === 'reason' ? (
          <AppointmentReasonField
            idPrefix="cancel"
            label="Lý do huỷ lịch hẹn"
            presets={CANCEL_REASON_PRESETS}
            value={reason}
            onChange={setReason}
            disabled={mutation.isPending}
            maxLength={CANCEL_REASON_MAX_LENGTH}
            error={reason.preset === CUSTOM_REASON_PRESET ? reasonError : null}
          />
        ) : null}

        {step === 'confirm' ? (
          <div className="space-y-3">
            <Alert tone="warning">
              <p className="inline-flex items-start gap-1.5 font-semibold">
                <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                Sau khi huỷ, lịch hẹn không thể khôi phục.
              </p>
              <p className="mt-1">
                Bệnh nhân sẽ không thể check-in bằng mã hẹn hiện tại. Nếu cần khám, lễ tân phải tạo
                lịch hẹn mới cho bệnh nhân.
              </p>
            </Alert>
            <p className="text-xs text-sub">
              Lý do: <span className="font-semibold text-ink">{resolvedReason}</span>
            </p>
          </div>
        ) : null}

        {step === 'success' ? (
          <Alert tone="success">Đã huỷ lịch hẹn. Thông báo cho bệnh nhân nếu cần.</Alert>
        ) : null}

        {submitError ? (
          <div role="alert">
            <Alert tone="error">{submitError}</Alert>
          </div>
        ) : null}

        <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-4">
          {step === 'success' ? (
            <Button type="button" size="sm" onClick={onClose}>
              Đóng
            </Button>
          ) : (
            <>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={step === 'reason' ? onClose : () => setStep('reason')}
              >
                {step === 'reason' ? 'Đóng' : 'Quay lại'}
              </Button>
              {step === 'reason' ? (
                <Button
                  type="button"
                  size="sm"
                  variant="danger"
                  disabled={resolvedReason === null}
                  onClick={() => setStep('confirm')}
                >
                  Tiếp tục
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="danger"
                  loading={mutation.isPending}
                  disabled={resolvedReason === null}
                  onClick={handleSubmit}
                >
                  Xác nhận huỷ lịch hẹn
                </Button>
              )}
            </>
          )}
        </footer>
      </div>
    </Modal>
  );
}
