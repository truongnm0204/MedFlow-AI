// Bảng ký tự do backend sinh: 23456789BCFGHJKMNPQRSTVXZ (không nguyên âm, không D/W, bỏ 0/O/1/I/L)
// để bộ gõ tiếng Việt (Telex/VNI) không làm méo mã. Regex tìm mã ở BẤT KỲ đâu trong chuỗi:
// máy quét USB gõ cả URL `https://<domain>/s/RS-XXXXXXXXXX`, phần domain có thể bị bộ gõ làm méo.
export const SCAN_CODE_PATTERN = /(?:RS|AP|VS|DO)-[23456789BCFGHJKMNPQRSTVXZ]{10}/;

export const INVALID_SCAN_CODE_MESSAGE = 'Mã không hợp lệ. Hãy tắt bộ gõ tiếng Việt rồi quét lại';

/**
 * Trích mã phiếu từ chuỗi quét/dán. Chỉ lấy CODE theo regex, KHÔNG dùng URL quét được
 * (chống open redirect). Trả `null` khi không khớp.
 */
export function extractScanCode(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const match = raw.trim().toUpperCase().match(SCAN_CODE_PATTERN);
  return match ? match[0] : null;
}
