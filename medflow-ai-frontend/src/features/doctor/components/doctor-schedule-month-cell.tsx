import type { ScheduleDaySummary } from '../utils/doctor-schedule-month';
import { formatScheduleFullDate } from '../utils/doctor-schedule-date';

interface DoctorScheduleMonthCellProps {
  date: string;
  /** Ngày đầu tháng đang xem, dùng để nhận biết ô đệm của tháng trước/sau. */
  monthIso: string;
  todayIso: string;
  selectedDate: string;
  summary: ScheduleDaySummary | undefined;
  onSelectDate: (date: string) => void;
}

export function DoctorScheduleMonthCell({
  date,
  monthIso,
  todayIso,
  selectedDate,
  summary,
  onSelectDate,
}: DoctorScheduleMonthCellProps) {
  const dayNumber = Number(date.slice(8, 10));
  const inCurrentMonth = date.slice(0, 7) === monthIso.slice(0, 7);

  if (!inCurrentMonth) {
    return (
      <div
        aria-hidden="true"
        className="min-h-[104px] rounded-xl border border-dashed border-border/50 bg-canvas/30 p-2 opacity-40"
      >
        <span className="font-mono text-[11px] text-sub">{dayNumber}</span>
      </div>
    );
  }

  const isToday = date === todayIso;
  const isPast = date < todayIso;
  const isSelected = date === selectedDate;
  const morningShiftCount = summary?.morningShifts.length ?? 0;
  const afternoonShiftCount = summary?.afternoonShifts.length ?? 0;
  const morningPatientCount =
    summary?.morningShifts.reduce((total, shift) => total + shift.bookedCount, 0) ?? 0;
  const afternoonPatientCount =
    summary?.afternoonShifts.reduce((total, shift) => total + shift.bookedCount, 0) ?? 0;
  const unclassifiedShiftCount = summary?.unclassifiedShifts.length ?? 0;
  const totalShiftCount = summary?.totalShiftCount ?? 0;
  const totalPatientCount = summary?.totalPatientCount ?? 0;

  const ariaSummary =
    totalShiftCount > 0
      ? `Sáng ${morningShiftCount} ca ${morningPatientCount} bệnh nhân, chiều ${afternoonShiftCount} ca ${afternoonPatientCount} bệnh nhân, tổng ${totalPatientCount} bệnh nhân`
      : 'Chưa có ca trực';

  return (
    <button
      type="button"
      onClick={() => onSelectDate(date)}
      aria-label={`${formatScheduleFullDate(date)}. ${ariaSummary}`}
      aria-current={isToday ? 'date' : undefined}
      aria-pressed={isSelected}
      data-past={isPast ? 'true' : undefined}
      data-selected={isSelected ? 'true' : undefined}
      className={`flex min-h-[104px] w-full flex-col rounded-xl border p-2 text-left transition-colors focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none ${
        isSelected
          ? 'border-primary bg-primary/5'
          : isToday
            ? 'border-primary bg-primary/5 ring-1 ring-primary/30'
            : 'border-border bg-white hover:border-primary/50'
      } ${isPast && !isToday && !isSelected ? 'opacity-55' : ''}`}
    >
      <div className="flex items-start justify-between gap-1">
        <span className={`font-mono text-xs font-bold ${isToday ? 'text-primary' : 'text-navy'}`}>
          {dayNumber}
        </span>
        {isToday && (
          <span className="rounded-full bg-primary px-1.5 py-0.5 text-[9px] font-bold text-white">
            Hôm nay
          </span>
        )}
      </div>

      {totalShiftCount === 0 ? (
        <div className="mt-2 text-[10px] text-sub">Chưa có ca</div>
      ) : (
        <div className="mt-1.5 space-y-0.5 text-[10px] leading-4">
          <div className="flex items-center justify-between gap-1">
            <span className="text-sub">Sáng</span>
            <span className="font-semibold text-ink">
              {morningShiftCount} ca • {morningPatientCount} BN
            </span>
          </div>
          <div className="flex items-center justify-between gap-1">
            <span className="text-sub">Chiều</span>
            <span className="font-semibold text-ink">
              {afternoonShiftCount} ca • {afternoonPatientCount} BN
            </span>
          </div>
          {unclassifiedShiftCount > 0 && (
            <div className="text-[9px] text-amber-700">Ca khác: {unclassifiedShiftCount}</div>
          )}
          <div className="border-t border-border/60 pt-0.5 font-semibold text-primary">
            Tổng {totalPatientCount} BN
          </div>
        </div>
      )}
    </button>
  );
}
