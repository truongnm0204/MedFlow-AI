import { AxiosError } from 'axios';

import { getErrorMessage } from '@/shared/lib/get-error-message';

/**
 * Map lỗi màn rà soát visit chưa hoàn tất (#1006) theo `error.response.data.code` trước,
 * sau đó status HTTP — 400 filter sai, 403 sai vai trò/không thuộc cơ sở.
 */
export function resolveVisitReviewErrorMessage(error: unknown): string {
  if (error instanceof AxiosError) {
    const data = error.response?.data as { code?: unknown } | undefined;
    const code = data && typeof data === 'object' ? data.code : undefined;

    if (typeof code === 'string' && code) {
      if (code === 'VISIT_REVIEW_INVALID_STATUS' || code === 'INVALID_STATUS_FILTER') {
        return 'Bộ lọc trạng thái không hợp lệ. Vui lòng chọn trạng thái chưa kết thúc.';
      }
      if (code === 'VISIT_REVIEW_FORBIDDEN' || code === 'OUT_OF_FACILITY_SCOPE') {
        return 'Bạn không có quyền rà soát lượt khám của cơ sở này.';
      }
    }

    if (error.response?.status === 400) {
      return 'Bộ lọc rà soát không hợp lệ. Vui lòng kiểm tra lại trạng thái và phân trang.';
    }
    if (error.response?.status === 403) {
      return 'Tài khoản chưa được cấp quyền rà soát lượt khám tại cơ sở này.';
    }
  }
  return getErrorMessage(error, 'Không thể tải danh sách rà soát. Vui lòng thử lại.');
}
