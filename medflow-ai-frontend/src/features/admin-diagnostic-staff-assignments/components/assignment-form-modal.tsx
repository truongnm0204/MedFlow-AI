import { useId, useState, type FormEvent } from 'react';

import { Modal } from '@/shared/ui/modal';

import {
  createDiagnosticStaffAssignmentSchema,
  updateDiagnosticStaffAssignmentSchema,
} from '../schemas/diagnostic-staff-assignment.schema';
import type {
  AssignmentOption,
  CreateDiagnosticStaffAssignmentPayload,
  DiagnosticStaffAssignment,
  UpdateDiagnosticStaffAssignmentPayload,
} from '../types/diagnostic-staff-assignment.types';

interface AssignmentFormModalProps {
  mode: 'create' | 'edit';
  assignment?: DiagnosticStaffAssignment | null;
  staffOptions: AssignmentOption[];
  servicePointOptions: AssignmentOption[];
  isSubmitting: boolean;
  serverError?: string | null;
  onClose: () => void;
  onCreate: (payload: CreateDiagnosticStaffAssignmentPayload) => void;
  onUpdate: (payload: UpdateDiagnosticStaffAssignmentPayload) => void;
}

interface FormState {
  staffId: string;
  servicePointId: string;
  effectiveFrom: string;
  effectiveTo: string;
  reason: string;
}

const inputClass =
  'w-full rounded-lg border border-border bg-white px-3 py-2 text-sm text-ink outline-none focus:border-primary';
const labelClass = 'text-xs font-semibold uppercase tracking-wide text-slate-700';
const errorClass = 'text-xs text-danger';

function toDateTimeInputValue(value: string | null | undefined): string {
  if (!value) return '';
  return value.length >= 16 ? value.slice(0, 16) : value;
}

