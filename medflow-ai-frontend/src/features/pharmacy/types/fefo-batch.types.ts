export type BatchStatus = 'AVAILABLE' | 'FEFO_RECOMMENDED' | 'EXPIRED' | 'BLOCKED';

export interface FefoBatchRecord {
  id: string;
  batchCode: string;
  drugName: string;
  manufacturer: string;
  expiryDate: string;
  daysUntilExpiry: number;
  availableQty: number;
  unit: string;
  shelfLocation: string;
  status: BatchStatus;
  isSelectable?: boolean;
  isFefoRecommended?: boolean;
  blockReason?: string;
}

export interface MedicineBatchRequirement {
  id: string;
  drugName: string;
  dosageForm: string;
  requiredQty: number;
  unit: string;
  selectedBatchId: string | null;
  overrideReason?: string;
  batches: FefoBatchRecord[];
}

/** Lô đang chọn không phải lô ưu tiên FEFO → cần quyền lệch FEFO + lý do (tối thiểu 5 ký tự). */
export function isRequirementFefoOverride(requirement: MedicineBatchRequirement): boolean {
  if (!requirement.selectedBatchId) return false;
  const chosen = requirement.batches.find((b) => b.id === requirement.selectedBatchId);
  if (!chosen) return false;
  return chosen.isFefoRecommended !== true;
}

export interface FefoBatchSelectionContext {
  prescriptionId: number;
  prescriptionCode: string;
  visitId: number;
  visitCode: string;
  patientCode: string;
  patientName: string;
  status: string;
  dispenseId?: number | null;
  todayHospitalDate: string;
  items: MedicineBatchRequirement[];
  /** Có quyền chọn lô lệch ưu tiên FEFO (PHARMACY_FEFO_OVERRIDE). */
  canOverrideFefo: boolean;
}

export interface SelectFefoBatchItemPayload {
  prescriptionItemId: number;
  medicineBatchId?: number | null;
  batchCode?: string | null;
  pickedQuantity?: number;
  overrideReason?: string | null;
}

export interface SelectFefoBatchesPayload {
  items: SelectFefoBatchItemPayload[];
  overrideReason?: string | null;
  notes?: string | null;
}

export interface SelectFefoBatchesResponse {
  prescriptionId: number;
  prescriptionCode: string;
  dispenseId: number;
  status: string;
  selectedAt: string;
  selectedByStaffName: string;
  itemCount: number;
  message: string;
}
