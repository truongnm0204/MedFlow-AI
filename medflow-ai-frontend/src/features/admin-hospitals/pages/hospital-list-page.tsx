import {
  AlertCircle,
  Building2,
  CheckCircle2,
  MapPin,
  Pencil,
  Plus,
  Power,
  PowerOff,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { AdminPortalShell } from '@/shared/components/layout/admin-portal-shell';
import { toast } from '@/shared/ui';

import {
  useAdminHospitals,
  useDeactivateAdminHospitalMutation,
  useHospitalDependenciesQuery,
  useReactivateAdminHospitalMutation,
} from '../hooks/use-admin-hospitals';
import type { AdminHospitalItem, HospitalStatusFilter } from '../types/hospital.types';

const STATUS_TABS: { value: HospitalStatusFilter; label: string }[] = [
  { value: 'ALL', label: 'Tất cả' },
  { value: 'ACTIVE', label: 'Đang hoạt động' },
  { value: 'INACTIVE', label: 'Tạm ngừng' },
];

function DeactivateHospitalModal({
  hospital,
  onDeactivated,
  onClose,
}: {
  hospital: AdminHospitalItem;
  onDeactivated: (hospital: AdminHospitalItem) => void;
  onClose: () => void;
}) {
  const depsQuery = useHospitalDependenciesQuery(hospital.id);
  const deactivateMutation = useDeactivateAdminHospitalMutation();
  const [actionError, setActionError] = useState<string | null>(null);

  const canDeactivate = depsQuery.data?.canDeactivate ?? false;

  const handleConfirm = async () => {
    setActionError(null);
    try {
      await deactivateMutation.mutateAsync(hospital.id);
      onDeactivated(hospital);
      onClose();
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : 'Không thể ngừng hoạt động cơ sở y tế.',
      );
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="deactivate-hospital-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
    >
      <div className="w-full max-w-lg rounded-2xl border border-border bg-white p-6 shadow-xl">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 id="deactivate-hospital-title" className="text-base font-bold text-ink">
              Ngừng hoạt động cơ sở y tế
            </h2>
            <p className="mt-0.5 text-xs text-sub">
              {hospital.name} (<span className="font-mono">{hospital.hospitalCode}</span>)
            </p>
          </div>
          <button
            type="button"
            aria-label="Đóng hộp thoại"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-ink"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {depsQuery.isPending ? (
          <p role="status" className="py-4 text-xs text-sub">
            Đang kiểm tra các đơn vị trực thuộc...
          </p>
        ) : depsQuery.isError ? (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700"
          >
            {depsQuery.error instanceof Error
              ? depsQuery.error.message
              : 'Không thể kiểm tra đơn vị trực thuộc.'}
          </div>
        ) : (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-2 rounded-xl border border-border bg-canvas p-3">
              <div>
                Khoa phòng hoạt động:{' '}
                <strong className="text-ink">{depsQuery.data.activeDepartmentsCount}</strong>
              </div>
              <div>
                Buồng khám hoạt động:{' '}
                <strong className="text-ink">{depsQuery.data.activeRoomsCount}</strong>
              </div>
              <div>
                Nhân sự hoạt động:{' '}
                <strong className="text-ink">{depsQuery.data.activeStaffCount}</strong>
              </div>
              <div>
                Dịch vụ hoạt động:{' '}
                <strong className="text-ink">{depsQuery.data.activeServicesCount}</strong>
              </div>
            </div>

            {!canDeactivate && depsQuery.data.blockingReason && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-800"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{depsQuery.data.blockingReason}</span>
              </div>
            )}

            {canDeactivate && (
              <p className="text-sub">
                Cơ sở không còn đơn vị trực thuộc đang hoạt động. Xác nhận chuyển cơ sở sang trạng
                thái tạm ngừng?
              </p>
            )}
          </div>
        )}

        {actionError && (
          <p role="alert" className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {actionError}
          </p>
        )}

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-border px-4 py-2 text-xs font-semibold text-navy hover:bg-slate-50"
          >
            Đóng
          </button>
          <button
            type="button"
            disabled={!canDeactivate || deactivateMutation.isPending}
            onClick={handleConfirm}
            className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Xác nhận ngừng hoạt động
          </button>
        </div>
      </div>
    </div>
  );
}

