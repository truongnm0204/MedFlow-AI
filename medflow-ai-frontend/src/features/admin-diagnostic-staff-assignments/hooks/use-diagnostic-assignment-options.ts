import { useQuery } from '@tanstack/react-query';

import { fetchDiagnosticStaffAssignmentOptionsApi } from '../api/diagnostic-staff-assignment.api';

import type { AssignmentOption } from '../types/diagnostic-staff-assignment.types';

/** Điểm dịch vụ/phòng CLS lấy từ catalog admin hiện có (không dùng mock). */
export function useDiagnosticAssignmentServicePointOptions() {
  const query = useDiagnosticAssignmentOptions();
  const options = (query.data?.servicePoints ?? []).map((point) => ({
    value: String(point.servicePointId),
    label: `${point.name}${point.roomCode ? ` • ${point.roomCode}` : ''}`,
  }));
  return { ...query, options };
}

/** Nhân viên lấy từ danh sách tài khoản admin hiện có, chỉ nhân sự đang hoạt động. */
export function useDiagnosticAssignmentStaffOptions() {
  const query = useDiagnosticAssignmentOptions();
  const options = (query.data?.staff ?? []).map((member) => ({
    value: String(member.staffId),
    label: `${member.staffCode} • ${member.fullName}${member.departmentName ? ` (${member.departmentName})` : ''}`,
  }));
  return { ...query, options };
}

function useDiagnosticAssignmentOptions() {
  return useQuery({
    queryKey: ['admin', 'diagnostic-staff-assignment-options'],
    queryFn: fetchDiagnosticStaffAssignmentOptionsApi,
    staleTime: 30_000,
  });
}
