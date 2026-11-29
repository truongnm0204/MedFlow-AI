import { z } from 'zod';

/** Owner rule #872: hoàn tiền thủ công bắt buộc đủ hình thức, số tiền và mã chứng từ. */
export const resolvePaymentExceptionSchema = z.object({
  method: z.string().trim().min(1, 'Vui lòng chọn hình thức hoàn tiền.'),
  refundAmount: z.coerce.number().positive('Số tiền hoàn phải lớn hơn 0.'),
  receiptCode: z.string().trim().min(1, 'Vui lòng nhập mã chứng từ hoàn tiền.'),
  note: z
    .string()
    .trim()
    .max(500, 'Ghi chú xử lý không được vượt quá 500 ký tự.')
    .optional()
    .default(''),
});

export type ResolvePaymentExceptionFormValues = z.infer<typeof resolvePaymentExceptionSchema>;

export const createPaymentExceptionSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(5, 'Lý do chuyển ngoại lệ phải có ít nhất 5 ký tự.')
    .max(500, 'Lý do chuyển ngoại lệ không được vượt quá 500 ký tự.'),
});

export type CreatePaymentExceptionFormValues = z.infer<typeof createPaymentExceptionSchema>;
