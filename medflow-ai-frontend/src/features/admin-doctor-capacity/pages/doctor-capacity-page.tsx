import { Activity, AlertTriangle, Loader2, RotateCcw, Settings2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { AdminDoctorShell } from '@/features/admin-doctors/components/admin-doctor-shell';
import { getErrorMessage } from '@/shared/lib/get-error-message';
import { Alert } from '@/shared/ui/alert';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Modal } from '@/shared/ui/modal';
import { toast } from '@/shared/ui/toast';

import { DoctorCapacityForm } from '../components/doctor-capacity-form';
import {
  useDeleteDoctorCapacityMutation,
  useDoctorCapacity,
  useDoctorCapacityList,
  useUpdateDoctorCapacityMutation,
} from '../hooks/use-doctor-capacity';
import type { DoctorCapacityFormValues } from '../schemas/doctor-capacity.schema';

const SELECT_CLASS =
  'mt-2 w-full max-w-xl rounded-lg border border-border bg-white px-3 py-2.5 text-xs text-ink shadow-xs outline-none transition-colors focus:border-primary focus:ring-2 focus:ring-primary/20';

function shiftLabel(shiftCode: string | null): string {
  if (shiftCode === 'MORNING') return 'Ca sáng';
  if (shiftCode === 'AFTERNOON') return 'Ca chiều';
  return shiftCode ?? 'Ca hiện tại';
}

function formatEffectiveFrom(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString('vi-VN');
}

