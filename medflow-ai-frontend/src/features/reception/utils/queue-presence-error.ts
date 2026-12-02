import { getErrorMessage } from '@/shared/lib/get-error-message';

export const QUEUE_PRESENCE_REQUIRED_CODE = 'QUEUE_PRESENCE_REQUIRED';
export const QUEUE_PRESENCE_REQUIRED_MESSAGE = 'Cần xác nhận có mặt trước khi gọi.';

interface ProblemDetailsWithCode {
  code?: unknown;
  detail?: unknown;
  error?: unknown;
  message?: unknown;
  title?: unknown;
}

interface ErrorWithResponse {
  response?: { status?: number; data?: unknown };
}

/**
 * BE trả 409 kèm ProblemDetails.code = `QUEUE_PRESENCE_REQUIRED` khi gọi lượt AUTO_RETURN
 * chưa được xác nhận có mặt. Code là hợp đồng ổn định; message chỉ còn là fallback legacy
 * cho BE cũ chưa gắn code (khi đó nhận diện qua chuỗi "chưa xác nhận có mặt").
 */
export function isQueuePresenceRequiredError(error: unknown): boolean {
  const errorRecord =
    error !== null && typeof error === 'object' ? (error as ErrorWithResponse) : null;
  const data = errorRecord?.response?.data;
  const problem =
    data !== null && typeof data === 'object' ? (data as ProblemDetailsWithCode) : null;
  const code = problem?.code;

  if (typeof code === 'string' && code.length > 0) {
    return code === QUEUE_PRESENCE_REQUIRED_CODE;
  }
  return /chưa xác nhận có mặt/i.test(getErrorMessage(error, ''));
}

export function resolveQueuePresenceErrorMessage(error: unknown, fallback: string): string {
  return isQueuePresenceRequiredError(error)
    ? QUEUE_PRESENCE_REQUIRED_MESSAGE
    : getErrorMessage(error, fallback);
}
