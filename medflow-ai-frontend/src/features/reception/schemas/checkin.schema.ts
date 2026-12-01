import { z } from 'zod';

export const checkInSchema = z
  .object({
    reasonForVisit: z
      .string()
      .min(3, 'Lý do khám sơ bộ phải có ít nhất 3 ký tự')
      .max(300, 'Lý do khám không được vượt quá 300 ký tự'),
    isIdentityVerified: z.literal(true, {
      error: 'Bắt buộc xác nhận đã đối chiếu giấy tờ tùy thân của bệnh nhân',
    }),
    priority: z.enum(['NORMAL', 'ELDERLY', 'PREGNANT']).default('NORMAL'),
    priorityVerificationConfirmed: z.boolean().optional(),
    visitPurpose: z
      .enum(['FIRST_VISIT', 'FOLLOW_UP', 'HEALTH_CHECKUP', 'CONSULTATION'], {
        message: 'Mục đích lượt khám không hợp lệ',
      })
      .optional(),
  })
  .superRefine((data, ctx) => {
    if (
      (data.priority === 'ELDERLY' || data.priority === 'PREGNANT') &&
      data.priorityVerificationConfirmed !== true
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['priorityVerificationConfirmed'],
        message: 'Bắt buộc xác nhận giấy tờ đối tượng ưu tiên',
      });
    }
  });

export type CheckInInput = z.infer<typeof checkInSchema>;
