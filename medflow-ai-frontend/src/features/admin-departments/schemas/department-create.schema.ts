import { z } from 'zod';

export const DEPARTMENT_STATUS_VALUES = ['ACTIVE', 'INACTIVE'] as const;

export const departmentCreateSchema = z.object({
  code: z
    .string()
    .trim()
    .min(1, 'Vui lòng nhập mã khoa phòng')
    .min(2, 'Mã khoa phòng phải có ít nhất 2 ký tự')
    .max(40, 'Mã khoa phòng tối đa 40 ký tự')
    .regex(
      /^[A-Za-z0-9][A-Za-z0-9_-]*$/,
      'Mã khoa phòng chỉ gồm chữ cái, số, dấu "-" hoặc "_" (VD: DEP-015, CTCH_001)',
    ),
  name: z
    .string()
    .trim()
    .min(3, 'Tên khoa phòng phải có ít nhất 3 ký tự')
    .max(200, 'Tên khoa phòng tối đa 200 ký tự'),
  facilityId: z.string().min(1, 'Vui lòng chọn cơ sở'),
  status: z.enum(DEPARTMENT_STATUS_VALUES, { message: 'Vui lòng chọn trạng thái hợp lệ' }),
});

export type DepartmentCreateFormValues = z.infer<typeof departmentCreateSchema>;
