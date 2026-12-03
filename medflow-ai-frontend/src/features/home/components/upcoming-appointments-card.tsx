import { ArrowRight, CalendarDays, CheckCircle2, Clock, QrCode } from 'lucide-react';
import { Link } from 'react-router-dom';

import { Badge } from '@/shared/ui';

import type { AppointmentStatus, UpcomingAppointmentItem } from '../types/home.types';

interface UpcomingAppointmentsCardProps {
  appointments: UpcomingAppointmentItem[];
}

const STATUS_BADGE: Record<
  AppointmentStatus,
  { label: string; tone: 'emerald' | 'amber' | 'sky' }
> = {
  CONFIRMED: { label: 'Đã xác nhận', tone: 'emerald' },
  PENDING: { label: 'Chờ xác nhận', tone: 'amber' },
  CHECKED_IN: { label: 'Đã tiếp nhận', tone: 'sky' },
};

/** Thẻ hiển thị danh sách lịch hẹn khám ngoại trú sắp tới của Patient. */
export function UpcomingAppointmentsCard({ appointments }: UpcomingAppointmentsCardProps) {
  return (
    <div className="flex flex-col justify-between rounded-2xl border border-border bg-white p-5 shadow-2xs">
      <div>
        <div className="mb-4 flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-50 text-[#0b5eb5]">
              <CalendarDays className="h-4 w-4" aria-hidden="true" />
            </div>
            <h2 className="text-sm font-extrabold text-navy">Lịch hẹn khám sắp tới của bạn</h2>
          </div>
          <Link
            to="/appointments"
            className="inline-flex items-center gap-1 text-xs font-bold text-[#0b5eb5] transition-colors hover:text-primary-dark"
          >
            <span>Xem tất cả</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>

        {appointments.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border bg-canvas px-4 py-8 text-center">
            <p className="text-xs font-medium text-sub">
              Bạn chưa có lịch hẹn khám ngoại trú nào sắp tới.
            </p>
            <Link
              to="/booking"
              className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-[#0b5eb5] px-4 py-2 text-xs font-bold text-white shadow-2xs transition-colors hover:bg-primary-dark"
            >
              <span>Đặt lịch khám ngay</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
        ) : (
          <ul className="space-y-3">
            {appointments.map((apt) => {
              const badge = STATUS_BADGE[apt.status];
              return (
                <li
                  key={apt.id}
                  className="rounded-xl border border-border border-l-4 border-l-[#0b5eb5] bg-canvas p-4 text-xs transition-colors hover:bg-sky-50/40"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-extrabold text-[#0b5eb5]">
                      #{apt.appointmentCode}
                    </span>
                    <Badge tone={badge.tone}>{badge.label}</Badge>
                  </div>
                  <div className="mt-2 text-sm font-bold text-navy">{apt.specialtyName}</div>
                  <div className="mt-0.5 text-xs text-sub">
                    {apt.doctorName} • {apt.roomName}
                  </div>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-2.5 text-[11px] font-semibold">
                    <span className="inline-flex items-center gap-1 text-ink">
                      <Clock className="h-3.5 w-3.5 text-[#0b5eb5]" aria-hidden="true" />
                      {apt.scheduledDate} ({apt.scheduledTime})
                    </span>
                    <span className="inline-flex items-center gap-1 text-emerald-700">
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      {apt.patientName}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {appointments.length > 0 && (
        <div className="mt-4 border-t border-slate-100 pt-3">
          <Link
            to="/appointments"
            className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-sky-200 bg-sky-50 py-2.5 text-xs font-bold text-[#0b5eb5] transition-colors hover:bg-[#0b5eb5] hover:text-white"
          >
            <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Mở phiếu hẹn &amp; Mã QR check-in</span>
          </Link>
        </div>
      )}
    </div>
  );
}
