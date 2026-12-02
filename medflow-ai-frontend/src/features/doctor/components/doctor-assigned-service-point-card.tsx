import { FileText, History, Megaphone, Route, Stethoscope } from 'lucide-react';
import { Link } from 'react-router-dom';

import { CanAccess } from '@/features/auth/hooks/use-role-access';
import { formatLateQueueOrderNote } from '@/shared/lib/late-recovery';
import { blockedReasonLabel } from '@/shared/lib/status-label';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Card, CardContent, CardHeader } from '@/shared/ui/card';

import type {
  DoctorAssignedQueueEntryDto,
  DoctorAssignedServicePointDto,
} from '../types/doctor-assigned-queue.types';
import {
  entryStatusMeta,
  formatQueueDateLabel,
  resolveEntryQueueDate,
} from '../utils/doctor-assigned-queue-entry';
import {
  ARRIVAL_CLASS_META,
  INELIGIBLE_REASON_META,
  PRESENCE_META,
  QUEUE_GROUP_META,
  resolvePriorityMeta,
  resolveQueueBadge,
} from '../utils/doctor-assigned-queue-meta';

interface DoctorAssignedServicePointCardProps {
  servicePoint: DoctorAssignedServicePointDto;
  /** Ngày chung của trang, dùng làm fallback cho dòng chưa có ngày riêng (contract A4/A5). */
  fallbackQueueDate?: string | null;
  onCallNext?: (servicePoint: DoctorAssignedServicePointDto) => void;
  isCallingNext?: boolean;
  onOpenConsultation?: (entry: DoctorAssignedQueueEntryDto) => void;
  onViewMedicalHistory?: (entry: DoctorAssignedQueueEntryDto) => void;
  /** Mở lộ trình lượt khám (chỉ đọc) ở route bác sĩ. */
  onViewJourney?: (entry: DoctorAssignedQueueEntryDto) => void;
}

