import { CalendarClock, MapPin, Route, UserRound } from 'lucide-react';

import { Badge } from '@/shared/ui/badge';

import type { ConsultationWorkspaceResponseDto } from '../types/consultation-workspace.types';
import { hasSignificantAllergy } from '../utils/allergy-warning';
import { resolveExaminationFeeBadge } from '../utils/doctor-assigned-queue-entry';
import { resolvePriorityMeta } from '../utils/doctor-assigned-queue-meta';

export interface WorkbenchCaseHeaderProps {
  workspace: ConsultationWorkspaceResponseDto;
  onOpenJourney: () => void;
}

function formatAppointmentTime(value: string | null | undefined): string {
  if (!value) return '—';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime())
    ? '—'
    : parsed.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
}

function ageLabel(workspace: ConsultationWorkspaceResponseDto): string {
  const patient = workspace.patient;
  if (patient.age !== null) return `${patient.age} tuổi`;
  if (patient.birthYear !== null) return `Năm sinh ${patient.birthYear}`;
  return 'Chưa rõ tuổi';
}

/**
 * Header ca đang chọn: chỉ thông tin định danh + vị trí + ưu tiên.
 * Hồ sơ sâu, lịch sử khám và lộ trình nằm trong drawer, không nhồi vào màn chính.
 */
export function WorkbenchCaseHeader({ workspace, onOpenJourney }: WorkbenchCaseHeaderProps) {
  const { patient, visit, queue } = workspace;
  const priority = resolvePriorityMeta(queue?.priority);
  const ticketNo = queue?.ticketNo?.trim() || '—';
  const feeBadge = resolveExaminationFeeBadge(queue?.isExaminationFeePaid, queue?.unpaidAmount);

  return (
    <section
      aria-label="Thông tin ca đang khám"
      className="rounded-2xl border border-border bg-white p-4 shadow-sm"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-primary/20 bg-primary/10 text-primary">
            <UserRound className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate text-base font-bold text-navy">{patient.fullName}</h2>
              <span className="rounded-md border border-border bg-canvas px-2 py-0.5 font-mono text-[11px] font-bold text-navy">
                {patient.patientCode}
              </span>
              <Badge tone={priority.tone}>{priority.label}</Badge>
              <Badge tone="slate">STT {ticketNo}</Badge>
              {feeBadge ? <Badge tone={feeBadge.tone}>{feeBadge.label}</Badge> : null}
            </div>
            <p className="text-xs text-sub">
              {patient.genderLabel || '—'} • {ageLabel(workspace)} •{' '}
              <span className="font-mono">{visit.visitCode}</span>
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenJourney}
          className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-white px-3 py-2 text-xs font-semibold text-navy transition-colors hover:bg-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
        >
          <Route className="h-4 w-4" aria-hidden="true" />
          <span>Xem lộ trình</span>
        </button>
      </div>

      <dl className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
        <div className="rounded-lg border border-border bg-canvas px-2.5 py-2">
          <dt className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-sub">
            <MapPin className="h-3 w-3" aria-hidden="true" />
            Phòng
          </dt>
          <dd className="mt-0.5 font-bold text-ink">{visit.roomCode || visit.roomName || '—'}</dd>
        </div>
        <div className="rounded-lg border border-border bg-canvas px-2.5 py-2">
          <dt className="text-[10px] font-semibold uppercase tracking-wide text-sub">Khoa</dt>
          <dd className="mt-0.5 truncate font-bold text-ink">{visit.departmentName || '—'}</dd>
        </div>
        <div className="rounded-lg border border-border bg-canvas px-2.5 py-2">
          <dt className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-sub">
            <CalendarClock className="h-3 w-3" aria-hidden="true" />
            Giờ hẹn
          </dt>
          <dd className="mt-0.5 font-bold text-ink">
            {formatAppointmentTime(visit.scheduledStartAt)}
          </dd>
        </div>
        <div className="rounded-lg border border-border bg-canvas px-2.5 py-2">
          <dt className="text-[10px] font-semibold uppercase tracking-wide text-sub">Trạng thái</dt>
          <dd className="mt-0.5 truncate font-bold text-ink">
            {visit.statusLabel || workspace.workspaceState}
          </dd>
        </div>
      </dl>

      {hasSignificantAllergy(patient.allergiesSummary) ? (
        <p
          role="note"
          className="mt-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700"
        >
          Dị ứng: {patient.allergiesSummary!.trim()}
        </p>
      ) : null}
    </section>
  );
}
