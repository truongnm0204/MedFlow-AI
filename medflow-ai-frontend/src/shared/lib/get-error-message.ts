import { AxiosError } from 'axios';

import { parseRetryAfterMs } from './axios';

interface ProblemDetails {
  title?: string;
  detail?: string;
  error?: string;
  message?: string;
  errors?: Record<string, string[]>;
}

function extractRetryAfterSeconds(error: AxiosError): number | null {
  const headers = error.response?.headers as Record<string, unknown> | undefined;
  const raw = headers?.['retry-after'] ?? headers?.['Retry-After'];
  const ms = parseRetryAfterMs(raw);
  if (ms === null || ms <= 0) return null;
  return Math.max(1, Math.ceil(ms / 1_000));
}

/**
 * Rút chi tiết lỗi từ ProblemDetails/Error. Trả `null` khi axios error không kèm body
 * (ví dụ 404 do endpoint chưa merge) để caller hiển thị thông điệp nghiệp vụ của mình.
 */
export function getErrorDetail(error: unknown): string | null {
  if (error instanceof AxiosError) {
    const data = error.response?.data as ProblemDetails | string | undefined;
    if (typeof data === 'string' && data.length < 200) return data;
    if (data && typeof data === 'object') {
      return data.detail ?? data.error ?? data.message ?? data.title ?? null;
    }
    if (error.code === 'ERR_NETWORK')
      return 'Không kết nối được máy chủ. Kiểm tra backend đã chạy chưa.';
    return null;
  }
  if (error instanceof AggregateError)
    return 'Không kết nối được máy chủ. Kiểm tra backend đã chạy chưa.';
  return error instanceof Error && error.message ? error.message : null;
}

/** Thông điệp mặc định cho lỗi hệ thống 5xx — lễ tân/người dùng đọc được, không lộ nội bộ axios. */
export const SERVER_ERROR_FALLBACK_MESSAGE = 'Lỗi hệ thống, vui lòng thử lại.';

/**
 * Rút message hiển thị từ axios error (backend trả ProblemDetails).
 * 5xx: ưu tiên `detail/error/message/title` trong body nếu có; body rỗng/HTML/ngắn không
 * hợp lệ → thông điệp hệ thống tiếng Việt, TUYỆT ĐỐI không trả chuỗi rỗng hay message kỹ thuật
 * của axios ("server error", "Request failed with status code 500") vì modal sẽ không hiện gì.
 */
export function getErrorMessage(
  error: unknown,
  fallback = 'Đã có lỗi xảy ra. Vui lòng thử lại.',
): string {
  if (error instanceof AxiosError) {
    if (error.response?.status === 429) {
      const retryAfterSeconds = extractRetryAfterSeconds(error);
      if (retryAfterSeconds !== null) {
        return `Bạn đã thực hiện quá nhiều yêu cầu. Vui lòng thử lại sau ${retryAfterSeconds} giây.`;
      }
    }

    const status = error.response?.status ?? 0;
    const data = error.response?.data as ProblemDetails | string | undefined;
    if (typeof data === 'string' && data.trim().length > 0 && data.length < 200) return data;
    if (data && typeof data === 'object') {
      if (data.detail) return data.detail;
      if (data.error) return data.error;
      if (data.message) return data.message;
      if (data.title) return data.title;
      const first = data.errors && Object.values(data.errors)[0]?.[0];
      if (first) return first;
    }
    if (error.code === 'ERR_NETWORK')
      return 'Không kết nối được máy chủ. Kiểm tra backend đã chạy chưa.';
    if (status === 429) return 'Bạn đã thực hiện quá nhiều yêu cầu. Vui lòng thử lại sau.';
    // 5xx không có detail đọc được: không bao giờ trả axios message hay chuỗi rỗng.
    if (status >= 500) return SERVER_ERROR_FALLBACK_MESSAGE;
    // Các lỗi khác (4xx không body): message axios thường vô nghĩa với người dùng → fallback.
    if (error.response) return fallback;
  }
  if (error instanceof AggregateError)
    return 'Không kết nối được máy chủ. Kiểm tra backend đã chạy chưa.';
  if (error instanceof AxiosError) return fallback;
  return error instanceof Error && error.message ? error.message : fallback;
}