export function HospitalListPage() {
  const [keyword, setKeyword] = useState('');
  const [statusFilter, setStatusFilter] = useState<HospitalStatusFilter>('ALL');
  const [deactivateTarget, setDeactivateTarget] = useState<AdminHospitalItem | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const hospitalsQuery = useAdminHospitals({
    keyword,
    status: statusFilter,
    page: 1,
    pageSize: 50,
  });
  const reactivateMutation = useReactivateAdminHospitalMutation();

  const items = hospitalsQuery.data?.data ?? [];
  const metrics = hospitalsQuery.data?.metrics;

  const handleReactivate = async (hospital: AdminHospitalItem) => {
    setFeedback(null);
    await reactivateMutation.mutateAsync(hospital.id);
    const msg = `Đã kích hoạt lại cơ sở ${hospital.name}.`;
    setFeedback(msg);
    toast.success(msg, 'Kích hoạt cơ sở thành công');
  };

  return (
    <AdminPortalShell
      activeTab="Quản lý Cơ sở y tế"
      breadcrumbs={[
        { label: 'Tổng quan hệ thống', href: '/system-admin' },
        { label: 'Quản lý Cơ sở y tế' },
      ]}
    >
      <main className="mx-auto w-full max-w-[1440px] space-y-6 px-6 py-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold text-navy">Quản lý Cơ sở y tế</h1>
            <p className="mt-1 text-sm text-sub">
              Khởi tạo, cập nhật và kiểm soát trạng thái vận hành các cơ sở trong hệ thống MedFlow
            </p>
          </div>
          <Link
            to="/system-admin/hospitals/new"
            className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2.5 text-xs font-bold text-white shadow-2xs transition-colors hover:bg-primary-dark"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Thêm cơ sở mới</span>
          </Link>
        </div>

        {metrics && (
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <div className="rounded-xl border border-border bg-white p-4">
              <div className="text-xs font-semibold text-sub">Tổng cơ sở</div>
              <div className="mt-1 text-2xl font-bold text-ink">{metrics.totalHospitals}</div>
            </div>
            <div className="rounded-xl border border-border bg-white p-4">
              <div className="text-xs font-semibold text-sub">Đang hoạt động</div>
              <div className="mt-1 text-2xl font-bold text-emerald-600">
                {metrics.activeHospitals}
              </div>
            </div>
            <div className="rounded-xl border border-border bg-white p-4">
              <div className="text-xs font-semibold text-sub">Tạm ngừng</div>
              <div className="mt-1 text-2xl font-bold text-slate-600">
                {metrics.inactiveHospitals}
              </div>
            </div>
            <div className="rounded-xl border border-border bg-white p-4">
              <div className="text-xs font-semibold text-sub">Tổng khoa / buồng toàn viện</div>
              <div className="mt-1 text-2xl font-bold text-navy">
                {metrics.totalDepartments} / {metrics.totalRooms}
              </div>
              <div className="mt-0.5 text-[11px] text-sub">Bao gồm cả đơn vị tạm ngừng</div>
            </div>
          </div>
        )}

        {feedback && (
          <div
            role="status"
            className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-700"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{feedback}</span>
          </div>
        )}

        <section className="space-y-4 rounded-2xl border border-border bg-white p-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative w-full sm:w-80">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="search"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="Tìm mã cơ sở, tên hoặc địa chỉ..."
                aria-label="Tìm kiếm cơ sở y tế"
                className="h-9 w-full rounded-lg border border-border bg-canvas pr-3 pl-9 text-xs text-ink focus:border-primary focus:bg-white focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Lọc trạng thái cơ sở">
              {STATUS_TABS.map((tab) => {
                const active = statusFilter === tab.value;
                return (
                  <button
                    key={tab.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setStatusFilter(tab.value)}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                      active
                        ? 'border-primary bg-primary text-white'
                        : 'border-border bg-white text-sub hover:bg-slate-50 hover:text-ink'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          {hospitalsQuery.isPending ? (
            <p role="status" className="py-8 text-center text-sm text-sub">
              Đang tải danh sách cơ sở y tế...
            </p>
          ) : hospitalsQuery.isError ? (
            <div
              role="alert"
              className="flex flex-col items-center justify-center rounded-xl border border-rose-200 bg-rose-50 px-4 py-8 text-center"
            >
              <p className="text-sm font-semibold text-rose-700">
                {hospitalsQuery.error instanceof Error
                  ? hospitalsQuery.error.message
                  : 'Không thể tải danh sách cơ sở y tế.'}
              </p>
              <button
                type="button"
                onClick={() => void hospitalsQuery.refetch()}
                className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-primary px-3.5 py-2 text-xs font-semibold text-white hover:bg-primary-dark"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Thử lại</span>
              </button>
            </div>
          ) : items.length === 0 ? (
            <div className="py-10 text-center text-sm text-sub">
              Không tìm thấy cơ sở y tế phù hợp với điều kiện lọc hiện tại.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-border bg-canvas text-[11px] font-bold uppercase text-sub">
                    <th className="px-4 py-3">Mã cơ sở</th>
                    <th className="px-4 py-3">Tên cơ sở y tế</th>
                    <th className="px-4 py-3">Địa chỉ</th>
                    <th className="px-4 py-3">Quy mô</th>
                    <th className="px-4 py-3">Trạng thái</th>
                    <th className="px-4 py-3 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {items.map((item) => (
                    <tr key={item.id} className="hover:bg-slate-50/70">
                      <td className="whitespace-nowrap px-4 py-3 font-mono font-bold text-primary">
                        {item.hospitalCode}
                      </td>
                      <td className="px-4 py-3 font-semibold text-ink">
                        <div className="flex items-center gap-2">
                          <Building2
                            className="h-4 w-4 shrink-0 text-slate-400"
                            aria-hidden="true"
                          />
                          <span>{item.name}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-sub">
                        {item.address ? (
                          <span className="inline-flex items-center gap-1">
                            <MapPin
                              className="h-3.5 w-3.5 shrink-0 text-slate-400"
                              aria-hidden="true"
                            />
                            <span>{item.address}</span>
                          </span>
                        ) : (
                          'Chưa cập nhật'
                        )}
                      </td>
                      <td className="px-4 py-3 text-sub">
                        {item.departmentsCount > item.activeDepartmentsCount
                          ? `${item.activeDepartmentsCount}/${item.departmentsCount} khoa hoạt động`
                          : `${item.activeDepartmentsCount} khoa`}{' '}
                        • {item.activeRoomsCount} buồng • {item.activeStaffCount} nhân sự
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                            item.isActive
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {item.isActive ? 'Đang hoạt động' : 'Tạm ngừng'}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-2">
                          <Link
                            to={`/system-admin/hospitals/${item.id}/edit`}
                            className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 font-semibold text-navy hover:bg-slate-50"
                          >
                            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Chỉnh sửa</span>
                          </Link>
                          {item.isActive ? (
                            <button
                              type="button"
                              onClick={() => setDeactivateTarget(item)}
                              className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1.5 font-semibold text-rose-700 hover:bg-rose-50"
                            >
                              <PowerOff className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Ngừng hoạt động</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={reactivateMutation.isPending}
                              onClick={() => void handleReactivate(item)}
                              className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 px-2.5 py-1.5 font-semibold text-emerald-700 hover:bg-emerald-50 disabled:opacity-50"
                            >
                              <Power className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Kích hoạt lại</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </main>

      {deactivateTarget && (
        <DeactivateHospitalModal
          hospital={deactivateTarget}
          onDeactivated={(target) => {
            const msg = `Đã tạm ngừng hoạt động cơ sở ${target.name}.`;
            setFeedback(msg);
            toast.success(msg, 'Ngừng hoạt động cơ sở');
          }}
          onClose={() => setDeactivateTarget(null)}
        />
      )}
    </AdminPortalShell>
  );
}
