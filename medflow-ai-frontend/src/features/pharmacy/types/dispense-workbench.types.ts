// Contract chốt cho màn Cấp phát thuốc — không dùng alias/field đoán.

export type DispenseQueueTab =
  'ALL' | 'CHO_THANH_TOAN' | 'CHO_SOAN' | 'DANG_SOAN' | 'SAN_SANG_PHAT' | 'DA_PHAT';

export type DispensePaymentFilter = 'ALL' | 'UNPAID' | 'PARTIAL' | 'PAID' | 'UNPRICED';

export type DispenseStepCode =
  'review-payment' | 'prepare-fefo' | 'verify-counsel' | 'confirm-dispense';

export interface DispenseStepStatus {
  code: DispenseStepCode;
  state: string;
  canEnter: boolean;
  canProceed: boolean;
  disabledReason: string | null;
  disabledReasonCode?: string | null;
  label?: string | null;
}

export interface DispenseStepSummary {
  code: DispenseStepCode;
  state: string;
  canProceed: boolean;
}

export interface DispensePaymentInfo {
  status: string;
  total: number;
  paid: number;
  unpaid: number;
}

export interface DispenseQueueItem {
  id: string;
  prescriptionId: number | null;
  prescriptionCode: string;
  patientName: string;
  patientCode: string;
  patientAge: number | null;
  visitId: number | null;
  visitCode: string;
  prescribingDoctor: string | null;
  departmentRoom: string;
  prescribedAt: string | null;
  itemCount: number | null;
  payment: DispensePaymentInfo;
  queueEntryId: number | string | null;
  queueNumber: number | null;
  ticketNo: string;
  /** Trạng thái đơn từ server: PENDING/PREPARING/READY/DISPENSED. */
  status: string;
  reservationExpiresAt: string | null;
  isHoldExpired: boolean;
  canCollectPayment: boolean;
  canPrepare: boolean;
  canDispense: boolean;
  blockedReasonCode: string | null;
  blockedReasonMessage: string | null;
  steps: DispenseStepSummary[];
  /** Mức ưu tiên hiệu lực từ queue entry (BE); null khi đơn không gắn queue. */
  priority?: string | null;
  /** Mức ưu tiên thủ công do tiếp nhận đặt; null khi chưa đặt. */
  manualPriority?: string | null;
  /** ADDITIVE machine-state vé hàng đợi nhà thuốc (đọc defensive — BE có thể chưa trả). */
  queueStatus?: string | null;
  isClosed?: boolean | null;
  queueDate?: string | null;
  isToday?: boolean | null;
  closedReason?: string | null;
  /** ADDITIVE: BE báo đơn đã trả tiền, chưa phát, vé cũ đóng — cần lấy số mới. */
  needsNewTicket?: boolean | null;
  presenceStatus?: string | null;
}

export interface DispenseQueueByTab {
  CHO_THANH_TOAN: number;
  CHO_SOAN: number;
  DANG_SOAN: number;
  SAN_SANG_PHAT: number;
  DA_PHAT: number;
}

export interface DispenseQueueCounts {
  byTab: DispenseQueueByTab;
  byPayment?: Record<string, number>;
}

export interface DispenseQueueResult {
  items: DispenseQueueItem[];
  counts: DispenseQueueCounts;
  totalCount: number;
}

export type DispenseQueueSort = 'ticket' | 'prescribed';

export interface DispenseQueueQueryParams {
  tab: DispenseQueueTab;
  date?: string;
  keyword?: string;
  page?: number;
  pageSize?: number;
  paymentStatus?: DispensePaymentFilter;
  /** Server mặc định sắp theo STT tăng dần; `prescribed` sắp theo giờ kê đơn. */
  sort?: DispenseQueueSort;
}

export interface DispenseReservation {
  active: boolean;
  expiresAt: string | null;
  isPaidHold?: boolean;
  remainingSeconds?: number | null;
  holdMinutes?: number;
}

export interface DispenseStockShortage {
  drugName: string;
  requiredQty: number;
  availableQty: number;
}

