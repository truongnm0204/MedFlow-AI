const VERSION_MARKERS: RegExp[] = [
  /\s*\(v\d+\)/gi,
  /,?\s*phiên bản (?:kết quả )?v\d+/gi,
  /\s*\(?state[_\s-]?version\s*[:=]?\s*\d+\)?/gi,
];

/**
 * Ẩn mã kỹ thuật (v1/v2, stateVersion) khỏi thông báo hiển thị cho người dùng.
 * Message gốc vẫn giữ nguyên ở tầng API/log.
 */
export function sanitizeDiagnosticMessage(message: string): string {
  let sanitized = message;
  for (const marker of VERSION_MARKERS) {
    sanitized = sanitized.replace(marker, '');
  }
  return sanitized
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([.,;:])/g, '$1')
    .trim();
}
