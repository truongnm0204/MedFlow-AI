import { useState } from 'react';
import { Ban } from 'lucide-react';

import { Button } from '@/shared/ui/button';

import { useMarkPrescriptionNotCollected } from '@/features/pharmacy/hooks/use-mark-not-collected';
import { NotCollectedModal } from '@/features/pharmacy/components/not-collected-modal';

import { useVisitPrescriptionCode } from '../hooks/use-visit-prescription-code';

interface AppointmentPharmacyNotCollectedProps {
  visitCode: string;
}

/** Nút + modal "Không lấy thuốc tại viện" ở cổng bệnh nhân (chỉ gắn khi đơn đang/đã soạn). */
export function AppointmentPharmacyNotCollected({
  visitCode,
}: AppointmentPharmacyNotCollectedProps) {
  const prescriptionQuery = useVisitPrescriptionCode(visitCode);
  const prescriptionCode = prescriptionQuery.data?.prescriptionCode?.trim() || '';
  const mutation = useMarkPrescriptionNotCollected('patient');
  const [open, setOpen] = useState(false);

  const handleSubmit = (reason: string, note: string | null) => {
    if (!prescriptionCode || mutation.isPending) return;
    mutation.mutate(
      { idOrCode: prescriptionCode, payload: { reason, note } },
      { onSuccess: () => setOpen(false) },
    );
  };

  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <Button
        type="button"
        variant="secondary"
        size="sm"
        disabled={!prescriptionCode}
        title={prescriptionCode ? undefined : 'Chưa xác định được đơn thuốc của lượt khám'}
        onClick={() => {
          mutation.reset();
          setOpen(true);
        }}
      >
        <Ban className="h-3.5 w-3.5" aria-hidden="true" />
        Không lấy thuốc tại viện
      </Button>
      {prescriptionQuery.isPending ? (
        <span className="text-[11px] text-sub">Đang xác định đơn thuốc...</span>
      ) : null}

      {open ? (
        <NotCollectedModal
          open
          prescriptionCode={prescriptionCode}
          isSubmitting={mutation.isPending}
          errorMessage={mutation.error ? mutation.error.message : null}
          onClose={() => {
            setOpen(false);
            mutation.reset();
          }}
          onSubmit={handleSubmit}
        />
      ) : null}
    </div>
  );
}
