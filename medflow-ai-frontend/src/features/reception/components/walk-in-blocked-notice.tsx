import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  ListOrdered,
  Stethoscope,
  Ticket,
} from 'lucide-react';

import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';

import type { ExaminationQueueEntryDto } from '../types/examination-queue.types';
import type { WalkInBlockKind } from '../utils/walk-in-eligibility';

const QUEUE_STATUS_LABEL: Record<string, string> = {
  WAITING: 'Đang chờ',
  READY: 'Sẵn sàng',
  CALLED: 'Đã gọi số',
  IN_PROGRESS: 'Đang khám',
  COMPLETED: 'Hoàn tất',
  SKIPPED: 'Qua lượt',
};

export interface WalkInAppointmentSummary {
  timeRange: string;
  doctorName: string;
  department?: string | null;
  roomName: string;
  appointmentCode?: string | null;
  visitCode?: string | null;
}

interface WalkInBlockedNoticeProps {
  kind: WalkInBlockKind;
  patientName: string;
  appointment?: WalkInAppointmentSummary | null;
  queueEntry?: ExaminationQueueEntryDto | null;
  onOpenQueue: () => void;
  onOpenRouting?: () => void;
  onOpenCheckIn?: () => void;
  onOpenCheckInResult?: () => void;
  checkInLoading?: boolean;
  resultLoading?: boolean;
}

const NOTICE_TEXT: Record<
  WalkInBlockKind,
  { title: string; description: string; tone: 'amber' | 'sky' | 'emerald' }
> = {
  CHECKED_IN: {
    title: 'Bệnh nhân đã check-in, đang chờ khám',
    description:
      'Không tạo thêm lượt vãng lai để tránh trùng lượt. Tiếp tục theo dõi bệnh nhân tại hàng đợi khám.',
    tone: 'emerald',
  },
  IN_PROGRESS: {
    title: 'Bệnh nhân đang trong lượt khám hôm nay',
    description:
      'Lượt khám hiện tại chưa hoàn tất. Không tạo thêm lượt vãng lai cho đến khi lượt khám kết thúc.',
    tone: 'sky',
  },
  NOT_CHECKED_IN: {
    title: 'Bệnh nhân đã có lịch hẹn hôm nay nhưng chưa check-in',
    description:
      'Vui lòng check-in theo lịch hẹn thay vì tạo lượt vãng lai. Lịch hẹn sẽ được giữ nguyên.',
    tone: 'amber',
  },
  ACTIVE_VISIT: {
    title: 'Bệnh nhân đang có lượt khám trong hàng đợi hôm nay',
    description:
      'Không tạo lượt vãng lai mới khi lượt khám trước chưa hoàn tất. Mở hàng đợi để tiếp tục xử lý.',
    tone: 'amber',
  },
};

export function WalkInBlockedNotice({
  kind,
  patientName,
  appointment,
  queueEntry,
  onOpenQueue,
  onOpenRouting,
  onOpenCheckIn,
  onOpenCheckInResult,
  checkInLoading = false,
  resultLoading = false,
}: WalkInBlockedNoticeProps) {
  const text = NOTICE_TEXT[kind];
  const queueStatus = queueEntry
    ? (QUEUE_STATUS_LABEL[queueEntry.status] ?? queueEntry.status)
    : null;

  return (
    <section
      data-testid="walk-in-blocked-notice"
      aria-live="polite"
      className="rounded-2xl border border-amber-200 bg-amber-50/70 p-5 shadow-2xs"
    >
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-amber-200 bg-amber-100 text-amber-700">
          <AlertTriangle className="h-5 w-5" aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-bold text-ink">{text.title}</h2>
            <Badge tone={text.tone}>Không tạo lượt vãng lai</Badge>
          </div>
          <p className="text-xs leading-relaxed text-sub">
            <span className="font-semibold text-ink">{patientName}</span> — {text.description}
          </p>
        </div>
      </div>

      {appointment ? (
        <div className="mt-4 grid grid-cols-1 gap-3 rounded-xl border border-amber-200/70 bg-white/70 p-4 text-xs sm:grid-cols-2">
          <div className="flex items-start gap-2">
            <CalendarClock
              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary"
              aria-hidden="true"
            />
            <div>
              <div className="text-[11px] text-sub">Giờ hẹn</div>
              <div className="font-mono font-bold text-ink">
                {appointment.timeRange || 'Chưa cập nhật'}
              </div>
            </div>
          </div>
          <div className="flex items-start gap-2">
            <Stethoscope className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
            <div>
              <div className="text-[11px] text-sub">Bác sĩ / Khoa</div>
              <div className="font-semibold text-ink">
                {appointment.doctorName || 'Chưa cập nhật'}
                {appointment.department ? ` • ${appointment.department}` : ''}
              </div>
            </div>
          </div>
          <div className="flex items-start gap-2">
            <ListOrdered className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
            <div>
              <div className="text-[11px] text-sub">Phòng khám</div>
              <div className="font-semibold text-ink">
                {appointment.roomName || 'Chưa cập nhật'}
              </div>
            </div>
          </div>
          {appointment.visitCode ? (
            <div className="flex items-start gap-2">
              <Ticket className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
              <div>
                <div className="text-[11px] text-sub">Lượt khám</div>
                <div className="font-mono font-bold text-emerald-700">{appointment.visitCode}</div>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {queueEntry ? (
        <div className="mt-4 grid grid-cols-1 gap-3 rounded-xl border border-amber-200/70 bg-white/70 p-4 text-xs sm:grid-cols-2">
          <div>
            <div className="text-[11px] text-sub">Số thứ tự</div>
            <div className="font-mono text-base font-bold text-primary">{queueEntry.ticketNo}</div>
          </div>
          <div>
            <div className="text-[11px] text-sub">Phòng / Bác sĩ</div>
            <div className="font-semibold text-ink">
              {queueEntry.servicePointId
                ? `${queueEntry.roomName} • ${queueEntry.doctorName}`
                : `${queueEntry.departmentName} • Chưa phân buồng`}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-sub">Lượt khám</div>
            <div className="font-mono font-semibold text-ink">{queueEntry.visitCode}</div>
          </div>
          <div>
            <div className="text-[11px] text-sub">Trạng thái</div>
            <div className="font-semibold text-ink">{queueStatus}</div>
          </div>
        </div>
      ) : null}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {kind === 'NOT_CHECKED_IN' ? (
          <Button
            variant="primary"
            size="sm"
            onClick={onOpenCheckIn}
            disabled={!onOpenCheckIn}
            loading={checkInLoading}
          >
            <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
            Check-in theo lịch hẹn
          </Button>
        ) : null}

        {kind === 'CHECKED_IN' || kind === 'IN_PROGRESS' ? (
          <Button
            variant="primary"
            size="sm"
            onClick={onOpenCheckInResult}
            disabled={!onOpenCheckInResult}
            loading={resultLoading}
          >
            <Ticket className="h-3.5 w-3.5" aria-hidden="true" />
            Xem kết quả tiếp nhận
          </Button>
        ) : null}

        {kind === 'ACTIVE_VISIT' && queueEntry && !queueEntry.servicePointId && onOpenRouting ? (
          <Button variant="primary" size="sm" onClick={onOpenRouting}>
            <Stethoscope className="h-3.5 w-3.5" aria-hidden="true" />
            Điều phối bác sĩ / phân buồng
          </Button>
        ) : null}

        <Button variant="secondary" size="sm" onClick={onOpenQueue}>
          <ListOrdered className="h-3.5 w-3.5" aria-hidden="true" />
          Mở hàng đợi khám
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Button>
      </div>
    </section>
  );
}
