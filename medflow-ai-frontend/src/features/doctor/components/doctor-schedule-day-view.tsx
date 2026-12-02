import { CalendarOff, ChevronDown, ChevronUp, Clock3 } from 'lucide-react';
import { useState } from 'react';

import { Badge } from '@/shared/ui/badge';
import { Card, CardContent, CardHeader } from '@/shared/ui/card';

import type { DoctorScheduleDayDto, DoctorScheduleShiftDto } from '../types/doctor-schedule.types';
import { isShiftInProgress } from '../utils/doctor-schedule-date';
import { resolveShiftStatusMeta } from '../utils/doctor-schedule-meta';
import { DoctorScheduleShiftPatients } from './doctor-schedule-shift-patients';

interface DoctorScheduleDayViewProps {
  day: DoctorScheduleDayDto | undefined;
  todayIso: string;
  now: Date;
}

export function DoctorScheduleDayView({ day, todayIso, now }: DoctorScheduleDayViewProps) {
  if (!day || day.shifts.length === 0) {
    return (
      <Card>
        <CardContent className="flex flex-col items-center justify-center gap-2 py-14 text-center">
          <CalendarOff className="h-8 w-8 text-sub" aria-hidden="true" />
          <div className="text-sm font-bold text-navy">Chưa có ca trực nào trong ngày này</div>
          <div className="text-xs text-sub">
            Lịch trực sẽ hiển thị tại đây ngay khi bệnh viện phân ca cho bác sĩ.
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-5">
      {day.shifts.map((shift) => (
        <ShiftCard
          key={shift.shiftId}
          shift={shift}
          isActive={day.date === todayIso && isShiftInProgress(shift, now)}
        />
      ))}
    </div>
  );
}

function ShiftCard({ shift, isActive }: { shift: DoctorScheduleShiftDto; isActive: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const statusMeta = resolveShiftStatusMeta(shift.status, shift.statusLabel);
  const roomLabel = shift.room ?? shift.roomName ?? shift.roomCode;

  return (
    <Card>
      <CardHeader className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <Clock3 className="h-4 w-4" aria-hidden="true" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-bold text-navy">
                {shift.startTime} – {shift.endTime}
              </h2>
              <Badge tone={statusMeta.tone}>{statusMeta.label}</Badge>
              {isActive && <Badge tone="emerald">Đang diễn ra</Badge>}
              <span className="font-mono text-[10px] text-sub">{shift.shiftCode}</span>
            </div>
            <div className="text-[11px] text-sub">
              {[shift.dayOfWeek, shift.dateDisplay, roomLabel, shift.serviceName]
                .filter(Boolean)
                .join(' • ')}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Badge tone="sky">
            {shift.bookedCount}/{shift.capacity} bệnh nhân
          </Badge>
          <button
            type="button"
            onClick={() => setExpanded((value) => !value)}
            aria-expanded={expanded}
            aria-controls={`shift-patients-${shift.shiftId}`}
            className="inline-flex items-center gap-1 rounded-lg border border-border bg-white px-2.5 py-1.5 text-xs font-semibold text-navy transition-colors hover:bg-canvas"
          >
            {expanded ? (
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {expanded ? 'Ẩn bệnh nhân' : 'Xem bệnh nhân'}
          </button>
        </div>
      </CardHeader>
      {expanded && (
        <CardContent className="p-0" id={`shift-patients-${shift.shiftId}`}>
          <DoctorScheduleShiftPatients
            shiftId={shift.shiftId}
            caption={`Danh sách bệnh nhân ca ${shift.shiftCode} ngày ${shift.dateDisplay}`}
          />
        </CardContent>
      )}
    </Card>
  );
}
