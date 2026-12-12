import { zodResolver } from '@hookform/resolvers/zod';
import { Building2 } from 'lucide-react';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { Link, useNavigate, useParams } from 'react-router-dom';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { AdminPortalShell } from '@/shared/components/layout/admin-portal-shell';
import { UnsavedChangesModal, useUnsavedChanges } from '@/shared/hooks/use-unsaved-changes';

import type { HospitalFacilityOption } from '../api/department.api';
import {
  useAdminDepartments,
  useAdminHospitalOptions,
  useUpdateDepartmentMutation,
} from '../hooks/use-departments';
import {
  departmentUpdateSchema,
  type DepartmentUpdateFormValues,
} from '../schemas/department-update.schema';
import type { DepartmentStatus } from '../types/department-update.types';
import type { DepartmentItem } from '../types/department.types';

const LIST_PATH = '/admin/departments';

const STATUS_OPTIONS: { value: DepartmentStatus; label: string }[] = [
  { value: 'ACTIVE', label: 'Đang hoạt động' },
  { value: 'INACTIVE', label: 'Tạm ngừng' },
];

const BREADCRUMBS = [
  { label: 'Danh mục Khoa phòng', href: LIST_PATH },
  { label: 'Chỉnh sửa khoa phòng' },
];

function statusLabel(status: DepartmentStatus) {
  return status === 'ACTIVE' ? 'Đang hoạt động' : 'Tạm ngừng';
}

function DepartmentEditForm({
  department,
  hospitals,
  canSwitchHospital,
}: {
  department: DepartmentItem;
  hospitals: HospitalFacilityOption[];
  canSwitchHospital: boolean;
}) {
  const navigate = useNavigate();
  const updateMutation = useUpdateDepartmentMutation();
  const [submitError, setSubmitError] = useState<string | null>(null);

  const hospitalChoices: HospitalFacilityOption[] = (() => {
    const activeOrCurrent = hospitals.filter(
      (h) =>
        h.isActive !== false || (department.hospitalId != null && h.id === department.hospitalId),
    );
    if (
      department.hospitalId != null &&
      !activeOrCurrent.some((h) => h.id === department.hospitalId)
    ) {
      return [
        {
          id: department.hospitalId,
          code: `HOS-${department.hospitalId}`,
          name: department.facility || `Cơ sở #${department.hospitalId}`,
          isActive: true,
        },
        ...activeOrCurrent,
      ];
    }
    if (activeOrCurrent.length === 0 && department.facility) {
      return [
        {
          id: department.hospitalId ?? 1,
          code: 'HOS-1',
          name: department.facility,
          isActive: true,
        },
      ];
    }
    return activeOrCurrent;
  })();

  const defaultHospitalId =
    department.hospitalId != null
      ? String(department.hospitalId)
      : hospitalChoices[0]
        ? String(hospitalChoices[0].id)
        : '';

  const {
    register,
    handleSubmit,
    getValues,
    reset,
    control,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<DepartmentUpdateFormValues>({
    resolver: zodResolver(departmentUpdateSchema),
    defaultValues: {
      name: department.name,
      hospitalId: defaultHospitalId,
      status: department.status,
    },
  });
  const watched = useWatch({ control });
  const { isBlocked, confirmNavigation, cancelNavigation, allowNavigation, guardAction } =
    useUnsavedChanges(isDirty);

  const selectedFacilityName =
    hospitalChoices.find((h) => String(h.id) === watched.hospitalId)?.name ?? department.facility;

  const onSubmit = async (values: DepartmentUpdateFormValues) => {
    setSubmitError(null);
    const rawSnapshot = structuredClone(getValues());
    const parsedHospitalId = /^\d+$/.test(values.hospitalId) ? Number(values.hospitalId) : null;
    try {
      await updateMutation.mutateAsync({
        id: department.id,
        payload: {
          code: department.code,
          name: values.name.trim(),
          hospitalId: canSwitchHospital
            ? (parsedHospitalId ?? department.hospitalId ?? undefined)
            : (department.hospitalId ?? parsedHospitalId ?? undefined),
          isActive: values.status === 'ACTIVE',
        },
      });
      const editedDuringSubmit = JSON.stringify(getValues()) !== JSON.stringify(rawSnapshot);
      reset(rawSnapshot, { keepValues: true });
      if (!editedDuringSubmit) {
        allowNavigation();
        navigate(LIST_PATH);
      } else {
        guardAction(() => navigate(LIST_PATH));
      }
    } catch (error) {
      setSubmitError(
        error instanceof Error ? error.message : 'Không thể cập nhật thông tin khoa phòng.',
      );
    }
  };

  const inputClass =
    'w-full rounded-lg border border-border bg-white px-3 py-2 text-sm text-ink focus:border-primary focus:outline-none';
  const labelClass = 'mb-1 block text-sm font-semibold text-navy';

  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate>
      {submitError && (
        <p role="alert" className="mb-4 rounded-lg bg-rose-50 px-4 py-2 text-xs text-rose-700">
          {submitError}
        </p>
      )}
      <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
        <div className="space-y-6 rounded-xl border border-border bg-white p-6">
          <section className="space-y-4">
            <h2 className="text-xs font-bold uppercase tracking-wide text-sub">THÔNG TIN KHOA</h2>
            <div>
              <label htmlFor="dep-code" className={labelClass}>
                Mã khoa phòng *
              </label>
              <input
                id="dep-code"
                readOnly
                disabled
                value={department.code}
                className={`${inputClass} cursor-not-allowed bg-canvas font-mono text-sub`}
              />
            </div>
            <div>
              <label htmlFor="dep-name" className={labelClass}>
                Tên khoa phòng *
              </label>
              <input id="dep-name" className={inputClass} {...register('name')} />
              {errors.name && (
                <p role="alert" className="mt-1 text-xs text-red-600">
                  {errors.name.message}
                </p>
              )}
            </div>
            <div>
              <label htmlFor="dep-facility" className={labelClass}>
                Cơ sở *
              </label>
              <select
                id="dep-facility"
                disabled={!canSwitchHospital}
                className={`${inputClass} ${!canSwitchHospital ? 'cursor-not-allowed bg-canvas text-sub' : ''}`}
                {...register('hospitalId')}
              >
                {hospitalChoices.map((h) => (
                  <option key={h.id} value={String(h.id)}>
                    {h.name}
                  </option>
                ))}
              </select>
              {!canSwitchHospital && (
                <p className="mt-1 text-xs text-sub">
                  Chỉ Quản trị hệ thống (SYSTEM_ADMIN) mới có quyền chuyển khoa phòng sang cơ sở
                  khác.
                </p>
              )}
              {errors.hospitalId && (
                <p role="alert" className="mt-1 text-xs text-red-600">
                  {errors.hospitalId.message}
                </p>
              )}
            </div>
          </section>
          <section className="space-y-3">
            <h2 className="text-xs font-bold uppercase tracking-wide text-sub">TRẠNG THÁI KHOA</h2>
            <fieldset>
              <legend className={labelClass}>Trạng thái *</legend>
              <div className="flex flex-wrap gap-4">
                {STATUS_OPTIONS.map((opt) => (
                  <label key={opt.value} className="flex items-center gap-2 text-sm text-ink">
                    <input type="radio" value={opt.value} {...register('status')} />
                    {opt.label}
                  </label>
                ))}
              </div>
            </fieldset>
            <p className="text-xs text-sub">Không dùng vào lịch mới khi tạm ngừng</p>
          </section>
        </div>

        <aside
          aria-label="Xem trước khoa phòng"
          className="h-fit space-y-3 rounded-xl border border-border bg-white p-6"
        >
          <h2 className="flex items-center gap-2 text-sm font-bold text-navy">
            <Building2 className="h-4 w-4" aria-hidden="true" />
            Xem trước
          </h2>
          <dl className="space-y-2 text-sm">
            <div>
              <dt className="text-sub">Mã khoa</dt>
              <dd data-testid="preview-code" className="font-mono text-ink">
                {department.code}
              </dd>
            </div>
            <div>
              <dt className="text-sub">Tên khoa</dt>
              <dd data-testid="preview-name" className="text-ink">
                {watched.name}
              </dd>
            </div>
            <div>
              <dt className="text-sub">Cơ sở</dt>
              <dd data-testid="preview-facility" className="text-ink">
                {selectedFacilityName}
              </dd>
            </div>
            <div>
              <dt className="text-sub">Trạng thái</dt>
              <dd data-testid="preview-status" className="text-ink">
                {watched.status ? statusLabel(watched.status) : ''}
              </dd>
            </div>
          </dl>
        </aside>
      </div>

      <div className="sticky bottom-0 mt-6 flex justify-end gap-3 border-t border-border bg-white px-6 py-4">
        <button
          type="button"
          aria-label="Hủy bỏ"
          onClick={() => guardAction(() => navigate(LIST_PATH))}
          className="rounded-lg border border-border px-4 py-2 text-sm font-semibold text-navy"
        >
          Hủy bỏ
        </button>
        <button
          type="submit"
          aria-label="Lưu thay đổi"
          disabled={isSubmitting || updateMutation.isPending}
          className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white hover:bg-primary-dark disabled:opacity-50"
        >
          Lưu thay đổi
        </button>
      </div>

      <UnsavedChangesModal open={isBlocked} onStay={cancelNavigation} onLeave={confirmNavigation} />
    </form>
  );
}

