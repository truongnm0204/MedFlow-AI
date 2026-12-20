import { z } from 'zod';

import { isElevatedPriority, PRIORITY_VALUES } from '@/shared/lib/priority';

export const walkInVisitSchema = z
  .object({
    patientId: z.string().min(1, 'Bắt buộc chọn bệnh nhân'),
    clinicalPriority: z.enum(PRIORITY_VALUES),
    priorityVerificationConfirmed: z.boolean().optional(),
    departmentId: z.string().min(1, 'Vui lòng chọn khoa tiếp nhận'),
    serviceId: z.string().min(1, 'Vui lòng chọn dịch vụ khám yêu cầu'),
    reasonForVisit: z
      .string()
      .trim()
      .min(1, 'Vui lòng nhập lý do đến khám')
      .min(5, 'Lý do đến khám phải có ít nhất 5 ký tự')
      .max(500, 'Lý do đến khám không được vượt quá 500 ký tự'),
    symptoms: z.array(z.string()).default([]),
    paymentMethod: z.enum(['VIETQR', 'CASHIER']),
    visitPurpose: z
      .enum(['FIRST_VISIT', 'FOLLOW_UP', 'HEALTH_CHECKUP', 'CONSULTATION'], {
        message: 'Mục đích lượt khám không hợp lệ',
      })
      .optional(),
  })
  .superRefine((data, ctx) => {
    if (isElevatedPriority(data.clinicalPriority) && data.priorityVerificationConfirmed !== true) {
      ctx.addIssue({
        code: 'custom',
        path: ['priorityVerificationConfirmed'],
        message: 'Bắt buộc xác nhận giấy tờ đối tượng ưu tiên',
      });
    }
  });

export type WalkInVisitFormValues = z.infer<typeof walkInVisitSchema>;
