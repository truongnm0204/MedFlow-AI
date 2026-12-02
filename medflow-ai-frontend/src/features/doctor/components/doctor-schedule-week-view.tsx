import { ChevronRight } from 'lucide-react';

import { Badge } from '@/shared/ui/badge';

import type { DoctorScheduleDayDto } from '../types/doctor-schedule.types';
import { formatScheduleFullDate, formatScheduleShortDate } from '../utils/doctor-schedule-date';

interface DoctorScheduleWeekViewProps {
  days: DoctorScheduleDayDto[];
  todayIso: string;
  activeDate: string;
  onSelectDay: (date: string) => void;
}

export function DoctorScheduleWeekView({
  days,
  todayIso,
  activeDate,
  onSelectDay,
}: DoctorScheduleWeekViewProps) {
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-7">
      {days.map((day) => {
        const isToday = day.date === todayIso;
        const isActive = day.date === activeDate;
        return (
          <button
            key={day.date}
            type="button"
            onClick={() => onSelectDay(day.date)}
            aria-label={`Xem chi tiết lịch ngày ${formatScheduleFullDate(day.date)}`}
            aria-current={isToday ? 'date' : undefined}
            className={`flex min-h-[220px] flex-col rounded-2xl border bg-white p-4 text-left shadow-sm transition-colors focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none ${
              isActive ? 'border-primary' : 'border-border hover:border-primary/50'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-xs font-bold text-navy">
                  {formatScheduleShortDate(day.date)}
                </div>
                <div className="mt-0.5 font-mono text-[10px] text-sub">
                  {day.shifts.length} ca trực
                </div>
              </div>
              {isToday && <Badge tone="sky">Hôm nay</Badge>}
            </div>

            <div className="mt-3 flex-1 space-y-2">
              {day.shifts.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border bg-canvas px-3 py-4 text-center text-[11px] text-sub">
                  Chưa có ca trực
                </div>
              ) : (
                day.shifts.map((shift) => (
                  <div
                    key={shift.shiftId}
                    className="rounded-xl border border-border bg-canvas px-3 py-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-ink">{shift.label}</span>
                      <span className="font-mono text-[10px] font-semibold text-primary">
                        {shift.patients.length} BN
                      </span>
                    </div>
                    <div className="mt-0.5 font-mono text-[10px] text-sub">
                      {shift.startTime} – {shift.endTime}
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="mt-3 flex items-center justify-end gap-1 text-[10px] font-bold text-primary">
              Xem chi tiết
              <ChevronRight className="h-3 w-3" aria-hidden="true" />
            </div>
          </button>
        );
      })}
    </div>
  );
}
