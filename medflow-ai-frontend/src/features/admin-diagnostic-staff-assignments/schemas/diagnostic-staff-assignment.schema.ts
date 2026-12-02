import { z } from 'zod';

function isValidDateTime(value: string): boolean {
  return !Number.isNaN(Date.parse(value));
}

const dateRangeError = {
  code: 'custom' as const,
  path: ['effectiveTo'],
  message: 'Thời điểm kết thúc phải sau hoặc bằng thời điểm bắt đầu.',
};

export const createDiagnosticStaffAssignmentSchema = z
  .object({
    staffId: z.coerce.number().int().positive('Vui lòng chọn nhân viên CLS.'),
    servicePointId: z.coerce.number().int().positive('Vui lòng chọn điểm dịch vụ/phòng CLS.'),
    effectiveFrom: z
      .string()
      .min(1, 'Vui lòng chọn thời điểm bắt đầu.')
      .refine(isValidDateTime, 'Thời điểm bắt đầu không hợp lệ.'),
    effectiveTo: z
      .string()
      .min(1, 'Vui lòng chọn thời điểm kết thúc.')
      .refine(isValidDateTime, 'Thời điểm kết thúc không hợp lệ.'),
    reason: z.string().max(500, 'Lý do tối đa 500 ký tự.').optional().default(''),
  })
  .superRefine((values, ctx) => {
    if (Date.parse(values.effectiveTo) < Date.parse(values.effectiveFrom)) {
      ctx.addIssue(dateRangeError);
    }
  });

export const updateDiagnosticStaffAssignmentSchema = z
  .object({
    effectiveFrom: z.string().min(1, 'Thiếu thời điểm bắt đầu của phân công.'),
    effectiveTo: z
      .string()
      .optional()
      .default('')
      .refine(
        (value) => value === '' || isValidDateTime(value),
        'Thời điểm kết thúc không hợp lệ.',
      ),
    reason: z.string().max(500, 'Lý do tối đa 500 ký tự.').optional().default(''),
  })
  .superRefine((values, ctx) => {
    if (
      values.effectiveTo !== '' &&
      Date.parse(values.effectiveTo) < Date.parse(values.effectiveFrom)
    ) {
      ctx.addIssue(dateRangeError);
    }
  });

export type CreateDiagnosticStaffAssignmentFormValues = z.infer<
  typeof createDiagnosticStaffAssignmentSchema
>;
export type UpdateDiagnosticStaffAssignmentFormValues = z.infer<
  typeof updateDiagnosticStaffAssignmentSchema
>;
