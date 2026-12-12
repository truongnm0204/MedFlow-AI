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
  optionsError?: string | null;
  optionsLoading?: boolean;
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
  isActive: boolean;
}

const inputClass =
  'w-full rounded-lg border border-border bg-white px-3 py-2 text-sm text-ink outline-none focus:border-primary';
const labelClass = 'text-xs font-semibold uppercase tracking-wide text-slate-700';
const errorClass = 'text-xs text-danger';

type TextField = 'staffId' | 'servicePointId' | 'effectiveFrom' | 'effectiveTo' | 'reason';

export function AssignmentFormModal({
  mode,
  assignment,
  staffOptions,
  servicePointOptions,
  isSubmitting,
  serverError,
  optionsError,
  optionsLoading,
  onClose,
  onCreate,
  onUpdate,
}: AssignmentFormModalProps) {
  const titleId = useId();
  const [state, setState] = useState<FormState>(() => ({
    staffId: assignment ? String(assignment.staffId) : '',
    servicePointId: assignment ? String(assignment.servicePointId) : '',
    effectiveFrom: assignment?.effectiveFrom.slice(0, 10) ?? '',
    effectiveTo: assignment?.effectiveTo?.slice(0, 10) ?? '',
    reason: assignment?.reason ?? '',
    isActive: assignment?.isActive ?? true,
  }));
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const updateField = (field: TextField, value: string) => {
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
        effectiveTo: parsed.data.effectiveTo || null,
        reason: parsed.data.reason.trim() || null,
      });
      return;
    }

    const parsed = updateDiagnosticStaffAssignmentSchema.safeParse({
      staffId: state.staffId,
      servicePointId: state.servicePointId,
      effectiveFrom: state.effectiveFrom,
      effectiveTo: state.effectiveTo,
      reason: state.reason,
      isActive: state.isActive,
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
      staffId: parsed.data.staffId,
      servicePointId: parsed.data.servicePointId,
      effectiveFrom: parsed.data.effectiveFrom,
      effectiveTo: parsed.data.effectiveTo || null,
      reason: parsed.data.reason.trim() || null,
      isActive: parsed.data.isActive,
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
            Chọn nhân viên cận lâm sàng, điểm dịch vụ và thời gian hiệu lực áp dụng.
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
          {optionsError ? (
            <div
              role="alert"
              className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700"
            >
              {optionsError}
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
                disabled={optionsLoading || Boolean(optionsError)}
                onChange={(event) => updateField('staffId', event.target.value)}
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
                disabled={optionsLoading || Boolean(optionsError)}
                onChange={(event) => updateField('servicePointId', event.target.value)}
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
                type="date"
                value={state.effectiveFrom}
                onChange={(event) => updateField('effectiveFrom', event.target.value)}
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
                type="date"
                value={state.effectiveTo}
                onChange={(event) => updateField('effectiveTo', event.target.value)}
                className={inputClass}
              />
              {fieldErrors.effectiveTo ? (
                <p className={errorClass}>{fieldErrors.effectiveTo}</p>
              ) : null}
            </div>
          </div>

          {mode === 'edit' ? (
            <label className="flex items-center gap-2 text-sm font-medium text-ink">
              <input
                type="checkbox"
                checked={state.isActive}
                onChange={(event) =>
                  setState((prev) => ({ ...prev, isActive: event.target.checked }))
                }
                className="h-4 w-4 rounded border-border text-primary focus:ring-primary"
              />
              Đang hiệu lực
            </label>
          ) : null}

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
