import type { ExaminationQueueEntryDto } from '../types/examination-queue.types';

/** BE additive `presenceConfirmed`: chỉ nhận boolean thật; vắng/sai kiểu -> `null` (legacy). */
export function normalizePresenceConfirmed(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null;
}

/**
 * Lượt quay lại chưa được gọi vì thiếu xác nhận có mặt.
 * Field thật `presenceConfirmed` là nguồn chính; chỉ payload legacy thiếu field (`null`)
 * mới fallback theo `presenceStatus`.
 */
export function isReturnQueuePresencePending(
  entry: Pick<ExaminationQueueEntryDto, 'queueType' | 'presenceStatus' | 'presenceConfirmed'>,
): boolean {
  if (entry.queueType !== 'RETURN_CONSULTATION') return false;
  if (entry.presenceConfirmed === false) return true;
  if (entry.presenceConfirmed === true) return false;
  return entry.presenceStatus !== 'PRESENT';
}
