import { formatLateQueueOrderNote } from '@/shared/lib/late-recovery';
import { Badge } from '@/shared/ui/badge';

import type { AssignedPatientEntry, AssignedQueueStatus } from '../types/doctor.types';
import { resolvePriorityMeta } from '../utils/doctor-assigned-queue-meta';

interface AssignedQueueTableProps {
  entries: AssignedPatientEntry[];
  onSelectPatient?: (entry: AssignedPatientEntry) => void;
}

const STATUS_META: Record<
  AssignedQueueStatus,
  { label: string; tone: 'sky' | 'emerald' | 'amber' | 'slate' | 'rose' }
> = {
  WAITING: { label: 'Chờ gọi', tone: 'amber' },
  CALLED: { label: 'Đã gọi vào', tone: 'sky' },
  IN_CONSULTATION: { label: 'Đang khám', tone: 'emerald' },
  RESERVED_NOT_ARRIVED: { label: 'Đã hẹn – chưa đến quầy', tone: 'amber' },
  AWAITING_RESULTS: { label: 'Chờ CLS', tone: 'rose' },
  COMPLETED: { label: 'Đã hoàn tất', tone: 'slate' },
};

export function AssignedQueueTable({ entries, onSelectPatient }: AssignedQueueTableProps) {
  if (entries.length === 0) {
    return (
      <div className="py-10 text-center text-xs text-slate-500">
        Không có bệnh nhân phù hợp bộ lọc hiện tại.
      </div>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead>
          <tr className="text-left text-[10px] font-bold uppercase tracking-wider text-slate-400 border-b border-slate-200">
            <th className="py-2 pr-3">Số TT</th>
            <th className="py-2 pr-3">Bệnh nhân</th>
            <th className="py-2 pr-3">Lý do khám / Triệu chứng</th>
            <th className="py-2 pr-3">Phân công</th>
            <th className="py-2 pr-3">Phân loại</th>
            <th className="py-2">Trạng thái</th>
          </tr>
        </thead>
        <tbody>
          {entries.map((entry) => {
            const priorityBadge =
              entry.priority === 'NORMAL' ? null : resolvePriorityMeta(entry.priority);
            const statusMeta = STATUS_META[entry.status] ?? {
              label: entry.status,
              tone: 'slate' as const,
            };
            return (
              <tr
                key={entry.id}
                onClick={() => onSelectPatient?.(entry)}
                className="border-b border-slate-100 last:border-0 hover:bg-slate-50 cursor-pointer transition-colors"
              >
                <td className="py-2.5 pr-3 font-mono font-bold text-slate-800">{entry.queueNo}</td>
                <td className="py-2.5 pr-3">
                  <div className="font-semibold text-slate-800">{entry.patientName}</div>
                  <div className="text-[10px] text-slate-400 font-mono">
                    {entry.patientCode} • {entry.gender}, {entry.age}t
                  </div>
                  {entry.arrivalClass === 'LATE' ? (
                    <div className="mt-0.5 text-[10px] font-semibold text-amber-700">
                      {formatLateQueueOrderNote(entry.checkedInAt)}
                    </div>
                  ) : null}
                </td>
                <td className="py-2.5 pr-3 max-w-xs">
                  <p className="text-slate-600 line-clamp-1" title={entry.chiefComplaint}>
                    {entry.chiefComplaint}
                  </p>
                </td>
                <td className="py-2.5 pr-3 tabular-nums text-slate-600 font-mono">
                  {entry.assignedAt}
                </td>
                <td className="py-2.5 pr-3">
                  {entry.queueType === 'RETURN_CONSULTATION' || priorityBadge ? (
                    <div className="flex flex-wrap items-center gap-1">
                      {entry.queueType === 'RETURN_CONSULTATION' && (
                        <Badge tone="emerald">Đọc KQ CLS</Badge>
                      )}
                      {priorityBadge && (
                        <Badge tone={priorityBadge.tone}>{priorityBadge.label}</Badge>
                      )}
                    </div>
                  ) : (
                    <span className="text-[11px] text-slate-400">Thường quy</span>
                  )}
                </td>
                <td className="py-2.5">
                  <Badge tone={statusMeta.tone}>{statusMeta.label}</Badge>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
