import { z } from 'zod';

import { ROOM_TYPE_VALUES, type CreateRoomInput } from '../types/room-create.types';

export const ROOM_CAPACITY_OPTIONS = [1, 2, 3, 4] as const;

export const roomCreateSchema = z.object({
  code: z
    .string()
    .trim()
    .min(1, 'Vui lòng nhập mã phòng')
    .min(2, 'Mã phòng phải có ít nhất 2 ký tự')
    .max(40, 'Mã phòng tối đa 40 ký tự')
    .regex(
      /^[A-Za-z0-9][A-Za-z0-9_-]*$/,
      'Mã phòng chỉ gồm chữ cái, số, dấu "-" hoặc "_" (VD: RM-202, CTCH-001)',
    ),
  name: z.string().trim().min(1, 'Vui lòng nhập tên phòng').max(120, 'Tên phòng tối đa 120 ký tự'),
  type: z.enum(ROOM_TYPE_VALUES),
  department: z.string().min(1, 'Vui lòng chọn khoa phụ trách'),
  location: z.string().trim().min(1, 'Vui lòng nhập vị trí phòng'),
  capacity: z
    .number({ error: 'Vui lòng chọn sức chứa' })
    .int()
    .min(1, 'Sức chứa tối thiểu 1')
    .max(4, 'Sức chứa tối đa 4'),
  status: z.enum(['ACTIVE', 'MAINTENANCE', 'INACTIVE']),
});

export type RoomCreateFormValues = z.infer<typeof roomCreateSchema>;

export const DEFAULT_ROOM_FORM_VALUES: CreateRoomInput = {
  code: '',
  name: '',
  type: 'EXAMINATION',
  department: '',
  location: '',
  capacity: 1,
  status: 'ACTIVE',
};
