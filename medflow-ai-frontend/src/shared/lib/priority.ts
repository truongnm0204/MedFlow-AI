import { getNow } from '@/shared/lib/server-clock';

/** Contract A2: 7 giá trị ưu tiên tiếp nhận, gửi/nhận đúng chuỗi máy đọc. */
export const PRIORITY_VALUES = [
  'NORMAL',
  'ELDERLY',
  'PREGNANT',
  'CHILD_UNDER_6',
  'DISABLED_SEVERE',
  'DISABLED_VERY_SEVERE',
  'MERITORIOUS',
] as const;

export type PriorityCode = (typeof PRIORITY_VALUES)[number];

export const PRIORITY_FILTER_VALUES = ['ALL', ...PRIORITY_VALUES] as const;

export type PriorityFilter = (typeof PRIORITY_FILTER_VALUES)[number];

/** Nhãn tiếng Việt dùng chung cho mọi màn hình (check-in, walk-in, hàng đợi, phân buồng). */
export const PRIORITY_LABELS: Record<PriorityCode, string> = {
  NORMAL: 'Bình thường',
  ELDERLY: 'Người cao tuổi',
  PREGNANT: 'Phụ nữ có thai',
  CHILD_UNDER_6: 'Trẻ em dưới 6 tuổi',
  DISABLED_SEVERE: 'Người khuyết tật nặng',
  DISABLED_VERY_SEVERE: 'Người khuyết tật đặc biệt nặng',
  MERITORIOUS: 'Người có công với cách mạng',
};

export const PRIORITY_DESCRIPTIONS: Record<PriorityCode, string> = {
  NORMAL: 'Xếp slot tiêu chuẩn theo hàng đợi',
  ELDERLY: 'Ưu tiên người từ 75 tuổi trở lên',
  PREGNANT: 'Ưu tiên phụ nữ đang mang thai',
  CHILD_UNDER_6: 'Ưu tiên trẻ em dưới 6 tuổi',
  DISABLED_SEVERE: 'Ưu tiên người khuyết tật nặng',
  DISABLED_VERY_SEVERE: 'Ưu tiên người khuyết tật đặc biệt nặng',
  MERITORIOUS: 'Ưu tiên người có công với cách mạng',
};

/** Mọi nhóm khác NORMAL cùng một tier ưu tiên và đều bắt buộc xác minh giấy tờ. */
export function isElevatedPriority(priority: PriorityCode): boolean {
  return priority !== 'NORMAL';
}

export function isPriorityCode(value: string): value is PriorityCode {
  return (PRIORITY_VALUES as readonly string[]).includes(value);
}

/** Tone badge dùng chung cho mọi màn hình hiển thị mức ưu tiên tiếp nhận. */
export type PriorityTone = 'slate' | 'amber' | 'sky' | 'emerald' | 'rose';

export const PRIORITY_TONES: Readonly<Record<PriorityCode, PriorityTone>> = {
  NORMAL: 'slate',
  ELDERLY: 'amber',
  PREGNANT: 'sky',
  CHILD_UNDER_6: 'sky',
  DISABLED_SEVERE: 'rose',
  DISABLED_VERY_SEVERE: 'rose',
  MERITORIOUS: 'emerald',
};

/** Chuẩn hóa mã máy đọc; giá trị lạ giữ nguyên để hiển thị thô thay vì crash. */
export function normalizePriorityCode(value: string | null | undefined): string {
  return (value ?? '').trim().toUpperCase().replace(/[- ]/g, '_');
}

/**
 * Nhãn ưu tiên an toàn: mã đã biết -> nhãn tiếng Việt, mã lạ -> chính mã thô.
 */
export function priorityLabelOrRaw(value: string | null | undefined): string {
  const key = normalizePriorityCode(value);
  if (!key) return 'Không xác định';
  return isPriorityCode(key) ? PRIORITY_LABELS[key] : (value?.trim() ?? key);
}

/** Badge ưu tiên an toàn cho dữ liệu Backend có thể chứa mã mới/chưa map. */
export function resolvePriorityBadge(value: string | null | undefined): {
  label: string;
  tone: PriorityTone;
} {
  const key = normalizePriorityCode(value);
  if (isPriorityCode(key)) {
    return { label: PRIORITY_LABELS[key], tone: PRIORITY_TONES[key] };
  }
  return { label: priorityLabelOrRaw(value), tone: 'slate' };
}

/** Thứ tự phục vụ: nhóm ưu tiên (0) trước nhóm thường (1). */
export const PRIORITY_SORT_RANK: Readonly<Record<PriorityCode, number>> = {
  NORMAL: 1,
  ELDERLY: 0,
  PREGNANT: 0,
  CHILD_UNDER_6: 0,
  DISABLED_SEVERE: 0,
  DISABLED_VERY_SEVERE: 0,
  MERITORIOUS: 0,
};

/** Trẻ dưới 6 tuổi theo năm sinh (BE tự gợi ý CHILD_UNDER_6 khi < 6 tuổi). */
export function isChildUnderSix(
  birthYear: number | null | undefined,
  referenceYear: number = getNow().getFullYear(),
): boolean {
  if (birthYear === null || birthYear === undefined || !Number.isFinite(birthYear)) {
    return false;
  }
  const age = referenceYear - birthYear;
  return age >= 0 && age < 6;
}
