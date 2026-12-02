import { z } from 'zod';

const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function isValidDateOnly(value: string): boolean {
  if (!DATE_ONLY_PATTERN.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

const dateRangeError = {
  code: 'custom' as const,
  path: ['effectiveTo'],
  message: 'Ngày kết thúc phải sau hoặc bằng ngày bắt đầu.',
};

const effectiveFromField = z
  .string()
  .min(1, 'Vui lòng chọn ngày bắt đầu.')
  .refine(isValidDateOnly, 'Ngày bắt đầu không hợp lệ.');

const effectiveToField = z
  .string()
  .optional()
  .default('')
  .refine((value) => value === '' || isValidDateOnly(value), 'Ngày kết thúc không hợp lệ.');

const reasonField = z.string().max(500, 'Lý do tối đa 500 ký tự.').optional().default('');

export const createDiagnosticStaffAssignmentSchema = z
  .object({
    staffId: z.coerce.number().int().positive('Vui lòng chọn nhân viên CLS.'),
    servicePointId: z.coerce.number().int().positive('Vui lòng chọn điểm dịch vụ/phòng CLS.'),
    effectiveFrom: effectiveFromField,
    effectiveTo: effectiveToField,
    reason: reasonField,
  })
  .superRefine((values, ctx) => {
    if (values.effectiveTo !== '' && values.effectiveTo < values.effectiveFrom) {
      ctx.addIssue(dateRangeError);
    }
  });

export const updateDiagnosticStaffAssignmentSchema = z
  .object({
    staffId: z.coerce.number().int().positive('Vui lòng chọn nhân viên CLS.'),
    servicePointId: z.coerce.number().int().positive('Vui lòng chọn điểm dịch vụ/phòng CLS.'),
    effectiveFrom: effectiveFromField,
    effectiveTo: effectiveToField,
    reason: reasonField,
    isActive: z.boolean(),
  })
  .superRefine((values, ctx) => {
    if (values.effectiveTo !== '' && values.effectiveTo < values.effectiveFrom) {
      ctx.addIssue(dateRangeError);
    }
  });

export type CreateDiagnosticStaffAssignmentFormValues = z.infer<
  typeof createDiagnosticStaffAssignmentSchema
>;
export type UpdateDiagnosticStaffAssignmentFormValues = z.infer<
  typeof updateDiagnosticStaffAssignmentSchema
>;