export function AssignmentFormModal({
  mode,
  assignment,
  staffOptions,
  servicePointOptions,
  isSubmitting,
  serverError,
  onClose,
  onCreate,
  onUpdate,
}: AssignmentFormModalProps) {
  const titleId = useId();
  const [state, setState] = useState<FormState>(() => ({
    staffId: assignment ? String(assignment.staffId) : '',
    servicePointId: assignment ? String(assignment.servicePointId) : '',
    effectiveFrom: toDateTimeInputValue(assignment?.effectiveFrom),
    effectiveTo: toDateTimeInputValue(assignment?.effectiveTo),
    reason: assignment?.reason ?? '',
  }));
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const updateField = (field: keyof FormState, value: string) => {
    setState((prev) => ({ ...prev, [field]: value }));
    setFieldErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    setFieldErrors({});

    if (mode === 'create') {
      const parsed = createDiagnosticStaffAssignmentSchema.safeParse(state);
      if (!parsed.success) {
        const nextErrors: Record<string, string> = {};
        for (const issue of parsed.error.issues) {
          const key = String(issue.path[0] ?? 'form');
          if (!nextErrors[key]) nextErrors[key] = issue.message;
        }
        setFieldErrors(nextErrors);
        return;
      }
      onCreate({
        staffId: parsed.data.staffId,
        servicePointId: parsed.data.servicePointId,
        effectiveFrom: parsed.data.effectiveFrom,
        effectiveTo: parsed.data.effectiveTo,
        reason: parsed.data.reason.trim() || null,
      });
      return;
    }

    const parsed = updateDiagnosticStaffAssignmentSchema.safeParse({
      effectiveFrom: assignment?.effectiveFrom ?? '',
      effectiveTo: state.effectiveTo,
      reason: state.reason,
    });
    if (!parsed.success) {
      const nextErrors: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? 'form');
        if (!nextErrors[key]) nextErrors[key] = issue.message;
      }
      setFieldErrors(nextErrors);
      return;
    }
    onUpdate({
      effectiveTo: parsed.data.effectiveTo || null,
      reason: parsed.data.reason.trim() || null,
    });
  };

  const title = mode === 'create' ? 'Gán nhân viên CLS vào phòng/dịch vụ' : 'Cập nhật phân công';

  return (
    <Modal open onClose={onClose} maxWidth="max-w-2xl">
      <form onSubmit={handleSubmit} noValidate>
        <div className="border-b border-border px-6 py-4">
          <h2 id={titleId} className="text-base font-bold text-navy">
            {title}
          </h2>
          <p className="mt-1 text-xs text-sub">
            Hợp đồng API đang ở trạng thái tạm thời (PROVISIONAL) — dữ liệu lấy trực tiếp từ server.
          </p>
        </div>

        <div className="space-y-4 px-6 py-5">
          {serverError ? (
            <div
              role="alert"
              className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700"
            >
              {serverError}
            </div>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1">
              <label htmlFor="assignment-staff" className={labelClass}>
                Nhân viên CLS
              </label>
              <select
                id="assignment-staff"
                value={state.staffId}
                onChange={(event) => updateField('staffId', event.target.value)}
                disabled={mode === 'edit'}
                className={inputClass}
              >
                <option value="">Chọn nhân viên</option>
                {staffOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
              {fieldErrors.staffId ? <p className={errorClass}>{fieldErrors.staffId}</p> : null}
            </div>

            <div className="space-y-1">
              <label htmlFor="assignment-service-point" className={labelClass}>
                Điểm dịch vụ / phòng CLS
              </label>
              <select
                id="assignment-service-point"
                value={state.servicePointId}
                onChange={(event) => updateField('servicePointId', event.target.value)}
                disabled={mode === 'edit'}
                className={inputClass}
              >
                <option value="">Chọn điểm dịch vụ</option>
                {servicePointOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
              {fieldErrors.servicePointId ? (
                <p className={errorClass}>{fieldErrors.servicePointId}</p>
              ) : null}
            </div>

            <div className="space-y-1">
              <label htmlFor="assignment-effective-from" className={labelClass}>
                Hiệu lực từ
              </label>
              <input
                id="assignment-effective-from"
                type="datetime-local"
                value={state.effectiveFrom}
                onChange={(event) => updateField('effectiveFrom', event.target.value)}
                disabled={mode === 'edit'}
                className={inputClass}
              />
              {fieldErrors.effectiveFrom ? (
                <p className={errorClass}>{fieldErrors.effectiveFrom}</p>
              ) : null}
            </div>

            <div className="space-y-1">
              <label htmlFor="assignment-effective-to" className={labelClass}>
                Hiệu lực đến
              </label>
              <input
                id="assignment-effective-to"
                type="datetime-local"
                value={state.effectiveTo}
                onChange={(event) => updateField('effectiveTo', event.target.value)}
                className={inputClass}
              />
              {fieldErrors.effectiveTo ? (
                <p className={errorClass}>{fieldErrors.effectiveTo}</p>
              ) : null}
            </div>
          </div>

          <div className="space-y-1">
            <label htmlFor="assignment-reason" className={labelClass}>
              Lý do (tùy chọn)
            </label>
            <textarea
              id="assignment-reason"
              rows={3}
              value={state.reason}
              onChange={(event) => updateField('reason', event.target.value)}
              className={inputClass}
              placeholder="Ví dụ: phân công ca sáng, thay ca..."
            />
            {fieldErrors.reason ? <p className={errorClass}>{fieldErrors.reason}</p> : null}
          </div>
        </div>

        <div className="flex justify-end gap-3 border-t border-border bg-canvas px-6 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-border bg-white px-4 py-2 text-sm font-semibold text-ink transition-colors hover:bg-slate-50"
          >
            Hủy bỏ
          </button>
          <button
            type="submit"
            disabled={isSubmitting}
            className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-primary-dark disabled:cursor-not-allowed disabled:opacity-60"
          >
            {mode === 'create' ? 'Lưu phân công' : 'Lưu thay đổi'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
