import { useMemo } from 'react';

import { Badge } from '@/shared/ui/badge';
import { Card, CardContent, CardHeader } from '@/shared/ui/card';

import type { DoctorScheduleDayDto } from '../types/doctor-schedule.types';
import {
  buildDaySummaries,
  formatMonthLabel,
  getMonthGridDates,
} from '../utils/doctor-schedule-month';
import { DoctorScheduleMonthCell } from './doctor-schedule-month-cell';

const WEEKDAY_HEADERS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'] as const;

interface DoctorScheduleMonthViewProps {
  /** Các ngày của tháng đang xem (từ `GET /doctor/me/schedule`). */
  days: DoctorScheduleDayDto[];
  /** Ngày đầu tháng đang xem (`yyyy-MM-01`). */
  monthIso: string;
  todayIso: string;
  selectedDate: string;
  onSelectDate: (date: string) => void;
}

export function DoctorScheduleMonthView({
  days,
  monthIso,
  todayIso,
  selectedDate,
  onSelectDate,
}: DoctorScheduleMonthViewProps) {
  const summaries = useMemo(() => buildDaySummaries(days), [days]);
  const gridDates = useMemo(() => getMonthGridDates(monthIso), [monthIso]);
  const monthShiftCount = days.reduce((total, day) => total + day.shifts.length, 0);

  return (
    <Card>
      <CardHeader className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold text-navy">Lịch tháng</h2>
          <p className="text-[11px] text-sub">
            Bấm một ngày để xem ca sáng/chiều và bệnh nhân đăng ký.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge tone="slate">{formatMonthLabel(monthIso)}</Badge>
          <Badge tone="sky">{monthShiftCount} ca trong tháng</Badge>
        </div>
      </CardHeader>
      <CardContent className="overflow-x-auto p-3">
        <div className="min-w-[640px]">
          <div className="grid grid-cols-7 gap-1.5 pb-1.5">
            {WEEKDAY_HEADERS.map((label) => (
              <div
                key={label}
                className="text-center text-[10px] font-bold tracking-wider text-sub uppercase"
              >
                {label}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-1.5">
            {gridDates.map((date) => (
              <DoctorScheduleMonthCell
                key={date}
                date={date}
                monthIso={monthIso}
                todayIso={todayIso}
                selectedDate={selectedDate}
                summary={summaries.get(date)}
                onSelectDate={onSelectDate}
              />
            ))}
          </div>
        </div>
        <p className="mt-2 text-[10px] text-sub">
          Số ca tính theo giờ bắt đầu ca; số bệnh nhân là tổng đã đăng ký (bookedCount) của các ca
          trong ngày.
        </p>
      </CardContent>
    </Card>
  );
}
