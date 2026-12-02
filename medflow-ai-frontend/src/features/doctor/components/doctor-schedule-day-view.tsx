import { CalendarOff, Clock3 } from 'lucide-react';

import { Badge } from '@/shared/ui/badge';
import { Card, CardContent, CardHeader } from '@/shared/ui/card';

import type { DoctorScheduleDayDto } from '../types/doctor-schedule.types';
import { isShiftInProgress } from '../utils/doctor-schedule-date';
import { SCHEDULE_ARRIVAL_META } from '../utils/doctor-schedule-meta';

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
      {day.shifts.map((shift) => {
        const isActive = day.date === todayIso && isShiftInProgress(shift, now);
        return (
          <Card key={shift.shiftId}>
            <CardHeader className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/10 text-primary">
                  <Clock3 className="h-4 w-4" aria-hidden="true" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-bold text-navy">{shift.label}</h2>
                    {isActive && <Badge tone="emerald">Đang diễn ra</Badge>}
                  </div>
                  <div className="text-[11px] text-sub">
                    {shift.startTime} – {shift.endTime}
                    {shift.roomCode ? ` • Phòng ${shift.roomCode}` : ''}
                    {shift.departmentName ? ` • ${shift.departmentName}` : ''}
                  </div>
                </div>
              </div>
              <Badge tone="sky">{shift.patients.length} bệnh nhân</Badge>
            </CardHeader>
            <CardContent className="p-0">
              {shift.patients.length === 0 ? (
                <div className="px-6 py-8 text-center text-xs text-sub">
                  Chưa có bệnh nhân đăng ký ca này.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px] text-left text-xs">
                    <caption className="sr-only">
                      Danh sách bệnh nhân {shift.label} ngày {day.date}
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
                          Trạng thái đến
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {shift.patients.map((patient) => {
                        const arrival = SCHEDULE_ARRIVAL_META[patient.arrivalStatus];
                        return (
                          <tr key={patient.id} className="hover:bg-canvas/60">
                            <td className="px-6 py-3">
                              <div className="font-semibold text-ink">{patient.patientName}</div>
                              {patient.queueNo && (
                                <div className="font-mono text-[10px] text-sub">
                                  STT {patient.queueNo}
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-3 font-mono text-[11px] text-sub">
                              {patient.patientCode}
                            </td>
                            <td className="px-4 py-3 font-mono font-semibold text-ink">
                              {patient.appointmentTime}
                            </td>
                            <td className="px-4 py-3">
                              <Badge tone={arrival.tone}>{arrival.label}</Badge>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
