import { useMemo } from 'react';

import { useDiagnosticServiceList } from '@/features/admin-services/hooks/use-diagnostic-services';
import { useAdminStaffAccounts } from '@/features/admin-staff/hooks/use-staff-accounts';

import type { AssignmentOption } from '../types/diagnostic-staff-assignment.types';

/** Điểm dịch vụ/phòng CLS lấy từ catalog admin hiện có (không dùng mock). */
export function useDiagnosticAssignmentServicePointOptions() {
  const query = useDiagnosticServiceList({ page: 1, pageSize: 100 });

  const options = useMemo<AssignmentOption[]>(() => {
    const byId = new Map<number, AssignmentOption>();
    for (const service of query.data?.data ?? []) {
      for (const point of service.servicePoints ?? []) {
        if (byId.has(point.servicePointId)) continue;
        const roomSuffix = point.roomCode ? ` • ${point.roomCode}` : '';
        byId.set(point.servicePointId, {
          value: String(point.servicePointId),
          label: `${point.name}${roomSuffix}`,
        });
      }
    }
    return Array.from(byId.values()).sort((a, b) => a.label.localeCompare(b.label, 'vi'));
  }, [query.data?.data]);

  return { ...query, options };
}

/** Nhân viên lấy từ danh sách tài khoản admin hiện có, chỉ nhân sự đang hoạt động. */
export function useDiagnosticAssignmentStaffOptions() {
  const query = useAdminStaffAccounts();

  const options = useMemo<AssignmentOption[]>(() => {
    return (query.data?.items ?? [])
      .filter((item) => item.status === 'ACTIVE')
      .map((item) => ({
        value: String(item.staffId),
        label: `${item.code} • ${item.fullName}${item.department ? ` (${item.department})` : ''}`,
      }));
  }, [query.data?.items]);

  return { ...query, options };
}
