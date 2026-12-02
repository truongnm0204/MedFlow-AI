import { MapPin, Route } from 'lucide-react';

import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Card, CardContent } from '@/shared/ui/card';

export interface WorkbenchCaseHeaderView {
  orderCode: string;
  visitCode: string;
  patientName: string;
  patientCode: string;
  genderLabel: string;
  birthLabel: string;
  serviceName: string;
  roomName: string;
  ticketNo: string | null;
  priorityLabel: string;
  statusLabel: string;
  orderingDoctorName: string;
  sourceLabel: string;
}

interface WorkbenchCaseHeaderProps {
  caseView: WorkbenchCaseHeaderView | null;
  onOpenJourney: () => void;
}

export function WorkbenchCaseHeader({ caseView, onOpenJourney }: WorkbenchCaseHeaderProps) {
  if (!caseView) {
    return (
      <Card>
        <CardContent className="py-8 text-center">
          <p className="text-sm font-semibold text-navy">Chọn một ca ở hàng đợi để bắt đầu</p>
          <p className="mt-1 text-xs text-sub">
            Ca đang chọn hiển thị thông tin bệnh nhân, bước tiếp theo và kết quả tại đây.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card data-testid="workbench-case-header">
      <CardContent className="space-y-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex h-7 min-w-12 items-center justify-center rounded-lg bg-navy px-2 font-mono text-sm font-bold text-white">
                {caseView.ticketNo || '—'}
              </span>
              <Badge tone="sky">{caseView.statusLabel}</Badge>
              {caseView.priorityLabel && caseView.priorityLabel !== 'Bình thường' ? (
                <Badge tone="rose">{caseView.priorityLabel}</Badge>
              ) : null}
              <span className="font-mono text-[11px] font-semibold text-sub">
                {caseView.orderCode}
              </span>
            </div>
            <h2 className="mt-1.5 truncate text-base font-bold text-ink">{caseView.patientName}</h2>
            <p className="text-[11px] text-sub">
              {[caseView.patientCode, caseView.birthLabel, caseView.genderLabel]
                .filter(Boolean)
                .join(' • ')}
            </p>
          </div>

          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={onOpenJourney}
            data-testid="workbench-open-journey"
          >
            <Route className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Xem lộ trình</span>
          </Button>
        </div>

        <dl className="grid grid-cols-1 gap-2 rounded-xl border border-border bg-canvas px-3 py-2.5 text-xs sm:grid-cols-2">
          <div>
            <dt className="font-semibold text-sub">Dịch vụ</dt>
            <dd className="font-semibold text-navy">{caseView.serviceName || '—'}</dd>
          </div>
          <div>
            <dt className="font-semibold text-sub">Phòng / điểm thực hiện</dt>
            <dd className="flex items-center gap-1 font-semibold text-navy">
              <MapPin className="h-3 w-3 text-sub" aria-hidden="true" />
              {caseView.roomName || '—'}
            </dd>
          </div>
          <div>
            <dt className="font-semibold text-sub">Bác sĩ chỉ định</dt>
            <dd className="text-ink">{caseView.orderingDoctorName || '—'}</dd>
          </div>
          <div>
            <dt className="font-semibold text-sub">Nguồn chỉ định</dt>
            <dd className="text-ink">{caseView.sourceLabel || '—'}</dd>
          </div>
        </dl>
      </CardContent>
    </Card>
  );
}
