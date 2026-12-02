import {
  DISPENSE_STEP_META,
  type DispenseContext,
  type DispenseContextItem,
  type DispensePaymentInfo,
  type DispenseQueueItem,
  type DispenseStepCode,
  type DispenseStepDescriptor,
  type DispenseStepStatus,
} from './types/dispense-workbench.types';
import type { GppCheckItem, PrepareMedicineItem } from './types/prepare-medicine.types';

const STEP_ORDER: DispenseStepCode[] = [
  'review-payment',
  'prepare-fefo',
  'verify-counsel',
  'confirm-dispense',
];

export function findStepStatus(
  steps: DispenseStepStatus[] | undefined,
  code: DispenseStepCode,
): DispenseStepStatus | null {
  return steps?.find((step) => step.code === code) ?? null;
}

/** Stepper map trực tiếp steps[] từ context; không suy khoá từ payment/stock. */
export function buildDispenseSteps(
  steps: DispenseStepStatus[] | undefined,
  contextLoaded: boolean,
): DispenseStepDescriptor[] {
  return STEP_ORDER.map((code, index) => {
    const status = findStepStatus(steps, code);
    const locked = contextLoaded ? !(status?.canEnter ?? false) : index > 0;
    const fallbackReason = contextLoaded
      ? status?.disabledReason || 'Bước chưa sẵn sàng'
      : 'Đang tải ngữ cảnh cấp phát';
    return {
      id: index + 1,
      code,
      label: DISPENSE_STEP_META[code].label,
      description: DISPENSE_STEP_META[code].description,
      locked,
      lockReason: locked ? fallbackReason : (status?.disabledReason ?? null),
    };
  });
}

export function defaultGppChecks(): GppCheckItem[] {
  return [
    {
      id: 'gpp-right-drug',
      title: 'Đúng thuốc, đúng liều',
      description: 'Đối chiếu y lệnh và số lượng',
      checked: false,
    },
    {
      id: 'gpp-batch',
      title: 'Đúng lô, còn hạn',
      description: 'Kiểm tra lô FEFO và hạn dùng',
      checked: false,
    },
    {
      id: 'gpp-label',
      title: 'Nhãn & hướng dẫn',
      description: 'Đã ghi nhãn và hướng dẫn sử dụng',
      checked: false,
    },
  ];
}

export function isGppComplete(checks: GppCheckItem[]): boolean {
  return checks.length > 0 && checks.every((check) => check.checked);
}

export function paymentLabel(payment: DispensePaymentInfo): string {
  switch (payment.status.toUpperCase()) {
    case 'PAID':
      return 'Đã thanh toán đủ';
    case 'PARTIAL':
      return 'Thanh toán một phần';
    case 'UNPRICED':
      return 'Chưa có giá';
    default:
      return 'Chưa thanh toán';
  }
}

export function paymentTone(payment: DispensePaymentInfo): 'emerald' | 'amber' | 'rose' {
  switch (payment.status.toUpperCase()) {
    case 'PAID':
      return 'emerald';
    case 'UNPRICED':
      return 'rose';
    default:
      return 'amber';
  }
}

export function isPaymentUnpriced(payment: DispensePaymentInfo): boolean {
  return payment.status.toUpperCase() === 'UNPRICED';
}

function toPrepareItem(item: DispenseContextItem): PrepareMedicineItem {
  const batches =
    item.batches.length > 0 ? item.batches : item.suggestedBatch ? [item.suggestedBatch] : [];
  const selected =
    item.suggestedBatch ?? batches.find((batch) => batch.isFefoRecommended) ?? batches[0] ?? null;
  return {
    id: String(item.prescriptionItemId ?? item.orderIndex),
    prescriptionItemId: item.prescriptionItemId ?? undefined,
    orderIndex: item.orderIndex,
    drugName: item.drugName,
    dosageForm: item.dosageForm || 'Chưa cập nhật dạng bào chế',
    usageInstruction: item.usageInstruction || 'Dùng theo chỉ định của bác sĩ',
    prescribedQty: item.prescribedQty,
    pickedQty: item.prescribedQty,
    unit: item.unit || 'đơn vị',
    availableBatches: batches.map((batch) => ({
      batchId: batch.batchId ?? undefined,
      batchCode: batch.batchCode,
      expiryDate: batch.expiryDate,
      availableStock: batch.availableStock,
      shelfLocation: batch.shelfLocation,
      isFefoRecommended: batch.isFefoRecommended,
    })),
    selectedBatchId: selected?.batchId ?? null,
    selectedBatchCode: selected?.batchCode ?? '',
    overrideReason: '',
    isPrepared: true,
  };
}

export function contextToPrepareItems(context: DispenseContext | undefined): PrepareMedicineItem[] {
  return (context?.items ?? []).map(toPrepareItem);
}

export function findNextOrderCode(items: DispenseQueueItem[], currentCode: string): string | null {
  const next = items.find((item) => item.prescriptionCode !== currentCode);
  return next?.prescriptionCode ?? null;
}

/** Chỉ đơn đã/đang soạn mới được đóng với lý do không lấy thuốc tại viện. */
export function canMarkNotCollected(status: string | null | undefined): boolean {
  const normalized = status?.trim().toUpperCase();
  return normalized === 'PREPARING' || normalized === 'READY';
}
