import { BadgeCheck, CircleAlert, Wallet } from 'lucide-react';

import { Badge } from '@/shared/ui/badge';

import type { DispatchDoctor } from '../types/doctor-dispatch.types';
import {
  capacityBadge,
  eligibilityStatusLabel,
  formatCapacityLimit,
  formatCapacityRemaining,
  formatDispatchMoney,
  priceSourceLabel,
} from '../utils/doctor-dispatch';

interface DispatchDoctorCardProps {
  doctor: DispatchDoctor;
  selected: boolean;
  selectable: boolean;
  onSelect: (doctorId: number) => void;
}

export function DispatchDoctorCard({
  doctor,
  selected,
  selectable,
  onSelect,
}: DispatchDoctorCardProps) {
  const badge = capacityBadge(doctor.capacity);
  const exclusion = doctor.exclusionReason?.trim() || null;

  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      aria-label={`Chọn ${doctor.doctorName}`}
      disabled={!selectable}
      data-testid={`dispatch-doctor-${doctor.doctorCode}`}
      onClick={() => onSelect(doctor.doctorId)}
      className={`w-full rounded-2xl border bg-white p-4 text-left transition-all ${
        selected
          ? 'border-primary ring-2 ring-primary shadow-sm'
          : 'border-border hover:border-primary/50'
      } ${selectable ? '' : 'cursor-not-allowed opacity-80'}`}
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className={`mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${
            selected ? 'border-primary' : 'border-border'
          }`}
        >
          {selected && <span className="h-2.5 w-2.5 rounded-full bg-primary" />}
        </span>

        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-bold text-navy">
                  {doctor.professionalTitle ? `${doctor.professionalTitle} ` : ''}
                  {doctor.doctorName}
                </span>
                <span className="font-mono text-[10px] font-semibold text-sub">
                  {doctor.doctorCode}
                </span>
                <Badge tone={badge.tone}>{badge.label}</Badge>
                {doctor.isServiceAuthorized ? (
                  <Badge tone="emerald">
                    <BadgeCheck className="mr-1 h-3 w-3" aria-hidden="true" />
                    Được phân quyền
                  </Badge>
                ) : (
                  <Badge tone="rose">Chưa phân quyền</Badge>
                )}
              </div>
              <div className="mt-1 text-xs text-sub">
                {[doctor.departmentName, doctor.specialtyName].filter(Boolean).join(' • ') ||
                  'Chưa có khoa/chuyên khoa'}
              </div>
            </div>

            {doctor.estimatedPrice ? (
              <div className="shrink-0 text-right" data-testid="dispatch-price">
                <div className="text-sm font-bold text-navy">
                  {formatDispatchMoney(doctor.estimatedPrice.amount)}
                </div>
                <div className="text-[10px] font-semibold text-sub">
                  {priceSourceLabel(doctor.estimatedPrice.priceSource)}
                </div>
                <div className="font-mono text-[9px] text-sub">
                  Phiên bản {doctor.estimatedPrice.version}
                </div>
              </div>
            ) : (
              <div className="shrink-0 text-right text-[10px] font-semibold text-sub">
                Chưa có giá ước tính
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-2 text-[11px] text-sub sm:grid-cols-2">
            <div className="rounded-lg border border-border bg-canvas px-2.5 py-1.5">
              <span className="font-semibold text-ink">Trong ngày</span>{' '}
              {formatCapacityLimit(doctor.capacity.dailyUsed, doctor.capacity.dailyLimit)} ·{' '}
              {formatCapacityRemaining(doctor.capacity.dailyRemaining)}
            </div>
            <div className="rounded-lg border border-border bg-canvas px-2.5 py-1.5">
              <span className="font-semibold text-ink">Ca {doctor.capacity.shiftCode}</span>{' '}
              {formatCapacityLimit(doctor.capacity.shiftUsed, doctor.capacity.shiftLimit)} ·{' '}
              {formatCapacityRemaining(doctor.capacity.shiftRemaining)}
            </div>
          </div>

          {doctor.reason ? (
            <div className="flex items-start gap-1.5 text-[11px] font-medium text-amber-700">
              <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {doctor.reason}
            </div>
          ) : null}

          {exclusion ? (
            <div className="flex items-start gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] font-semibold text-rose-700">
              <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {exclusion}
            </div>
          ) : null}

          {!doctor.isEligible && !exclusion ? (
            <div className="text-[11px] font-semibold text-rose-700">
              {eligibilityStatusLabel(doctor.eligibilityStatus)}
            </div>
          ) : null}

          {doctor.estimatedPrice ? (
            <div className="flex items-center gap-1 text-[10px] text-sub">
              <Wallet className="h-3 w-3" aria-hidden="true" />
              Giá ước tính theo cấu hình hiện hành, có thể đổi khi xác nhận.
            </div>
          ) : null}
        </div>
      </div>
    </button>
  );
}
