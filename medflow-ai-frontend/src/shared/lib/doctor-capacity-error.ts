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
});

export function getDoctorCapacityErrorCode(error: unknown): string | null {
  if (!axios.isAxiosError(error)) return null;
  const parsed = problemDetailsSchema.safeParse(error.response?.data);
  if (!parsed.success) return null;
  return parsed.data.code?.trim() || parsed.data.errorCode?.trim() || null;
}

/** Trả message tiếng Việt theo `code`, hoặc `null` khi không phải lỗi công suất bác sĩ. */
export function resolveDoctorCapacityError(error: unknown): string | null {
  const code = getDoctorCapacityErrorCode(error);
  if (!code) return null;
  return DOCTOR_CAPACITY_ERROR_MESSAGES[code] ?? null;
}
