import { zodResolver } from '@hookform/resolvers/zod';
import { Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { Link, useNavigate } from 'react-router-dom';

import { useAdminDepartments } from '@/features/admin-departments/hooks/use-departments';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { AdminPortalShell } from '@/shared/components/layout/admin-portal-shell';
import { UnsavedChangesModal, useUnsavedChanges } from '@/shared/hooks/use-unsaved-changes';
import { loadAdminDraft, removeAdminDraft, saveAdminDraft } from '@/shared/lib/admin-draft-storage';

import { useCreateRoomMutation } from '../hooks/use-rooms';
import {
  DEFAULT_ROOM_FORM_VALUES,
  ROOM_CAPACITY_OPTIONS,
  roomCreateSchema,
  type RoomCreateFormValues,
} from '../schemas/room-create.schema';
import type { RoomStatus, RoomType } from '../types/room-create.types';

const ROOM_TYPE_LABELS: Record<RoomType, string> = {
  EXAMINATION: 'Buồng khám bệnh',
  DIAGNOSTIC: 'Phòng cận lâm sàng / kỹ thuật',
  PHARMACY: 'Quầy cấp phát thuốc',
};

const ROOM_STATUS_LABELS: Record<RoomStatus, string> = {
  ACTIVE: 'Đang hoạt động',
  MAINTENANCE: 'Bảo trì',
  INACTIVE: 'Tạm ngừng',
};

const DRAFT_KEY = 'medflow.room-create.draft';

const inputClass =
  'mt-1 w-full rounded-lg border border-border bg-canvas px-3 py-2 text-sm text-ink outline-none focus:border-primary';
const labelClass = 'block text-sm font-semibold text-navy';
const errorClass = 'mt-1 text-xs text-red-600';

function loadDraft(userId: number | null): RoomCreateFormValues {
  const stored = loadAdminDraft<Partial<RoomCreateFormValues>>('room-create', {
    userId,
    legacyUnauthenticatedKey: DRAFT_KEY,
  });
  if (stored) {
    const parsed = roomCreateSchema.partial().safeParse(stored);
    if (parsed.success) return { ...DEFAULT_ROOM_FORM_VALUES, ...parsed.data };
  }
  return { ...DEFAULT_ROOM_FORM_VALUES };
}

export function RoomCreatePage() {
  const navigate = useNavigate();
  const user = useAuthStore((state) => state.user);
  const [message, setMessage] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const {
    data: apiDepartments = [],
    isPending: isLoadingDepartments,
    isError: isDepartmentsError,
    refetch: refetchDepartments,
  } = useAdminDepartments();
  const createRoomMutation = useCreateRoomMutation();

  const departmentOptions = useMemo(
    () =>
      Array.from(new Set(apiDepartments.filter((d) => d.status === 'ACTIVE').map((d) => d.name))),
    [apiDepartments],
  );

  const [initialValues] = useState<RoomCreateFormValues>(() => loadDraft(user?.id ?? null));

  const {
    register,
    handleSubmit,
    setValue,
    getValues,
    reset,
    control,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<RoomCreateFormValues>({
    resolver: zodResolver(roomCreateSchema),
    defaultValues: initialValues,
  });

  const { isBlocked, confirmNavigation, cancelNavigation, allowNavigation, guardAction } =
    useUnsavedChanges(isDirty);

  const values = useWatch({ control });

  const handleCreate = async (data: RoomCreateFormValues) => {
    setSubmitError(null);
    const rawSnapshot = structuredClone(getValues());
    const matchedDepartment = apiDepartments.find((d) => d.name === data.department);
    const parsedDepartmentId = matchedDepartment ? Number(matchedDepartment.id) : NaN;
    if (!matchedDepartment || !Number.isFinite(parsedDepartmentId) || parsedDepartmentId <= 0) {
      setSubmitError(
        'Khoa phụ trách không tồn tại trong danh mục DB. Vui lòng chọn lại khoa hợp lệ.',
      );
      return;
    }

    try {
      await createRoomMutation.mutateAsync({
        code: data.code,
        name: data.name,
        type: data.type,
        department: matchedDepartment.name,
        departmentId: parsedDepartmentId,
        location: data.location,
        capacity: data.capacity,
        status: data.status,
      });
      const editedDuringSubmit = JSON.stringify(getValues()) !== JSON.stringify(rawSnapshot);
      removeAdminDraft('room-create', {
        userId: user?.id ?? null,
        legacyUnauthenticatedKey: DRAFT_KEY,
      });
      reset(rawSnapshot, { keepValues: true });
      setMessage(`Đã khai báo buồng khám ${data.code} - ${data.name}.`);
      if (!editedDuringSubmit) {
        allowNavigation();
        navigate('/admin/rooms');
      } else {
        guardAction(() => navigate('/admin/rooms'));
      }
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Không thể khai báo buồng khám.');
    }
  };

  const handleSaveDraft = () => {
    const snapshot: RoomCreateFormValues = { ...getValues() };
    const result = saveAdminDraft('room-create', snapshot, {
      userId: user?.id ?? null,
      legacyUnauthenticatedKey: DRAFT_KEY,
    });
    if (!result.ok) {
      setMessage(null);
      setSubmitError(result.error);
      return;
    }
    setSubmitError(null);
    reset(snapshot, { keepValues: true });
    setMessage('Đã lưu bản nháp buồng khám.');
  };

  const setCapacity = (capacity: number) =>
    setValue('capacity', capacity, { shouldDirty: true, shouldValidate: true });

  const previewRows: [string, string][] = [
    ['Mã phòng', values.code || '—'],
    ['Tên phòng', values.name || '—'],
    ['Loại phòng', values.type ? ROOM_TYPE_LABELS[values.type] : '—'],
    ['Khoa phụ trách', values.department || '—'],
    ['Vị trí phòng', values.location || '—'],
    ['Sức chứa', values.capacity ? `${values.capacity} người / slot` : '—'],
    ['Trạng thái', values.status ? ROOM_STATUS_LABELS[values.status] : '—'],
  ];

  return (
    <AdminPortalShell
      activeTab="Buồng khám & Kỹ thuật"
      showTabs={false}
      breadcrumbs={[
        { label: 'Danh mục Buồng khám', href: '/admin/rooms' },
        { label: 'Khai báo buồng khám' },
      ]}
    >
      <form onSubmit={handleSubmit(handleCreate)} noValidate>
        <main className="mx-auto max-w-[1720px] px-6 pb-28 pt-6">
          <Link to="/admin/rooms" className="text-xs font-medium text-sub hover:text-navy">
            ← Danh mục Buồng khám
          </Link>
          <h1 className="mt-3 text-2xl font-bold text-navy">Khai báo buồng khám</h1>
          <p className="mt-1 text-sm text-sub">
            Khởi tạo cơ sở, khoa, vị trí, sức chứa và trạng thái phòng
          </p>

          {message ? (
            <div
              role="status"
              className="mt-4 rounded-lg border border-border bg-white p-3 text-sm text-ink"
            >
              {message}
            </div>
          ) : null}

          {submitError ? (
            <div
              role="alert"
              className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700"
            >
              {submitError}
            </div>
          ) : null}

          <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
            <div className="space-y-6">
              <section className="rounded-xl border border-border bg-white p-6">
                <h2 className="text-xs font-bold uppercase tracking-wide text-navy">
                  1. THÔNG TIN CHÍNH & PHẠM VI
                </h2>
                <div className="mt-4 grid gap-4 md:grid-cols-2">
                  <div>
                    <label htmlFor="room-code" className={labelClass}>
                      Mã phòng *
                    </label>
                    <input
                      id="room-code"
                      placeholder="RM-202"
                      className={`${inputClass} font-mono`}
                      {...register('code')}
                    />
                    {errors.code ? <p className={errorClass}>{errors.code.message}</p> : null}
                  </div>
                  <div>
                    <label htmlFor="room-name" className={labelClass}>
                      Tên phòng *
                    </label>
                    <input
                      id="room-name"
                      placeholder="Phòng khám Nội tiết 2"
                      className={inputClass}
                      {...register('name')}
                    />
                    {errors.name ? <p className={errorClass}>{errors.name.message}</p> : null}
                  </div>
                </div>

                <fieldset className="mt-4">
                  <legend className={labelClass}>Loại phòng *</legend>
                  <div className="mt-2 flex flex-wrap gap-4">
                    {(Object.keys(ROOM_TYPE_LABELS) as RoomType[]).map((type) => (
                      <label key={type} className="flex items-center gap-2 text-sm text-ink">
                        <input type="radio" value={type} {...register('type')} />
                        <span>
                          {type} ({ROOM_TYPE_LABELS[type]})
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>

                <div className="mt-4">
                  <label htmlFor="room-department" className={labelClass}>
                    Khoa phụ trách *
                  </label>
                  <select id="room-department" className={inputClass} {...register('department')}>
                    <option value="">
                      {isLoadingDepartments ? 'Đang tải danh sách khoa...' : 'Chọn khoa phụ trách'}
                    </option>
                    {departmentOptions.map((department) => (
                      <option key={department} value={department}>
                        {department}
                      </option>
                    ))}
                  </select>
                  {isDepartmentsError ? (
                    <p className={errorClass}>
                      Không thể tải danh mục khoa từ hệ thống.{' '}
                      <button
                        type="button"
                        onClick={() => void refetchDepartments()}
                        className="font-semibold underline"
                      >
                        Thử lại
                      </button>
                    </p>
                  ) : null}
                  {!isLoadingDepartments &&
                  !isDepartmentsError &&
                  departmentOptions.length === 0 ? (
                    <p className="mt-1 text-xs text-amber-700">
                      Chưa có khoa phòng nào đang hoạt động trong danh mục.
                    </p>
                  ) : null}
                  {errors.department ? (
                    <p className={errorClass}>{errors.department.message}</p>
                  ) : null}
                </div>

                <div className="mt-4">
                  <label htmlFor="room-location" className={labelClass}>
                    Vị trí phòng *
                  </label>
                  <input
                    id="room-location"
                    placeholder="Nhà A - Tầng 2 - Khu khám ngoại trú"
                    className={inputClass}
                    {...register('location')}
                  />
                  {errors.location ? <p className={errorClass}>{errors.location.message}</p> : null}
                </div>
              </section>

              <section className="rounded-xl border border-border bg-white p-6">
                <h2 className="text-xs font-bold uppercase tracking-wide text-navy">
                  2. CẤU HÌNH VẬN HÀNH
                </h2>
                <fieldset className="mt-4">
                  <legend className={labelClass}>Sức chứa phòng *</legend>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {ROOM_CAPACITY_OPTIONS.map((capacity) => {
                      const selected = values.capacity === capacity;
                      return (
                        <button
                          key={capacity}
                          type="button"
                          aria-label={`${capacity} người / slot`}
                          aria-pressed={selected}
                          onClick={() => setCapacity(capacity)}
                          className={`rounded-full border px-4 py-1.5 text-sm font-medium ${
                            selected
                              ? 'border-primary bg-primary text-white'
                              : 'border-border bg-white text-ink hover:border-primary'
                          }`}
                        >
                          {capacity} người / slot
                        </button>
                      );
                    })}
                  </div>
                  {errors.capacity ? <p className={errorClass}>{errors.capacity.message}</p> : null}
                </fieldset>

                <fieldset className="mt-4">
                  <legend className={labelClass}>Trạng thái phòng *</legend>
                  <div className="mt-2 flex flex-wrap gap-4">
                    {(Object.keys(ROOM_STATUS_LABELS) as RoomStatus[]).map((status) => (
                      <label key={status} className="flex items-center gap-2 text-sm text-ink">
                        <input type="radio" value={status} {...register('status')} />
                        <span>
                          {status} - {ROOM_STATUS_LABELS[status]}
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              </section>
            </div>

            <aside
              aria-label="Xem trước buồng khám"
              className="h-fit rounded-xl border border-border bg-white p-6"
            >
              <h2 className="text-xs font-bold uppercase tracking-wide text-navy">
                Xem trước buồng khám
              </h2>
              <dl className="mt-4 space-y-3 text-sm">
                {previewRows.map(([label, value]) => (
                  <div key={label} className="flex justify-between gap-4">
                    <dt className="text-sub">{label}</dt>
                    <dd
                      data-testid={`preview-${label}`}
                      className="text-right font-medium text-ink"
                    >
                      {value}
                    </dd>
                  </div>
                ))}
              </dl>
            </aside>
          </div>
        </main>

        <div className="fixed inset-x-0 bottom-0 z-20 flex justify-end gap-3 border-t border-border bg-white px-6 py-4">
          <button
            type="button"
            aria-label="Hủy bỏ"
            onClick={() => guardAction(() => navigate('/admin/rooms'))}
            className="rounded-lg border border-border px-4 py-2 text-sm font-semibold text-ink"
          >
            Hủy bỏ
          </button>
          <button
            type="button"
            aria-label="Lưu bản nháp"
            onClick={handleSaveDraft}
            className="rounded-lg border border-border px-4 py-2 text-sm font-semibold text-navy"
          >
            Lưu bản nháp
          </button>
          <button
            type="submit"
            aria-label="Khai báo buồng khám"
            disabled={isSubmitting || createRoomMutation.isPending}
            className="flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white hover:bg-primary-dark"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Khai báo buồng khám
          </button>
        </div>
      </form>

      <UnsavedChangesModal open={isBlocked} onStay={cancelNavigation} onLeave={confirmNavigation} />
    </AdminPortalShell>
  );
}
