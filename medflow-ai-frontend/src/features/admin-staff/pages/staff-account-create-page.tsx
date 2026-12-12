import { zodResolver } from '@hookform/resolvers/zod';
import { Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { useNavigate } from 'react-router-dom';

import {
  useAdminDepartments,
  useAdminHospitalOptions,
} from '@/features/admin-departments/hooks/use-departments';
import { AdminPortalShell } from '@/shared/components/layout/admin-portal-shell';
import { UnsavedChangesModal, useUnsavedChanges } from '@/shared/hooks/use-unsaved-changes';
import { Button } from '@/shared/ui/button';

import { useCreateStaffAccountMutation } from '../hooks/use-staff-accounts';
import {
  STAFF_ROLE_OPTIONS,
  staffCreateSchema,
  type StaffCreateFormValues,
} from '../schemas/staff-create.schema';

const LIST_PATH = '/admin/staff';

const DEFAULT_VALUES: StaffCreateFormValues = {
  staffCode: '',
  fullName: '',
  authProvider: 'LOCAL',
  facility: '',
  email: '',
  password: '',
  status: 'ACTIVE',
  role: 'DOCTOR',
  department: '',
};

const FIELD =
  'w-full rounded-lg border border-border bg-white px-3 py-2 text-sm text-ink outline-none focus:border-primary';

function FieldError({ message }: { message?: string }) {
  return message ? (
    <p role="alert" className="mt-1 text-xs text-danger">
      {message}
    </p>
  ) : null;
}

function PreviewRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3 border-b border-border py-2 text-sm last:border-0">
      <dt className="text-sub">{label}</dt>
      <dd className="text-right font-semibold text-navy">{value || '—'}</dd>
    </div>
  );
}

