import { apiClient } from '@/shared/lib/axios';

import { normalizeMyDiagnosticAssignment } from '../lib/diagnostic-assignment';
import type { MyDiagnosticAssignment } from '../types/diagnostic-room-scope.types';

/**
 * Contract chốt (Item 171 QĐ1): `GET /diagnostic/me/assignment` trả danh sách điểm
 * phục vụ được phân công. Lỗi phải hiển thị lỗi thật; không thay bằng mock/fallback
 * dữ liệu toàn khoa.
 */
export async function fetchMyDiagnosticAssignmentApi(): Promise<MyDiagnosticAssignment> {
  const { data } = await apiClient.get<unknown>('/diagnostic/me/assignment');
  return normalizeMyDiagnosticAssignment(data);
}
