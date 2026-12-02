export const BASE_QUEUE = {
  totalCount: 2,
  counts: {
    byTab: {
      CHO_THANH_TOAN: 1,
      CHO_SOAN: 1,
      DANG_SOAN: 0,
      SAN_SANG_PHAT: 0,
      DA_PHAT: 0,
    },
  },
  items: [
    {
      prescriptionId: 1,
      prescriptionCode: 'RX-001',
      patientName: 'Nguyễn Văn A',
      visitId: 1,
      payment: { status: 'UNPAID', total: 150000, paid: 0, unpaid: 150000 },
      queueEntryId: 'Q-001',
      ticketNo: null,
      canCollectPayment: true,
      canPrepare: false,
      canDispense: false,
      steps: [
        { code: 'review-payment', state: 'PENDING', canProceed: false },
        { code: 'prepare-fefo', state: 'BLOCKED', canProceed: false },
      ],
    },
    {
      prescriptionId: 2,
      prescriptionCode: 'RX-002',
      patientName: 'Trần Thị B',
      visitId: 2,
      payment: { status: 'PAID', total: 220000, paid: 220000, unpaid: 0 },
      queueEntryId: 'Q-002',
      ticketNo: 'PHA-002',
      canCollectPayment: false,
      canPrepare: true,
      canDispense: true,
      steps: [
        { code: 'review-payment', state: 'DONE', canProceed: true },
        { code: 'prepare-fefo', state: 'DONE', canProceed: true },
      ],
    },
  ],
};

export const PAYABLE_CHARGES = {
  charges: [
    {
      chargeId: 91,
      chargeType: 'MEDICINE',
      medicineName: 'Amoxicillin 500mg',
      medicineCode: 'AMO-500',
      unitPrice: 150000,
      quantity: 1,
      payable: true,
      lineSettlementStatus: 'UNPAID',
      paymentStatus: 'UNPAID',
      chargeStatus: 'UNPAID',
    },
  ],
};

export const RECEIPT = {
  dispenseCode: 'DISP-20261202-0002',
  rxCode: 'RX-002',
  visitCode: 'VIS-002',
  ticketNo: 'PHA-002',
  patientName: 'Trần Thị B',
  patientCode: 'PAT-002',
  receiverName: 'Trần Thị B',
  receiverIdentityMasked: '—',
  prescribingDoctor: 'BS. Nguyễn Minh Đức',
  dispensingPharmacist: 'DS. Trần Thu Hương',
  dispensedAt: '02/12/2026 09:10',
  statusLabel: 'DISPENSED',
  paymentSummary: 'Đã thanh toán',
  totalAmountFormatted: '220.000 ₫',
  items: [],
  auditNote: 'Đã trừ tồn kho',
};

interface StepOptions {
  review?: boolean;
  prepare?: boolean;
  verify?: boolean;
  confirm?: boolean;
  reason?: string | null;
}

export function makeSteps(options: StepOptions) {
  return [
    {
      code: 'review-payment',
      state: options.review === false ? 'BLOCKED' : 'DONE',
      canEnter: true,
      canProceed: options.review !== false,
      disabledReason: options.review === false ? (options.reason ?? 'Chưa thu tiền thuốc') : null,
    },
    {
      code: 'prepare-fefo',
      state: options.prepare !== false ? 'DONE' : 'BLOCKED',
      canEnter: options.review !== false,
      canProceed: options.review !== false && options.prepare !== false,
      disabledReason: options.prepare === false ? (options.reason ?? 'Chưa thể soạn thuốc') : null,
    },
    {
      code: 'verify-counsel',
      state: 'PENDING',
      canEnter: options.review !== false && options.prepare !== false,
      canProceed: options.review !== false && options.prepare !== false && options.verify !== false,
      disabledReason: options.verify === false ? (options.reason ?? 'Chưa thể đối chiếu') : null,
    },
    {
      code: 'confirm-dispense',
      state: 'PENDING',
      canEnter: options.review !== false && options.prepare !== false && options.verify !== false,
      canProceed:
        options.review !== false &&
        options.prepare !== false &&
        options.verify !== false &&
        options.confirm !== false,
      disabledReason: options.confirm === false ? (options.reason ?? 'Chưa thể phát') : null,
    },
  ];
}

export function makeContext(code: string, override: Record<string, unknown> = {}) {
  const isUnpaid = code === 'RX-001';
  return {
    prescriptionId: isUnpaid ? 1 : 2,
    prescriptionCode: code,
    visitId: isUnpaid ? 1 : 2,
    status: isUnpaid ? 'CHO_THANH_TOAN' : 'CHO_SOAN',
    payment: isUnpaid
      ? { status: 'UNPAID', total: 150000, paid: 0, unpaid: 150000 }
      : { status: 'PAID', total: 220000, paid: 220000, unpaid: 0 },
    reservation: { active: false, expiresAt: null },
    stock: { sufficient: true, shortages: [] },
    // Payload item đúng contract BE `PharmacyDispenseItemDto` (camelCase JSON).
    items: [
      {
        prescriptionItemId: 11,
        medicineId: 501,
        medicineCode: 'AMO-500',
        medicineName: 'Amoxicillin 500mg',
        strength: '500mg',
        dosageForm: 'Viên nang',
        unit: 'viên',
        prescribedQuantity: 10,
        preparedQuantity: null,
        selectedBatchId: 101,
        selectedBatchCode: 'LO-2601',
        suggestedAllocations: [
          {
            medicineBatchId: 101,
            batchCode: 'LO-2601',
            quantity: 10,
            expiryDate: '2027-12-01',
            isFefoRecommended: true,
          },
        ],
        availableBatches: [
          {
            medicineBatchId: 101,
            batchCode: 'LO-2601',
            expiryDate: '2027-12-01',
            availableStock: 50,
            shelfLocation: 'A1',
            isFefoRecommended: true,
            isSelectable: true,
            blockReason: null,
          },
        ],
        canSelect: true,
        disabledReason: null,
      },
    ],
    steps: makeSteps(isUnpaid ? { review: false, prepare: false } : {}),
    ...override,
  };
}
