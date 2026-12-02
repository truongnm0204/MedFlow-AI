import { CalendarOff, ChevronDown, ChevronUp, Clock3 } from 'lucide-react';
import { useMemo, useState } from 'react';

import { Badge } from '@/shared/ui/badge';
import { Card, CardContent, CardHeader } from '@/shared/ui/card';

import type { DoctorScheduleDayDto, DoctorScheduleShiftDto } from '../types/doctor-schedule.types';
import { isShiftInProgress } from '../utils/doctor-schedule-date';
import { resolveShiftStatusMeta } from '../utils/doctor-schedule-meta';
import { splitShiftsByPeriod } from '../utils/doctor-schedule-month';
import { DoctorScheduleShiftPatients } from './doctor-schedule-shift-patients';

interface DoctorScheduleDayPanelProps {
  day: DoctorScheduleDayDto | undefined;
  todayIso: string;
  now: Date;
}

const EMPTY_DAY_MESSAGE = 'Chưa có ca trực nào trong ngày này';

export function DoctorScheduleDayPanel({ day, todayIso, now }: DoctorScheduleDayPanelProps) {
  const [expandedShiftId, setExpandedShiftId] = useState<number | null>(null);
  const groups = useMemo(() => splitShiftsByPeriod(day?.shifts ?? []), [day]);

  if (!day) return null;

  const totalPatients = day.shifts.reduce((total, shift) => total + shift.bookedCount, 0);
  const sections = [
    {
      id: 'morning',
      title: 'Buổi sáng',
      emptyLabel: 'Không có ca trực buổi sáng.',
      shifts: groups.morning,
    },
    {
      id: 'afternoon',
      title: 'Buổi chiều',
      emptyLabel: 'Không có ca trực buổi chiều.',
      shifts: groups.afternoon,
    },
    ...(groups.unclassified.length > 0
      ? [
          {
            id: 'other',
            title: 'Ca khác',
            emptyLabel: 'Không có ca chưa phân loại.',
            shifts: groups.unclassified,
          },
        ]
      : []),
  ];

  return (
    <Card>
      <CardHeader className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold text-navy">
            {day.dayOfWeek}, {day.dateDisplay}
          </h2>
          <p className="text-[11px] text-sub">Chi tiết ca và bệnh nhân đã đăng ký trong ngày.</p>
        </div>
        <div className="flex items-center gap-2">
          {day.date === todayIso && <Badge tone="sky">Hôm nay</Badge>}
          <Badge tone="slate">
            {day.shifts.length} ca • {totalPatients} bệnh nhân
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {day.shifts.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-8 text-center">
            <CalendarOff className="h-7 w-7 text-sub" aria-hidden="true" />
            <div className="text-sm font-bold text-navy">{EMPTY_DAY_MESSAGE}</div>
            <div className="text-xs text-sub">
              Lịch trực sẽ hiển thị tại đây ngay khi bệnh viện phân ca cho bác sĩ.
            </div>
          </div>
        ) : (
          sections.map((section) => {
            const patientCount = section.shifts.reduce(
              (total, shift) => total + shift.bookedCount,
              0,
            );
            return (
              <section key={section.id} aria-labelledby={`schedule-period-${section.id}`}>
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <h3
                    id={`schedule-period-${section.id}`}
                    className="text-xs font-bold tracking-wide text-navy uppercase"
                  >
                    {section.title}
                  </h3>
                  <span className="text-[11px] font-semibold text-sub">
                    {section.shifts.length} ca • {patientCount} bệnh nhân
                  </span>
                </div>
                {section.shifts.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-border bg-canvas px-3 py-2 text-[11px] text-sub">
                    {section.emptyLabel}
                  </p>
                ) : (
                  <div className="space-y-2">
                    {section.shifts.map((shift) => {
                      const expanded = expandedShiftId === shift.shiftId;
                      return (
                        <div
                          key={shift.shiftId}
                          className="overflow-hidden rounded-xl border border-border"
                        >
                          <ShiftSummaryButton
                            shift={shift}
                            isActive={day.date === todayIso && isShiftInProgress(shift, now)}
                            expanded={expanded}
                            onToggle={() => setExpandedShiftId(expanded ? null : shift.shiftId)}
                          />
                          {expanded && (
                            <div
                              id={`month-shift-patients-${shift.shiftId}`}
                              className="border-t border-border"
                            >
                              <DoctorScheduleShiftPatients
                                shiftId={shift.shiftId}
                                caption={`Danh sách bệnh nhân ca ${shift.startTime} – ${shift.endTime} ngày ${day.dateDisplay}`}
                              />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })
        )}
      </CardContent>
    </Card>
  );
}

interface ShiftSummaryButtonProps {
  shift: DoctorScheduleShiftDto;
  isActive: boolean;
  expanded: boolean;
  onToggle: () => void;
}

function ShiftSummaryButton({ shift, isActive, expanded, onToggle }: ShiftSummaryButtonProps) {
  const statusMeta = resolveShiftStatusMeta(shift.status, shift.statusLabel);
  const roomLabel = shift.room ?? shift.roomName ?? shift.roomCode;

  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={expanded}
      aria-controls={`month-shift-patients-${shift.shiftId}`}
      aria-label={`${expanded ? 'Ẩn' : 'Xem'} bệnh nhân ca ${shift.startTime} – ${shift.endTime}`}
      className="flex w-full flex-wrap items-center justify-between gap-2 bg-white px-3 py-2.5 text-left transition-colors hover:bg-canvas"
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <Clock3 className="h-4 w-4" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-xs font-bold text-ink">
              {shift.startTime} – {shift.endTime}
            </span>
            <Badge tone={statusMeta.tone}>{statusMeta.label}</Badge>
            {isActive && <Badge tone="emerald">Đang diễn ra</Badge>}
          </div>
          <div className="truncate text-[10px] text-sub">
            {[roomLabel, shift.serviceName].filter(Boolean).join(' • ') || 'Chưa gán phòng'}
          </div>
        </div>
      </div>
      <div className="flex items-center gap-2">
        <span className="font-mono text-[11px] font-semibold text-primary">
          {shift.bookedCount}/{shift.capacity} BN
        </span>
        {expanded ? (
          <ChevronUp className="h-3.5 w-3.5 text-sub" aria-hidden="true" />
        ) : (
          <ChevronDown className="h-3.5 w-3.5 text-sub" aria-hidden="true" />
        )}
      </div>
    </button>
  );
}
