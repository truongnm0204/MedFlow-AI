import { useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Info,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  XCircle,
} from 'lucide-react';

import { Button } from '@/shared/ui/button';
import { Modal } from '@/shared/ui/modal';

import {
  bulkCancelAffectedBookingsApi,
  bulkRescheduleAffectedBookingsApi,
} from '../api/examination-slot.api';
import { bulkAffectedBookingsSchema } from '../schemas/examination-slot.schema';
import { useExaminationSlotStore } from '../store/examination-slot.store';
import type {
  BulkAffectedBookingsAction,
  BulkAffectedBookingsResult,
  ExaminationSlot,
} from '../types/examination-slot.types';

interface SlotAffectedBookingsModalProps {
  slots: ExaminationSlot[];
  open: boolean;
  onClose: () => void;
  onSuccess?: (result: BulkAffectedBookingsResult) => void;
}

function appointmentStatusLabel(status: string): string {
  switch (status.toUpperCase()) {
    case 'CANCELLED':
      return 'Đã hủy';
    case 'BOOKED':
    case 'CONFIRMED':
    case 'PENDING':
      return 'Đã đặt';
    case 'RESCHEDULED':
      return 'Đã đổi lịch';
    default:
      return status || 'Không rõ';
  }
}

export function SlotAffectedBookingsModal({
  slots,
  open,
  onClose,
  onSuccess,
}: SlotAffectedBookingsModalProps) {
  const allSlots = useExaminationSlotStore((state) => state.slots);

  const [action, setAction] = useState<BulkAffectedBookingsAction>('CANCEL');
  const [reasonText, setReasonText] = useState('');
  const [notifyPatients, setNotifyPatients] = useState(true);
  const [targetSlotId, setTargetSlotId] = useState('');
  const [appointmentCodes, setAppointmentCodes] = useState<string[]>(['']);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [result, setResult] = useState<BulkAffectedBookingsResult | null>(null);

  if (!open || slots.length === 0) return null;

  const totalBookings = slots.reduce((acc, slot) => acc + slot.capacityBooked, 0);
  const affectedSlotIds = new Set(slots.map((slot) => slot.id));
  const targetSlots = allSlots.filter(
    (slot) =>
      slot.status === 'OPEN' &&
      !affectedSlotIds.has(slot.id) &&
      slot.capacityBooked < slot.capacityMax,
  );

  const reasonValid = reasonText.trim().length >= 10;
  const filledCodes = appointmentCodes.map((code) => code.trim()).filter(Boolean);
  const rescheduleValid =
    action !== 'RESCHEDULE' ||
    (targetSlotId.length > 0 &&
      appointmentCodes.length > 0 &&
      filledCodes.length === appointmentCodes.length);

  const isSubmitDisabled = isSubmitting || totalBookings === 0 || !reasonValid || !rescheduleValid;

  const updateAppointmentCode = (index: number, value: string) => {
    setAppointmentCodes((prev) => prev.map((code, i) => (i === index ? value : code)));
  };

  const addAppointmentRow = () => {
    setAppointmentCodes((prev) => [...prev, '']);
  };

  const removeAppointmentRow = (index: number) => {
    setAppointmentCodes((prev) => (prev.length === 1 ? [''] : prev.filter((_, i) => i !== index)));
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setValidationError(null);
    setErrorMessage(null);

    const parseResult = bulkAffectedBookingsSchema.safeParse({
      action,
      reasonText,
      notifyPatients,
      targetSlotId,
      appointmentCodes,
    });

    if (!parseResult.success) {
      setValidationError(
        parseResult.error.issues[0]?.message ?? 'Vui lòng kiểm tra lại thông tin.',
      );
      return;
    }

    setIsSubmitting(true);
    try {
      const normalizedReason = parseResult.data.reasonText;
      const response =
        action === 'CANCEL'
          ? await bulkCancelAffectedBookingsApi({
              slotIds: slots.map((slot) => slot.id),
              reasonText: normalizedReason,
              notifyPatients,
            })
          : await bulkRescheduleAffectedBookingsApi({
              items: appointmentCodes.map((code) => ({
                appointmentCode: code.trim(),
                targetSlotId,
              })),
              reasonText: normalizedReason,
              notifyPatients,
            });

      setResult(response);
      onSuccess?.(response);
      if (!response.success) {
        setErrorMessage(response.message);
      }
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Không thể xử lý các lượt đặt bị ảnh hưởng. Vui lòng thử lại.',
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  if (result) {
    return (
      <Modal open={open} onClose={onClose} maxWidth="max-w-xl">
        <div className="p-6 sm:p-7">
          <div className="flex items-start gap-3.5 border-b border-border pb-4 pr-8">
            <div
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${
                result.success ? 'bg-emerald-50 text-emerald-600' : 'bg-rose-50 text-rose-600'
              }`}
            >
              {result.success ? (
                <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
              ) : (
                <XCircle className="h-5 w-5" aria-hidden="true" />
              )}
            </div>
            <div>
              <h2 className="text-lg font-bold text-ink">
                {result.success
                  ? 'Đã xử lý lịch hẹn bị ảnh hưởng'
                  : 'Không thể xử lý lịch hẹn bị ảnh hưởng'}
              </h2>
              <p className="mt-0.5 text-xs text-sub">{result.message}</p>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3">
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
              <p className="text-[11px] font-medium text-sub">Số lượt yêu cầu</p>
              <p className="mt-0.5 font-mono text-lg font-bold text-ink">{result.requestedCount}</p>
            </div>
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3">
              <p className="text-[11px] font-medium text-emerald-800">Số lượt xử lý thành công</p>
              <p className="mt-0.5 font-mono text-lg font-bold text-emerald-700">
                {result.succeededCount}
              </p>
            </div>
          </div>

          {result.items.length > 0 ? (
            <div className="mt-4">
              <h3 className="text-xs font-bold text-ink">
                Chi tiết từng lượt đặt ({result.items.length})
              </h3>
              <ul className="mt-2 max-h-56 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200 bg-white text-xs">
                {result.items.map((item, index) => (
                  <li
                    key={`${item.appointmentId}-${index}`}
                    className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                  >
                    <div className="min-w-0">
                      <p className="font-mono font-semibold text-slate-800">
                        {item.appointmentCode || `#${item.appointmentId}`}
                      </p>
                      {item.newAppointmentCode ? (
                        <p className="mt-0.5 text-[11px] text-emerald-700">
                          Lịch hẹn mới: <span className="font-mono">{item.newAppointmentCode}</span>
                        </p>
                      ) : null}
                    </div>
                    <span className="shrink-0 rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                      {item.newAppointmentCode ? 'Đã chuyển' : appointmentStatusLabel(item.status)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <div className="mt-6 flex justify-end border-t border-border pt-4">
            <Button type="button" variant="primary" size="sm" onClick={onClose}>
              Đóng
            </Button>
          </div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal open={open} onClose={onClose} maxWidth="max-w-xl">
      <form onSubmit={handleSubmit} noValidate className="p-6 sm:p-7">
        <div className="flex items-start gap-3.5 border-b border-border pb-4 pr-8">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-amber-50 text-amber-600">
            <ShieldAlert className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-ink">Xử lý lượt đặt bị ảnh hưởng</h2>
            <p className="mt-0.5 text-xs text-sub">
              Khung giờ đã đóng còn <b>{totalBookings}</b> lượt đặt trong <b>{slots.length}</b>{' '}
              khung giờ. Chọn cách xử lý cho toàn bộ lượt đặt này.
            </p>
          </div>
        </div>

        <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 text-xs text-amber-900">
          <div className="flex items-start gap-2">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
            <div>
              <p className="font-semibold">
                Thao tác được xử lý tất cả hoặc không thay đổi lượt nào.
              </p>
              <p className="mt-0.5">
                Hệ thống sẽ hủy hoặc đổi lịch toàn bộ {totalBookings} lượt đặt thuộc các khung giờ
                đã chọn.
              </p>
            </div>
          </div>
        </div>

        <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 text-xs">
          <p className="font-semibold text-ink">Khung giờ bị ảnh hưởng</p>
          <div className="mt-2 max-h-24 space-y-1 overflow-y-auto">
            {slots.map((slot) => (
              <div key={slot.id} className="flex items-center justify-between gap-2">
                <span className="font-mono font-semibold text-slate-800">{slot.code}</span>
                <span className="truncate text-sub">
                  {slot.doctorName} · {slot.dateDisplay} {slot.startTime}
                </span>
                <span className="shrink-0 font-mono text-slate-600">
                  {slot.capacityBooked} lượt
                </span>
              </div>
            ))}
          </div>
        </div>

        {(errorMessage || validationError) && (
          <div className="mt-4 flex items-start gap-2.5 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
            <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
            <div className="flex-1">
              <p className="font-semibold">Không thể hoàn tất xử lý lịch hẹn:</p>
              <p className="mt-0.5">{errorMessage || validationError}</p>
            </div>
          </div>
        )}

        <fieldset className="mt-4 space-y-2">
          <legend className="text-xs font-semibold text-ink">Cách xử lý</legend>
          <label className="flex items-start gap-2 text-xs font-medium text-ink cursor-pointer">
            <input
              type="radio"
              name="bulkAffectedAction"
              value="CANCEL"
              checked={action === 'CANCEL'}
              onChange={() => setAction('CANCEL')}
              className="mt-0.5 text-rose-600 focus:ring-rose-500"
            />
            <span>
              <b>Hủy toàn bộ lịch hẹn</b> — bệnh nhân được thông báo hủy và có thể đặt lịch mới
            </span>
          </label>
          <label className="flex items-start gap-2 text-xs font-medium text-ink cursor-pointer">
            <input
              type="radio"
              name="bulkAffectedAction"
              value="RESCHEDULE"
              checked={action === 'RESCHEDULE'}
              onChange={() => setAction('RESCHEDULE')}
              className="mt-0.5 text-emerald-600 focus:ring-emerald-500"
            />
            <span>
              <b>Đổi sang khung giờ khác</b> — chuyển toàn bộ lượt đặt sang một khung giờ đích
            </span>
          </label>
        </fieldset>

        {action === 'RESCHEDULE' ? (
          <div className="mt-4 space-y-3 rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5">
            <div>
              <label
                htmlFor="bulk-reschedule-target-slot"
                className="mb-1 block text-xs font-semibold text-ink"
              >
                Khung giờ đích <span className="text-rose-500">*</span>
              </label>
              <select
                id="bulk-reschedule-target-slot"
                value={targetSlotId}
                onChange={(event) => setTargetSlotId(event.target.value)}
                className="w-full rounded-lg border border-border bg-white px-3 py-2 text-xs text-ink focus:border-primary focus:outline-hidden focus:ring-1 focus:ring-primary"
              >
                <option value="">-- Chọn khung giờ còn chỗ --</option>
                {targetSlots.map((slot) => (
                  <option key={slot.id} value={slot.id}>
                    {slot.code} · {slot.doctorName} · {slot.dateDisplay} {slot.startTime}-
                    {slot.endTime} · còn {slot.capacityMax - slot.capacityBooked} chỗ
                  </option>
                ))}
              </select>
              {targetSlots.length === 0 ? (
                <p className="mt-1 text-[11px] font-medium text-rose-600">
                  Không có khung giờ nào còn chỗ để đổi lịch. Vui lòng mở thêm khung giờ trước.
                </p>
              ) : null}
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-ink">
                  Mã lịch hẹn cần đổi <span className="text-rose-500">*</span>
                </span>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={addAppointmentRow}
                  className="gap-1"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Thêm lịch hẹn
                </Button>
              </div>
              {appointmentCodes.map((code, index) => (
                <div key={index} className="flex items-center gap-2">
                  <input
                    type="text"
                    aria-label={`Mã lịch hẹn ${index + 1}`}
                    value={code}
                    onChange={(event) => updateAppointmentCode(index, event.target.value)}
                    placeholder="Ví dụ: APT-202611-0007"
                    className="min-w-0 flex-1 rounded-lg border border-border bg-white px-3 py-2 font-mono text-xs text-ink placeholder:text-slate-400 focus:border-primary focus:outline-hidden focus:ring-1 focus:ring-primary"
                  />
                  <button
                    type="button"
                    onClick={() => removeAppointmentRow(index)}
                    aria-label={`Xóa dòng lịch hẹn ${index + 1}`}
                    className="rounded-lg p-2 text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              ))}
              <p className="text-[11px] text-sub">
                Nhập mã lịch hẹn (hoặc ID số) của từng lượt đặt bị ảnh hưởng. Hệ thống không thể tự
                tải danh sách lịch hẹn theo khung giờ, vui lòng đối chiếu từ màn hình lịch hẹn trước
                khi gửi.
              </p>
            </div>
          </div>
        ) : null}

        <div className="mt-4 space-y-3.5">
          <div>
            <label
              htmlFor="bulk-affected-reason"
              className="mb-1 block text-xs font-semibold text-ink"
            >
              Lý do xử lý <span className="text-rose-500">*</span>
            </label>
            <textarea
              id="bulk-affected-reason"
              rows={2}
              value={reasonText}
              onChange={(event) => setReasonText(event.target.value)}
              placeholder="Ví dụ: Bác sĩ nghỉ đột xuất, điều phối lại toàn bộ lịch hẹn trong ca..."
              className="w-full rounded-lg border border-border bg-white px-3 py-2 text-xs text-ink placeholder:text-slate-400 focus:border-primary focus:outline-hidden focus:ring-1 focus:ring-primary"
            />
            <p className="mt-1 text-[11px] text-sub">
              Tối thiểu 10 ký tự. Lý do được ghi nhận vào lịch sử thao tác.
            </p>
          </div>

          <label className="flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50/60 p-3 text-xs text-ink cursor-pointer">
            <input
              type="checkbox"
              checked={notifyPatients}
              onChange={(event) => setNotifyPatients(event.target.checked)}
              className="mt-0.5 rounded border-slate-300 text-primary focus:ring-primary"
            />
            <span>
              <span className="font-semibold">Thông báo bệnh nhân</span>
              <span className="mt-0.5 block text-[11px] text-sub">
                Gửi thông báo về việc {action === 'CANCEL' ? 'hủy' : 'đổi'} lịch tới {totalBookings}{' '}
                bệnh nhân bị ảnh hưởng.
              </span>
            </span>
          </label>
        </div>

        <div className="mt-6 flex items-center justify-end gap-2.5 border-t border-border pt-4">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={onClose}
            disabled={isSubmitting}
          >
            Hủy bỏ
          </Button>
          <Button
            type="submit"
            variant={action === 'CANCEL' ? 'danger' : 'primary'}
            size="sm"
            loading={isSubmitting}
            disabled={isSubmitDisabled}
          >
            {action === 'CANCEL' ? (
              <Ban className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <RefreshCw className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
            )}
            {action === 'CANCEL'
              ? `Xác nhận hủy ${totalBookings} lượt đặt`
              : `Xác nhận đổi lịch ${totalBookings} lượt đặt`}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
