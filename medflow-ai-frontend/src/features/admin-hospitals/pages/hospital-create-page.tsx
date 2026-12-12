import { AdminPortalShell } from '@/shared/components/layout/admin-portal-shell';

import { HospitalForm } from '../components/hospital-form';
import { useCreateAdminHospitalMutation } from '../hooks/use-admin-hospitals';

export function HospitalCreatePage() {
  const createMutation = useCreateAdminHospitalMutation();

  return (
    <AdminPortalShell
      activeTab="Quản lý Cơ sở y tế"
      breadcrumbs={[
        { label: 'Tổng quan hệ thống', href: '/system-admin' },
        { label: 'Quản lý Cơ sở y tế', href: '/system-admin/hospitals' },
        { label: 'Thêm cơ sở mới' },
      ]}
    >
      <main className="mx-auto max-w-[1280px] px-6 pt-6 pb-8">
        <h1 className="text-2xl font-bold text-navy">Thêm cơ sở y tế mới</h1>
        <p className="mb-6 text-sm text-sub">
          Khai báo mã cơ sở, tên hiển thị, địa chỉ và trạng thái vận hành ban đầu
        </p>

        <HospitalForm
          mode="create"
          submitLabel="Tạo cơ sở y tế"
          isPending={createMutation.isPending}
          onSubmitForm={async (values) => {
            await createMutation.mutateAsync({
              hospitalCode: values.hospitalCode,
              name: values.name,
              address: values.address || null,
              isActive: values.status === 'ACTIVE',
            });
          }}
        />
      </main>
    </AdminPortalShell>
  );
}