export interface DispenseStock {
  sufficient: boolean;
  shortages: DispenseStockShortage[];
}

export interface DispenseBatchSuggestion {
  batchId: number | null;
  batchCode: string;
  expiryDate: string;
  availableStock: number;
  shelfLocation: string;
  isFefoRecommended: boolean;
}

export interface DispenseContextItem {
  prescriptionItemId: number | null;
  medicineCode: string;
  strength: string;
  orderIndex: number;
  drugName: string;
  dosageForm: string;
  /** null khi BE không trả hướng dẫn dùng — UI hiện '—', không bịa. */
  usageInstruction: string | null;
  prescribedQty: number;
  unit: string;
  canSelect: boolean;
  disabledReason: string | null;
  suggestedBatch: DispenseBatchSuggestion | null;
  batches: DispenseBatchSuggestion[];
}

export interface DispensePatient {
  patientId: number | null;
  patientCode: string;
  fullName: string;
  gender: string | null;
  dateOfBirth: string | null;
  age: number | null;
  phone: string | null;
}

export interface DispenseContext {
  prescriptionId: number | null;
  prescriptionCode: string;
  visitId: number | null;
  visitCode: string;
  patient: DispensePatient;
  doctorName: string | null;
  departmentRoom: string | null;
  prescribedAt: string | null;
  status: string;
  payment: DispensePaymentInfo;
  reservation: DispenseReservation;
  stock: DispenseStock;
  items: DispenseContextItem[];
  steps: DispenseStepStatus[];
  flags: {
    canCollectPayment: boolean;
    canPrepare: boolean;
    canDispense: boolean;
  };
  blockedReasonCode: string | null;
  blockedReasonMessage: string | null;
  /** Quyền chọn lô lệch FEFO; undefined khi payload cũ thiếu field (fallback prepare-context). */
  canOverrideFefo?: boolean;
}

export interface DispenseStepDescriptor {
  id: number;
  code: DispenseStepCode;
  label: string;
  description: string;
  locked: boolean;
  lockReason: string | null;
}

export const EMPTY_PAYMENT: DispensePaymentInfo = {
  status: 'UNPAID',
  total: 0,
  paid: 0,
  unpaid: 0,
};

export const EMPTY_DISPENSE_QUEUE_COUNTS: DispenseQueueCounts = {
  byTab: {
    CHO_THANH_TOAN: 0,
    CHO_SOAN: 0,
    DANG_SOAN: 0,
    SAN_SANG_PHAT: 0,
    DA_PHAT: 0,
  },
};

export const DISPENSE_QUEUE_TAB_LABELS: Record<DispenseQueueTab, string> = {
  ALL: 'Tất cả',
  CHO_THANH_TOAN: 'Chờ thanh toán',
  CHO_SOAN: 'Chờ soạn',
  DANG_SOAN: 'Đang soạn',
  SAN_SANG_PHAT: 'Sẵn sàng phát',
  DA_PHAT: 'Đã phát',
};

export const DISPENSE_PAYMENT_LABELS: Record<DispensePaymentFilter, string> = {
  ALL: 'Tất cả thanh toán',
  UNPAID: 'Chưa thanh toán',
  PARTIAL: 'Thanh toán một phần',
  PAID: 'Đã thanh toán đủ',
  UNPRICED: 'Chưa có giá',
};

export const DISPENSE_STEP_META: Record<DispenseStepCode, { label: string; description: string }> =
  {
    'review-payment': {
      label: 'Kiểm tra đơn & thanh toán',
      description: 'Kiểm tra đơn và thu tiền thuốc tại quầy dược',
    },
    'prepare-fefo': {
      label: 'Soạn thuốc + chọn lô',
      description: 'Soạn đủ số lượng và chọn lô FEFO từng dòng',
    },
    'verify-counsel': {
      label: 'Đối chiếu & tư vấn',
      description: 'Quét mã đơn, hướng dẫn dùng thuốc',
    },
    'confirm-dispense': {
      label: 'Xác nhận phát',
      description: 'Phát đủ toàn bộ đơn và in phiếu',
    },
  };
