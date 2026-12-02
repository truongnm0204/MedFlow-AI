import { HOSPITAL_TIME_ZONE } from '@/shared/lib/hospital-date';

import type { VisitTimelineStageDto } from '../types/visit-timeline.types';

const TIME_FORMATTER = new Intl.DateTimeFormat('vi-VN', {
  timeZone: HOSPITAL_TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

export function formatTimelineTime(value?: string | null): string | null {
  if (!value) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  return TIME_FORMATTER.format(parsed);
}

export function resolveStageTimeLine(stage: VisitTimelineStageDto): string {
  const completed = formatTimelineTime(stage.completedAt);
  if (completed) return `Hoàn tất ${completed}`;
  const started = formatTimelineTime(stage.startedAt);
  if (started) return `Bắt đầu ${started}`;
  if (stage.state === 'SKIPPED') return 'Bỏ qua';
  if (stage.state === 'CURRENT') return 'Đang diễn ra';
  return 'Chưa diễn ra';
}
