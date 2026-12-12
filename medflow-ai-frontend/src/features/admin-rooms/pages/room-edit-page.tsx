import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { Link, useNavigate, useParams } from 'react-router-dom';

import { useAdminDepartments } from '@/features/admin-departments/hooks/use-departments';
import { AdminPortalShell } from '@/shared/components/layout/admin-portal-shell';
import { UnsavedChangesModal, useUnsavedChanges } from '@/shared/hooks/use-unsaved-changes';

import { useAdminRooms, useUpdateRoomMutation } from '../hooks/use-rooms';
import { roomUpdateSchema, type RoomUpdateFormValues } from '../schemas/room-update.schema';
import type { RoomRecord, RoomStatus, RoomType } from '../types/room-update.types';

const ROOM_TYPES: { value: RoomType; label: string }[] = [
  { value: 'EXAMINATION', label: 'EXAMINATION' },
  { value: 'DIAGNOSTIC', label: 'DIAGNOSTIC' },
  { value: 'PHARMACY', label: 'PHARMACY' },
];

const STATUS_LABELS: Record<RoomStatus, string> = {
  ACTIVE: 'Đang hoạt động',
  MAINTENANCE: 'Bảo trì',
  INACTIVE: 'Tạm ngừng',
};

const CAPACITIES = [1, 2, 3, 4] as const;

const inputClass =
  'w-full rounded-lg border border-border bg-white px-3 py-2 text-sm text-ink outline-none focus:border-primary';

const EMPTY_DEPARTMENTS: NonNullable<ReturnType<typeof useAdminDepartments>['data']> = [];

