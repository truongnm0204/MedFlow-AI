import type { ReactNode } from 'react';

import { AdminPortalShell } from '@/shared/components/layout/admin-portal-shell';

import { DoctorCatalogTabs } from './doctor-catalog-tabs';

interface AdminDoctorShellProps {
  children: ReactNode;
  showTabs?: boolean;
}

/** Shared hospital administration chrome from the doctor Figma frames. */
export function AdminDoctorShell({ children, showTabs = false }: AdminDoctorShellProps) {
  return (
    <AdminPortalShell
      showTabs={showTabs}
      activeTab="Bác sĩ & Nhân sự Y tế"
      breadcrumbText="Danh mục Bác sĩ"
      breadcrumbLink="/admin/doctors"
    >
      <DoctorCatalogTabs />
      {children}
    </AdminPortalShell>
  );
}
