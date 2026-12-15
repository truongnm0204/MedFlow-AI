import axios from 'axios';
import { z } from 'zod';

const AI_UNAVAILABLE_MESSAGE = 'Trợ lý tạm thời không khả dụng, vui lòng thử lại sau.';
const AI_RATE_LIMITED_MESSAGE = 'Bạn đang hỏi quá nhanh, vui lòng thử lại sau.';
const AI_UNAUTHORIZED_MESSAGE = 'Bạn cần đăng nhập tài khoản bệnh nhân để sử dụng trợ lý AI.';
const AI_NETWORK_MESSAGE = 'Không kết nối được máy chủ. Vui lòng kiểm tra mạng và thử lại.';
const AI_TIMEOUT_MESSAGE = 'Trợ lý đang trả lời chậm, vui lòng thử lại.';

const aiProblemDetailsSchema = z.object({
  code: z.string().optional(),
  detail: z.string().optional(),
  title: z.string().optional(),
  message: z.string().optional(),
  error: z.string().optional(),
});

function readAiProblemDetails(error: unknown) {
  if (!axios.isAxiosError(error)) return null;
  const parsed = aiProblemDetailsSchema.safeParse(error.response?.data);
  return parsed.success ? parsed.data : null;
}

/**
 * Thông điệp lỗi hiển thị trong khung chat:
 * - Ưu tiên `error.response.data.code` (429/401/403) trước, rồi detail tiếng Việt của BE.
 * - 503/404/lỗi chung → "Trợ lý tạm thời không khả dụng" (BE chưa ship endpoint).
 */
export function resolveAiChatErrorMessage(error: unknown): string {
  if (!axios.isAxiosError(error)) {
    return AI_UNAVAILABLE_MESSAGE;
  }

  const status = error.response?.status;
  const details = readAiProblemDetails(error);
  const code = details?.code?.trim() ?? '';
  const detail =
    details?.detail?.trim() || details?.message?.trim() || details?.error?.trim() || '';

  // Hết giờ (client-side abort, không có response): nhận diện trước các nhánh chung.
  if (
    error.code === 'ECONNABORTED' ||
    (typeof error.message === 'string' && error.message.toLowerCase().includes('timeout'))
  ) {
    return AI_TIMEOUT_MESSAGE;
  }

  if (status === 429 || code === 'AI_RATE_LIMITED' || code === 'RATE_LIMITED') {
    return AI_RATE_LIMITED_MESSAGE;
  }

  if (status === 401 || status === 403) {
    return AI_UNAUTHORIZED_MESSAGE;
  }

  if (status === 503) {
    // AI lỗi/tắt: ưu tiên ProblemDetails tiếng Việt BE trả, fallback thông điệp chung.
    return detail || AI_UNAVAILABLE_MESSAGE;
  }

  if (error.code === 'ERR_NETWORK' || !error.response) {
    return AI_NETWORK_MESSAGE;
  }

  if (status === 400 && detail) {
    return detail;
  }

  return AI_UNAVAILABLE_MESSAGE;
}
