import { z } from 'zod';

export const doctorSchema = z.object({
  id: z
    .string()
    .trim()
    .regex(/^DOC-\d{3,}$/, 'Mã bác sĩ phải có dạng DOC-001 hoặc DOC-0000')
    .max(40, 'Mã bác sĩ tối đa 40 ký tự'),
  staffId: z.string().min(1, 'Vui lòng chọn nhân sự'),
  name: z.string().min(2, 'Vui lòng nhập họ tên'),
  email: z.email('Email không hợp lệ'),
  degree: z.string().min(1, 'Vui lòng chọn học hàm / học vị'),
  specialty: z.string().min(2, 'Vui lòng nhập chuyên khoa'),
  department: z.string().min(1, 'Vui lòng chọn khoa công tác'),
  license: z.string().min(5, 'Vui lòng nhập số chứng chỉ hành nghề'),
  room: z.string().min(1, 'Vui lòng chọn buồng khám'),
  phone: z.string().trim().max(30, 'Số điện thoại tối đa 30 ký tự'),
  experience: z.number().min(0).max(70),
  scope: z.string(),
  biography: z.string().max(1000, 'Tối đa 1000 ký tự'),
  active: z.boolean(),
});

export const doctorEditSchema = doctorSchema.extend({
  email: z.union([z.literal(''), z.email('Email không hợp lệ')]),
});

export type DoctorFormValues = z.infer<typeof doctorSchema>;