export function StaffAccountCreatePage() {
  const navigate = useNavigate();
  const createStaffMutation = useCreateStaffAccountMutation();
  const {
    data: apiHospitals = [],
    isPending: isLoadingHospitals,
    isError: isHospitalsError,
    refetch: refetchHospitals,
  } = useAdminHospitalOptions();
  const {
    data: apiDepartments = [],
    isPending: isLoadingDepartments,
    isError: isDepartmentsError,
    refetch: refetchDepartments,
  } = useAdminDepartments();
  const [submitError, setSubmitError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    control,
    setValue,
    getValues,
    reset,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<StaffCreateFormValues>({
    resolver: zodResolver(staffCreateSchema),
    defaultValues: DEFAULT_VALUES,
  });

  const { isBlocked, confirmNavigation, cancelNavigation, allowNavigation, guardAction } =
    useUnsavedChanges(isDirty);

  const values = useWatch({ control });
  const roleLabel = STAFF_ROLE_OPTIONS.find((r) => r.value === values.role)?.label ?? '';
  const isLocal = values.authProvider === 'LOCAL';

  const facilityOptions = useMemo(
    () => Array.from(new Set(apiHospitals.map((h) => h.name).filter(Boolean))),
    [apiHospitals],
  );

  const departmentOptions = useMemo(() => {
    const selectedFacility = values.facility ?? '';
    const selectedHospital = apiHospitals.find((h) => h.name === selectedFacility);
    const activeDepartments = apiDepartments.filter((d) => d.status === 'ACTIVE');
    const matchingDepartments = selectedFacility
      ? activeDepartments.filter((d) =>
          selectedHospital != null && d.hospitalId != null
            ? d.hospitalId === selectedHospital.id
            : d.facility === selectedFacility,
        )
      : activeDepartments;
    return Array.from(new Set(matchingDepartments.map((d) => d.name).filter(Boolean)));
  }, [apiDepartments, apiHospitals, values.facility]);

  const facilityField = register('facility');

  const onSubmit = async (formValues: StaffCreateFormValues) => {
    setSubmitError(null);
    const rawSnapshot = structuredClone(getValues());
    try {
      await createStaffMutation.mutateAsync(formValues);
      const editedDuringSubmit = JSON.stringify(getValues()) !== JSON.stringify(rawSnapshot);
      reset(rawSnapshot, { keepValues: true });
      if (!editedDuringSubmit) {
        allowNavigation();
        navigate(LIST_PATH);
      } else {
        guardAction(() => navigate(LIST_PATH));
      }
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Không thể tạo tài khoản nhân sự.');
    }
  };

  return (
    <AdminPortalShell
      showTabs={false}
      activeTab="Tài khoản nhân sự"
      breadcrumbText="Tài khoản nhân sự"
      breadcrumbLink={LIST_PATH}
    >
      <form noValidate onSubmit={handleSubmit(onSubmit)} className="flex min-h-full flex-col">
        <div className="flex-1 p-6">
          <h1 className="text-2xl font-bold text-navy">Tạo tài khoản nhân sự</h1>
          <p className="mt-1 text-sm text-sub">
            Liên kết hồ sơ nhân sự với email đăng nhập, cơ sở, khoa công tác và vai trò
          </p>

          {submitError ? (
            <div
              role="alert"
              className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700"
            >
              {submitError}
            </div>
          ) : null}

          <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_360px]">
            <div className="space-y-6">
              <section className="rounded-xl border border-border bg-white p-5">
                <h2 className="mb-4 text-xs font-bold tracking-wider text-sub uppercase">
                  Hồ sơ nhân sự &amp; đăng nhập
                </h2>
                <div className="grid gap-4 md:grid-cols-2">
                  <div>
                    <label
                      htmlFor="staffCode"
                      className="mb-1 block text-sm font-semibold text-navy"
                    >
                      Mã nhân sự *
                    </label>
                    <input
                      id="staffCode"
                      placeholder="STF-0250"
                      className={`${FIELD} font-mono`}
                      {...register('staffCode')}
                    />
                    <FieldError message={errors.staffCode?.message} />
                  </div>
                  <div>
                    <label
                      htmlFor="fullName"
                      className="mb-1 block text-sm font-semibold text-navy"
                    >
                      Họ tên nhân sự *
                    </label>
                    <input
                      id="fullName"
                      placeholder="Lê Minh An"
                      className={FIELD}
                      {...register('fullName')}
                    />
                    <FieldError message={errors.fullName?.message} />
                  </div>
                  <fieldset className="md:col-span-2">
                    <legend className="mb-1 text-sm font-semibold text-navy">
                      Phương thức đăng nhập *
                    </legend>
                    <div className="flex gap-4 text-sm text-ink">
                      <label className="flex items-center gap-2">
                        <input type="radio" value="LOCAL" {...register('authProvider')} />
                        LOCAL (Email/Mật khẩu nội bộ)
                      </label>
                      <label className="flex items-center gap-2">
                        <input type="radio" value="GOOGLE" {...register('authProvider')} />
                        GOOGLE
                      </label>
                    </div>
                  </fieldset>
                  <div>
                    <label
                      htmlFor="facility"
                      className="mb-1 block text-sm font-semibold text-navy"
                    >
                      Cơ sở *
                    </label>
                    <select
                      id="facility"
                      className={FIELD}
                      {...facilityField}
                      onChange={(e) => {
                        void facilityField.onChange(e);
                        const nextFacility = e.target.value;
                        const currentDept = getValues('department');
                        if (currentDept) {
                          const nextHospital = apiHospitals.find((h) => h.name === nextFacility);
                          const stillValid = apiDepartments.some(
                            (d) =>
                              d.status === 'ACTIVE' &&
                              d.name === currentDept &&
                              (!nextFacility ||
                                (nextHospital != null && d.hospitalId != null
                                  ? d.hospitalId === nextHospital.id
                                  : d.facility === nextFacility)),
                          );
                          if (!stillValid) {
                            setValue('department', '', { shouldDirty: true, shouldValidate: true });
                          }
                        }
                      }}
                    >
                      <option value="">
                        {isLoadingHospitals ? 'Đang tải danh sách cơ sở...' : '-- Chọn cơ sở --'}
                      </option>
                      {facilityOptions.map((f) => (
                        <option key={f} value={f}>
                          {f}
                        </option>
                      ))}
                    </select>
                    {isHospitalsError ? (
                      <p role="alert" className="mt-1 text-xs text-danger">
                        Không tải được danh sách cơ sở từ máy chủ.{' '}
                        <button
                          type="button"
                          onClick={() => void refetchHospitals()}
                          className="font-semibold underline"
                        >
                          Thử lại
                        </button>
                      </p>
                    ) : null}
                    <FieldError message={errors.facility?.message} />
                  </div>
                  <div>
                    <label htmlFor="email" className="mb-1 block text-sm font-semibold text-navy">
                      Email đăng nhập *
                    </label>
                    <input
                      id="email"
                      type="email"
                      placeholder="an.le@medflow.vn"
                      className={FIELD}
                      {...register('email')}
                    />
                    <FieldError message={errors.email?.message} />
                  </div>
                  {isLocal && (
                    <div>
                      <label
                        htmlFor="password"
                        className="mb-1 block text-sm font-semibold text-navy"
                      >
                        Mật khẩu tạm thời *
                      </label>
                      <input
                        id="password"
                        type="password"
                        autoComplete="new-password"
                        className={FIELD}
                        {...register('password')}
                      />
                      <p className="mt-1 text-xs text-sub">
                        Tối thiểu 8 ký tự, nên gồm chữ hoa, chữ thường và chữ số.
                      </p>
                      <FieldError message={errors.password?.message} />
                    </div>
                  )}
                </div>
              </section>

              <section className="rounded-xl border border-border bg-white p-5">
                <h2 className="mb-4 text-xs font-bold tracking-wider text-sub uppercase">
                  Vai trò &amp; trạng thái
                </h2>
                <div className="grid gap-4 md:grid-cols-2">
                  <fieldset>
                    <legend className="mb-1 text-sm font-semibold text-navy">
                      Trạng thái tài khoản *
                    </legend>
                    <div className="flex gap-4 text-sm text-ink">
                      <label className="flex items-center gap-2">
                        <input type="radio" value="ACTIVE" {...register('status')} />
                        ACTIVE (Hoạt động)
                      </label>
                      <label className="flex items-center gap-2">
                        <input type="radio" value="LOCKED" {...register('status')} />
                        LOCKED (Đã khóa)
                      </label>
                    </div>
                  </fieldset>
                  <div>
                    <label
                      htmlFor="department"
                      className="mb-1 block text-sm font-semibold text-navy"
                    >
                      Khoa công tác *
                    </label>
                    <select id="department" className={FIELD} {...register('department')}>
                      <option value="">
                        {isLoadingDepartments
                          ? 'Đang tải danh sách khoa phòng...'
                          : '-- Chọn khoa công tác --'}
                      </option>
                      {departmentOptions.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                    {isDepartmentsError ? (
                      <p role="alert" className="mt-1 text-xs text-danger">
                        Không tải được danh sách khoa phòng từ máy chủ.{' '}
                        <button
                          type="button"
                          onClick={() => void refetchDepartments()}
                          className="font-semibold underline"
                        >
                          Thử lại
                        </button>
                      </p>
                    ) : null}
                    <FieldError message={errors.department?.message} />
                  </div>
                  <div className="md:col-span-2">
                    <span className="mb-1 block text-sm font-semibold text-navy">
                      Vai trò được gán *
                    </span>
                    <div className="flex flex-wrap gap-2">
                      {STAFF_ROLE_OPTIONS.map((r) => {
                        const selected = values.role === r.value;
                        return (
                          <button
                            key={r.value}
                            type="button"
                            aria-pressed={selected}
                            aria-label={`Vai trò ${r.label}`}
                            onClick={() =>
                              setValue('role', r.value, {
                                shouldValidate: true,
                                shouldDirty: true,
                              })
                            }
                            className={`rounded-full border px-4 py-1.5 text-sm font-semibold ${
                              selected
                                ? 'border-primary bg-primary text-white'
                                : 'border-border bg-white text-navy hover:bg-canvas'
                            }`}
                          >
                            {r.label}
                          </button>
                        );
                      })}
                    </div>
                    <FieldError message={errors.role?.message} />
                  </div>
                </div>
              </section>
            </div>

            <aside
              aria-label="Xem trước tài khoản"
              className="h-fit rounded-xl border border-border bg-white p-5"
            >
              <h2 className="mb-2 text-xs font-bold tracking-wider text-sub uppercase">
                Xem trước tài khoản
              </h2>
              <dl>
                <PreviewRow label="Mã NV" value={values.staffCode ?? ''} />
                <PreviewRow label="Họ tên" value={values.fullName ?? ''} />
                <PreviewRow label="Email" value={values.email ?? ''} />
                <PreviewRow label="Vai trò" value={roleLabel} />
                <PreviewRow label="Khoa phòng" value={values.department ?? ''} />
                <PreviewRow label="Cơ sở" value={values.facility ?? ''} />
              </dl>
            </aside>
          </div>
        </div>

        <div className="sticky bottom-0 z-20 flex justify-end gap-2.5 border-t border-border bg-white px-6 py-3 shadow-lg">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            aria-label="Hủy bỏ"
            onClick={() => guardAction(() => navigate(LIST_PATH))}
          >
            Hủy bỏ
          </Button>
          <Button
            type="submit"
            size="sm"
            aria-label="Tạo tài khoản"
            disabled={isSubmitting || createStaffMutation.isPending}
            className="gap-1.5 font-bold"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Tạo tài khoản</span>
          </Button>
        </div>
      </form>

      <UnsavedChangesModal open={isBlocked} onStay={cancelNavigation} onLeave={confirmNavigation} />
    </AdminPortalShell>
  );
}
