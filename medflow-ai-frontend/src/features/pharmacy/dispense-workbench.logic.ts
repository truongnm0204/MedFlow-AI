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
import {
  isPrepareItemFefoOverride,
  type GppCheckItem,
  type PrepareMedicineItem,
} from './types/prepare-medicine.types';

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

/** Nhãn STT khi đã thu tiền nhưng BE chưa cấp số nhà thuốc. */
export const PHARMACY_TICKET_UNISSUED_LABEL = 'Chưa cấp số';
/** Nhãn STT khi chưa thu tiền thuốc (BE chỉ cấp ticketNo sau khi thu tiền). */
export const PHARMACY_TICKET_UNPAID_LABEL = 'Chưa thu tiền';

/**
 * Nhãn cột STT nhà thuốc theo trạng thái thật của vé.
 * BE: đơn thuốc chỉ có ticketNo (P###) SAU khi thu tiền thuốc; trước đó ticketNo null là đúng.
 * - Có ticketNo -> giữ nguyên P###.
 * - Không có ticketNo nhưng payment.status = PAID -> đã thu tiền nhưng chưa cấp số -> 'Chưa cấp số'.
 * - Còn lại (UNPAID/PARTIAL/UNPRICED/không rõ) -> chưa thu tiền -> 'Chưa thu tiền'.
 * Chỉ dựa vào field payment.status của BE, không suy diễn thêm.
 */
export function pharmacyTicketLabel(
  ticketNo: string | null | undefined,
  paymentStatus: string | null | undefined,
): string {
  const ticket = ticketNo?.trim();
  if (ticket) return ticket;
  return paymentStatus?.trim().toUpperCase() === 'PAID'
    ? PHARMACY_TICKET_UNISSUED_LABEL
    : PHARMACY_TICKET_UNPAID_LABEL;
}

/** true khi giá trị cột STT là một số vé thật (P###), không phải nhãn trạng thái. */
export function isRealPharmacyTicket(ticketNo: string | null | undefined): boolean {
  const ticket = ticketNo?.trim();
  if (!ticket) return false;
  return ticket !== PHARMACY_TICKET_UNISSUED_LABEL && ticket !== PHARMACY_TICKET_UNPAID_LABEL;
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
    dosageForm: item.dosageForm || '—',
    usageInstruction: item.usageInstruction || '—',
    prescribedQty: item.prescribedQty,
    pickedQty: item.prescribedQty,
    unit: item.unit || '—',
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
    isPrepared: false,
  };
}

export function contextToPrepareItems(context: DispenseContext | undefined): PrepareMedicineItem[] {
  return (context?.items ?? []).map(toPrepareItem);
}

/** Mirror điều kiện soạn ở client; BE vẫn là nơi enforce khi POST prepare. */
export function prepareValidationReason(
  items: PrepareMedicineItem[],
  checks: GppCheckItem[],
  canOverrideFefo: boolean,
): string | null {
  if (items.length === 0) return 'Chưa tải được danh sách thuốc của đơn';
  if (items.some((item) => item.prescriptionItemId == null)) {
    return 'Thiếu mã dòng thuốc để xác nhận soạn';
  }
  if (items.some((item) => !item.selectedBatchCode && item.selectedBatchId == null)) {
    return 'Thiếu lô thuốc cho một hoặc nhiều dòng';
  }
  if (items.some((item) => item.pickedQty !== item.prescribedQty)) {
    return 'Số lượng thực soạn chưa khớp y lệnh';
  }
  if (!canOverrideFefo && items.some(isPrepareItemFefoOverride)) {
    return 'Cần quyền lệch FEFO';
  }
  if (
    canOverrideFefo &&
    items.some(
      (item) => isPrepareItemFefoOverride(item) && (item.overrideReason?.trim().length ?? 0) < 5,
    )
  ) {
    return 'Thiếu lý do chọn lô lệch FEFO (tối thiểu 5 ký tự)';
  }
  const unprepared = items.filter((item) => !item.isPrepared).length;
  if (unprepared > 0) return `Còn ${unprepared} khoản thuốc chưa đánh dấu đã soạn`;
  if (!isGppComplete(checks)) return 'Chưa tick đủ checklist GPP';
  return null;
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
