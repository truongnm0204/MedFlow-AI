import { apiClient } from '@/shared/lib/axios';

import type { MyDiagnosticAssignment } from '../types/diagnostic-room-scope.types';

/**
 * PROVISIONAL contract — owner chốt 02/12.
 * `GET /diagnostic/me/assignment` chưa merge ở backend. Khi endpoint chưa sẵn sàng, caller phải
 * hiển thị lỗi thật; không thay bằng mock/fallback dữ liệu toàn khoa.
 */
export async function fetchMyDiagnosticAssignmentApi(): Promise<MyDiagnosticAssignment> {
  const { data } = await apiClient.get<MyDiagnosticAssignment>('/diagnostic/me/assignment');
  return data;
}
