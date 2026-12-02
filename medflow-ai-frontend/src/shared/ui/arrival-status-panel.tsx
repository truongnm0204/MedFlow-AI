import { CalendarPlus, UserPlus } from 'lucide-react';

import type { ArrivalTiming, ArrivalTimingState } from '@/shared/lib/appointment-timing';
import { formatClockTime } from '@/shared/lib/appointment-timing';
import { formatLateRecoveryNotice } from '@/shared/lib/late-recovery';

import { Badge } from './badge';
import { Button } from './button';

type Tone = 'sky' | 'emerald' | 'amber' | 'rose' | 'slate';

const CHIP_TONES: Record<ArrivalTimingState, Tone> = {
  'not-open': 'slate',
  early: 'sky',
  'on-time': 'emerald',
  late: 'amber',
  expired: 'rose',
};

const BOX_CLASSES: Record<ArrivalTimingState, string> = {
  'not-open': 'border-border bg-canvas text-sub',
  early: 'border-sky-200 bg-sky-50 text-sky-800',
  'on-time': 'border-emerald-200 bg-emerald-50 text-emerald-800',
  late: 'border-amber-200 bg-amber-50 text-amber-800',
  expired: 'border-rose-200 bg-rose-50 text-rose-700',
};

interface ArrivalStatusView {
  state: ArrivalTimingState;
  tone: Tone;
  chip: string;
  title: string;
  detail: string;
}

/**
 * Nhãn + câu giải thích cho tình trạng đến khám. Dùng chung cho khối "Tình trạng đến khám"
 * và các dòng lịch hẹn rút gọn — không nhân bản logic ở từng màn.
 */
function describeArrivalStatus(
  timing: ArrivalTiming | null,
  noShow = false,
  checkInAt?: Date,
): ArrivalStatusView | null {
  const state: ArrivalTimingState | null = noShow ? 'expired' : (timing?.state ?? null);
  if (!state) return null;

  if (state === 'not-open') {
    const opensAt = timing?.checkInOpensAt;
    return {
      state,
      tone: CHIP_TONES[state],
      chip: 'Chưa tới giờ check-in',
      title: 'Chưa tới giờ check-in',
      detail: `Check-in mở từ ${opensAt ? formatClockTime(opensAt) : '—'}`,
    };
  }

  if (state === 'early') {
    const label = `Đến sớm ${timing?.minutesFromScheduled ?? 0} phút`;
    return {
      state,
      tone: CHIP_TONES[state],
      chip: label,
      title: label,
      detail: 'Được check-in vào khám theo lịch, giữ ưu tiên giờ hẹn.',
    };
  }

  if (state === 'late') {
    const label = `Đến muộn ${timing?.minutesFromScheduled ?? 0} phút`;
    return {
      state,
      tone: CHIP_TONES[state],
      chip: label,
      title: label,
      detail: `Vẫn được check-in vào khám theo lịch, GIỮ STT, mất ưu tiên giờ hẹn. Hạn chót ${
        timing ? formatClockTime(timing.slotEndsAt) : '—'
      }. ${formatLateRecoveryNotice(undefined, checkInAt)}.`,
    };
  }

  if (state === 'expired') {
    return {
      state,
      tone: CHIP_TONES[state],
      chip: 'Quá khung giờ tiếp đón',
      title: 'Quá khung giờ tiếp đón — lịch hẹn vắng mặt',
      detail: 'Không check-in theo lịch được. Tạo lượt walk-in (STT mới) hoặc đặt lịch mới',
    };
  }

  return {
    state,
    tone: CHIP_TONES[state],
    chip: 'Đúng giờ',
    title: 'Đúng giờ',
    detail: 'Được check-in vào khám theo lịch, giữ ưu tiên giờ hẹn.',
  };
}

interface ArrivalStatusPanelProps {
  timing: ArrivalTiming | null;
  /** Lịch hẹn đã bị ghi nhận vắng mặt — luôn hiển thị trạng thái quá giờ. */
  noShow?: boolean;
  /** Giờ check-in thực tế (giờ server) cho câu Late Recovery; thiếu thì dùng getNow(). */
  checkInAt?: Date;
  onWalkIn?: () => void;
  onBookNew?: () => void;
  /** Một dòng gọn cho bảng/danh sách; mặc định là khối đầy đủ. */
  compact?: boolean;
  className?: string;
}

/** Khối "Tình trạng đến khám": chip + lý do + hạn chót, kèm lối tắt khi quá khung giờ. */
export function ArrivalStatusPanel({
  timing,
  noShow = false,
  checkInAt,
  onWalkIn,
  onBookNew,
  compact = false,
  className = '',
}: ArrivalStatusPanelProps) {
  const view = describeArrivalStatus(timing, noShow, checkInAt);
  if (!view) return null;

  const isExpired = view.state === 'expired';
  const opensAtLabel =
    timing?.checkInOpensAt && view.state !== 'not-open'
      ? `Check-in mở từ ${formatClockTime(timing.checkInOpensAt)}`
      : null;
  const actions =
    isExpired && (onWalkIn || onBookNew) ? (
      <div className="mt-2 flex flex-wrap gap-2">
        {onWalkIn ? (
          <Button type="button" size="sm" onClick={onWalkIn}>
            <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
            Tạo lượt walk-in
          </Button>
        ) : null}
        {onBookNew ? (
          <Button type="button" variant="secondary" size="sm" onClick={onBookNew}>
            <CalendarPlus className="h-3.5 w-3.5" aria-hidden="true" />
            Đặt lịch mới
          </Button>
        ) : null}
      </div>
    ) : null;

  if (compact) {
    return (
      <div className={`flex flex-wrap items-center gap-1.5 ${className}`}>
        <Badge tone={view.tone}>{view.chip}</Badge>
        <span className="text-[10px] font-semibold leading-4">{view.detail}</span>
        {opensAtLabel ? (
          <span className="text-[10px] font-semibold leading-4">{opensAtLabel}</span>
        ) : null}
        {actions}
      </div>
    );
  }

  return (
    <div className={`rounded-xl border p-3.5 ${BOX_CLASSES[view.state]} ${className}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[10px] font-bold uppercase tracking-wide">Tình trạng đến khám</span>
        <Badge tone={view.tone}>{view.chip}</Badge>
      </div>
      <p className="mt-1.5 text-sm font-bold">{view.title}</p>
      {noShow ? (
        <p className="mt-1 text-xs font-semibold">Lịch hẹn đã được ghi nhận vắng mặt.</p>
      ) : null}
      <p className="mt-1 text-xs leading-relaxed">{view.detail}</p>
      {opensAtLabel ? <p className="mt-1 text-[11px] font-semibold">{opensAtLabel}</p> : null}
      {actions}
    </div>
  );
}
