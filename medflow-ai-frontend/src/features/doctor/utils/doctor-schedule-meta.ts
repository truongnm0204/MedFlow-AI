import type {
  DoctorScheduleArrivalStatus,
  DoctorScheduleShiftCode,
} from '../types/doctor-schedule.types';

export const SCHEDULE_ARRIVAL_META: Record<
  DoctorScheduleArrivalStatus,
  { label: string; tone: 'sky' | 'emerald' | 'amber' | 'rose' | 'slate' }
> = {
  NOT_ARRIVED: { label: 'Chưa đến', tone: 'slate' },
  CHECKED_IN: { label: 'Đã đến', tone: 'emerald' },
  LATE: { label: 'Đến muộn', tone: 'amber' },
  IN_PROGRESS: { label: 'Đang khám', tone: 'sky' },
  COMPLETED: { label: 'Hoàn tất', tone: 'emerald' },
  NO_SHOW: { label: 'Không đến', tone: 'rose' },
  CANCELLED: { label: 'Đã hủy', tone: 'rose' },
};

export const SCHEDULE_SHIFT_LABEL: Record<DoctorScheduleShiftCode, string> = {
  MORNING: 'Ca sáng',
  AFTERNOON: 'Ca chiều',
  EVENING: 'Ca tối',
  NIGHT: 'Ca đêm',
};
