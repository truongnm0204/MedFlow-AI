/**
 * Tiện ích ngày sinh độc lập locale: hiển thị/nhập `dd/MM/yyyy` cố định,
 * luôn gửi API dạng ISO `yyyy-MM-dd`. Tránh việc `<input type="date">` hiển thị
 * theo locale trình duyệt (en-US = MM/dd) gây đảo ngày/tháng cho người dùng.
 */

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const VN_RE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;

/** Kiểm tra chuỗi ISO `yyyy-MM-dd` có phải ngày hợp lệ theo lịch (chặn 31/02, tháng 13...). */
export function isValidIsoDate(iso: string): boolean {
  const match = ISO_RE.exec(iso);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

/** ISO `yyyy-MM-dd` -> `dd/MM/yyyy`. Trả về '' nếu không phải ISO hợp lệ. */
export function formatIsoToVn(iso: string): string {
  const match = ISO_RE.exec(iso.trim());
  if (!match || !isValidIsoDate(iso.trim())) return '';
  return `${match[3]}/${match[2]}/${match[1]}`;
}

/** `dd/MM/yyyy` -> ISO `yyyy-MM-dd`. Trả về null nếu sai/không phải ngày hợp lệ. */
export function parseVnToIso(vn: string): string | null {
  const match = VN_RE.exec(vn.trim());
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return isValidIsoDate(iso) ? iso : null;
}

/** Chuỗi gõ được che dấu `/`: giữ 8 chữ số, chèn `/` sau ngày và tháng. */
export function maskVnDateInput(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}/${digits.slice(2)}`;
  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
}

/** ISO hợp lệ -> 'Ngày 2 tháng 4 năm 2004' (bỏ số 0 đứng đầu). '' nếu sai. */
export function formatIsoToVnLong(iso: string): string {
  const match = ISO_RE.exec(iso.trim());
  if (!match || !isValidIsoDate(iso.trim())) return '';
  return `Ngày ${Number(match[3])} tháng ${Number(match[2])} năm ${match[1]}`;
}
