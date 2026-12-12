import { Plus, RefreshCw } from 'lucide-react';
import { useMemo, useState } from 'react';

import { AdminPortalShell } from '@/shared/components/layout/admin-portal-shell';
import { getErrorMessage } from '@/shared/lib/get-error-message';
import { Alert } from '@/shared/ui/alert';
import { Modal } from '@/shared/ui/modal';

import { AssignmentFormModal } from '../components/assignment-form-modal';
import { AssignmentTable } from '../components/assignment-table';
import {
  useCreateDiagnosticStaffAssignment,
  useDeleteDiagnosticStaffAssignment,
  useDiagnosticStaffAssignments,
  useUpdateDiagnosticStaffAssignment,
} from '../hooks/use-diagnostic-staff-assignments';
import {
  useDiagnosticAssignmentServicePointOptions,
  useDiagnosticAssignmentStaffOptions,
} from '../hooks/use-diagnostic-assignment-options';
import type {
  CreateDiagnosticStaffAssignmentPayload,
  DiagnosticStaffAssignment,
  DiagnosticStaffAssignmentFilters,
  UpdateDiagnosticStaffAssignmentPayload,
} from '../types/diagnostic-staff-assignment.types';

/**
 * Contract đã merge ở backend (BE 3d32f40).
 * Màn quản trị gán nhân viên CLS ↔ phòng/dịch vụ; danh sách không phân trang theo contract.
 */
