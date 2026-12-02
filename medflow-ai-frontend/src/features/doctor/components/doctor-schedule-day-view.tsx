import {
  AlertTriangle,
  CalendarOff,
  ChevronDown,
  ChevronUp,
  Clock3,
  RefreshCw,
} from 'lucide-react';
import { useState } from 'react';

import { getErrorMessage } from '@/shared/lib/get-error-message';
import { Badge } from '@/shared/ui/badge';
import { Card, CardContent, CardHeader } from '@/shared/ui/card';
import { Spinner } from '@/shared/ui/spinner';

import { useShiftPatients } from '../hooks/use-doctor-schedule';
import type { DoctorScheduleDayDto, DoctorScheduleShiftDto } from '../types/doctor-schedule.types';
import { isShiftInProgress } from '../utils/doctor-schedule-date';
import {
  resolveAppointmentStatusMeta,
  resolveShiftStatusMeta,
  resolveVisitStatusMeta,
} from '../utils/doctor-schedule-meta';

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
          <ShiftPatients shiftId={shift.shiftId} />
        </CardContent>
      )}
    </Card>
  );
}

function ShiftPatients({ shiftId }: { shiftId: number }) {
  const { data, isPending, isError, error, refetch, isFetching } = useShiftPatients(shiftId);

  if (isPending) {
    return (
      <div
        role="status"
        className="flex items-center justify-center gap-2 px-6 py-8 text-xs text-sub"
      >
        <Spinner className="h-4 w-4 text-primary" />
        Đang tải danh sách bệnh nhân...
      </div>
    );
  }

  if (isError || !data) {
    return (
      <div role="alert" className="flex flex-col items-center gap-2 px-6 py-8 text-center">
        <AlertTriangle className="h-6 w-6 text-rose-500" aria-hidden="true" />
        <div className="text-xs font-semibold text-navy">Không tải được bệnh nhân của ca này</div>
        <div className="text-[11px] text-rose-600">
          {getErrorMessage(error, 'Vui lòng thử lại sau.')}
        </div>
        <button
          type="button"
          onClick={() => void refetch()}
          disabled={isFetching}
          className="mt-1 inline-flex items-center gap-1.5 rounded-lg border border-border bg-white px-3 py-1.5 text-xs font-semibold text-navy transition-colors hover:bg-canvas disabled:opacity-60"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Thử lại
        </button>
      </div>
    );
  }

  if (data.patients.length === 0) {
    return (
      <div className="px-6 py-8 text-center text-xs text-sub">
        Chưa có bệnh nhân đăng ký ca này.
      </div>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[720px] text-left text-xs">
        <caption className="sr-only">
          Danh sách bệnh nhân ca {data.shiftCode} ngày {data.date}
        </caption>
        <thead className="bg-canvas text-[10px] font-bold tracking-wider text-sub uppercase">
          <tr>
            <th scope="col" className="px-6 py-2.5">
              Bệnh nhân
            </th>
            <th scope="col" className="px-4 py-2.5">
              Mã bệnh nhân
            </th>
            <th scope="col" className="px-4 py-2.5">
              Giờ hẹn
            </th>
            <th scope="col" className="px-4 py-2.5">
              Lịch hẹn
            </th>
            <th scope="col" className="px-4 py-2.5">
              Lượt khám
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {data.patients.map((patient) => {
            const appointment = resolveAppointmentStatusMeta(patient.appointmentStatus);
            const visit = resolveVisitStatusMeta(patient.visitStatus);
            return (
              <tr key={patient.appointmentId} className="hover:bg-canvas/60">
                <td className="px-6 py-3">
                  <div className="font-semibold text-ink">{patient.patientName}</div>
                  <div className="font-mono text-[10px] text-sub">{patient.appointmentCode}</div>
                </td>
                <td className="px-4 py-3 font-mono text-[11px] text-sub">{patient.patientCode}</td>
                <td className="px-4 py-3 font-mono font-semibold text-ink">
                  {patient.scheduledTime}
                </td>
                <td className="px-4 py-3">
                  <Badge tone={appointment.tone}>{appointment.label}</Badge>
                </td>
                <td className="px-4 py-3">
                  <Badge tone={visit.tone}>{visit.label}</Badge>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
