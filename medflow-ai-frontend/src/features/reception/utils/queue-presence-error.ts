import { getErrorMessage } from '@/shared/lib/get-error-message';

export const QUEUE_PRESENCE_REQUIRED_MESSAGE = 'Cần xác nhận có mặt trước khi gọi.';

/**
 * BE trả 409 `[PATIENT_NOT_PRESENT] ... chưa xác nhận có mặt ...` khi gọi lượt AUTO_RETURN
 * chưa được xác nhận có mặt. Message là dấu hiệu ổn định nhất vì ProblemDetails không tách code.
 */
export function isQueuePresenceRequiredError(error: unknown): boolean {
  return /chưa xác nhận có mặt/i.test(getErrorMessage(error, ''));
}

export function resolveQueuePresenceErrorMessage(error: unknown, fallback: string): string {
  return isQueuePresenceRequiredError(error)
    ? QUEUE_PRESENCE_REQUIRED_MESSAGE
    : getErrorMessage(error, fallback);
}
