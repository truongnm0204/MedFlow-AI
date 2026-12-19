import { getNow } from './server-clock';

/**
 * Hiển thị giữ chỗ hàng đợi + giờ dự kiến được gọi (contract giữ chỗ CLS / quay lại bác sĩ).
 *
 * Contract BE (đọc defensive — field có thể chưa deploy):
 * - `estimatedCallAt`: string ISO 8601 nullable — giờ dự kiến được gọi (null khi chưa vào hàng).
 * - `holdExpiresAt`: string ISO 8601 nullable — hết hạn giữ chỗ; null khi chưa/đã hết giữ chỗ.
 *
 * "Đang giữ chỗ" suy ra khi `holdExpiresAt !== null` VÀ `now < holdExpiresAt`.
 * `now` mặc định là giờ server (`getNow()`), KHÔNG `new Date()` thuần.
 */

function parseIso(value: string | null | undefined): Date | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/** true khi đang trong thời gian giữ chỗ: holdExpiresAt có giá trị và chưa quá hạn. */
export function isHoldingNow(
  holdExpiresAt: string | null | undefined,
  now: Date = getNow(),
): boolean {
  const expires = parseIso(holdExpiresAt);
  if (!expires) return false;
  return now.getTime() < expires.getTime();
}

/** Format HH:mm giờ Việt Nam (`Asia/Ho_Chi_Minh`); ISO lỗi/không parse được trả null. */
function formatVietnamTime(iso: string | null | undefined): string | null {
  const parsed = parseIso(iso);
  if (!parsed) return null;
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(parsed);
}

/** "HH:mm" hết hạn giữ chỗ theo giờ VN; null khi field thiếu hoặc không parse được. */
export function formatHoldExpiresLabel(holdExpiresAt: string | null | undefined): string | null {
  return formatVietnamTime(holdExpiresAt);
}

/** "HH:mm" giờ dự kiến được gọi theo giờ VN; null khi field thiếu hoặc không parse được. */
export function formatEstimatedCallLabel(
  estimatedCallAt: string | null | undefined,
): string | null {
  return formatVietnamTime(estimatedCallAt);
}

/**
 * Nhãn hiển thị cho một dòng hàng đợi / chỉ định / phiếu hẹn.
 * Trả null cho từng field khi BE chưa trả — UI không render gì trong trường hợp đó.
 */
export function resolveHoldDisplay(
  source: { estimatedCallAt?: string | null; holdExpiresAt?: string | null },
  now: Date = getNow(),
): { estimatedCallLabel: string | null; holdExpiresLabel: string | null } {
  return {
    estimatedCallLabel: formatEstimatedCallLabel(source.estimatedCallAt),
    holdExpiresLabel: isHoldingNow(source.holdExpiresAt, now)
      ? formatHoldExpiresLabel(source.holdExpiresAt)
      : null,
  };
}
