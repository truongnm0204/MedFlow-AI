import { TriangleAlert } from 'lucide-react';

import type { VisitReturnScheduleDto } from '../types/return-schedule.types';

function formatDateTimeLabel(iso?: string | null): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

interface IncompleteVisitBannerProps {
  schedule: Pick<
    VisitReturnScheduleDto,
    'incompleteAt' | 'incompleteDeadline' | 'scheduledReturnAt'
  >;
}

/**
 * Banner trạng thái Incomplete Visit (G5 — #874).
 * QUY TẮC BẮT BUỘC: chỉ HIỂN THỊ trạng thái — hệ thống KHÔNG tự hoàn tất hồ sơ lâm sàng,
 * KHÔNG ghi chẩn đoán thay bác sĩ, vì vậy tuyệt đối không render bất kỳ hành động
 * "hoàn tất hồ sơ" / force-complete nào tại đây.
 */
export function IncompleteVisitBanner({ schedule }: IncompleteVisitBannerProps) {
  return (
    <div
      role="alert"
      data-testid="incomplete-visit-banner"
      className="flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3"
    >
      <TriangleAlert className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" aria-hidden="true" />
      <div className="min-w-0 flex-1 text-xs leading-relaxed text-rose-800">
        <p className="text-sm font-bold text-rose-700">Lượt khám không hoàn tất</p>
        <p className="mt-1">
          Bệnh nhân đã không quay lại trong vòng 7 ngày kể từ thời gian hẹn quay lại (
          {formatDateTimeLabel(schedule.scheduledReturnAt)}). Hạn quay lại tối đa:{' '}
          <strong>{formatDateTimeLabel(schedule.incompleteDeadline)}</strong>
          {schedule.incompleteAt
            ? ` • Đánh dấu không hoàn tất lúc: ${formatDateTimeLabel(schedule.incompleteAt)}`
            : ''}
          .
        </p>
        <p className="mt-1 text-[11px] text-rose-700">
          Hệ thống chỉ ghi nhận trạng thái không hoàn tất của lượt khám — hồ sơ lâm sàng không được
          tự động hoàn tất và không có chẩn đoán nào được ghi thay bác sĩ. Nếu bệnh nhân quay lại,
          vui lòng lập phiếu hẹn mới hoặc thực hiện quy trình tiếp nhận lại theo quy định.
        </p>
      </div>
    </div>
  );
}
