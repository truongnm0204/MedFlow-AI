import { CalendarClock, ChevronRight, Clock } from 'lucide-react';
import { Link } from 'react-router-dom';

import type { AiChatServiceSuggestion, AiChatShiftSuggestion } from '../types/ai-chat.types';

function formatShiftDateLabel(dateIso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateIso);
  if (!match) return dateIso;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

function buildBookingQuery(shift?: AiChatShiftSuggestion): string {
  if (!shift) return '';
  const params = new URLSearchParams();
  if (/^\d{4}-\d{2}-\d{2}$/.test(shift.date)) params.set('date', shift.date);
  if (shift.shiftId.trim() !== '') params.set('shiftId', shift.shiftId.trim());
  const query = params.toString();
  return query === '' ? '' : `?${query}`;
}

/**
 * Nhãn nút đặt lịch: tránh lặp chữ "khoa" khi tên khoa đã bắt đầu bằng
 * "Khoa"/"Phòng khám" (không phân biệt hoa/thường).
 */
function bookingButtonLabel(departmentName: string): string {
  const name = departmentName.trim();
  if (name === '') return 'Đặt lịch khoa Chuyên khoa';
  const normalized = name.toLocaleLowerCase('vi');
  if (normalized.startsWith('khoa') || normalized.startsWith('phòng khám')) {
    return `Đặt lịch ${name}`;
  }
  return `Đặt lịch khoa ${name}`;
}

interface AiChatSuggestionCardProps {
  suggestion: AiChatServiceSuggestion;
}

/** Card gợi ý dịch vụ/khoa trong câu trả lời AI: tối đa 3 ca + nút điều hướng đặt lịch. */
export function AiChatSuggestionCard({ suggestion }: AiChatSuggestionCardProps) {
  const shifts = suggestion.shifts.slice(0, 3);
  const departmentLabel = suggestion.departmentName || 'Chuyên khoa';
  const bookingBasePath = `/services/${encodeURIComponent(suggestion.serviceId)}/booking`;

  return (
    <div className="rounded-xl border border-border bg-white p-3 shadow-xs">
      <div className="space-y-0.5">
        <p className="text-[11px] font-bold uppercase tracking-wide text-primary">
          {departmentLabel}
        </p>
        <p className="text-sm font-bold text-ink">{suggestion.serviceName || 'Dịch vụ khám'}</p>
      </div>

      {shifts.length > 0 && (
        <ul className="mt-2.5 space-y-1.5">
          {shifts.map((shift) => {
            const label = `${formatShiftDateLabel(shift.date)} ${shift.timeRange} — còn ${shift.remainingCapacity} chỗ`;
            return (
              <li key={`${shift.date}-${shift.shiftId}-${shift.timeRange}`}>
                <Link
                  to={`${bookingBasePath}${buildBookingQuery(shift)}`}
                  className="flex items-center gap-2 rounded-lg border border-border/80 bg-canvas/60 px-2.5 py-1.5 text-xs font-medium text-ink transition-colors hover:border-sky-300 hover:bg-sky-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <Clock className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                  <span className="flex-1">{label}</span>
                  {shift.title.trim() !== '' && (
                    <span className="text-[10px] font-semibold uppercase text-sub">
                      {shift.title}
                    </span>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      )}

      <Link
        to={bookingBasePath}
        className="mt-2.5 inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-primary px-3.5 py-2 text-xs font-bold text-white transition-colors hover:bg-primary-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1"
      >
        <CalendarClock className="h-4 w-4" aria-hidden="true" />
        <span>{bookingButtonLabel(departmentLabel)}</span>
        <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
      </Link>
    </div>
  );
}
