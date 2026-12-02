import { apiClient } from '@/shared/lib/axios';

import type { MyDiagnosticAssignment } from '../types/diagnostic-room-scope.types';

/**
 * Contract đã merge ở backend (BE 3d32f40): `GET /diagnostic/me/assignment`.
 * Lỗi phải hiển thị lỗi thật; không thay bằng mock/fallback dữ liệu toàn khoa.
 */
export async function fetchMyDiagnosticAssignmentApi(): Promise<MyDiagnosticAssignment> {
  const { data } = await apiClient.get<MyDiagnosticAssignment>('/diagnostic/me/assignment');
  return data;
}
