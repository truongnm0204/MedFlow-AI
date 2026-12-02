import { Loader2, Settings2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { AdminDoctorShell } from '@/features/admin-doctors/components/admin-doctor-shell';
import { useAdminDoctors } from '@/features/admin-doctors/hooks/use-admin-doctors';
import { getErrorMessage } from '@/shared/lib/get-error-message';
import { Alert } from '@/shared/ui/alert';
import { Button } from '@/shared/ui/button';
import { toast } from '@/shared/ui/toast';

import { DoctorCapacityForm } from '../components/doctor-capacity-form';
import { useDoctorCapacity, useUpdateDoctorCapacityMutation } from '../hooks/use-doctor-capacity';
import type { DoctorCapacityFormValues } from '../schemas/doctor-capacity.schema';
import type { DoctorCapacityDoctorOption } from '../types/capacity.types';

const SELECT_CLASS =
  'mt-2 w-full max-w-xl rounded-lg border border-border bg-white px-3 py-2.5 text-xs text-ink shadow-xs outline-none transition-colors focus:border-primary focus:ring-2 focus:ring-primary/20';

export function DoctorCapacityPage() {
  const [searchParams] = useSearchParams();
  const requestedDoctor = searchParams.get('doctorId')?.trim() ?? '';
  const doctorsQuery = useAdminDoctors();

  const doctorOptions = useMemo<DoctorCapacityDoctorOption[]>(
    () =>
      (doctorsQuery.data ?? []).map((doctor) => ({
        id: doctor.backendId,
        code: doctor.id,
        name: doctor.name,
        department: doctor.department,
      })),
    [doctorsQuery.data],
  );

  const [manualDoctorId, setManualDoctorId] = useState('');
  const [isCreating, setIsCreating] = useState(false);

  const requestedMatch = useMemo(
    () =>
      requestedDoctor
        ? doctorOptions.find(
            (option) => option.code === requestedDoctor || option.id === requestedDoctor,
          )
        : undefined,
    [requestedDoctor, doctorOptions],
  );
  const selectedDoctorId = manualDoctorId || requestedMatch?.id || '';
  const selectedDoctor = doctorOptions.find((option) => option.id === selectedDoctorId) ?? null;
  const capacityQuery = useDoctorCapacity(selectedDoctorId);
  const updateMutation = useUpdateDoctorCapacityMutation(selectedDoctorId);
  const config = capacityQuery.data ?? null;
  const showForm = Boolean(config) || isCreating;

  const initialValues = useMemo<DoctorCapacityFormValues | undefined>(
    () =>
      config
        ? {
            dailyPatientLimit: config.dailyPatientLimit,
            shiftPatientLimit: config.shiftPatientLimit,
          }
        : undefined,
    [config],
  );

  const handleDoctorChange = (doctorId: string) => {
    setManualDoctorId(doctorId);
    setIsCreating(false);
  };

  const handleSave = async (values: DoctorCapacityFormValues) => {
    const doctorName = selectedDoctor?.name ?? 'bác sĩ đã chọn';
    try {
      await updateMutation.mutateAsync(values);
      setIsCreating(false);
      toast.success(`Đã lưu cấu hình công suất cho ${doctorName}.`, 'Lưu cấu hình thành công');
    } catch (error) {
      toast.error(
        getErrorMessage(error, 'Không thể lưu cấu hình công suất bác sĩ.'),
        'Lỗi lưu cấu hình',
      );
    }
  };

  return (
    <AdminDoctorShell showTabs>
      <main className="space-y-6 px-6 py-6">
        <section className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-lg font-extrabold text-ink">Cấu hình công suất bác sĩ</h1>
            <p className="mt-1 text-xs leading-relaxed text-sub">
              Thiết lập giới hạn bệnh nhân theo ngày và theo ca để hệ thống kiểm soát công suất khi
              đặt lịch, đổi lịch và phân bổ bác sĩ.
            </p>
          </div>
          <Link
            to="/admin/doctors"
            className="inline-flex items-center gap-2 rounded-lg border border-border bg-white px-3.5 py-2 text-xs font-bold text-navy shadow-xs transition-colors hover:bg-canvas"
          >
            Quay lại danh sách bác sĩ
          </Link>
        </section>

        <Alert tone="info">
          Endpoint cấu hình công suất đang dùng contract tạm thời (PROVISIONAL). Màn hình sẽ cập
          nhật theo contract chính thức khi backend hoàn tất.
        </Alert>

        <section
          className="rounded-lg border border-border bg-white p-4 shadow-sm"
          aria-label="Chọn bác sĩ cần cấu hình"
        >
          <label htmlFor="doctor-capacity-doctor" className="text-xs font-semibold text-ink">
            Bác sĩ
          </label>
          <select
            id="doctor-capacity-doctor"
            className={SELECT_CLASS}
            value={selectedDoctorId}
            onChange={(event) => handleDoctorChange(event.target.value)}
            disabled={doctorsQuery.isLoading}
          >
            <option value="">— Chọn bác sĩ —</option>
            {doctorOptions.map((option) => (
              <option key={option.id} value={option.id}>
                {option.code} — {option.name}
                {option.department ? ` (${option.department})` : ''}
              </option>
            ))}
          </select>

          {doctorsQuery.isLoading ? (
            <div role="status" className="mt-3 flex items-center gap-2 text-xs text-sub">
              <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden="true" />
              <span>Đang tải danh sách bác sĩ...</span>
            </div>
          ) : null}

          {doctorsQuery.isError ? (
            <Alert tone="error" className="mt-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span>
                  {getErrorMessage(doctorsQuery.error, 'Không thể tải danh sách bác sĩ.')}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => void doctorsQuery.refetch()}
                >
                  Thử lại
                </Button>
              </div>
            </Alert>
          ) : null}

          {doctorsQuery.isSuccess && doctorOptions.length === 0 ? (
            <p className="mt-3 text-xs text-sub">
              Chưa có hồ sơ bác sĩ để cấu hình.{' '}
              <Link to="/admin/doctors/new" className="font-semibold text-primary hover:underline">
                Tạo hồ sơ bác sĩ
              </Link>
            </p>
          ) : null}
        </section>

        {!selectedDoctorId ? (
          <section className="rounded-lg border border-dashed border-border bg-white px-6 py-12 text-center shadow-sm">
            <Settings2 className="mx-auto h-8 w-8 text-slate-400" aria-hidden="true" />
            <h2 className="mt-3 text-sm font-bold text-ink">Chọn bác sĩ để bắt đầu</h2>
            <p className="mx-auto mt-1 max-w-xl text-xs leading-relaxed text-sub">
              Chọn một bác sĩ trong danh sách để xem hoặc thiết lập giới hạn bệnh nhân theo ngày và
              theo ca.
            </p>
          </section>
        ) : capacityQuery.isLoading ? (
          <div
            role="status"
            className="flex items-center justify-center gap-2 py-12 text-sm text-sub"
          >
            <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden="true" />
            <span>Đang tải cấu hình công suất...</span>
          </div>
        ) : capacityQuery.isError ? (
          <Alert tone="error">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span>
                {getErrorMessage(
                  capacityQuery.error,
                  'Không thể tải cấu hình công suất của bác sĩ.',
                )}
              </span>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => void capacityQuery.refetch()}
              >
                Thử lại
              </Button>
            </div>
          </Alert>
        ) : showForm ? (
          <section className="rounded-lg border border-border bg-white p-6 shadow-sm">
            <DoctorCapacityForm
              doctorName={selectedDoctor?.name ?? 'bác sĩ đã chọn'}
              initialValues={initialValues}
              isSubmitting={updateMutation.isPending}
              onSubmit={handleSave}
              onCancel={config ? undefined : () => setIsCreating(false)}
            />
          </section>
        ) : (
          <section
            className="rounded-lg border border-dashed border-border bg-white px-6 py-12 text-center shadow-sm"
            aria-label="Chưa có cấu hình công suất"
          >
            <Settings2 className="mx-auto h-8 w-8 text-slate-400" aria-hidden="true" />
            <h2 className="mt-3 text-sm font-bold text-ink">Chưa có cấu hình công suất</h2>
            <p className="mx-auto mt-1 max-w-xl text-xs leading-relaxed text-sub">
              Bác sĩ {selectedDoctor?.name ?? 'đã chọn'} chưa được thiết lập giới hạn bệnh nhân theo
              ngày và theo ca. Thiết lập ngay để hệ thống kiểm soát công suất khi đặt lịch, đổi lịch
              và phân bổ bác sĩ.
            </p>
            <Button type="button" className="mt-4" onClick={() => setIsCreating(true)}>
              Thiết lập công suất
            </Button>
          </section>
        )}
      </main>
    </AdminDoctorShell>
  );
}
