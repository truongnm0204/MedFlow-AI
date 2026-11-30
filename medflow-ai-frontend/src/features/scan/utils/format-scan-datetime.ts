/** Hiển thị mốc thời gian phiếu (ISO/không Z) theo giờ Việt Nam; giá trị hỏng trả nguyên chuỗi. */
export function formatScanDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}
