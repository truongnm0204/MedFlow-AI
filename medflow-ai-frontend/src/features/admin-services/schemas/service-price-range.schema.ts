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
  })
  .refine((values) => values.minPrice <= values.maxPrice, {
    message: 'Giá tối thiểu không được lớn hơn giá tối đa',
    path: ['maxPrice'],
  });

export type ServicePriceRangeFormValues = z.infer<typeof servicePriceRangeSchema>;
