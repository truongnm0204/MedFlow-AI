import {
  ArrowLeft,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  RotateCcw,
  WifiOff,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { useLogout } from '@/features/auth/hooks/use-auth';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { useServerToday } from '@/shared/hooks/use-server-today';
import { getErrorMessage } from '@/shared/lib/get-error-message';
import { getHospitalTodayIso } from '@/shared/lib/hospital-date';
import { Badge } from '@/shared/ui/badge';
import { Card, CardContent } from '@/shared/ui/card';
import { Spinner } from '@/shared/ui/spinner';

import { DoctorScheduleDayPanel } from '../components/doctor-schedule-day-panel';
import { DoctorScheduleDayView } from '../components/doctor-schedule-day-view';
import { DoctorScheduleMonthView } from '../components/doctor-schedule-month-view';
import { DoctorScheduleWeekView } from '../components/doctor-schedule-week-view';
import { DoctorSidebar } from '../components/doctor-sidebar';
import { useDoctorSchedule } from '../hooks/use-doctor-schedule';
import type { DoctorScheduleDayDto } from '../types/doctor-schedule.types';
import {
  addDaysIso,
  enumerateIsoDates,
  formatScheduleFullDate,
  formatScheduleNumericDate,
  formatScheduleWeekRange,
  getScheduleDayOfWeek,
  startOfWeekIso,
} from '../utils/doctor-schedule-date';
import { addMonthsIso, formatMonthLabel, getMonthRange } from '../utils/doctor-schedule-month';

type ScheduleViewMode = 'day' | 'week' | 'month';

export function DoctorSchedulePage() {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const logout = useLogout();
  const { now } = useServerToday();
  const todayIso = getHospitalTodayIso(now);

  const [viewMode, setViewMode] = useState<ScheduleViewMode>('day');
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const activeDate = selectedDate ?? todayIso;

  const weekStart = startOfWeekIso(activeDate);
  const weekEnd = addDaysIso(weekStart, 6);
  const monthRange = useMemo(() => getMonthRange(activeDate), [activeDate]);
  const range = useMemo(() => {
    if (viewMode === 'month') return monthRange;
    if (viewMode === 'week') return { fromDate: weekStart, toDate: weekEnd };
    return { fromDate: activeDate, toDate: activeDate };
  }, [viewMode, monthRange, weekStart, weekEnd, activeDate]);

  // Tài khoản DOCTOR xem lịch của chính mình → không gửi doctorId.
  const { data, isPending, isFetching, isError, error, refetch } = useDoctorSchedule(range);

  const days = useMemo<DoctorScheduleDayDto[]>(() => {
    const shiftsByDate = new Map<string, DoctorScheduleDayDto['shifts']>();
    for (const shift of data?.shifts ?? []) {
      const shifts = shiftsByDate.get(shift.date) ?? [];
      shifts.push(shift);
      shiftsByDate.set(shift.date, shifts);
    }

    return enumerateIsoDates(range.fromDate, range.toDate).map((date) => {
      const shifts = shiftsByDate.get(date) ?? [];
      return {
        date,
        dateDisplay: shifts[0]?.dateDisplay ?? formatScheduleNumericDate(date),
        dayOfWeek: shifts[0]?.dayOfWeek ?? getScheduleDayOfWeek(date),
        shifts,
      };
    });
  }, [data, range.fromDate, range.toDate]);

  const activeDay = days.find((day) => day.date === activeDate);
  const totalShifts = days.reduce((total, day) => total + day.shifts.length, 0);
  const totalPatients = days.reduce(
    (total, day) => total + day.shifts.reduce((sum, shift) => sum + shift.bookedCount, 0),
    0,
  );

  const doctorDisplayName = data?.doctorName?.trim() || user?.fullName?.trim() || 'Bác sĩ';
  const roomLabel =
    [data?.departmentName, data?.specialtyName].filter(Boolean).join(' • ') || 'Bác sĩ điều trị';
  const isViewingToday =
    viewMode === 'day'
      ? activeDate === todayIso
      : todayIso >= range.fromDate && todayIso <= range.toDate;
  const headerDateLabel =
    viewMode === 'month'
      ? formatMonthLabel(range.fromDate)
      : viewMode === 'week'
        ? `Tuần ${formatScheduleWeekRange(range.fromDate, range.toDate)}`
        : activeDay
          ? `${activeDay.dayOfWeek}, ${activeDay.dateDisplay}`
          : formatScheduleFullDate(activeDate);

  const shiftRange = (direction: number) => {
    if (viewMode === 'month') {
      setSelectedDate(addMonthsIso(activeDate, direction));
      return;
    }
    const step = viewMode === 'week' ? 7 : 1;
    const base = viewMode === 'week' ? weekStart : activeDate;
    setSelectedDate(addDaysIso(base, direction * step));
  };

  const handleSelectDay = (date: string) => {
    setSelectedDate(date);
    if (viewMode !== 'month') setViewMode('day');
  };

  return (
    <div className="flex min-h-screen bg-canvas font-sans text-ink antialiased">
      <DoctorSidebar doctorName={doctorDisplayName} roomLabel={roomLabel} />

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 items-center justify-between gap-4 border-b border-border bg-white px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => navigate('/doctor')}
              aria-label="Quay lại tổng quan bàn khám"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-border bg-white text-navy transition-colors hover:bg-canvas"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            </button>
            <div className="min-w-0">
              <h1 className="truncate text-sm font-bold text-navy">Lịch làm việc bác sĩ</h1>
              <div className="truncate text-[11px] text-sub">
                {roomLabel} • {headerDateLabel}
                {isViewingToday ? ' • Hôm nay' : ''}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => void refetch()}
              disabled={isFetching}
              aria-label="Làm mới lịch làm việc"
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-white px-2.5 py-1.5 text-xs font-semibold text-navy transition-colors hover:bg-canvas disabled:opacity-60"
            >
              <RefreshCw
                aria-hidden="true"
                className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`}
              />
              <span className="hidden sm:inline">Làm mới</span>
            </button>
            <div className="flex items-center gap-2.5 border-l border-border pl-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-full border border-primary/20 bg-primary/10 text-xs font-bold text-primary">
                {doctorDisplayName.slice(0, 2).toUpperCase()}
              </div>
              <div className="text-right">
                <div className="text-xs font-bold text-navy">{doctorDisplayName}</div>
                <button
                  type="button"
                  onClick={() => logout.mutate()}
                  className="text-[10px] text-sub transition-colors hover:text-rose-600"
                >
                  Đăng xuất
                </button>
              </div>
            </div>
          </div>
        </header>

        <main className="flex-1 space-y-5 overflow-y-auto p-6">
          <Card>
            <CardContent className="flex flex-wrap items-center justify-between gap-3 py-4">
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-lg border border-border bg-white p-0.5">
                  {(
                    [
                      { id: 'day', label: 'Ngày' },
                      { id: 'week', label: 'Tuần' },
                      { id: 'month', label: 'Tháng' },
                    ] as const
                  ).map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      aria-pressed={viewMode === option.id}
                      onClick={() => setViewMode(option.id)}
                      className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                        viewMode === option.id
                          ? 'bg-primary text-white'
                          : 'text-sub hover:bg-canvas'
                      }`}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => shiftRange(-1)}
                  aria-label={
                    viewMode === 'month'
                      ? 'Tháng trước'
                      : viewMode === 'week'
                        ? 'Tuần trước'
                        : 'Ngày trước'
                  }
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-white text-navy transition-colors hover:bg-canvas"
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                </button>
                <input
                  type="date"
                  aria-label="Chọn ngày xem lịch"
                  value={activeDate}
                  onChange={(event) => setSelectedDate(event.target.value || null)}
                  className="rounded-lg border border-border bg-white px-2.5 py-1.5 text-xs font-medium text-ink focus:border-primary focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => shiftRange(1)}
                  aria-label={
                    viewMode === 'month'
                      ? 'Tháng sau'
                      : viewMode === 'week'
                        ? 'Tuần sau'
                        : 'Ngày sau'
                  }
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-white text-navy transition-colors hover:bg-canvas"
                >
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedDate(null)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-white px-2.5 py-1.5 text-xs font-semibold text-navy transition-colors hover:bg-canvas"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  Hôm nay
                </button>
              </div>

              <div className="flex items-center gap-2">
                <Badge tone="slate">{headerDateLabel}</Badge>
                {data && (
                  <Badge tone="sky">
                    {totalShifts} ca • {totalPatients} bệnh nhân
                  </Badge>
                )}
              </div>
            </CardContent>
          </Card>

          {isPending ? (
            <div
              role="status"
              className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-border bg-white p-12 shadow-sm"
            >
              <Spinner className="h-6 w-6 text-primary" />
              <div className="text-xs font-medium text-sub">Đang tải lịch làm việc...</div>
            </div>
          ) : isError || !data ? (
            <Card>
              <CardContent
                role="alert"
                className="flex flex-col items-center justify-center gap-2 py-14 text-center"
              >
                <WifiOff className="h-8 w-8 text-rose-500" aria-hidden="true" />
                <div className="text-sm font-bold text-navy">
                  Chưa kết nối dữ liệu lịch làm việc
                </div>
                <div className="max-w-xl text-xs text-sub">
                  Không tải được <code className="font-mono">GET /doctor/me/schedule</code>. Màn
                  hình không hiển thị dữ liệu thay thế để tránh nhầm với lịch thật.
                </div>
                {isError && (
                  <div className="text-[11px] text-rose-600">
                    {getErrorMessage(error, 'Không thể tải lịch trực.')}
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => void refetch()}
                  className="mt-1 inline-flex items-center gap-1.5 rounded-lg border border-border bg-white px-3 py-1.5 text-xs font-semibold text-navy transition-colors hover:bg-canvas"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  Thử lại
                </button>
              </CardContent>
            </Card>
          ) : viewMode === 'month' ? (
            <div className="space-y-5">
              <DoctorScheduleMonthView
                days={days}
                monthIso={range.fromDate}
                todayIso={todayIso}
                selectedDate={activeDate}
                onSelectDate={handleSelectDay}
              />
              <DoctorScheduleDayPanel day={activeDay} todayIso={todayIso} now={now} />
            </div>
          ) : viewMode === 'week' ? (
            <DoctorScheduleWeekView
              days={days}
              todayIso={todayIso}
              activeDate={activeDate}
              onSelectDay={handleSelectDay}
            />
          ) : (
            <DoctorScheduleDayView day={activeDay} todayIso={todayIso} now={now} />
          )}

          {!isPending && !isError && data && viewMode !== 'week' && (
            <Card>
              <CardContent className="flex flex-wrap items-center gap-2 py-3 text-[11px] text-sub">
                <CalendarDays className="h-4 w-4 text-primary" aria-hidden="true" />
                <span>
                  {viewMode === 'month'
                    ? 'Lịch tháng lấy theo giờ bệnh viện. Số ca chia theo giờ bắt đầu ca; số bệnh nhân là tổng bookedCount các ca trong ngày. Bấm một ngày để xem ca sáng/chiều, bấm ca để tải danh sách bệnh nhân.'
                    : 'Lịch trực lấy theo giờ bệnh viện. Mở từng ca để tải danh sách bệnh nhân đăng ký; chuyển sang Tháng để xem tổng quan theo ngày.'}
                </span>
              </CardContent>
            </Card>
          )}
        </main>
      </div>
    </div>
  );
}
