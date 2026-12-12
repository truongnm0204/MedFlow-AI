import { z } from 'zod';

export const hospitalFormSchema = z.object({
  hospitalCode: z
    .string()
    .trim()
    .min(2, 'Mã cơ sở phải từ 2 ký tự trở lên')
    .max(40, 'Mã cơ sở tối đa 40 ký tự')
    .regex(/^[A-Za-z0-9_-]+$/, 'Mã cơ sở chỉ gồm chữ không dấu, số, dấu - hoặc _'),
  name: z
    .string()
    .trim()
    .min(1, 'Vui lòng nhập tên cơ sở y tế')
    .max(255, 'Tên cơ sở tối đa 255 ký tự'),
  address: z.string().trim().max(500, 'Địa chỉ cơ sở tối đa 500 ký tự'),
  status: z.enum(['ACTIVE', 'INACTIVE'], { error: 'Vui lòng chọn trạng thái' }),
});

export type HospitalFormValues = z.infer<typeof hospitalFormSchema>;