export function DoctorCapacityPage() {
  const [searchParams] = useSearchParams();
  const requestedDoctor = searchParams.get('doctorId')?.trim() ?? '';
  const listQuery = useDoctorCapacityList();
  const capacityItems = useMemo(() => listQuery.data ?? [], [listQuery.data]);

  const requestedMatch = useMemo(
    () =>
      requestedDoctor
        ? capacityItems.find(
            (item) => item.doctorCode === requestedDoctor || item.doctorId === requestedDoctor,
          )
        : undefined,
    [requestedDoctor, capacityItems],
  );

  const [manualDoctorId, setManualDoctorId] = useState('');
  const [resetOpen, setResetOpen] = useState(false);
  const selectedDoctorId = manualDoctorId || requestedMatch?.doctorId || '';
  const selectedDoctor = capacityItems.find((item) => item.doctorId === selectedDoctorId) ?? null;
  const capacityQuery = useDoctorCapacity(selectedDoctorId);
  const updateMutation = useUpdateDoctorCapacityMutation(selectedDoctorId);
  const deleteMutation = useDeleteDoctorCapacityMutation(selectedDoctorId);

  const config = capacityQuery.data ?? null;

  const currentLimitsText = config
    ? `Hiện tại: ${
        config.dailyPatientLimit === null ? 'Không giới hạn' : `${config.dailyPatientLimit} BN`
      } / ngày · ${
        config.shiftPatientLimit === null ? 'Không giới hạn' : `${config.shiftPatientLimit} BN`
      } / ca`
    : '';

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

  const handleSave = async (values: DoctorCapacityFormValues) => {
    const doctorName = selectedDoctor?.doctorName ?? selectedDoctor?.doctorCode ?? 'bác sĩ đã chọn';
    try {
      await updateMutation.mutateAsync(values);
      toast.success(`Đã lưu cấu hình công suất cho ${doctorName}.`, 'Lưu cấu hình thành công');
    } catch (error) {
      toast.error(
        getErrorMessage(error, 'Không thể lưu cấu hình công suất bác sĩ.'),
        'Lỗi lưu cấu hình',
      );
    }
  };

  const handleReset = async () => {
    const doctorName = selectedDoctor?.doctorName ?? selectedDoctor?.doctorCode ?? 'bác sĩ đã chọn';
    try {
      await deleteMutation.mutateAsync();
      setResetOpen(false);
      toast.success(
        `Đã đặt lại công suất của ${doctorName} về không giới hạn.`,
        'Đặt lại thành công',
      );
    } catch (error) {
      toast.error(
        getErrorMessage(error, 'Không thể xoá cấu hình công suất bác sĩ.'),
        'Lỗi đặt lại cấu hình',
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
              đặt lịch, đổi lịch và phân bổ bác sĩ. Để trống một giới hạn nghĩa là không giới hạn.
            </p>
          </div>
          <Link
            to="/admin/doctors"
            className="inline-flex items-center gap-2 rounded-lg border border-border bg-white px-3.5 py-2 text-xs font-bold text-navy shadow-xs transition-colors hover:bg-canvas"
          >
            Quay lại danh sách bác sĩ
          </Link>
        </section>

        <section
          className="space-y-1.5 rounded-lg border border-border bg-white p-4 shadow-sm"
          aria-label="Chọn bác sĩ cần cấu hình"
        >
          <label htmlFor="doctor-capacity-doctor" className="block text-xs font-semibold text-ink">
            Bác sĩ
          </label>
          <select
            id="doctor-capacity-doctor"
            className={SELECT_CLASS}
            value={selectedDoctorId}
            onChange={(event) => setManualDoctorId(event.target.value)}
            disabled={listQuery.isLoading}
          >
            <option value="">— Chọn bác sĩ —</option>
            {capacityItems.map((item) => (
              <option key={item.doctorId} value={item.doctorId}>
                {item.doctorCode ?? item.doctorId}
                {item.doctorName ? ` — ${item.doctorName}` : ''}
              </option>
            ))}
          </select>

          {listQuery.isLoading ? (
            <div role="status" className="mt-3 flex items-center gap-2 text-xs text-sub">
              <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden="true" />
              <span>Đang tải danh sách bác sĩ...</span>
            </div>
          ) : null}

          {listQuery.isError ? (
            <Alert tone="error" className="mt-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span>
                  {getErrorMessage(listQuery.error, 'Không thể tải danh sách cấu hình công suất.')}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => void listQuery.refetch()}
                >
                  Thử lại
                </Button>
              </div>
            </Alert>
          ) : null}

          {listQuery.isSuccess && capacityItems.length === 0 ? (
            <p className="mt-3 text-xs text-sub">
              Chưa có hồ sơ bác sĩ để cấu hình.{' '}
              <Link to="/admin/doctors/new" className="font-semibold text-primary hover:underline">
                Tạo hồ sơ bác sĩ
              </Link>
            </p>
          ) : null}
        </section>

        {selectedDoctorId && capacityQuery.isLoading ? (
          <div
            role="status"
            className="flex items-center justify-center gap-2 py-12 text-sm text-sub"
          >
            <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden="true" />
            <span>Đang tải cấu hình công suất...</span>
          </div>
        ) : selectedDoctorId && capacityQuery.isError ? (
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
        ) : selectedDoctorId && config ? (
          <div className="space-y-6">
            {config.todayDailyUsed !== null || config.todayShiftUsed !== null ? (
              <section
                className="grid gap-4 sm:grid-cols-2"
                aria-label="Mức sử dụng công suất hôm nay"
              >
                {config.todayDailyUsed !== null ? (
                  <div className="rounded-lg border border-border bg-white p-4 shadow-sm">
                    <p className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-sub">
                      <Activity className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                      Đã dùng hôm nay
                    </p>
                    <p className="mt-2 text-xl font-extrabold text-ink">
                      {config.todayDailyUsed}
                      <span className="ml-1 text-xs font-semibold text-sub">
                        /{' '}
                        {config.dailyPatientLimit === null
                          ? 'Không giới hạn'
                          : `${config.dailyPatientLimit} BN`}
                      </span>
                    </p>
                  </div>
                ) : null}

                {config.todayShiftUsed !== null ? (
                  <div className="rounded-lg border border-border bg-white p-4 shadow-sm">
                    <p className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-sub">
                      <Activity className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                      Đã dùng ca hiện tại
                      <Badge tone="sky">{shiftLabel(config.todayShiftCode)}</Badge>
                    </p>
                    <p className="mt-2 text-xl font-extrabold text-ink">
                      {config.todayShiftUsed}
                      <span className="ml-1 text-xs font-semibold text-sub">
                        /{' '}
                        {config.shiftPatientLimit === null
                          ? 'Không giới hạn'
                          : `${config.shiftPatientLimit} BN`}
                      </span>
                    </p>
                  </div>
                ) : null}
              </section>
            ) : null}

            <section className="rounded-lg border border-border bg-white p-6 shadow-sm">
              <DoctorCapacityForm
                doctorName={
                  selectedDoctor?.doctorName ?? selectedDoctor?.doctorCode ?? 'bác sĩ đã chọn'
                }
                initialValues={initialValues}
                isSubmitting={updateMutation.isPending}
                onSubmit={handleSave}
              />
            </section>

            <section
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-canvas/60 p-4"
              aria-label="Đặt lại công suất"
            >
              <div>
                <p className="text-xs font-semibold text-ink">{currentLimitsText}</p>
                <p className="mt-1 text-[11px] text-sub">
                  Đặt lại sẽ bỏ giới hạn hiện hành; bác sĩ trở về mặc định không giới hạn. Lịch sử
                  cấu hình vẫn được lưu để kiểm tra.
                </p>
              </div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="gap-2"
                onClick={() => setResetOpen(true)}
              >
                <RotateCcw className="h-3.5 w-3.5 text-rose-500" aria-hidden="true" />
                Đặt lại không giới hạn
              </Button>
            </section>
          </div>
        ) : (
          <section className="rounded-lg border border-dashed border-border bg-white px-6 py-12 text-center shadow-sm">
            <Settings2 className="mx-auto h-8 w-8 text-slate-400" aria-hidden="true" />
            <h2 className="mt-3 text-sm font-bold text-ink">Chọn bác sĩ để bắt đầu</h2>
            <p className="mx-auto mt-1 max-w-xl text-xs leading-relaxed text-sub">
              Chọn một bác sĩ trong danh sách để xem hoặc thiết lập giới hạn bệnh nhân theo ngày và
              theo ca.
            </p>
          </section>
        )}

        <section
          className="overflow-hidden rounded-lg border border-border bg-white shadow-sm"
          aria-label="Danh sách cấu hình công suất"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
            <h2 className="text-xs font-bold uppercase tracking-wide text-ink">
              Danh sách cấu hình
            </h2>
            <span className="text-[11px] text-sub">{capacityItems.length} bác sĩ</span>
          </div>

          {listQuery.isLoading ? (
            <div role="status" className="flex items-center gap-2 px-4 py-6 text-xs text-sub">
              <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden="true" />
              <span>Đang tải danh sách cấu hình...</span>
            </div>
          ) : capacityItems.length === 0 ? (
            <p className="px-4 py-6 text-xs text-sub">Chưa có dữ liệu cấu hình công suất.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-canvas text-[10px] font-semibold uppercase tracking-wide text-sub">
                  <tr>
                    <th scope="col" className="px-4 py-2.5">
                      Bác sĩ
                    </th>
                    <th scope="col" className="px-4 py-2.5">
                      Tối đa/ngày
                    </th>
                    <th scope="col" className="px-4 py-2.5">
                      Tối đa/ca
                    </th>
                    <th scope="col" className="px-4 py-2.5">
                      Hiệu lực từ
                    </th>
                    <th scope="col" className="px-4 py-2.5">
                      <span className="sr-only">Thao tác</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {capacityItems.map((item) => {
                    const isSelected = item.doctorId === selectedDoctorId;
                    return (
                      <tr key={item.doctorId} className={isSelected ? 'bg-primary/5' : undefined}>
                        <td className="px-4 py-2.5">
                          <div className="font-semibold text-ink">
                            {item.doctorName ?? 'Bác sĩ chưa có tên'}
                          </div>
                          <div className="text-[11px] text-sub">
                            {item.doctorCode ?? item.doctorId}
                          </div>
                        </td>
                        <td className="px-4 py-2.5 text-slate-700">
                          {item.dailyPatientLimit === null ? (
                            <span className="text-sub">Không giới hạn</span>
                          ) : (
                            `${item.dailyPatientLimit} BN`
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-slate-700">
                          {item.shiftPatientLimit === null ? (
                            <span className="text-sub">Không giới hạn</span>
                          ) : (
                            `${item.shiftPatientLimit} BN`
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-sub">
                          {formatEffectiveFrom(item.effectiveFrom)}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            onClick={() => setManualDoctorId(item.doctorId)}
                          >
                            Cấu hình
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <Modal
          open={resetOpen && Boolean(selectedDoctorId)}
          onClose={() => {
            if (!deleteMutation.isPending) setResetOpen(false);
          }}
          maxWidth="max-w-[540px]"
          hideCloseButton
        >
          <div className="p-6 sm:p-7">
            <div className="flex items-center gap-3.5">
              <span
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-rose-200 bg-rose-50 text-rose-600"
                aria-hidden="true"
              >
                <AlertTriangle className="h-5 w-5" aria-hidden="true" />
              </span>
              <h2 className="text-xl font-bold text-ink">Xoá cấu hình công suất?</h2>
            </div>

            <p className="mt-4 text-sm font-semibold text-ink">
              {selectedDoctor?.doctorName ?? 'Bác sĩ đã chọn'} ·{' '}
              <span className="font-mono text-sub">
                {selectedDoctor?.doctorCode ?? selectedDoctorId}
              </span>
            </p>

            <p className="mt-3 text-xs leading-relaxed text-sub">
              Giới hạn bệnh nhân theo ngày và theo ca hiện hành sẽ bị xoá. Bác sĩ trở về mặc định
              không giới hạn; lịch sử thay đổi cấu hình vẫn được lưu để kiểm tra.
            </p>

            <div className="mt-6 flex items-center justify-end gap-3 pt-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setResetOpen(false)}
                disabled={deleteMutation.isPending}
              >
                Huỷ
              </Button>
              <Button
                type="button"
                variant="danger"
                loading={deleteMutation.isPending}
                onClick={() => void handleReset()}
              >
                Xoá cấu hình
              </Button>
            </div>
          </div>
        </Modal>
      </main>
    </AdminDoctorShell>
  );
}
