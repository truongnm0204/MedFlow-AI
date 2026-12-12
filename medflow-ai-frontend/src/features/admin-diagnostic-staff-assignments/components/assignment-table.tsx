import { CalendarClock, Pencil, Power, Trash2 } from 'lucide-react';

import { Badge } from '@/shared/ui/badge';

import type { DiagnosticStaffAssignment } from '../types/diagnostic-staff-assignment.types';

interface AssignmentTableProps {
  items: DiagnosticStaffAssignment[];
  isUpdating?: boolean;
  onEdit: (assignment: DiagnosticStaffAssignment) => void;
  onDelete: (assignment: DiagnosticStaffAssignment) => void;
  onToggleActive: (assignment: DiagnosticStaffAssignment) => void;
}

/** DateOnly (`YYYY-MM-DD`) — định dạng thủ công để không lệch ngày theo timezone. */
function formatDateOnly(value: string): string {
  const [year, month, day] = value.slice(0, 10).split('-');
  return year && month && day ? `${day}/${month}/${year}` : value;
}

export function AssignmentTable({
  items,
  isUpdating = false,
  onEdit,
  onDelete,
  onToggleActive,
}: AssignmentTableProps) {
  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-white shadow-2xs">
      <div className="overflow-x-auto">
        <table
          aria-label="Danh sách phân công phòng CLS"
          className="w-full border-collapse text-left text-xs"
        >
          <thead>
            <tr className="border-b border-border bg-slate-50/80 text-[11px] font-bold uppercase tracking-wider text-sub">
              <th scope="col" className="px-5 py-3.5">
                Nhân viên
              </th>
              <th scope="col" className="px-5 py-3.5">
                Điểm dịch vụ
              </th>
              <th scope="col" className="px-5 py-3.5">
                Phòng
              </th>
              <th scope="col" className="px-5 py-3.5">
                Hiệu lực
              </th>
              <th scope="col" className="px-5 py-3.5">
                Lý do
              </th>
              <th scope="col" className="px-5 py-3.5">
                Trạng thái
              </th>
              <th scope="col" className="px-5 py-3.5 text-right">
                Thao tác
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {items.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-5 py-10 text-center text-sub">
                  Chưa có phân công phòng CLS phù hợp với bộ lọc.
                </td>
              </tr>
            ) : (
              items.map((item) => (
                <tr key={item.assignmentId} className="transition-colors hover:bg-slate-50/60">
                  <td className="px-5 py-4">
                    <div className="font-bold text-ink">{item.staffName}</div>
                    <div className="font-mono text-[10px] text-sub">{item.staffCode}</div>
                  </td>
                  <td className="px-5 py-4">
                    <div className="font-medium text-ink">{item.servicePointName}</div>
                    <div className="font-mono text-[10px] text-sub">{item.servicePointCode}</div>
                  </td>
                  <td className="px-5 py-4 text-sub">
                    {item.roomCode || item.roomName ? (
                      <>
                        <div className="font-mono font-semibold text-ink">
                          {item.roomCode ?? '—'}
                        </div>
                        <div>{item.roomName ?? '—'}</div>
                      </>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="px-5 py-4 text-sub">
                    <div className="flex items-center gap-1.5">
                      <CalendarClock aria-hidden="true" className="h-3.5 w-3.5" />
                      <span>{formatDateOnly(item.effectiveFrom)}</span>
                    </div>
                    <div className="mt-0.5">
                      {item.effectiveTo
                        ? `đến ${formatDateOnly(item.effectiveTo)}`
                        : 'Không thời hạn'}
                    </div>
                  </td>
                  <td className="max-w-[220px] px-5 py-4 text-sub">{item.reason ?? '—'}</td>
                  <td className="px-5 py-4">
                    <Badge tone={item.isActive ? 'emerald' : 'slate'}>
                      {item.isActive ? 'Đang hiệu lực' : 'Ngừng hiệu lực'}
                    </Badge>
                  </td>
                  <td className="px-5 py-4">
                    <div className="flex items-center justify-end gap-1.5 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onEdit(item)}
                        aria-label={`Sửa phân công ${item.staffName} - ${item.servicePointName}`}
                        className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-border bg-white px-2.5 py-1.5 text-xs font-semibold text-navy transition-colors hover:bg-canvas"
                      >
                        <Pencil aria-hidden="true" className="h-3.5 w-3.5" />
                        Sửa
                      </button>
                      <button
                        type="button"
                        onClick={() => onToggleActive(item)}
                        disabled={isUpdating}
                        aria-label={`${item.isActive ? 'Tắt hiệu lực' : 'Bật hiệu lực'} ${item.staffName} - ${item.servicePointName}`}
                        className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-border bg-white px-2.5 py-1.5 text-xs font-semibold text-sub transition-colors hover:bg-canvas hover:text-ink disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        <Power aria-hidden="true" className="h-3.5 w-3.5" />
                        {item.isActive ? 'Tắt hiệu lực' : 'Bật hiệu lực'}
                      </button>
                      <button
                        type="button"
                        onClick={() => onDelete(item)}
                        aria-label={`Bỏ gán ${item.staffName} - ${item.servicePointName}`}
                        className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-50"
                      >
                        <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
                        Bỏ gán
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
