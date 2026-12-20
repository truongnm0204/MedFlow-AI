import { blockedReasonLabel } from '@/shared/lib/status-label';

import type {
  ExaminationQueueEntryDto,
  ExaminationQueueStatus,
} from '../types/examination-queue.types';
import type { WorkbenchAppointment, WorkbenchException } from '../types/workbench.types';
import { isReturnQueuePresencePending } from './examination-queue-presence';
import { formatScheduledClock } from './queue-datetime';

export type PrimaryIntent =
  | { kind: 'checkin' }
  | { kind: 'checkin-result' }
  | { kind: 'queue-status'; targetStatus: ExaminationQueueStatus }
  | { kind: 'confirm-presence' }
  | { kind: 'cash' }
  | { kind: 'transfer' }
  | { kind: 'reassign' }
  | { kind: 'assign-room' }
  | { kind: 'doctor-routing' }
  | { kind: 'none' };

/**
 * DTO hàng đợi không có doctorId — BE chỉ trả `doctorName` dạng chuỗi. Lượt chưa gán
 * bác sĩ nhận chuỗi sentinel "Chưa phân bác sĩ" / "Chưa phân công bác sĩ"
 * (ExaminationQueueService.cs:999,1677,1738) hoặc rỗng. Nhận diện cả ba dạng để phân
 * nhánh nút chính: chưa có bác sĩ thì assign-room chắc chắn lỗi 409 phía BE, phải dẫn
 * sang màn điều phối (/reception/routing) gán bác sĩ trước.
 */
export function queueEntryHasAssignedDoctor(entry: ExaminationQueueEntryDto): boolean {
  const name = entry.doctorName?.trim();
  if (!name) return false;
  return !name.toLowerCase().startsWith('chưa phân');
}

export interface ResolvedPrimaryAction {
  label: string;
  disabledReason?: string | null;
  intent: PrimaryIntent;
}

const INELIGIBLE_LABEL: Record<string, string> = {
  NOT_ARRIVED: 'Bệnh nhân chưa đến',
  LEFT: 'Bệnh nhân đã rời khu chờ',
  BLOCKED: 'Đang giữ chỗ theo giờ hẹn',
  AWAITING_RESULTS: 'Đang chờ kết quả CLS',
};

function queueEntryDisabledReason(entry: ExaminationQueueEntryDto): string | null {
  if (!entry.servicePointId) {
    return 'Lượt chưa phân buồng khám — vui lòng phân buồng hoặc điều phối bác sĩ.';
  }
  // Chỉ mở khi BE xác nhận đã trả/waived; null/thiếu không được coi là "không chặn".
  if (entry.isExaminationFeePaid !== true) {
    return entry.isExaminationFeePaid === false
      ? 'Bệnh nhân chưa thanh toán phí khám — không thể gọi khám.'
      : 'Chưa có dữ liệu phí khám — không thể gọi khám.';
  }
  if (entry.blockedReason) return blockedReasonLabel(entry.blockedReason);
  if (entry.holdReason) return entry.holdReason;
  if (entry.ineligibleReason)
    return INELIGIBLE_LABEL[entry.ineligibleReason] ?? entry.ineligibleReason;
  if (entry.isEligible === false) return 'Chưa đủ điều kiện gọi khám.';
  if (entry.presenceStatus === 'NOT_ARRIVED') return 'Bệnh nhân chưa có mặt tại phòng khám.';
  if (entry.presenceStatus === 'LEFT') return 'Bệnh nhân đã rời khu chờ.';
  return null;
}

