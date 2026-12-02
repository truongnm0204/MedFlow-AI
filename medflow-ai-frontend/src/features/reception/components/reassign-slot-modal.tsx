import { useState } from 'react';
import { CalendarClock, RefreshCw, Stethoscope } from 'lucide-react';

import { resolveDoctorCapacityError } from '@/shared/lib/doctor-capacity-error';
import { Alert } from '@/shared/ui/alert';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Modal } from '@/shared/ui/modal';
import { Spinner } from '@/shared/ui/spinner';

import { resolveReassignRequestError } from '../api/reassign-slot.api';
import { useAlternativeSlots, useReassignSlotMutation } from '../hooks/use-reassign-slot';
import type {
  AlternativeSlot,
  AppointmentActionContext,
  AppointmentReasonValue,
  ReassignSlotResult,
} from '../types/reassign-slot.types';
import { REASSIGN_REASON_PRESETS } from '../types/reassign-slot.types';
import { resolveAppointmentReason, resolveReassignPriceChange } from '../utils/appointment-change';
import { getPriceSourceLabel } from '@/features/appointment/utils/price-presentation';
import { AppointmentReasonField } from './appointment-reason-field';

const EMPTY_REASON: AppointmentReasonValue = { preset: '', customText: '' };

/** "09:00 - 09:30" / "09:00" → phút trong ngày. */
function minutesFromTimeLabel(label: string | null | undefined): number | null {
  const match = /^(\d{1,2}):(\d{2})/.exec((label ?? '').trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

/** BE sắp sẵn; FE sắp lại theo độ lệch giờ với lịch hẹn cũ khi parse được giờ hẹn. */
function sortSlotsByProximity(
  slots: AlternativeSlot[],
  currentTimeRange: string | null | undefined,
): AlternativeSlot[] {
  const currentMinutes = minutesFromTimeLabel(currentTimeRange);
  if (currentMinutes === null) return slots;

  const distance = (slot: AlternativeSlot) => {
    const slotMinutes = minutesFromTimeLabel(slot.timeRange || slot.startTimeLabel);
    return slotMinutes === null ? Number.MAX_SAFE_INTEGER : Math.abs(slotMinutes - currentMinutes);
  };

  return [...slots].sort(
    (a, b) => distance(a) - distance(b) || a.startTimeLabel.localeCompare(b.startTimeLabel),
  );
}

function formatRoomLabel(slot: AlternativeSlot): string {
  const name = slot.roomName?.trim();
  const code = slot.roomCode?.trim();
  if (name && code && name !== code) return `${name} (${code})`;
  return name ?? code ?? 'Chưa xếp phòng';
}

const SHIFT_LABELS: Readonly<Record<NonNullable<AlternativeSlot['shift']>, string>> = {
  MORNING: 'Ca sáng',
  AFTERNOON: 'Ca chiều',
};

function formatVnd(value: number): string {
  return `${value.toLocaleString('vi-VN')} đ`;
}

interface ReassignSlotModalProps {
  open: boolean;
  onClose: () => void;
  /** Lịch hẹn đang thao tác; `null` thì modal không tải slot. */
  appointment: AppointmentActionContext | null;
  onReassigned?: (result: ReassignSlotResult) => void;
}

/**
 * Đổi bác sĩ/ca cho lịch hẹn trước check-in — chỉ trong cùng ngày hẹn.
 * Contract backend chưa chốt; xem `api/reassign-slot.api.ts`.
 */
export function ReassignSlotModal({
  open,
  onClose,
  appointment,
  onReassigned,
}: ReassignSlotModalProps) {
  const idOrCode = appointment?.idOrCode ?? '';
  const slotsQuery = useAlternativeSlots(idOrCode, open);
  const mutation = useReassignSlotMutation();

  const [selectedSlotId, setSelectedSlotId] = useState<number | string | null>(null);
  const [reason, setReason] = useState<AppointmentReasonValue>(EMPTY_REASON);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [priceConfirmed, setPriceConfirmed] = useState(false);
  const slots = sortSlotsByProximity(slotsQuery.data ?? [], appointment?.timeRange);
  const selectedSlot = slots.find((slot) => slot.slotId === selectedSlotId) ?? null;
  const priceChange = resolveReassignPriceChange(appointment?.currentPrice, selectedSlot?.price);
  const resolvedReason = resolveAppointmentReason(reason);
  const canSubmit =
    Boolean(appointment) &&
    Boolean(selectedSlot) &&
    resolvedReason !== null &&
    (!priceChange || priceConfirmed) &&
    !mutation.isPending;

  const handleConfirm = () => {
    if (!appointment || !selectedSlot || !resolvedReason) return;
    if (priceChange && !priceConfirmed) return;
    setSubmitError(null);
    mutation.mutate(
      {
        appointmentIdOrCode: appointment.idOrCode,
        targetSlotId: selectedSlot.slotId,
        reason: resolvedReason,
        slot: selectedSlot,
      },
      {
        onSuccess: (result) => {
          onReassigned?.(result);
          onClose();
        },
        onError: (error) =>
          setSubmitError(resolveDoctorCapacityError(error) ?? resolveReassignRequestError(error)),
      },
    );
  };

  const renderSlot = (slot: AlternativeSlot) => {
    const soldOut = slot.remainingSlots !== null && slot.remainingSlots <= 0;
    return (
      <label
        key={String(slot.slotId)}
        className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors ${
          selectedSlotId === slot.slotId
            ? 'border-primary bg-primary/5'
            : 'border-border bg-white hover:bg-canvas'
        } ${soldOut ? 'cursor-not-allowed opacity-60' : ''}`}
      >
        <input
          type="radio"
          name="alternative-slot"
          value={String(slot.slotId)}
          checked={selectedSlotId === slot.slotId}
          disabled={soldOut}
          onChange={() => {
            setSelectedSlotId(slot.slotId);
            setPriceConfirmed(false);
          }}
          className="mt-1 h-4 w-4 shrink-0 accent-primary"
        />
        <span className="min-w-0 flex-1 space-y-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-ink">{slot.doctorName}</span>
            {slot.shift ? <Badge tone="slate">{SHIFT_LABELS[slot.shift]}</Badge> : null}
          </span>
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-sub">
            <span className="inline-flex items-center gap-1 font-mono font-semibold text-ink">
              <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
              {slot.timeRange || '—'}
            </span>
            <span>{formatRoomLabel(slot)}</span>
            {slot.price != null ? (
              <span className="font-semibold text-ink">
                {formatVnd(slot.price)}
                {getPriceSourceLabel(slot.priceSource)
                  ? ` • ${getPriceSourceLabel(slot.priceSource)}`
                  : ''}
              </span>
            ) : null}
            <span
              className={soldOut ? 'font-semibold text-danger' : 'font-semibold text-emerald-700'}
            >
              {soldOut
                ? 'Hết chỗ'
                : slot.remainingSlots === null
                  ? 'Không giới hạn'
                  : `Còn ${slot.remainingSlots} chỗ`}
            </span>
          </span>
        </span>
      </label>
    );
  };

  return (
    <Modal open={open} onClose={onClose} maxWidth="max-w-2xl">
      <div className="space-y-5 p-6">
        <header className="space-y-1 border-b border-border pb-4 pr-8">
          <div className="flex items-center gap-2">
            <Stethoscope className="h-5 w-5 text-primary" aria-hidden="true" />
            <h2 id="reassign-slot-title" className="text-lg font-bold text-navy">
              Đổi bác sĩ / ca khác
            </h2>
          </div>
          <p className="text-xs text-sub">
            Chỉ đổi trong cùng ngày hẹn, cùng dịch vụ. Bệnh nhân sẽ nhận lịch hẹn mới.
          </p>
        </header>

        {appointment ? (
          <section
            aria-label="Lịch hẹn hiện tại"
            className="rounded-xl border border-border bg-canvas p-4 text-sm"
          >
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="font-mono text-xs font-semibold text-navy">
                {appointment.appointmentCode ?? appointment.idOrCode}
              </span>
              {appointment.patientName ? (
                <span className="font-semibold text-ink">{appointment.patientName}</span>
              ) : null}
              {appointment.patientCode ? (
                <span className="font-mono text-xs text-sub">{appointment.patientCode}</span>
              ) : null}
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-sub">
              {appointment.doctorName ? (
                <span>Bác sĩ hiện tại: {appointment.doctorName}</span>
              ) : null}
              {appointment.timeRange ? <span>Giờ hẹn: {appointment.timeRange}</span> : null}
              {appointment.appointmentDate ? (
                <span>Ngày: {appointment.appointmentDate}</span>
              ) : null}
            </div>
          </section>
        ) : null}

        <section aria-label="Khung giờ gợi ý" className="space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-wide text-sub">
            Khung giờ gợi ý cùng ngày
          </h3>

          {slotsQuery.isPending ? (
            <div className="flex items-center justify-center gap-2 rounded-xl border border-border py-10 text-xs text-sub">
              <Spinner className="h-4 w-4" />
              Đang tải khung giờ khả dụng…
            </div>
          ) : null}

          {slotsQuery.isError ? (
            <div className="space-y-2">
              <Alert tone="error">{resolveReassignRequestError(slotsQuery.error)}</Alert>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                loading={slotsQuery.isFetching}
                onClick={() => void slotsQuery.refetch()}
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Thử lại
              </Button>
            </div>
          ) : null}

          {!slotsQuery.isPending && !slotsQuery.isError && slots.length === 0 ? (
            <Alert tone="info">
              Không còn khung giờ phù hợp trong ngày hẹn. Vui lòng chọn huỷ lịch hẹn hoặc đặt lịch
              ngày khác cho bệnh nhân.
            </Alert>
          ) : null}

          {slots.length > 0 ? (
            <div className="space-y-2" role="radiogroup" aria-label="Chọn khung giờ thay thế">
              {slots.map(renderSlot)}
            </div>
          ) : null}
        </section>

        <AppointmentReasonField
          idPrefix="reassign"
          label="Lý do đổi bác sĩ / ca"
          presets={REASSIGN_REASON_PRESETS}
          value={reason}
          onChange={setReason}
          disabled={mutation.isPending || !appointment}
        />

        {priceChange ? (
          <section
            aria-label="Chênh lệch giá khám"
            className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-bold">Giá khám thay đổi khi đổi bác sĩ</h3>
              <span className="font-mono font-semibold">
                {formatVnd(priceChange.oldPrice)} → {formatVnd(priceChange.newPrice)}
              </span>
            </div>
            <p className="font-semibold">
              Chênh lệch:{' '}
              <span className={priceChange.difference > 0 ? 'text-rose-700' : 'text-emerald-700'}>
                {priceChange.difference > 0 ? '+' : ''}
                {formatVnd(priceChange.difference)}
              </span>
            </p>
            <p className="leading-relaxed">
              Hệ thống chỉ hiển thị chênh lệch để đối chiếu; không tự thu thêm hoặc hoàn tiền. Bệnh
              viện điều phối không thu thêm/giảm trừ tự động — vui lòng xác nhận mức giá mới với
              bệnh nhân trước khi đổi lịch.
            </p>
            <label className="flex items-start gap-2 font-semibold">
              <input
                type="checkbox"
                checked={priceConfirmed}
                onChange={(event) => setPriceConfirmed(event.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
                aria-label="Xác nhận giá khám mới với bệnh nhân"
              />
              <span>Tôi đã xác nhận mức giá khám mới với bệnh nhân.</span>
            </label>
          </section>
        ) : null}

        {submitError ? (
          <div role="alert">
            <Alert tone="error">{submitError}</Alert>
          </div>
        ) : null}

        <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-4">
          <Button type="button" variant="secondary" size="sm" onClick={onClose}>
            Đóng
          </Button>
          <Button
            type="button"
            size="sm"
            loading={mutation.isPending}
            disabled={!canSubmit}
            onClick={handleConfirm}
          >
            Xác nhận đổi lịch hẹn
          </Button>
        </footer>
      </div>
    </Modal>
  );
}
