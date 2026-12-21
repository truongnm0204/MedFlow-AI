// Types cho màn Kho thuốc — 2 endpoint additive mới của BE (PR #1128):
//   GET /api/v1/pharmacy/inventory/batches      (tab "Lô thuốc & hạn dùng")
//   GET /api/v1/pharmacy/inventory/reservations (tab "Tồn kho giữ chỗ")

/** Item lô thuốc từ GET /pharmacy/inventory/batches. */
export interface PharmacyInventoryBatchItem {
  batchId: number;
  medicineId: number | null;
  medicineName: string;
  medicineCode: string | null;
  strength: string | null;
  dosageForm: string | null;
  dispensingUnit: string | null;
  batchNumber: string | null;
  /** HSD dạng "yyyy-MM-dd" (DateOnly). null khi lô chưa khai báo hạn. */
  expiryDate: string | null;
  receivedAt: string | null;
  quantityOnHand: number;
  reservedQuantity: number;
  /** onHand - reserved ACTIVE. */
  availableQuantity: number;
  isBlocked: boolean;
  isExpired: boolean;
  daysUntilExpiry: number | null;
}

export interface PharmacyInventoryBatchesResult {
  items: PharmacyInventoryBatchItem[];
  totalCount: number;
  page: number;
  pageSize: number;
  generatedAtUtc: string | null;
}

export interface PharmacyInventoryBatchesQueryParams {
  page?: number;
  pageSize?: number;
  keyword?: string;
  medicineId?: number;
  includeBlocked?: boolean;
  includeExpired?: boolean;
  expiringWithinDays?: number;
}

/** Item giữ chỗ tồn kho từ GET /pharmacy/inventory/reservations. Chỉ ACTIVE. */
export interface PharmacyInventoryReservationItem {
  reservationId: number;
  prescriptionId: number;
  prescriptionCode: string;
  visitId: number | null;
  visitCode: string | null;
  patientId: number | null;
  patientCode: string | null;
  patientName: string;
  prescriptionItemId: number;
  medicineId: number;
  medicineName: string;
  medicineCode: string | null;
  dispensingUnit: string | null;
  batchId: number;
  batchNumber: string | null;
  batchExpiryDate: string | null;
  quantity: number;
  /** UTC instant ISO. */
  reservedAt: string;
  /** UTC instant ISO — hết hạn giữ. */
  expiresAt: string;
  isPaidHold: boolean;
  /** true cho giữ chỗ unpaid quá hạn (vẫn liệt kê). */
  isExpired: boolean;
}

export interface PharmacyInventoryReservationsResult {
  items: PharmacyInventoryReservationItem[];
  totalCount: number;
  page: number;
  pageSize: number;
  generatedAtUtc: string | null;
}

export interface PharmacyInventoryReservationsQueryParams {
  page?: number;
  pageSize?: number;
  keyword?: string;
}
