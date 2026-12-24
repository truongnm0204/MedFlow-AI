import { CalendarClock, Printer } from 'lucide-react';
import { useEffect, useState } from 'react';

import { getErrorMessage } from '@/shared/lib/get-error-message';
import { buildPrintAreaStyle, printArea } from '@/shared/lib/print-area';
import { Alert } from '@/shared/ui/alert';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Modal } from '@/shared/ui/modal';

import {
  useCreateReturnSchedule,
  usePrintReturnSchedule,
  useReturnScheduleTicket,
} from '../hooks/use-return-schedules';
import { createReturnScheduleSchema } from '../schemas/return-schedule.schema';
import type {
  CreateVisitReturnScheduleRequest,
  VisitReturnScheduleDto,
} from '../types/return-schedule.types';
import {
  RETURN_SCHEDULE_PRINT_AREA_ID,
  ReturnSchedulePrintSlip,
} from './return-schedule-print-slip';

export interface CreateReturnSchedulePrefill {
  visitId?: string;
  diagnosticOrderId?: string;
}

interface CreateReturnScheduleModalProps {
  open: boolean;
  onClose: () => void;
  /** Gợi ý sẵn mã lượt khám / phiếu chỉ định khi mở từ màn nhập kết quả CLS. */
  prefill?: CreateReturnSchedulePrefill | null;
  onCreated?: (schedule: VisitReturnScheduleDto) => void;
}

interface FormState {
  visitId: string;
  diagnosticOrderId: string;
  expectedResultAt: string;
  scheduledReturnAt: string;
  instructions: string;
  note: string;
}

