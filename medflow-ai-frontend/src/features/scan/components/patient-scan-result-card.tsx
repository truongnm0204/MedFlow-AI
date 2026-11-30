import { Building2, CalendarClock, QrCode } from 'lucide-react';

import { Alert } from '@/shared/ui/alert';
import { Badge } from '@/shared/ui/badge';
import { Card } from '@/shared/ui/card';

import type { PatientScanResolveResponse } from '../types/patient-scan.types';
import {
  SCAN_PRESENCE_STATE_LABELS,
  SCAN_STATE_FALLBACK_MESSAGES,
  SCAN_STATE_LABELS,
  SCAN_TARGET_TYPE_LABELS,
  type ScanResolveState,
} from '../types/scan.types';
import { formatScanDateTime } from '../utils/format-scan-datetime';

type BadgeTone = 'sky' | 'emerald' | 'amber' | 'rose' | 'slate';

const STATE_TONES: Record<ScanResolveState, BadgeTone> = {
  ACTIVE: 'emerald',
  PROCESSED: 'sky',
  EXPIRED: 'amber',
  REVOKED: 'rose',
  UNKNOWN: 'slate',
};

const STATUS_TONES: Record<string, BadgeTone> = {
  SCHEDULED: 'sky',
  RESCHEDULED: 'amber',
  ARRIVED: 'emerald',
  WAITING: 'sky',
  IN_PROGRESS: 'sky',
  COMPLETED: 'emerald',
  NO_SHOW: 'rose',
  INCOMPLETE: 'rose',
  CANCELLED: 'slate',
};

interface ScanInfoRow {
  label: string;
  value: string;
  mono?: boolean;
}

const DT_CLASS = 'text-[11px] font-semibold uppercase tracking-wide text-sub';
const DD_CLASS = 'mt-0.5 text-[15px] font-semibold leading-snug text-ink';
const DD_MONO_CLASS = 'mt-0.5 font-mono text-sm font-semibold tracking-wide text-ink';

/**
 * Thẻ kết quả tra cứu phiếu cho bệnh nhân (route `/s/:code`), tối ưu cho màn hình điện thoại:
 * một cột, chữ đủ lớn, không có hành động staff. Chỉ hiển thị field backend populate cho loại phiếu.
 */