export function resolveQueuePrimaryAction(entry: ExaminationQueueEntryDto): ResolvedPrimaryAction {
  // Lượt chưa phân buồng (servicePointId null): mọi intent queue-status đều bị khoá vô dụng
  // vì không có phòng để gọi vào — nút chính phải là bước mở khoá duy nhất của quy trình:
  // phân buồng khám. Sau khi phân buồng, entry có servicePointId -> nhánh này không còn
  // chạy, nút chính tự trở lại Gọi/Xác nhận theo status như thường.
  if (!entry.servicePointId && entry.status !== 'COMPLETED') {
    // Lượt chưa gán bác sĩ: BE từ chối assign-room (409 "chưa được phân công bác sĩ")
    // nên nút chính không thể là Phân buồng — phải dẫn sang điều phối bác sĩ trước.
    if (!queueEntryHasAssignedDoctor(entry)) {
      return {
        label: 'Điều phối bác sĩ',
        disabledReason: null,
        intent: { kind: 'doctor-routing' },
      };
    }
    return {
      label: 'Phân buồng khám',
      disabledReason: null,
      intent: { kind: 'assign-room' },
    };
  }
  const blocked = queueEntryDisabledReason(entry);
  switch (entry.status) {
    case 'WAITING':
    case 'READY':
      // Lượt quay lại chưa xác nhận có mặt: BE chặn gọi (409 PATIENT_NOT_PRESENT) nên nút
      // "Gọi bệnh nhân" bấm không tác dụng — nút chính phải là bước mở khoá tiếp theo của
      // quy trình: xác nhận có mặt. Sau khi xác nhận, presenceConfirmed=true -> không còn
      // rơi vào nhánh này, nút chính tự trở lại "Gọi bệnh nhân".
      if (isReturnQueuePresencePending(entry)) {
        return {
          label: 'Xác nhận có mặt',
          disabledReason: null,
          intent: { kind: 'confirm-presence' },
        };
      }
      return {
        label: 'Gọi bệnh nhân',
        disabledReason: blocked,
        intent: { kind: 'queue-status', targetStatus: 'CALLED' },
      };
    case 'CALLED':
      return {
        label: 'Bắt đầu khám',
        disabledReason: blocked,
        intent: { kind: 'queue-status', targetStatus: 'IN_PROGRESS' },
      };
    case 'IN_PROGRESS':
      return {
        label: 'Hoàn tất lượt khám',
        disabledReason: blocked,
        intent: { kind: 'queue-status', targetStatus: 'COMPLETED' },
      };
    case 'SKIPPED':
      return {
        label: 'Khôi phục lượt khám',
        disabledReason: null,
        intent: { kind: 'queue-status', targetStatus: 'READY' },
      };
    case 'COMPLETED':
    default:
      return {
        label: 'Đã hoàn tất',
        disabledReason: 'Chưa có dữ liệu để thực hiện',
        intent: { kind: 'none' },
      };
  }
}

export function resolveAppointmentPrimaryAction(row: WorkbenchAppointment): ResolvedPrimaryAction {
  if (row.appointment.status === 'CHECKED_IN') {
    return { label: 'Xem kết quả check-in', intent: { kind: 'checkin-result' } };
  }
  if (row.appointment.status !== 'BOOKED') {
    return {
      label: 'Check-in',
      disabledReason: 'Chưa có dữ liệu để thực hiện',
      intent: { kind: 'none' },
    };
  }
  if (row.timing?.state === 'not-open') {
    const opensAt = formatScheduledClock(row.checkInOpensAt);
    return {
      label: 'Check-in',
      disabledReason: opensAt
        ? `Chưa tới giờ check-in — mở từ ${opensAt}.`
        : 'Chưa tới giờ check-in.',
      intent: { kind: 'checkin' },
    };
  }
  if (row.timing?.state === 'expired') {
    const closesAt = formatScheduledClock(row.checkInClosesAt ?? row.slotEndsAt);
    return {
      label: 'Check-in',
      disabledReason: closesAt
        ? `Đã hết giờ check-in (đóng lúc ${closesAt}) — đổi ca khác hoặc tạo lượt vãng lai.`
        : 'Đã quá hạn khung giờ hẹn — chuyển sang khám vãng lai.',
      intent: { kind: 'checkin' },
    };
  }
  return { label: 'Check-in', intent: { kind: 'checkin' } };
}

export function resolveExceptionPrimaryAction(row: WorkbenchException): ResolvedPrimaryAction {
  if (row.appointment) {
    if (row.appointment.appointment.status !== 'BOOKED') {
      return {
        label: 'Đổi ca / bác sĩ',
        disabledReason: 'Lịch hẹn không còn ở trạng thái đặt chỗ.',
        intent: { kind: 'none' },
      };
    }
    if (row.appointment.timing?.state === 'expired') {
      return {
        label: 'Đổi ca / bác sĩ',
        disabledReason: 'Đã quá hạn khung giờ hẹn — không thể đổi ca.',
        intent: { kind: 'none' },
      };
    }
    return { label: 'Đổi ca / bác sĩ', intent: { kind: 'reassign' } };
  }

  const entry = row.entry;
  if (!entry) {
    return {
      label: 'Xử lý ngoại lệ',
      disabledReason: 'Chưa có dữ liệu để thực hiện',
      intent: { kind: 'none' },
    };
  }
  if (entry.status === 'IN_PROGRESS') {
    return {
      label: 'Chuyển phòng khám',
      disabledReason: 'Bệnh nhân đang khám — không thể chuyển phòng.',
      intent: { kind: 'transfer' },
    };
  }
  return { label: 'Chuyển phòng khám', intent: { kind: 'transfer' } };
}

export function resolvePaymentPrimaryAction(
  item: { entry: ExaminationQueueEntryDto } | null | undefined,
): ResolvedPrimaryAction {
  const entry = item?.entry;
  const unpaidCount = entry?.unpaidCount ?? 0;
  if (!entry || unpaidCount <= 0) {
    return {
      label: 'Thu tiền',
      disabledReason: 'Chưa có dữ liệu để thực hiện',
      intent: { kind: 'none' },
    };
  }
  return {
    label: unpaidCount > 1 ? `Thu tiền (${unpaidCount} khoản)` : 'Thu tiền',
    intent: { kind: 'cash' },
  };
}
