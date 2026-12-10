import { Link, useParams } from 'react-router-dom';

import { AdminPortalShell } from '@/shared/components/layout/admin-portal-shell';

import { HospitalForm } from '../components/hospital-form';
import {
  useAdminHospitalDetail,
  useUpdateAdminHospitalMutation,
} from '../hooks/use-admin-hospitals';

export function HospitalEditPage() {
  const { id } = useParams<{ id: string }>();
  const detailQuery = useAdminHospitalDetail(id);
  const updateMutation = useUpdateAdminHospitalMutation();
  const hospital = detailQuery.data;

  return (
    <AdminPortalShell
      activeTab="Quản lý Cơ sở y tế"
      breadcrumbs={[
        { label: 'Tổng quan hệ thống', href: '/system-admin' },
        { label: 'Quản lý Cơ sở y tế', href: '/system-admin/hospitals' },
        { label: 'Chỉnh sửa cơ sở y tế' },
      ]}
    >
      <main className="mx-auto max-w-[1280px] px-6 pt-6 pb-8">
        <h1 className="text-2xl font-bold text-navy">Chỉnh sửa cơ sở y tế</h1>
        <p className="mb-6 text-sm text-sub">
          Cập nhật mã cơ sở, tên cơ sở, địa chỉ và trạng thái hoạt động
        </p>

        {detailQuery.isPending ? (
          <p role="status" className="text-sm text-sub">
            Đang tải thông tin cơ sở y tế...
          </p>
        ) : detailQuery.isError || !hospital ? (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-700"
          >
            {detailQuery.error instanceof Error
              ? detailQuery.error.message
              : `Không tìm thấy cơ sở y tế #${id}.`}{' '}
            <Link to="/system-admin/hospitals" className="font-semibold text-primary underline">
              Quay lại danh sách cơ sở
            </Link>
          </div>
        ) : (
          <HospitalForm
            key={hospital.id}
            mode="edit"
            submitLabel="Lưu thay đổi"
            isPending={updateMutation.isPending}
            initialValues={{
              hospitalCode: hospital.hospitalCode,
              name: hospital.name,
              address: hospital.address ?? '',
              status: hospital.isActive ? 'ACTIVE' : 'INACTIVE',
            }}
            onSubmitForm={async (values) => {
              await updateMutation.mutateAsync({
                id: hospital.id,
                payload: {
                  hospitalCode: values.hospitalCode,
                  name: values.name,
                  address: values.address || null,
                  isActive: values.status === 'ACTIVE',
                },
              });
            }}
          />
        )}
      </main>
    </AdminPortalShell>
  );
}