export function PatientScanResultCard({ result }: { result: PatientScanResolveResponse }) {
  const { target, state } = result;
  const isReturnSchedule = result.type === 'RETURN_SCHEDULE';
  const isAppointment = result.type === 'APPOINTMENT';
  const isVisit = result.type === 'VISIT';
  const isDiagnosticOrder = result.type === 'DIAGNOSTIC_ORDER';
  const statusKey = target?.status?.trim().toUpperCase() ?? '';
  const presenceLabel = target?.presenceState
    ? (SCAN_PRESENCE_STATE_LABELS[target.presenceState] ?? target.presenceState)
    : null;

  const rows: ScanInfoRow[] = [];
  if (target) {
    if (isReturnSchedule) {
      if (target.scheduledReturnAt) {
        rows.push({
          label: 'Giờ hẹn quay lại',
          value: formatScanDateTime(target.scheduledReturnAt),
        });
      }
      if (target.expectedResultAt) {
        rows.push({
          label: 'Dự kiến có kết quả',
          value: formatScanDateTime(target.expectedResultAt),
        });
      }
      if (target.scheduleCode)
        rows.push({ label: 'Mã phiếu hẹn', value: target.scheduleCode, mono: true });
      if (target.visitCode)
        rows.push({ label: 'Mã lượt khám', value: target.visitCode, mono: true });
    }

    if (isAppointment) {
      if (target.scheduledAt) {
        const range = target.scheduledTimeRange ? ` (${target.scheduledTimeRange})` : '';
        rows.push({
          label: 'Giờ hẹn khám',
          value: `${formatScanDateTime(target.scheduledAt)}${range}`,
        });
      }
      if (target.appointmentCode) {
        rows.push({ label: 'Mã lịch hẹn', value: target.appointmentCode, mono: true });
      }
      if (target.visitCode)
        rows.push({ label: 'Mã lượt khám', value: target.visitCode, mono: true });
    }

    if (isVisit) {
      if (target.visitCode)
        rows.push({ label: 'Mã lượt khám', value: target.visitCode, mono: true });
      if (presenceLabel) rows.push({ label: 'Hiện diện', value: presenceLabel });
    }

    if (isDiagnosticOrder) {
      if (target.orderCode)
        rows.push({ label: 'Mã chỉ định', value: target.orderCode, mono: true });
      if (target.visitCode)
        rows.push({ label: 'Mã lượt khám', value: target.visitCode, mono: true });
    }

    if (target.serviceName) rows.push({ label: 'Dịch vụ', value: target.serviceName });
    if (target.servicePointName) {
      rows.push({ label: 'Điểm thực hiện', value: target.servicePointName });
    }
    if (target.roomName) rows.push({ label: 'Phòng', value: target.roomName });
    if (target.departmentName) rows.push({ label: 'Khoa', value: target.departmentName });
    if (target.doctorName) rows.push({ label: 'Bác sĩ', value: target.doctorName });
  }

  return (
    <Card className="overflow-hidden">
      <div className="flex items-start gap-3 px-5 pt-5">
        <div
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary text-white"
          aria-hidden="true"
        >
          <QrCode className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-sub">
            Kết quả tra cứu phiếu
          </p>
          <h1 className="mt-0.5 text-base font-bold leading-snug text-navy">
            {SCAN_TARGET_TYPE_LABELS[result.type]}
          </h1>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <Badge tone={STATE_TONES[state]}>{SCAN_STATE_LABELS[state]}</Badge>
            {target?.statusLabel && (
              <Badge tone={STATUS_TONES[statusKey] ?? 'slate'}>{target.statusLabel}</Badge>
            )}
          </div>
        </div>
      </div>

      {state !== 'ACTIVE' && (
        <div className="px-5 pt-4" role="alert">
          <Alert tone={state === 'REVOKED' || state === 'UNKNOWN' ? 'error' : 'warning'}>
            {result.stateMessage ?? SCAN_STATE_FALLBACK_MESSAGES[state]}
          </Alert>
        </div>
      )}

      {target && (
        <div className="mt-4 border-t border-border px-5 py-4">
          {(target.patientName || target.patientCode) && (
            <dl className="grid grid-cols-1 gap-3">
              {target.patientName && (
                <div>
                  <dt className={DT_CLASS}>Bệnh nhân</dt>
                  <dd className="mt-0.5 text-[17px] font-bold leading-snug text-ink">
                    {target.patientName}
                  </dd>
                </div>
              )}
              {target.patientCode && (
                <div>
                  <dt className={DT_CLASS}>Mã bệnh nhân</dt>
                  <dd className={DD_MONO_CLASS}>{target.patientCode}</dd>
                </div>
              )}
            </dl>
          )}

          {rows.length > 0 && (
            <dl
              className={`grid grid-cols-1 gap-3 ${
                target.patientName || target.patientCode ? 'mt-4 border-t border-border pt-4' : ''
              }`}
            >
              {rows.map((row) => (
                <div key={`${row.label}-${row.value}`}>
                  <dt className={`${DT_CLASS} flex items-center gap-1.5`}>
                    {row.label === 'Giờ hẹn quay lại' || row.label === 'Giờ hẹn khám' ? (
                      <CalendarClock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    ) : null}
                    {row.label}
                  </dt>
                  <dd className={row.mono ? DD_MONO_CLASS : DD_CLASS}>{row.value}</dd>
                </div>
              ))}
            </dl>
          )}

          {target.queueTicketNo && (
            <div className="mt-4 flex items-center justify-between rounded-xl border border-border bg-canvas px-4 py-3">
              <span className="text-xs font-semibold uppercase tracking-wide text-sub">
                Số thứ tự
              </span>
              <span className="text-2xl font-bold tracking-widest text-primary">
                {target.queueTicketNo}
              </span>
            </div>
          )}

          {target.hospitalName && (
            <p className="mt-4 flex items-center gap-1.5 border-t border-border pt-3 text-xs font-medium text-sub">
              <Building2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {target.hospitalName}
            </p>
          )}
        </div>
      )}

      <div className="border-t border-border bg-canvas px-5 py-3">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-sub">Mã phiếu</p>
        <p className="mt-0.5 break-all font-mono text-sm font-semibold tracking-wide text-ink">
          {result.code}
        </p>
      </div>
    </Card>
  );
}

/** Skeleton giữ đúng khung thẻ để trang không nhảy layout khi dữ liệu về (mobile-first). */
export function PatientScanResultSkeleton() {
  return (
    <Card className="overflow-hidden" aria-busy="true" aria-label="Đang tải thông tin phiếu">
      <div className="animate-pulse space-y-3 p-5">
        <div className="flex items-center gap-3">
          <div className="h-11 w-11 rounded-xl bg-canvas" />
          <div className="flex-1 space-y-2">
            <div className="h-2.5 w-24 rounded bg-canvas" />
            <div className="h-4 w-40 rounded bg-canvas" />
          </div>
        </div>
        <div className="h-3 w-20 rounded bg-canvas" />
        <div className="h-16 rounded-xl bg-canvas" />
        <div className="h-10 rounded-xl bg-canvas" />
      </div>
    </Card>
  );
}
