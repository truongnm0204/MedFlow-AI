import { formatVnd } from '@/features/payment/utils/payment-format';

import type {
  ExaminationQueueStatus,
  QueuePresenceStatus,
} from '../../types/examination-queue.types';
import type { WorkbenchSecondaryAction, WorkbenchSelection } from '../../types/workbench.types';
import { isReturnQueuePresencePending } from '../../utils/examination-queue-presence';
import type { ResolvedPrimaryAction } from '../../utils/workbench-actions';
import { WorkbenchDrawer } from './workbench-drawer';

const QUEUE_STATUS_LABEL: Record<ExaminationQueueStatus, string> = {
  WAITING: 'Đang chờ',
  READY: 'Sẵn sàng',
  CALLED: 'Đã gọi số',
  IN_PROGRESS: 'Đang khám',
  COMPLETED: 'Hoàn tất',
  SKIPPED: 'Qua lượt',
};

const PRESENCE_LABEL: Record<QueuePresenceStatus, string> = {
  PRESENT: 'Có mặt',
  NOT_ARRIVED: 'Chưa đến',
  LEFT: 'Đã rời khu chờ',
};

const APPOINTMENT_STATUS_LABEL: Record<string, string> = {
  BOOKED: 'Chờ check-in',
  CHECKED_IN: 'Đã check-in',
  IN_CONSULTATION: 'Đang khám',
  CANCELLED: 'Đã huỷ',
  NO_SHOW: 'Không đến',
};

function Line({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div className="flex items-start justify-between gap-3 py-1">
      <span className="shrink-0 text-[11px] text-sub">{label}</span>
      <span className="text-right text-xs font-medium text-ink">{value || '—'}</span>
    </div>
  );
}

interface WorkbenchSelectionDrawerProps {
  selection: WorkbenchSelection | null;
  primary: ResolvedPrimaryAction;
  secondary: WorkbenchSecondaryAction[];
  onClose: () => void;
  onPrimary: () => void;
}

export function WorkbenchSelectionDrawer({
  selection,
  primary,
  secondary,
  onClose,
  onPrimary,
}: WorkbenchSelectionDrawerProps) {
  if (!selection) {
    return (
      <WorkbenchDrawer
        open={false}
        onClose={onClose}
        title=""
        summary={null}
        primary={primary}
        secondary={[]}
        onPrimary={onPrimary}
      />
    );
  }

  let title = '';
  let subtitle = '';
  let patientCode: string | null = null;
  let visitCode: string | null = null;
  let summary = null;

  if (selection.kind === 'appointment') {
    const { appointment } = selection.row;
    title = appointment.patientName;
    subtitle = `${appointment.patientCode} • ${selection.row.timeLabel} • ${appointment.roomName ?? '—'}`;
    patientCode = appointment.patientCode;
    summary = (
      <div className="divide-y divide-border">
        <Line label="Giờ hẹn" value={`${selection.row.timeLabel} • ${selection.row.dateLabel}`} />
        <Line label="Bác sĩ" value={appointment.doctorName} />
        <Line label="Khoa" value={appointment.departmentName} />
        <Line label="Phòng" value={appointment.roomName} />
        <Line
          label="Trạng thái"
          value={APPOINTMENT_STATUS_LABEL[appointment.status] ?? appointment.status}
        />
        <Line label="STT" value={selection.row.ticketNo ?? '—'} />
        {selection.row.timing?.state === 'late' ? (
          <Line
            label="Đến muộn"
            value={`${selection.row.lateMinutes ?? selection.row.timing.minutesFromScheduled} phút`}
          />
        ) : null}
      </div>
    );
  } else if (selection.kind === 'queue' || selection.kind === 'payment') {
    const { entry } = selection;
    title = entry.patientName;
    subtitle = entry.roomCode
      ? `${entry.patientCode} • STT ${entry.ticketNo} • ${entry.roomCode}`
      : `${entry.patientCode} • STT ${entry.ticketNo} • Chưa phân buồng`;
    patientCode = entry.patientCode;
    visitCode = entry.visitCode;
    summary = (
      <div className="divide-y divide-border">
        <Line label="STT" value={entry.ticketNo} />
        <Line label="Thứ tự phục vụ" value={`#${entry.servingOrder}`} />
        <Line label="Mã lượt" value={entry.visitCode} />
        <Line label="Bác sĩ" value={entry.doctorName} />
        <Line label="Khoa" value={entry.departmentName} />
        <Line
          label="Phòng"
          value={entry.roomCode ? `${entry.roomCode} • ${entry.roomName}` : entry.roomName}
        />
        <Line label="Trạng thái" value={QUEUE_STATUS_LABEL[entry.status]} />
        <Line label="Có mặt" value={PRESENCE_LABEL[entry.presenceStatus]} />
        {entry.blockedReason ? <Line label="Lý do khoá" value={entry.blockedReason} /> : null}
        {typeof entry.unpaidCount === 'number' && entry.unpaidCount > 0 ? (
          <>
            <Line label="Khoản chưa thu" value={`${entry.unpaidCount} khoản`} />
            <Line
              label="Số tiền"
              value={typeof entry.unpaidAmount === 'number' ? formatVnd(entry.unpaidAmount) : '—'}
            />
          </>
        ) : null}
        {isReturnQueuePresencePending(entry) ? (
          <Line
            label="Cảnh báo"
            value="Đã hẹn — chưa đến quầy; cần xác nhận có mặt trước khi gọi"
          />
        ) : null}
      </div>
    );
  } else if (selection.kind === 'exception') {
    const { row } = selection;
    title = row.patientName;
    subtitle = `${row.patientCode} • ${row.roomName}`;
    patientCode = row.patientCode;
    visitCode = row.visitCode;
    summary = (
      <div className="divide-y divide-border">
        <Line label="Loại" value={row.kind === 'appointment' ? 'Lịch hẹn' : 'Hàng đợi'} />
        <Line label="Lý do" value={row.reason} />
        <Line label="Phòng" value={row.roomName} />
        <Line label="Mã lượt" value={row.visitCode ?? '—'} />
        <Line label="Mã BN" value={row.patientCode} />
      </div>
    );
  }

  return (
    <WorkbenchDrawer
      open
      onClose={onClose}
      title={title}
      subtitle={subtitle}
      patientCode={patientCode}
      visitCode={visitCode}
      summary={summary}
      primary={primary}
      onPrimary={onPrimary}
      secondary={secondary}
    />
  );
}