const EMPTY_FORM: FormState = {
  visitId: '',
  diagnosticOrderId: '',
  expectedResultAt: '',
  scheduledReturnAt: '',
  instructions: '',
  note: '',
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

function collectFieldErrors(error: { issues: Array<{ path: PropertyKey[]; message: string }> }): {
  fieldErrors: Record<string, string>;
  formError: string | null;
} {
  const fieldErrors: Record<string, string> = {};
  let formError: string | null = null;
  for (const issue of error.issues) {
    const key = typeof issue.path[0] === 'string' ? issue.path[0] : '';
    if (key && !fieldErrors[key]) {
      fieldErrors[key] = issue.message;
    } else if (!key) {
      formError ??= issue.message;
    }
  }
  return { fieldErrors, formError };
}

export function CreateReturnScheduleModal({
  open,
  onClose,
  prefill,
  onCreated,
}: CreateReturnScheduleModalProps) {
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [createdSchedule, setCreatedSchedule] = useState<VisitReturnScheduleDto | null>(null);
  const [printError, setPrintError] = useState<string | null>(null);

  const createMutation = useCreateReturnSchedule();
  const printMutation = usePrintReturnSchedule();
  const ticketQuery = useReturnScheduleTicket(
    createdSchedule?.scheduleCode ?? null,
    open && Boolean(createdSchedule),
  );

  useEffect(() => {
    if (!open) return;
    setForm({
      ...EMPTY_FORM,
      visitId: prefill?.visitId?.trim() ?? '',
      diagnosticOrderId: prefill?.diagnosticOrderId?.trim() ?? '',
    });
    setFieldErrors({});
    setFormError(null);
    setCreatedSchedule(null);
    setPrintError(null);
    createMutation.reset();
    printMutation.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, prefill?.visitId, prefill?.diagnosticOrderId]);

  const patchForm = (patch: Partial<FormState>) => {
    setForm((prev) => ({ ...prev, ...patch }));
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    setFormError(null);
    setFieldErrors({});

    const parsed = createReturnScheduleSchema.safeParse(form);
    if (!parsed.success) {
      const collected = collectFieldErrors(parsed.error);
      setFieldErrors(collected.fieldErrors);
      setFormError(collected.formError);
      return;
    }

    const payload: CreateVisitReturnScheduleRequest = {
      visitId: parsed.data.visitId,
      expectedResultAt: new Date(parsed.data.expectedResultAt).toISOString(),
      scheduledReturnAt: new Date(parsed.data.scheduledReturnAt).toISOString(),
    };
    if (parsed.data.diagnosticOrderId?.trim()) {
      payload.diagnosticOrderId = parsed.data.diagnosticOrderId.trim();
    }
    if (parsed.data.instructions?.trim()) {
      payload.instructions = parsed.data.instructions.trim();
    }
    if (parsed.data.note?.trim()) {
      payload.note = parsed.data.note.trim();
    }

    createMutation.mutate(payload, {
      onSuccess: (schedule) => {
        setCreatedSchedule(schedule);
        onCreated?.(schedule);
      },
      onError: (error) => {
        setFormError(
          getErrorMessage(error, 'Không thể lập phiếu hẹn trả kết quả. Vui lòng thử lại.'),
        );
      },
    });
  };

  const handlePrintOffer = async () => {
    if (!createdSchedule) return;
    setPrintError(null);
    try {
      await printMutation.mutateAsync({ idOrCode: createdSchedule.scheduleCode, copies: 1 });
      printArea(RETURN_SCHEDULE_PRINT_AREA_ID, {
        documentTitle: `Phieu-hen-tra-ket-qua-${createdSchedule.scheduleCode}`,
      });
    } catch (error) {
      setPrintError(
        getErrorMessage(
          error,
          'Không thể ghi nhật ký in phiếu hẹn. Trình duyệt sẽ không mở hộp thoại in.',
        ),
      );
    }
  };

  const handleClose = () => {
    setCreatedSchedule(null);
    onClose();
  };

  const inputClass =
    'mt-1 w-full rounded-lg border border-border bg-white px-3 py-2 text-sm text-ink focus:border-primary focus:outline-none';
  const labelClass = 'block text-[11px] font-bold uppercase tracking-wider text-sub';

  return (
    <Modal open={open} onClose={handleClose} maxWidth="max-w-2xl">
      <div className="max-h-[90vh] overflow-y-auto p-6" aria-label="Lập phiếu hẹn trả kết quả">
        {createdSchedule && (
          <style>{buildPrintAreaStyle(RETURN_SCHEDULE_PRINT_AREA_ID, { paper: 'A5' })}</style>
        )}
        <div className="flex items-start gap-3 border-b border-border pb-4 pr-8 print:hidden">
          <div
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary text-white"
            aria-hidden="true"
          >
            <CalendarClock className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-navy">Lập phiếu hẹn trả kết quả cận lâm sàng</h2>
            <p className="mt-0.5 text-xs text-sub">
              Áp dụng khi kết quả CLS không thể trả trong ngày — bệnh nhân quay lại nhận kết quả
              theo lịch hẹn (Baseline IX.4). Phiếu hẹn không tạo lịch khám mới và không đóng lượt
              khám.
            </p>
          </div>
        </div>

        {createdSchedule ? (
          <div className="mt-5 space-y-4" data-testid="create-return-schedule-success">
            <Alert tone="success" className="print:hidden">
              <span className="font-semibold">
                Đã lập phiếu hẹn{' '}
                <span className="font-mono font-bold">{createdSchedule.scheduleCode}</span> cho bệnh
                nhân {createdSchedule.patientName ?? '—'} ({createdSchedule.patientCode ?? '—'}).
              </span>
            </Alert>

            <dl className="grid grid-cols-1 gap-3 rounded-xl border border-border bg-canvas p-4 text-xs sm:grid-cols-2 print:hidden">
              <div>
                <dt className="text-[10px] font-bold uppercase tracking-wider text-sub">
                  Mã phiếu hẹn
                </dt>
                <dd className="mt-0.5 font-mono text-sm font-bold text-navy">
                  {createdSchedule.scheduleCode}
                </dd>
              </div>
              <div>
                <dt className="text-[10px] font-bold uppercase tracking-wider text-sub">
                  Trạng thái
                </dt>
                <dd className="mt-1">
                  <Badge tone="sky">{createdSchedule.statusLabel}</Badge>
                </dd>
              </div>
              <div>
                <dt className="text-[10px] font-bold uppercase tracking-wider text-sub">
                  Mã lượt khám
                </dt>
                <dd className="mt-0.5 font-mono font-semibold text-ink">
                  {createdSchedule.visitCode ?? '—'}
                </dd>
              </div>
              <div>
                <dt className="text-[10px] font-bold uppercase tracking-wider text-sub">
                  Phiếu chỉ định CLS
                </dt>
                <dd className="mt-0.5 font-mono font-semibold text-ink">
                  {createdSchedule.diagnosticOrderCode ?? '—'}
                </dd>
              </div>
              <div>
                <dt className="text-[10px] font-bold uppercase tracking-wider text-sub">
                  Thời gian dự kiến đủ kết quả
                </dt>
                <dd className="mt-0.5 font-semibold text-ink">
                  {formatDateTimeLabel(createdSchedule.expectedResultAt)}
                </dd>
              </div>
              <div>
                <dt className="text-[10px] font-bold uppercase tracking-wider text-sub">
                  Thời gian hẹn quay lại
                </dt>
                <dd className="mt-0.5 font-semibold text-ink">
                  {formatDateTimeLabel(createdSchedule.scheduledReturnAt)}
                </dd>
              </div>
            </dl>

            {printError && (
              <div role="alert">
                <Alert tone="error">{printError}</Alert>
              </div>
            )}

            {/* Xem trước phiếu in theo Baseline IX.4 (nội dung thực tế của lệnh in) */}
            <section aria-label="Xem trước phiếu in" className="space-y-2">
              <p className="text-[11px] font-bold uppercase tracking-wider text-sub print:hidden">
                Xem trước phiếu hẹn
              </p>
              {ticketQuery.isLoading ? (
                <div className="rounded-xl border border-border bg-canvas p-6 text-center text-xs font-medium text-sub">
                  Đang tải mẫu phiếu hẹn...
                </div>
              ) : ticketQuery.data ? (
                <ReturnSchedulePrintSlip ticket={ticketQuery.data} />
              ) : (
                <div className="rounded-xl border border-border bg-canvas p-6 text-center text-xs font-medium text-sub">
                  Không tải được mẫu phiếu in. Vui lòng dùng nút &quot;In phiếu hẹn&quot; để thử
                  lại.
                </div>
              )}
            </section>

            <div className="flex flex-wrap items-center justify-end gap-3 border-t border-border pt-4 print:hidden">
              <Button type="button" variant="secondary" onClick={handleClose}>
                Đóng
              </Button>
              <Button
                type="button"
                variant="primary"
                loading={printMutation.isPending}
                onClick={() => void handlePrintOffer()}
              >
                <Printer className="h-4 w-4" aria-hidden="true" />
                <span>In phiếu hẹn</span>
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-5 space-y-4" noValidate>
            {formError && (
              <div role="alert">
                <Alert tone="error">{formError}</Alert>
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="rs-visit-id" className={labelClass}>
                  Mã lượt khám (bắt buộc)
                </label>
                <input
                  id="rs-visit-id"
                  type="text"
                  inputMode="numeric"
                  value={form.visitId}
                  onChange={(e) => patchForm({ visitId: e.target.value })}
                  placeholder="VD: 1024"
                  className={inputClass}
                  aria-invalid={Boolean(fieldErrors.visitId)}
                />
                {fieldErrors.visitId && (
                  <p className="mt-1 text-xs text-danger">{fieldErrors.visitId}</p>
                )}
              </div>
              <div>
                <label htmlFor="rs-order-id" className={labelClass}>
                  Mã phiếu chỉ định CLS (tùy chọn)
                </label>
                <input
                  id="rs-order-id"
                  type="text"
                  inputMode="numeric"
                  value={form.diagnosticOrderId}
                  onChange={(e) => patchForm({ diagnosticOrderId: e.target.value })}
                  placeholder="VD: 2048"
                  className={inputClass}
                  aria-invalid={Boolean(fieldErrors.diagnosticOrderId)}
                />
                {fieldErrors.diagnosticOrderId && (
                  <p className="mt-1 text-xs text-danger">{fieldErrors.diagnosticOrderId}</p>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="rs-expected-at" className={labelClass}>
                  Thời gian dự kiến đủ kết quả
                </label>
                <input
                  id="rs-expected-at"
                  type="datetime-local"
                  value={form.expectedResultAt}
                  onChange={(e) => patchForm({ expectedResultAt: e.target.value })}
                  className={inputClass}
                  aria-invalid={Boolean(fieldErrors.expectedResultAt)}
                />
                {fieldErrors.expectedResultAt && (
                  <p className="mt-1 text-xs text-danger">{fieldErrors.expectedResultAt}</p>
                )}
              </div>
              <div>
                <label htmlFor="rs-return-at" className={labelClass}>
                  Thời gian hẹn quay lại
                </label>
                <input
                  id="rs-return-at"
                  type="datetime-local"
                  value={form.scheduledReturnAt}
                  onChange={(e) => patchForm({ scheduledReturnAt: e.target.value })}
                  className={inputClass}
                  aria-invalid={Boolean(fieldErrors.scheduledReturnAt)}
                />
                {fieldErrors.scheduledReturnAt && (
                  <p className="mt-1 text-xs text-danger">{fieldErrors.scheduledReturnAt}</p>
                )}
              </div>
            </div>

            <div>
              <label htmlFor="rs-instructions" className={labelClass}>
                Hướng dẫn cho bệnh nhân (tùy chọn)
              </label>
              <textarea
                id="rs-instructions"
                rows={2}
                maxLength={1000}
                value={form.instructions}
                onChange={(e) => patchForm({ instructions: e.target.value })}
                placeholder="VD: Mang theo phiếu hẹn và giấy tờ tùy thân khi quay lại..."
                className={`${inputClass} resize-y`}
                aria-invalid={Boolean(fieldErrors.instructions)}
              />
              {fieldErrors.instructions && (
                <p className="mt-1 text-xs text-danger">{fieldErrors.instructions}</p>
              )}
            </div>

            <div>
              <label htmlFor="rs-note" className={labelClass}>
                Ghi chú nội bộ (tùy chọn)
              </label>
              <textarea
                id="rs-note"
                rows={2}
                maxLength={500}
                value={form.note}
                onChange={(e) => patchForm({ note: e.target.value })}
                placeholder="VD: Kết quả xét nghiệm cần nuôi cấy 48h..."
                className={`${inputClass} resize-y`}
                aria-invalid={Boolean(fieldErrors.note)}
              />
              {fieldErrors.note && <p className="mt-1 text-xs text-danger">{fieldErrors.note}</p>}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-3 border-t border-border pt-4">
              <Button type="button" variant="secondary" onClick={handleClose}>
                Hủy bỏ
              </Button>
              <Button type="submit" variant="primary" loading={createMutation.isPending}>
                <CalendarClock className="h-4 w-4" aria-hidden="true" />
                <span>Lập phiếu hẹn</span>
              </Button>
            </div>
          </form>
        )}
      </div>
    </Modal>
  );
}
