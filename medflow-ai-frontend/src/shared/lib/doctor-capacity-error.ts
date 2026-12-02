import axios from 'axios';
import { z } from 'zod';

/**
 * Mã lỗi công suất bác sĩ do BE trả trong ProblemDetails (`error.response.data.code`).
 * Chỉ hiển thị thông điệp riêng khi API thực sự trả code; các lỗi khác giữ nguyên luồng cũ.
 */
export const DOCTOR_CAPACITY_ERROR_MESSAGES: Readonly<Record<string, string>> = {
  DOCTOR_DAILY_CAPACITY_REACHED:
    'Bác sĩ đã đạt giới hạn BN trong ngày. Vui lòng chọn bác sĩ hoặc ngày khác.',
  DOCTOR_SHIFT_CAPACITY_REACHED:
    'Bác sĩ đã đạt giới hạn BN trong ca. Vui lòng chọn ca hoặc bác sĩ khác.',
};

const problemDetailsSchema = z.object({
  code: z.string().optional(),
  errorCode: z.string().optional(),
  detail: z.string().optional(),
});

function readProblemDetails(error: unknown) {
  if (!axios.isAxiosError(error)) return null;
  const parsed = problemDetailsSchema.safeParse(error.response?.data);
  return parsed.success ? parsed.data : null;
}

export function getDoctorCapacityErrorCode(error: unknown): string | null {
  const details = readProblemDetails(error);
  if (!details) return null;
  return details.code?.trim() || details.errorCode?.trim() || null;
}

/**
 * Ưu tiên `detail` tiếng Việt của BE (đã kèm số đã dùng/giới hạn);
 * fallback message theo code khi BE không gửi detail.
 */
export function resolveDoctorCapacityError(error: unknown): string | null {
  const details = readProblemDetails(error);
  if (!details) return null;

  const code = details.code?.trim() || details.errorCode?.trim();
  if (!code) return null;

  const fallback = DOCTOR_CAPACITY_ERROR_MESSAGES[code];
  if (!fallback) return null;

  const detail = details.detail?.trim();
  if (!detail) return fallback;

  // BE giữ tiền tố "[CODE]" trong detail; bỏ đúng tiền tố đã biết để chỉ hiện message.
  const prefix = `[${code}]`;
  return detail.startsWith(prefix) ? detail.slice(prefix.length).trim() : detail;
}
