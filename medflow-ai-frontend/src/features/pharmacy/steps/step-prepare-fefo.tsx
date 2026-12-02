import { ArrowLeft, ArrowRight } from 'lucide-react';

import { Alert } from '@/shared/ui/alert';
import { Button } from '@/shared/ui/button';

import { PrepareGppChecklist } from '../components/prepare-gpp-checklist';
import { PrepareMedicineTable } from '../components/prepare-medicine-table';
import { ReservationHoldBanner } from '../components/reservation-hold-banner';
import type { DispenseReservation, DispenseStockShortage } from '../types/dispense-workbench.types';
import type { GppCheckItem, PrepareMedicineItem } from '../types/prepare-medicine.types';

interface StepPrepareFefoProps {
  items: PrepareMedicineItem[];
  checks: GppCheckItem[];
  canOverrideFefo: boolean;
  reservation: DispenseReservation;
  shortages: DispenseStockShortage[];
  isSubmitting: boolean;
  errorMessage: string | null;
  nextLockReason: string | null;
  onPickedQtyChange: (itemId: string, qty: number) => void;
  onBatchChange: (itemId: string, batchCode: string) => void;
  onOverrideReasonChange: (itemId: string, reason: string) => void;
  onTogglePrepared: (itemId: string) => void;
  onToggleCheck: (checkId: string) => void;
  onBack: () => void;
  onNext: () => void;
}

/** Bước 2 — GỘP soạn thuốc + chọn lô FEFO per dòng + checklist GPP + đếm ngược giữ chỗ. */
export function StepPrepareFefo({
  items,
  checks,
  canOverrideFefo,
  reservation,
  shortages,
  isSubmitting,
  errorMessage,
  nextLockReason,
  onPickedQtyChange,
  onBatchChange,
  onOverrideReasonChange,
  onTogglePrepared,
  onToggleCheck,
  onBack,
  onNext,
}: StepPrepareFefoProps) {
  return (
    <div className="space-y-4">
      <ReservationHoldBanner
        expiresAt={reservation.active ? reservation.expiresAt : null}
        holdMinutes={reservation.holdMinutes}
      />

      {shortages.length > 0 && (
        <Alert tone="error">
          <p className="font-bold">Thiếu tồn kho — chưa thể phát đủ đơn.</p>
          <ul className="mt-1 list-disc pl-4">
            {shortages.map((shortage) => (
              <li key={shortage.drugName}>
                {shortage.drugName}: cần {shortage.requiredQty}, còn {shortage.availableQty}
              </li>
            ))}
          </ul>
        </Alert>
      )}

      <PrepareMedicineTable
        items={items}
        canOverrideFefo={canOverrideFefo}
        onPickedQtyChange={onPickedQtyChange}
        onBatchChange={onBatchChange}
        onOverrideReasonChange={onOverrideReasonChange}
        onTogglePrepared={onTogglePrepared}
      />

      <PrepareGppChecklist checks={checks} onToggleCheck={onToggleCheck} />

      {errorMessage && <Alert tone="error">{errorMessage}</Alert>}

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border bg-white px-4 py-3">
        <span className="text-[11px] font-semibold text-sub">
          {nextLockReason
            ? `Chưa thể sang bước 3: ${nextLockReason}`
            : 'Đã đủ lô, số lượng và checklist GPP.'}
        </span>
        <div className="flex gap-2">
          <Button type="button" variant="secondary" onClick={onBack}>
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Quay lại
          </Button>
          <Button
            type="button"
            onClick={onNext}
            disabled={Boolean(nextLockReason) || isSubmitting}
            loading={isSubmitting}
          >
            Xác nhận soạn &amp; tiếp tục
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      </div>
    </div>
  );
}
