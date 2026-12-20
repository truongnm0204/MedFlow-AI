/**
 * Nhận diện giá trị PHỦ ĐỊNH trong ô dị ứng/tiền sử dị ứng.
 *
 * Backend không trả cờ boolean `hasAllergies` riêng — `AllergiesSummary` là chuỗi tự do do
 * người dùng nhập, nên FE phải parse chuỗi: khi giá trị mang nghĩa phủ định ("Không dị ứng
 * thuốc", "không có", "chưa ghi nhận", "no", "none"...), bệnh nhân được coi như KHÔNG có
 * dị ứng cần cảnh báo và mọi cảnh báo đỏ phải tắt.
 *
 * Chuỗi được normalize trước khi so khớp: lowercase + bỏ dấu tiếng Việt (NFD) + gom khoảng
 * trắng, nên khớp được cả biến thể có dấu lẫn không dấu.
 */

/** Cụm từ phủ định sau khi normalize (không dấu, lowercase). */
const NEGATION_TOKENS = [
  'khong', // "không", "không có", "không dị ứng", "không có dị ứng", "không ghi nhận"
  'chua ghi nhan',
  'chua cap nhat',
  'chua xac dinh',
  'no', // tiếng Anh: "no", "no allergy", "no known allergy"
  'none',
  'negative',
] as const;

// Strip combining diacritics U+0300–U+036F (dấu tiếng Việt sau normalize NFD).
// Viết bằng escape để tránh phụ thuộc encoding của file nguồn.
const COMBINING_DIACRITICS = /[\u0300-\u036f]/g;

function normalizeAllergyText(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(COMBINING_DIACRITICS, '')
    .replace(/đ/g, 'd') // đ/Đ không phải combining mark trong NFD
    .replace(/[^a-z0-9\s]/g, ' ') // dấu câu → khoảng trắng
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * `true` khi chuỗi dị ứng thực chất là giá trị phủ định (không có dị ứng),
 * `false` khi là dị ứng thật (tên thuốc/chất gây dị ứng) hoặc giá trị khác.
 * Chuỗi rỗng/null được xử lý ở `hasSignificantAllergy`, không phải ở đây.
 */
export function isNegativeAllergyText(raw: string | null | undefined): boolean {
  if (!raw?.trim()) return false;
  const normalized = normalizeAllergyText(raw);
  if (!normalized) return false;
  return NEGATION_TOKENS.some(
    (token) => normalized === token || normalized.startsWith(`${token} `),
  );
}

/**
 * `true` khi chuỗi dị ứng là dị ứng THẬT cần cảnh báo đỏ:
 * có nội dung và không phải giá trị phủ định.
 */
export function hasSignificantAllergy(raw: string | null | undefined): boolean {
  if (!raw?.trim()) return false;
  return !isNegativeAllergyText(raw);
}
