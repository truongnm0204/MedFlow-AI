import { z } from 'zod';

const MAX_PRICE = 1_000_000_000;

export const servicePriceRangeSchema = z
  .object({
    minPrice: z
      .number({ message: 'Vui lòng nhập giá tối thiểu hợp lệ' })
      .positive('Giá tối thiểu phải lớn hơn 0')
      .max(MAX_PRICE, 'Giá tối thiểu không được vượt quá 1 tỷ đồng'),
    maxPrice: z
      .number({ message: 'Vui lòng nhập giá tối đa hợp lệ' })
      .positive('Giá tối đa phải lớn hơn 0')
      .max(MAX_PRICE, 'Giá tối đa không được vượt quá 1 tỷ đồng'),
    effectiveFrom: z.string().optional(),
    effectiveTo: z.string().optional(),
    reason: z
      .string()
      .trim()
      .max(500, 'Lý do không được vượt quá 500 ký tự')
      .refine((value) => value.length === 0 || value.length >= 3, {
        message: 'Lý do phải có ít nhất 3 ký tự',
      })
      .optional(),
  })
  .refine((values) => values.minPrice <= values.maxPrice, {
    message: 'Giá tối thiểu không được lớn hơn giá tối đa',
    path: ['maxPrice'],
  })
  .refine(
    (values) =>
      !values.effectiveFrom || !values.effectiveTo || values.effectiveFrom <= values.effectiveTo,
    {
      message: 'Ngày bắt đầu hiệu lực không được sau ngày kết thúc',
      path: ['effectiveTo'],
    },
  );

export type ServicePriceRangeFormValues = z.infer<typeof servicePriceRangeSchema>;