export function DepartmentEditPage() {
  const { id } = useParams<{ id: string }>();
  const user = useAuthStore((s) => s.user);
  const canSwitchHospital = Boolean(user?.roles.includes('SYSTEM_ADMIN'));
  const departmentsQuery = useAdminDepartments();
  const hospitalsQuery = useAdminHospitalOptions();
  const departments = departmentsQuery.data ?? [];
  const hospitals = hospitalsQuery.data ?? [];
  const department = departments.find((d) => d.id === id || d.code === id);

  return (
    <AdminPortalShell activeTab="Khoa phòng" breadcrumbs={BREADCRUMBS}>
      <main className="mx-auto max-w-[1280px] px-6 pb-8 pt-6">
        <h1 className="text-2xl font-bold text-navy">Chỉnh sửa khoa phòng</h1>
        <p className="mb-6 text-sm text-sub">
          Cập nhật thông tin khoa, liên kết cơ sở và trạng thái hoạt động
        </p>
        {departmentsQuery.isPending ? (
          <p role="status" className="text-sm text-sub">
            Đang tải thông tin khoa phòng...
          </p>
        ) : department ? (
          <DepartmentEditForm
            key={department.id}
            department={department}
            hospitals={hospitals}
            canSwitchHospital={canSwitchHospital}
          />
        ) : (
          <div role="alert" className="rounded-xl border border-border bg-white p-6 text-sm">
            Không tìm thấy khoa phòng {id}.{' '}
            <Link to={LIST_PATH} className="text-primary underline">
              Quay lại danh mục
            </Link>
          </div>
        )}
      </main>
    </AdminPortalShell>
  );
}