export function DiagnosticStaffAssignmentPage() {
  const [servicePointFilter, setServicePointFilter] = useState('');
  const [staffFilter, setStaffFilter] = useState('');
  const [dateFilter, setDateFilter] = useState('');

  const [formMode, setFormMode] = useState<'create' | 'edit' | null>(null);
  const [editing, setEditing] = useState<DiagnosticStaffAssignment | null>(null);
  const [deleting, setDeleting] = useState<DiagnosticStaffAssignment | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const filters = useMemo<DiagnosticStaffAssignmentFilters>(
    () => ({
      servicePointId: servicePointFilter ? Number(servicePointFilter) : undefined,
      staffId: staffFilter ? Number(staffFilter) : undefined,
      date: dateFilter || undefined,
    }),
    [servicePointFilter, staffFilter, dateFilter],
  );

  const listQuery = useDiagnosticStaffAssignments(filters);
  const servicePointOptions = useDiagnosticAssignmentServicePointOptions();
  const staffOptions = useDiagnosticAssignmentStaffOptions();

  const createMutation = useCreateDiagnosticStaffAssignment();
  const updateMutation = useUpdateDiagnosticStaffAssignment();
  const deleteMutation = useDeleteDiagnosticStaffAssignment();

  const items = listQuery.data?.items ?? [];
  const total = listQuery.data?.total ?? 0;
  const isSubmitting = createMutation.isPending || updateMutation.isPending;

  const closeForm = () => {
    setFormMode(null);
    setEditing(null);
    setActionError(null);
  };

  const handleCreate = async (payload: CreateDiagnosticStaffAssignmentPayload) => {
    setActionError(null);
    try {
      await createMutation.mutateAsync(payload);
      closeForm();
    } catch (error) {
      setActionError(getErrorMessage(error, 'Không thể tạo phân công phòng CLS.'));
    }
  };

  const handleUpdate = async (payload: UpdateDiagnosticStaffAssignmentPayload) => {
    if (!editing) return;
    setActionError(null);
    try {
      await updateMutation.mutateAsync({ assignmentId: editing.assignmentId, payload });
      closeForm();
    } catch (error) {
      setActionError(getErrorMessage(error, 'Không thể cập nhật phân công phòng CLS.'));
    }
  };

  const handleToggleActive = async (assignment: DiagnosticStaffAssignment) => {
    setActionError(null);
    try {
      await updateMutation.mutateAsync({
        assignmentId: assignment.assignmentId,
        payload: { isActive: !assignment.isActive },
      });
    } catch (error) {
      setActionError(getErrorMessage(error, 'Không thể đổi trạng thái phân công phòng CLS.'));
    }
  };

  const handleDelete = async () => {
    if (!deleting) return;
    setActionError(null);
    try {
      await deleteMutation.mutateAsync(deleting.assignmentId);
      setDeleting(null);
    } catch (error) {
      setActionError(getErrorMessage(error, 'Không thể bỏ gán phòng CLS.'));
    }
  };

  return (
    <AdminPortalShell
      activeTab="Phân công phòng CLS"
      breadcrumbs={[{ label: 'Cấu hình Cơ sở' }, { label: 'Phân công phòng CLS' }]}
    >
      <main className="mx-auto max-w-[1720px] space-y-5 px-6 pb-16 pt-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-navy">Phân công phòng CLS</h1>
            <p className="mt-1 text-sm text-sub">
              Gán nhân viên cận lâm sàng vào điểm dịch vụ/phòng theo khoảng hiệu lực trong phạm vi
              cơ sở.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void listQuery.refetch()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-white px-3 py-2 text-xs font-semibold text-navy transition-colors hover:bg-canvas"
            >
              <RefreshCw
                aria-hidden="true"
                className={`h-3.5 w-3.5 ${listQuery.isFetching ? 'animate-spin' : ''}`}
              />
              Làm mới
            </button>
            <button
              type="button"
              onClick={() => {
                setActionError(null);
                setEditing(null);
                setFormMode('create');
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-primary-dark"
            >
              <Plus aria-hidden="true" className="h-4 w-4" />
              Gán nhân viên
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-3 rounded-2xl border border-border bg-white p-4">
          <div className="space-y-1.5">
            <label
              htmlFor="assignment-filter-service-point"
              className="block text-xs font-semibold text-sub"
            >
              Điểm dịch vụ
            </label>
            <select
              id="assignment-filter-service-point"
              aria-label="Lọc theo điểm dịch vụ"
              value={servicePointFilter}
              onChange={(event) => setServicePointFilter(event.target.value)}
              className="h-10 min-w-[220px] rounded-xl border border-border bg-canvas px-3 text-xs text-ink focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
            >
              <option value="">Tất cả điểm dịch vụ</option>
              {servicePointOptions.options.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="assignment-filter-staff"
              className="block text-xs font-semibold text-sub"
            >
              Nhân viên
            </label>
            <select
              id="assignment-filter-staff"
              aria-label="Lọc theo nhân viên"
              value={staffFilter}
              onChange={(event) => setStaffFilter(event.target.value)}
              className="h-10 min-w-[220px] rounded-xl border border-border bg-canvas px-3 text-xs text-ink focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
            >
              <option value="">Tất cả nhân viên</option>
              {staffOptions.options.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="assignment-filter-date"
              className="block text-xs font-semibold text-sub"
            >
              Ngày
            </label>
            <input
              id="assignment-filter-date"
              type="date"
              aria-label="Lọc theo ngày"
              value={dateFilter}
              onChange={(event) => setDateFilter(event.target.value)}
              className="h-10 rounded-xl border border-border bg-canvas px-3 text-xs text-ink focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
            />
          </div>

          <button
            type="button"
            onClick={() => {
              setServicePointFilter('');
              setStaffFilter('');
              setDateFilter('');
            }}
            className="h-10 rounded-xl border border-border bg-white px-3 text-xs font-semibold text-sub transition-colors hover:bg-canvas hover:text-ink"
          >
            Xóa bộ lọc
          </button>

          <div className="ml-auto text-xs font-semibold text-sub" aria-live="polite">
            Tổng cộng: <span className="text-navy">{total}</span> phân công
          </div>
        </div>

        {listQuery.isError ? (
          <Alert tone="error">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>
                {getErrorMessage(
                  listQuery.error,
                  'Không thể tải danh sách phân công phòng CLS. Vui lòng thử lại.',
                )}
              </span>
              <button
                type="button"
                onClick={() => void listQuery.refetch()}
                className="rounded-lg border border-rose-300 bg-white px-3 py-1 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-50"
              >
                Thử lại
              </button>
            </div>
          </Alert>
        ) : null}

        {actionError && !formMode ? <Alert tone="error">{actionError}</Alert> : null}

        {listQuery.isPending ? (
          <div
            role="status"
            className="rounded-2xl border border-border bg-white px-5 py-10 text-center text-xs text-sub"
          >
            Đang tải danh sách phân công phòng CLS...
          </div>
        ) : listQuery.isError ? null : (
          <AssignmentTable
            items={items}
            isUpdating={updateMutation.isPending}
            onEdit={(assignment) => {
              setActionError(null);
              setEditing(assignment);
              setFormMode('edit');
            }}
            onDelete={(assignment) => {
              setActionError(null);
              setDeleting(assignment);
            }}
            onToggleActive={(assignment) => void handleToggleActive(assignment)}
          />
        )}
      </main>

      {formMode ? (
        <AssignmentFormModal
          key={formMode === 'edit' ? (editing?.assignmentId ?? 'edit') : 'create'}
          mode={formMode}
          assignment={editing}
          staffOptions={staffOptions.options}
          servicePointOptions={servicePointOptions.options}
          optionsLoading={staffOptions.isPending || servicePointOptions.isPending}
          optionsError={
            staffOptions.isError || servicePointOptions.isError
              ? getErrorMessage(
                  staffOptions.error ?? servicePointOptions.error,
                  'Không thể tải danh sách nhân viên CLS và điểm dịch vụ.',
                )
              : null
          }
          isSubmitting={isSubmitting}
          serverError={actionError}
          onClose={closeForm}
          onCreate={(payload) => void handleCreate(payload)}
          onUpdate={(payload) => void handleUpdate(payload)}
        />
      ) : null}

      {deleting ? (
        <Modal open onClose={() => setDeleting(null)} maxWidth="max-w-md">
          <div className="space-y-4 p-6">
            <h2 className="text-base font-bold text-navy">Bỏ gán phân công?</h2>
            <p className="text-sm text-sub">
              Bỏ gán <span className="font-semibold text-ink">{deleting.staffName}</span> khỏi{' '}
              <span className="font-semibold text-ink">{deleting.servicePointName}</span>. Thao tác
              này không xóa lịch sử ca đã thực hiện.
            </p>
            <div className="flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setDeleting(null)}
                className="rounded-lg border border-border bg-white px-4 py-2 text-sm font-semibold text-ink transition-colors hover:bg-slate-50"
              >
                Hủy bỏ
              </button>
              <button
                type="button"
                onClick={() => void handleDelete()}
                disabled={deleteMutation.isPending}
                className="rounded-lg bg-danger px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-red-600 disabled:cursor-not-allowed disabled:opacity-60"
              >
                Xác nhận bỏ gán
              </button>
            </div>
          </div>
        </Modal>
      ) : null}
    </AdminPortalShell>
  );
}
