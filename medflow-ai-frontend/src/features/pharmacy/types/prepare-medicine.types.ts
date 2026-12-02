export interface MedicineBatchOption {
  batchId?: number;
  batchCode: string;
  expiryDate: string;
  availableStock: number;
  shelfLocation: string;
  isFefoRecommended?: boolean;
}

export interface PrepareMedicineItem {
  id: string;
  prescriptionItemId?: number;
  orderIndex: number;
  drugName: string;
  dosageForm: string;
  usageInstruction: string;
  prescribedQty: number;
  pickedQty: number;
  unit: string;
  availableBatches: MedicineBatchOption[];
  selectedBatchId?: number | null;
  selectedBatchCode: string;
  overrideReason?: string;
  isPrepared: boolean;
}

/** Lô đang chọn không phải lô ưu tiên FEFO (cần quyền lệch FEFO + lý do). */
export function isPrepareItemFefoOverride(item: PrepareMedicineItem): boolean {
  if (!item.selectedBatchCode && item.selectedBatchId == null) return false;
  const chosen =
    item.availableBatches.find(
      (batch) =>
        batch.batchId === item.selectedBatchId || batch.batchCode === item.selectedBatchCode,
    ) ?? undefined;
  if (!chosen) return false;
  return chosen.isFefoRecommended !== true;
}

export interface GppCheckItem {
  id: string;
  title: string;
  description: string;
  checked: boolean;
}

export interface PreparePrescriptionContext {
  prescriptionId?: number;
  rxCode: string;
  visitCode: string;
  patientName: string;
  patientCode: string;
  gender: string;
  ageLabel: string;
  doctorName: string;
  roomLabel: string;
  primaryDiagnosis: string;
  secondaryDiagnosis: string;
  criticalAllergy: string;
  paymentBadge: string;
  status?: string;
  items: PrepareMedicineItem[];
  gppChecks: GppCheckItem[];
  /** Có quyền chọn lô lệch ưu tiên FEFO (PHARMACY_FEFO_OVERRIDE). */
  canOverrideFefo: boolean;
  /** Số phút giữ thuốc sau khi soạn xong (mặc định 60). */
  reservationHoldMinutes: number;
}

export interface PrepareMedicineItemPayload {
  prescriptionItemId: number;
  medicineBatchId?: number | null;
  batchCode?: string | null;
  pickedQuantity: number;
  /** Bắt buộc (tối thiểu 5 ký tự) khi lô chọn lệch ưu tiên FEFO. */
  overrideReason?: string | null;
}

export interface PreparePrescriptionPayload {
  items: PrepareMedicineItemPayload[];
  notes?: string | null;
  /** true khi checklist GPP đã tick đủ; optional để body cũ vẫn hợp lệ. */
  checksConfirmed?: boolean;
  /** Mã các mục GPP đã tick (GppCheckItem.id). */
  gppChecks?: string[];
}

export interface PreparePrescriptionResponse {
  prescriptionId: number;
  prescriptionCode: string;
  dispenseId: number;
  status: string;
  preparedAt: string;
  preparedByStaffName: string;
  preparedItemCount: number;
  message: string;
  /** Mốc hết hạn giữ thuốc (null khi không giữ tồn kho). */
  reservationExpiresAt: string | null;
  reservationHoldMinutes: number;
}
