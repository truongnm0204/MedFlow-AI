import { ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';

import { NextActionButton, PatientDrawer, PatientJourneyStrip } from '@/shared/components/journey';
import { getErrorMessage } from '@/shared/lib/get-error-message';
import { Popover } from '@/shared/ui/popover';
import { Spinner } from '@/shared/ui/spinner';

import { usePatientDetail } from '../../hooks/use-reception-api';
import type { ResolvedPrimaryAction } from '../../utils/workbench-actions';
import type { WorkbenchSecondaryAction } from '../../types/workbench.types';

interface WorkbenchDrawerProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  visitCode?: string | null;
  patientCode?: string | null;
  summary: ReactNode;
  primary: ResolvedPrimaryAction;
  onPrimary: () => void;
  secondary: WorkbenchSecondaryAction[];
}

function InfoRow({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div className="flex items-start justify-between gap-3 py-1.5">
      <span className="shrink-0 text-[11px] text-sub">{label}</span>
      <span className="text-right text-xs font-medium text-ink">{value || '—'}</span>
    </div>
  );
}

export function WorkbenchDrawer({
  open,
  onClose,
  title,
  subtitle,
  visitCode,
  patientCode,
  summary,
  primary,
  onPrimary,
  secondary,
}: WorkbenchDrawerProps) {
  const detailQuery = usePatientDetail(open ? (patientCode ?? null) : null);
  const patient = detailQuery.data ?? null;

  return (
    <PatientDrawer open={open} onClose={onClose} title={title} subtitle={subtitle}>
      <div className="space-y-4">
        <div className="rounded-xl border border-border bg-white p-4">
          <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-sub">Tóm tắt</h3>
          {summary}
        </div>

        {visitCode ? (
          <PatientJourneyStrip visitIdOrCode={visitCode} audience="reception" compact />
        ) : null}

        <div className="rounded-xl border border-border bg-white p-4">
          <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-sub">
            Hồ sơ bệnh nhân
          </h3>
          {!patientCode ? (
            <p className="text-xs text-sub">Chưa có mã bệnh nhân để tải hồ sơ.</p>
          ) : detailQuery.isPending ? (
            <div role="status" className="flex items-center gap-2 text-xs text-sub">
              <Spinner className="h-3.5 w-3.5" />
              Đang tải hồ sơ...
            </div>
          ) : detailQuery.isError ? (
            <p className="text-xs text-rose-700">
              {getErrorMessage(detailQuery.error, 'Không tải được hồ sơ bệnh nhân.')}
            </p>
          ) : (
            <div className="divide-y divide-border">
              <InfoRow label="Họ tên" value={patient?.fullName} />
              <InfoRow label="Mã BN" value={patient?.patientCode ?? patientCode} />
              <InfoRow label="Ngày sinh" value={patient?.dateOfBirth} />
              <InfoRow label="CCCD" value={patient?.cccd} />
              <InfoRow label="Điện thoại" value={patient?.phone} />
              <InfoRow label="BHYT" value={patient?.bhytNumber} />
              <InfoRow label="Địa chỉ" value={patient?.address} />
            </div>
          )}
        </div>
      </div>

      <div className="mt-4 border-t border-border pt-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex-1">
            <NextActionButton
              label={primary.label}
              disabledReason={primary.disabledReason}
              disabled={primary.intent.kind === 'none'}
              onClick={onPrimary}
              size="lg"
            />
          </div>

          {secondary.length > 0 ? (
            <Popover
              className="shrink-0"
              trigger={() => (
                <span className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-border bg-white px-4 py-3 text-sm font-semibold text-navy shadow-sm transition-colors hover:bg-canvas">
                  Thao tác khác
                  <ChevronDown className="h-4 w-4" aria-hidden="true" />
                </span>
              )}
            >
              <div className="flex flex-col">
                {secondary.map((action) => (
                  <button
                    key={action.label}
                    type="button"
                    disabled={Boolean(action.disabledReason)}
                    title={action.disabledReason ?? undefined}
                    onClick={action.onSelect}
                    className="rounded-lg px-3 py-2 text-left text-xs font-medium text-ink transition-colors hover:bg-canvas disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <span className="block">{action.label}</span>
                    {action.disabledReason ? (
                      <span className="mt-0.5 block text-[10px] font-normal text-amber-700">
                        {action.disabledReason}
                      </span>
                    ) : null}
                  </button>
                ))}
              </div>
            </Popover>
          ) : null}
        </div>
      </div>
    </PatientDrawer>
  );
}
