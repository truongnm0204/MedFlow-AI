import { ArrowLeft, ArrowRight, ScanLine } from 'lucide-react';

import { Alert } from '@/shared/ui/alert';
import { Button } from '@/shared/ui/button';

import { DispenseIdentityVerificationCard } from '../components/dispense-identity-verification-card';
import { DispenseMedicationCounselingList } from '../components/dispense-medication-counseling-list';
import type {
  DispenseConfirmContext,
  DispenseMedicationCounselingItem,
  PharmacistHandoverCheck,
} from '../types/dispense-confirm.types';
import type { DispenseQueueItem } from '../types/dispense-workbench.types';
import type { PreparePrescriptionContext } from '../types/prepare-medicine.types';

interface StepVerifyCounselProps {
  context: PreparePrescriptionContext;
  queueItem: DispenseQueueItem | null;
  paymentSettled: boolean;
  scanValue: string;
  scanConfirmed: boolean;
  scanError: string | null;
  checks: PharmacistHandoverCheck[];
  nextLockReason: string | null;
  onScanValueChange: (value: string) => void;
  onConfirmScan: () => void;
  onToggleCheck: (checkId: string) => void;
  onBack: () => void;
  onNext: () => void;
}

/** Bước 3 — đối chiếu bằng QUÉT MÃ ĐƠN (không CCCD) + tư vấn hướng dẫn dùng thuốc. */
export function StepVerifyCounsel({
  context,
  queueItem,
  paymentSettled,
  scanValue,
  scanConfirmed,
  scanError,
  checks,
  nextLockReason,
  onScanValueChange,
  onConfirmScan,
  onToggleCheck,
  onBack,
  onNext,
}: StepVerifyCounselProps) {
  const dispenseContext: DispenseConfirmContext = {
    rxCode: context.rxCode,
    ticketNo: queueItem?.ticketNo || '—',
    visitCode: context.visitCode,
    issuedAt: '',
    doctorName: context.doctorName,
    totalPaidFormatted: paymentSettled ? 'Đã thanh toán' : 'Chưa thanh toán',
    paymentMethodLabel: '',
    paymentStatus: paymentSettled ? 'PAID' : 'PENDING_PAYMENT',
    regimenBadge: 'Hướng dẫn dùng thuốc theo đơn',
    receiver: {
      fullName: context.patientName,
      patientCode: context.patientCode,
      identityCard: '',
      phone: '',
      receiverName: context.patientName,
      relationship: 'Bản thân',
      isIdentityVerified: scanConfirmed,
    },
    medications: [],
    checks: [],
    canDispense: false,
  };

  const medications: DispenseMedicationCounselingItem[] = context.items.map((item) => {
    const batch = item.availableBatches.find(
      (option) => option.batchCode === item.selectedBatchCode,
    );
    return {
      id: item.id,
      orderIndex: item.orderIndex,
      prescriptionItemId: item.prescriptionItemId,
      drugName: item.drugName,
      qtyLabel: `${item.pickedQty} ${item.unit}`,
      prescribedQuantity: item.prescribedQty,
      dispensedQuantity: item.pickedQty,
      unit: item.unit,
      batchCode: item.selectedBatchCode || 'Chưa chọn lô',
      expiryDate: batch?.expiryDate || 'Chưa cập nhật',
      dosageInstruction: item.usageInstruction,
      warningNote: '',
    };
  });

  return (
    <div className="space-y-4">
      <DispenseIdentityVerificationCard
        context={dispenseContext}
        isIdentityVerified={scanConfirmed}
        onToggleIdentityVerified={onConfirmScan}
        scanMode={{
          expectedCode: context.rxCode,
          scanValue,
          scanConfirmed,
          error: scanError,
          onChange: onScanValueChange,
          onConfirm: onConfirmScan,
        }}
      />

      <DispenseMedicationCounselingList
        regimenBadge="Tư vấn trực tiếp tại quầy — đối chiếu đúng mã đơn"
        medications={medications}
        checks={checks}
        onToggleCheck={onToggleCheck}
      />

      {nextLockReason && (
        <Alert tone="warning">
          <span className="flex items-center gap-1.5 font-semibold">
            <ScanLine className="h-4 w-4 shrink-0" aria-hidden="true" />
            Chưa thể sang bước 4: {nextLockReason}
          </span>
        </Alert>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border bg-white px-4 py-3">
        <span className="text-[11px] font-semibold text-sub">
          {scanConfirmed ? 'Đã đối chiếu mã đơn khớp.' : 'Quét hoặc nhập đúng mã đơn để đối chiếu.'}
        </span>
        <div className="flex gap-2">
          <Button type="button" variant="secondary" onClick={onBack}>
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Quay lại
          </Button>
          <Button type="button" onClick={onNext} disabled={Boolean(nextLockReason)}>
            Tiếp tục xác nhận
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      </div>
    </div>
  );
}