function RoomEditForm({ room }: { room: RoomRecord }) {
  const navigate = useNavigate();
  const {
    data: apiDepartments = EMPTY_DEPARTMENTS,
    isPending: isLoadingDepartments,
    isError: isDepartmentsError,
    refetch: refetchDepartments,
  } = useAdminDepartments();
  const updateRoomMutation = useUpdateRoomMutation();
  const [submitError, setSubmitError] = useState<string | null>(null);
  const roomDepartment = room.department;

  const departmentOptions = useMemo(() => {
    const names = new Set<string>(
      apiDepartments
        .filter((d) => d.status === 'ACTIVE' || (roomDepartment && d.name === roomDepartment))
        .map((d) => d.name),
    );
    if (isLoadingDepartments && roomDepartment) {
      names.add(roomDepartment);
    }
    return Array.from(names);
  }, [apiDepartments, isLoadingDepartments, roomDepartment]);

  const {
    register,
    handleSubmit,
    setValue,
    getValues,
    reset,
    control,
    formState: { errors, isDirty },
  } = useForm<RoomUpdateFormValues>({
    resolver: zodResolver(roomUpdateSchema),
    defaultValues: {
      name: room.name,
      type: room.type,
      department: room.department,
      location: room.location,
      capacity: room.capacity,
      status: room.status,
    },
  });

  const { isBlocked, confirmNavigation, cancelNavigation, allowNavigation, guardAction } =
    useUnsavedChanges(isDirty);

  const values = useWatch({ control });

  const onSubmit = async (formValues: RoomUpdateFormValues) => {
    setSubmitError(null);
    const rawSnapshot = structuredClone(getValues());
    const matchedDepartment = apiDepartments.find((d) => d.name === formValues.department);
    const parsedDepartmentId = matchedDepartment ? Number(matchedDepartment.id) : NaN;
    if (!matchedDepartment || !Number.isFinite(parsedDepartmentId) || parsedDepartmentId <= 0) {
      setSubmitError('Khoa phụ trách không tồn tại trong danh mục DB. Vui lòng chọn khoa hợp lệ.');
      return;
    }

    try {
      await updateRoomMutation.mutateAsync({
        id: room.id,
        payload: {
          roomCode: room.code,
          name: formValues.name,
          type: formValues.type,
          department: matchedDepartment.name,
          departmentId: parsedDepartmentId,
          location: formValues.location,
          capacity: formValues.capacity,
          status: formValues.status,
        },
      });
      const editedDuringSubmit = JSON.stringify(getValues()) !== JSON.stringify(rawSnapshot);
      reset(rawSnapshot, { keepValues: true });
      if (!editedDuringSubmit) {
        allowNavigation();
        navigate('/admin/rooms');
      } else {
        guardAction(() => navigate('/admin/rooms'));
      }
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Không thể cập nhật buồng khám.');
    }
  };

  return (
    <AdminPortalShell
      activeTab="Buồng khám & Kỹ thuật"
      showTabs={false}
      breadcrumbs={[
        { label: 'Cấu hình Cơ sở' },
        { label: 'Danh mục Buồng khám', href: '/admin/rooms' },
        { label: 'Cấu hình buồng khám' },
      ]}
    >
      <form onSubmit={handleSubmit(onSubmit)} noValidate>
        <main className="mx-auto max-w-[1720px] px-6 pb-40 pt-6">
          <Link
            to="/admin/rooms"
            className="rounded-lg border border-border bg-white px-3 py-1.5 text-xs text-sub hover:text-primary"
          >
            ← Danh mục Buồng khám
          </Link>
          <h1 className="mt-4 text-2xl font-bold text-navy">Cấu hình {values.name || room.name}</h1>
          <p className="mt-1 text-sm text-sub">
            Cập nhật tên, loại phòng, khoa phụ trách, vị trí, sức chứa và trạng thái buồng khám
          </p>

          {submitError ? (
            <div
              role="alert"
              className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700"
            >
              {submitError}
            </div>
          ) : null}

          <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <div className="space-y-6 rounded-xl border border-border bg-white p-6">
              <section className="space-y-4">
                <h2 className="text-xs font-bold uppercase tracking-wide text-navy">
                  1. THÔNG TIN CHÍNH & PHẠM VI
                </h2>
                <div>
                  <label htmlFor="room-code" className="mb-1 block text-xs font-semibold text-ink">
                    Mã phòng *
                  </label>
                  <input
                    id="room-code"
                    value={room.code}
                    readOnly
                    disabled
                    className={`${inputClass} cursor-not-allowed bg-canvas font-mono text-sub`}
                  />
                </div>
                <div>
                  <label htmlFor="room-name" className="mb-1 block text-xs font-semibold text-ink">
                    Tên phòng *
                  </label>
                  <input id="room-name" {...register('name')} className={inputClass} />
                  {errors.name && (
                    <p role="alert" className="mt-1 text-xs text-red-600">
                      {errors.name.message}
                    </p>
                  )}
                </div>
                <fieldset>
                  <legend className="mb-1 text-xs font-semibold text-ink">Loại phòng *</legend>
                  <div className="flex gap-2" role="radiogroup" aria-label="Loại phòng">
                    {ROOM_TYPES.map((t) => (
                      <button
                        key={t.value}
                        type="button"
                        role="radio"
                        aria-checked={values.type === t.value}
                        aria-label={`Loại phòng ${t.label}`}
                        onClick={() => setValue('type', t.value, { shouldDirty: true })}
                        className={`rounded-lg border px-4 py-2 text-xs font-semibold ${
                          values.type === t.value
                            ? 'border-primary bg-primary text-white'
                            : 'border-border bg-white text-sub'
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>
                </fieldset>
                <div>
                  <label htmlFor="room-dept" className="mb-1 block text-xs font-semibold text-ink">
                    Khoa phụ trách *
                  </label>
                  <select id="room-dept" {...register('department')} className={inputClass}>
                    <option value="">
                      {isLoadingDepartments ? 'Đang tải danh sách khoa...' : '-- Chọn khoa --'}
                    </option>
                    {departmentOptions.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                  {isDepartmentsError ? (
                    <p role="alert" className="mt-1 text-xs text-red-600">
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
                  {errors.department && (
                    <p role="alert" className="mt-1 text-xs text-red-600">
                      {errors.department.message}
                    </p>
                  )}
                </div>
                <div>
                  <label htmlFor="room-loc" className="mb-1 block text-xs font-semibold text-ink">
                    Vị trí phòng *
                  </label>
                  <input id="room-loc" {...register('location')} className={inputClass} />
                  {errors.location && (
                    <p role="alert" className="mt-1 text-xs text-red-600">
                      {errors.location.message}
                    </p>
                  )}
                </div>
              </section>

              <section className="space-y-4">
                <h2 className="text-xs font-bold uppercase tracking-wide text-navy">
                  2. CẤU HÌNH VẬN HÀNH
                </h2>
                <fieldset>
                  <legend className="mb-1 text-xs font-semibold text-ink">Sức chứa phòng *</legend>
                  <div className="flex gap-2" role="radiogroup" aria-label="Sức chứa phòng">
                    {CAPACITIES.map((c) => (
                      <button
                        key={c}
                        type="button"
                        role="radio"
                        aria-checked={values.capacity === c}
                        aria-label={`${c} người`}
                        onClick={() => setValue('capacity', c, { shouldDirty: true })}
                        className={`rounded-full border px-4 py-1.5 text-xs font-semibold ${
                          values.capacity === c
                            ? 'border-primary bg-primary text-white'
                            : 'border-border bg-white text-sub'
                        }`}
                      >
                        {c} người
                      </button>
                    ))}
                  </div>
                </fieldset>
                <div>
                  <label
                    htmlFor="room-status"
                    className="mb-1 block text-xs font-semibold text-ink"
                  >
                    Trạng thái phòng *
                  </label>
                  <select id="room-status" {...register('status')} className={inputClass}>
                    {(Object.keys(STATUS_LABELS) as RoomStatus[]).map((s) => (
                      <option key={s} value={s}>
                        {s} - {STATUS_LABELS[s]}
                      </option>
                    ))}
                  </select>
                </div>
              </section>
            </div>

            <aside
              aria-label="Xem trước buồng khám"
              data-testid="room-live-preview"
              className="h-fit space-y-3 rounded-xl border border-border bg-white p-6"
            >
              <h2 className="text-xs font-bold uppercase tracking-wide text-navy">
                Xem trước trực tiếp
              </h2>
              <p className="font-mono text-xs text-sub">{room.code}</p>
              <p className="text-lg font-bold text-navy">{values.name}</p>
              <dl className="space-y-1 text-sm text-ink">
                <div>
                  <dt className="inline text-sub">Loại: </dt>
                  <dd className="inline">{values.type}</dd>
                </div>
                <div>
                  <dt className="inline text-sub">Khoa: </dt>
                  <dd className="inline">{values.department}</dd>
                </div>
                <div>
                  <dt className="inline text-sub">Vị trí: </dt>
                  <dd className="inline">{values.location}</dd>
                </div>
                <div>
                  <dt className="inline text-sub">Sức chứa: </dt>
                  <dd className="inline">{values.capacity} người</dd>
                </div>
                <div>
                  <dt className="inline text-sub">Trạng thái: </dt>
                  <dd className="inline">{values.status ? STATUS_LABELS[values.status] : ''}</dd>
                </div>
              </dl>
            </aside>
          </div>
        </main>

        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-white px-6 py-3">
          <div className="mx-auto flex max-w-[1720px] justify-end gap-3">
            <button
              type="button"
              aria-label="Hủy bỏ"
              onClick={() => guardAction(() => navigate('/admin/rooms'))}
              className="rounded-lg border border-border bg-white px-4 py-2 text-sm text-sub"
            >
              Hủy bỏ
            </button>
            <button
              type="submit"
              aria-label="Lưu thay đổi"
              disabled={updateRoomMutation.isPending}
              className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white hover:bg-primary-dark"
            >
              Lưu thay đổi
            </button>
          </div>
        </div>
      </form>

      <UnsavedChangesModal open={isBlocked} onStay={cancelNavigation} onLeave={confirmNavigation} />
    </AdminPortalShell>
  );
}

export function RoomEditPage() {
  const { id } = useParams<{ id: string }>();
  const { data, isLoading, isError, error } = useAdminRooms();
  const records = data?.records;

  const room = useMemo(() => {
    if (!id || !records) return null;
    const normalized = id.trim().toLowerCase();
    return (
      records.find(
        (item) => item.id.toLowerCase() === normalized || item.code.toLowerCase() === normalized,
      ) ?? null
    );
  }, [id, records]);

  if (isLoading) {
    return (
      <AdminPortalShell activeTab="Buồng khám & Kỹ thuật" showTabs={false}>
        <main className="mx-auto flex max-w-[1720px] items-center gap-2 px-6 py-10 text-sm text-sub">
          <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden="true" />
          <span>Đang tải thông tin buồng khám...</span>
        </main>
      </AdminPortalShell>
    );
  }

  if (isError || !room) {
    return (
      <AdminPortalShell activeTab="Buồng khám & Kỹ thuật" showTabs={false}>
        <main className="mx-auto max-w-[1720px] px-6 py-10">
          <p role="alert" className="text-sm text-ink">
            {isError && error instanceof Error ? error.message : 'Không tìm thấy buồng khám'}
          </p>
          <Link to="/admin/rooms" className="text-sm text-primary">
            ← Danh mục Buồng khám
          </Link>
        </main>
      </AdminPortalShell>
    );
  }

  return <RoomEditForm key={room.id} room={room} />;
}