export function DoctorAssignedServicePointCard({
  servicePoint,
  fallbackQueueDate,
  onCallNext,
  isCallingNext,
  onOpenConsultation,
  onViewMedicalHistory,
  onViewJourney,
}: DoctorAssignedServicePointCardProps) {
  return (
    <Card>
      <CardHeader className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="rounded-xl bg-primary/10 text-primary px-2.5 py-1.5 font-mono text-xs font-extrabold">
            {servicePoint.roomCode}
          </div>
          <div>
            <div className="text-sm font-bold text-navy flex flex-wrap items-center gap-2">
              <span>{servicePoint.roomName}</span>
              <Badge tone="slate">{servicePoint.departmentName}</Badge>
              {!servicePoint.isActive && <Badge tone="rose">Tạm ngừng</Badge>}
            </div>
            <div className="text-[11px] text-sub mt-0.5 flex items-center gap-1.5">
              <Stethoscope className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
              <span>{servicePoint.servicePointName}</span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 bg-canvas rounded-xl px-3.5 py-2 border border-border">
          <div>
            <div className="text-[10px] font-semibold uppercase text-sub">Đang phục vụ</div>
            <div className="font-mono text-sm font-extrabold text-emerald-700">
              {servicePoint.currentServingTicketNo ?? 'Chưa gọi'}
            </div>
          </div>
          <div className="h-6 w-px bg-border" />
          <div>
            <div className="text-[10px] font-semibold uppercase text-sub">Kế tiếp đủ điều kiện</div>
            <div className="font-mono text-sm font-bold text-navy">
              {servicePoint.nextEligibleTicketNo ?? '—'}
            </div>
          </div>
          <div className="h-6 w-px bg-border" />
          <div className="text-[11px] text-sub font-medium">
            {servicePoint.stats.eligibleCount} đủ điều kiện • {servicePoint.stats.notEligibleCount}{' '}
            chưa đủ • {servicePoint.stats.completedCount} xong
          </div>
          {onCallNext && (
            <Button
              type="button"
              variant="primary"
              size="sm"
              loading={Boolean(isCallingNext)}
              disabled={!servicePoint.isActive || Boolean(isCallingNext)}
              onClick={() => onCallNext(servicePoint)}
              aria-label={`Gọi bệnh nhân tiếp theo tại ${servicePoint.roomCode}`}
            >
              <Megaphone className="w-3.5 h-3.5" aria-hidden="true" />
              Gọi bệnh nhân tiếp theo
            </Button>
          )}
        </div>
      </CardHeader>

      <CardContent className="p-0 px-6 pb-4">
        <div className="overflow-x-auto">
          <table aria-label={`Hàng đợi ${servicePoint.roomCode}`} className="w-full text-xs">
            <thead>
              <tr className="text-left text-[11px] text-sub uppercase border-b border-border">
                <th className="py-2.5 font-semibold">Thứ tự</th>
                <th className="py-2.5 font-semibold">Số phiếu / Mã lượt</th>
                <th className="py-2.5 font-semibold">Bệnh nhân</th>
                <th className="py-2.5 font-semibold">Loại & Hiện diện</th>
                <th className="py-2.5 font-semibold">Thời gian</th>
                <th className="py-2.5 font-semibold">Ngày</th>
                <th className="py-2.5 font-semibold">Ưu tiên</th>
                <th className="py-2.5 font-semibold">Nhóm hàng đợi</th>
                <th className="py-2.5 font-semibold">Trạng thái</th>
                {(onOpenConsultation || onViewMedicalHistory || onViewJourney) && (
                  <th className="py-2.5 font-semibold text-right">Thao tác</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {servicePoint.entries.map((entry) => {
                const groupMeta = entry.queueGroup
                  ? resolveQueueBadge(QUEUE_GROUP_META, entry.queueGroup)
                  : null;
                const reasonMeta = entry.ineligibleReason
                  ? resolveQueueBadge(INELIGIBLE_REASON_META, entry.ineligibleReason)
                  : null;
                const priorityMeta = resolvePriorityMeta(entry.priority);
                const presenceMeta = resolveQueueBadge(PRESENCE_META, entry.presenceStatus);
                const arrivalMeta = resolveQueueBadge(ARRIVAL_CLASS_META, entry.arrivalClass);
                const entryStatus = entryStatusMeta(entry);
                const entryQueueDate = resolveEntryQueueDate(entry, fallbackQueueDate);
                const isServingOrCalled =
                  entry.queueGroup === 'IN_PROGRESS' || entry.queueGroup === 'CALLED';
                const isMuted = entry.queueGroup === 'SKIPPED' || entry.queueGroup === 'COMPLETED';
                const lateOrderNote =
                  entry.arrivalClass === 'LATE'
                    ? formatLateQueueOrderNote(entry.checkedInAt)
                    : null;

                const rowClass = isServingOrCalled
                  ? 'bg-emerald-50/60 hover:bg-emerald-50'
                  : isMuted
                    ? 'opacity-70 hover:bg-canvas/60'
                    : 'hover:bg-canvas/60';

                return (
                  <tr
                    key={entry.id}
                    className={`${rowClass} ${onOpenConsultation ? 'cursor-pointer' : ''}`}
                    tabIndex={onOpenConsultation ? 0 : undefined}
                    onClick={() => onOpenConsultation?.(entry)}
                    onKeyDown={(event) => {
                      if (event.key !== 'Enter' && event.key !== ' ') return;
                      event.preventDefault();
                      onOpenConsultation?.(entry);
                    }}
                  >
                    <td className="py-3">
                      <span
                        className={`inline-flex items-center justify-center rounded-lg px-2 py-1 font-mono text-xs font-extrabold ${
                          isServingOrCalled
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-canvas text-navy'
                        }`}
                      >
                        #{entry.servingOrder}
                      </span>
                    </td>
                    <td className="py-3">
                      <div className="font-mono font-bold text-navy">{entry.ticketNo}</div>
                      <div className="text-[10px] font-mono text-sub">{entry.visitCode}</div>
                    </td>
                    <td className="py-3">
                      <div className="font-semibold text-ink">{entry.patientName}</div>
                      <div className="text-[10px] text-sub font-mono">{entry.patientCode}</div>
                    </td>
                    <td className="py-3">
                      <div className="flex flex-wrap items-center gap-1">
                        {entry.queueType === 'RETURN_CONSULTATION' && (
                          <Link
                            to={`/doctor/consultation/${encodeURIComponent(entry.visitCode)}/diagnostic-results`}
                            onClick={(event) => event.stopPropagation()}
                            className="inline-flex"
                            aria-label={`Đọc kết quả cận lâm sàng cho lượt khám ${entry.visitCode}`}
                          >
                            <Badge tone="emerald">Đọc KQ CLS</Badge>
                          </Link>
                        )}
                        <Badge tone={entry.visitType === 'SCHEDULED' ? 'sky' : 'slate'}>
                          {entry.visitType === 'SCHEDULED' ? 'Hẹn trước' : 'Walk-in'}
                        </Badge>
                        <Badge tone={presenceMeta.tone}>{presenceMeta.label}</Badge>
                        <Badge tone={arrivalMeta.tone}>{arrivalMeta.label}</Badge>
                      </div>
                      {lateOrderNote && (
                        <div className="mt-1 text-[10px] font-semibold text-amber-700">
                          {lateOrderNote}
                        </div>
                      )}
                    </td>
                    <td className="py-3 text-sub font-mono tabular-nums">
                      <div>Check-in: {entry.checkedInAt}</div>
                      {entry.calledAt ? (
                        <div className="text-[10px] text-emerald-700">Gọi: {entry.calledAt}</div>
                      ) : entry.scheduledAt ? (
                        <div className="text-[10px]">Hẹn: {entry.scheduledAt}</div>
                      ) : null}
                    </td>
                    <td className="py-3 font-mono tabular-nums text-navy">
                      {formatQueueDateLabel(entryQueueDate)}
                    </td>
                    <td className="py-3">
                      <Badge tone={priorityMeta.tone}>{priorityMeta.label}</Badge>
                    </td>
                    <td className="py-3">
                      <div className="flex flex-col items-start gap-1">
                        {groupMeta && <Badge tone={groupMeta.tone}>{groupMeta.label}</Badge>}
                        {reasonMeta && <Badge tone={reasonMeta.tone}>{reasonMeta.label}</Badge>}
                        {entry.blockedReason && (
                          <div className="text-[10px] text-rose-600 max-w-44">
                            {blockedReasonLabel(entry.blockedReason)}
                          </div>
                        )}
                      </div>
                    </td>
                    <td className="py-3">
                      <Badge tone={entryStatus.tone}>{entryStatus.label}</Badge>
                    </td>
                    {(onOpenConsultation || onViewMedicalHistory || onViewJourney) && (
                      <td className="py-3 text-right">
                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          {onViewJourney && (
                            <button
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation();
                                onViewJourney(entry);
                              }}
                              aria-label={`Xem lộ trình lượt khám của ${entry.patientName} (${entry.visitCode})`}
                              className="inline-flex items-center gap-1 rounded-lg border border-border bg-white px-2.5 py-1 text-xs font-semibold text-primary transition-colors hover:bg-canvas"
                            >
                              <Route className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Xem lộ trình</span>
                            </button>
                          )}
                          {onOpenConsultation && (
                            <button
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation();
                                onOpenConsultation(entry);
                              }}
                              aria-label={`Mở bàn khám ${entry.ticketNo}`}
                              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                                entry.status === 'CALLED'
                                  ? 'bg-primary text-white hover:bg-primary-dark'
                                  : entry.status === 'IN_PROGRESS'
                                    ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                                    : 'border border-border bg-white text-navy hover:bg-canvas'
                              }`}
                            >
                              <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>
                                {entry.status === 'CALLED'
                                  ? 'Bắt đầu khám'
                                  : entry.status === 'IN_PROGRESS'
                                    ? 'Tiếp tục khám'
                                    : 'Xem hồ sơ'}
                              </span>
                            </button>
                          )}
                          {onViewMedicalHistory && (
                            <CanAccess
                              allowedRoles={['DOCTOR']}
                              requiredPermissions={['MEDICAL_RECORD_WRITE', 'PATIENT_PROFILE_READ']}
                            >
                              <button
                                type="button"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  onViewMedicalHistory(entry);
                                }}
                                aria-label={`Xem lịch sử khám của ${entry.patientName} (${entry.visitCode})`}
                                className="inline-flex items-center gap-1 rounded-lg border border-border bg-white px-2.5 py-1 text-xs font-semibold text-navy transition-colors hover:bg-canvas"
                              >
                                <History className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                                <span>Lịch sử khám</span>
                              </button>
                            </CanAccess>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}
