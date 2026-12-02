import { describe, expect, it } from 'vitest';

import { toContext } from '../api/dispense-workbench.normalizers';
import { contextResponseSchema } from '../api/dispense-workbench.schemas';

/**
 * Payload copy nguyên shape JSON camelCase từ BE:
 * `PharmacyDispenseContextDto`, `PharmacyDispenseItemDto`,
 * `PharmacyFefoSuggestedAllocationDto`, `PharmacyAvailableBatchDto`,
 * `PharmacyDispenseStockShortageDto` (MedFlow.Application/DTOs/Pharmacy/PharmacyDispenseContextDtos.cs).
 */
const REAL_CONTEXT_PAYLOAD = {
  prescriptionId: 7001,
  prescriptionCode: 'RX-2026-1202-0001',
  visitId: 9001,
  visitCode: 'VIS-2026-1202-0001',
  patient: {
    patientId: 301,
    patientCode: 'BN-000301',
    fullName: 'Nguyễn Văn A',
    gender: 'MALE',
    dateOfBirth: '1990-05-20',
    age: 36,
    phone: '0901234567',
  },
  doctorName: 'BS. Nguyễn Minh Đức',
  departmentRoom: 'PK-101 • Khoa Dược',
  prescribedAt: '2026-12-02T08:15:00Z',
  status: 'PREPARING',
  payment: {
    status: 'PAID',
    total: 220000,
    paid: 220000,
    unpaid: 0,
    hasUnpricedCharges: false,
    currency: 'VND',
    paymentMethod: 'CASH',
    paidAt: '2026-12-02T08:40:00Z',
    chargeCount: 2,
    paidChargeCount: 2,
  },
  reservation: {
    active: true,
    isPaidHold: true,
    expiresAt: '2026-12-02T10:00:00',
    remainingSeconds: 1800,
    holdMinutes: 60,
  },
  stock: {
    sufficient: false,
    shortages: [
      {
        prescriptionItemId: 8802,
        medicineId: 602,
        medicineName: 'Paracetamol 500mg',
        requiredQuantity: 20,
        availableQuantity: 12,
        unit: 'viên',
        reasonCode: 'INSUFFICIENT_STOCK',
      },
    ],
  },
  items: [
    {
      prescriptionItemId: 8801,
      medicineId: 601,
      medicineCode: 'AMO-500',
      medicineName: 'Amoxicillin 500mg',
      strength: '500mg',
      dosageForm: 'Viên nang',
      unit: 'viên',
      prescribedQuantity: 28,
      preparedQuantity: 28,
      selectedBatchId: 1001,
      selectedBatchCode: 'LO-2601',
      suggestedAllocations: [
        {
          medicineBatchId: 1001,
          batchCode: 'LO-2601',
          quantity: 20,
          expiryDate: '2027-12-01',
          isFefoRecommended: true,
        },
        {
          medicineBatchId: 1002,
          batchCode: 'LO-2602',
          quantity: 8,
          expiryDate: '2028-01-15',
          isFefoRecommended: false,
        },
      ],
      availableBatches: [
        {
          medicineBatchId: 1001,
          batchCode: 'LO-2601',
          expiryDate: '2027-12-01',
          availableStock: 120,
          shelfLocation: 'A1',
          isFefoRecommended: true,
          isSelectable: true,
          blockReason: null,
        },
        {
          medicineBatchId: 1002,
          batchCode: 'LO-2602',
          expiryDate: '2028-01-15',
          availableStock: 80,
          shelfLocation: 'A2',
          isFefoRecommended: false,
          isSelectable: true,
          blockReason: null,
        },
        {
          medicineBatchId: 1003,
          batchCode: 'LO-2412',
          expiryDate: '2025-12-01',
          availableStock: 0,
          shelfLocation: null,
          isFefoRecommended: false,
          isSelectable: false,
          blockReason: 'BATCH_EXPIRED',
        },
      ],
      canSelect: true,
      disabledReason: null,
    },
    {
      prescriptionItemId: 8802,
      medicineId: 602,
      medicineCode: 'PAR-500',
      medicineName: 'Paracetamol 500mg',
      strength: '500mg',
      dosageForm: 'Viên nén',
      unit: 'viên',
      prescribedQuantity: 20,
      preparedQuantity: null,
      selectedBatchId: null,
      selectedBatchCode: null,
      suggestedAllocations: [
        {
          medicineBatchId: 2001,
          batchCode: 'LO-3101',
          quantity: 12,
          expiryDate: '2027-06-30',
          isFefoRecommended: true,
        },
      ],
      availableBatches: [
        {
          medicineBatchId: 2001,
          batchCode: 'LO-3101',
          expiryDate: '2027-06-30',
          availableStock: 12,
          shelfLocation: 'B3',
          isFefoRecommended: true,
          isSelectable: true,
          blockReason: null,
        },
      ],
      canSelect: true,
      disabledReason: null,
    },
  ],
  steps: [
    {
      code: 'review-payment',
      label: 'Xác nhận thanh toán tiền thuốc',
      state: 'COMPLETED',
      canEnter: true,
      canProceed: true,
      disabledReason: null,
      disabledReasonCode: null,
    },
    {
      code: 'prepare-fefo',
      label: 'Soạn thuốc & chọn lô FEFO',
      state: 'CURRENT',
      canEnter: true,
      canProceed: true,
      disabledReason: null,
      disabledReasonCode: null,
    },
    {
      code: 'verify-counsel',
      label: 'Đối chiếu & tư vấn sử dụng thuốc',
      state: 'CURRENT',
      canEnter: true,
      canProceed: true,
      disabledReason: null,
      disabledReasonCode: null,
    },
    {
      code: 'confirm-dispense',
      label: 'Xác nhận bàn giao thuốc',
      state: 'CURRENT',
      canEnter: true,
      canProceed: false,
      disabledReason: 'Không đủ tồn kho/lô hợp lệ để phát.',
      disabledReasonCode: 'STOCK_SHORTAGE',
    },
  ],
  flags: { canCollectPayment: false, canPrepare: true, canDispense: false },
  blockedReasonCode: 'STOCK_SHORTAGE',
  blockedReasonMessage: 'Không đủ tồn kho khả dụng để phát thuốc.',
  generatedAtUtc: '2026-12-02T09:00:00Z',
};

describe('dispense-workbench normalizers — payload BE thật', () => {
  it('parse được payload BE và map số lượng kê + lô khả dụng (không còn 0/0)', () => {
    const parsed = contextResponseSchema.safeParse(REAL_CONTEXT_PAYLOAD);
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;

    const context = toContext(parsed.data);
    const first = context.items[0];

    expect(first.prescriptionItemId).toBe(8801);
    expect(first.orderIndex).toBe(1);
    expect(first.drugName).toBe('Amoxicillin 500mg');
    expect(first.prescribedQty).toBe(28);
    expect(first.unit).toBe('viên');
    expect(first.batches).toHaveLength(3);
    expect(first.batches[0]).toMatchObject({
      batchId: 1001,
      batchCode: 'LO-2601',
      expiryDate: '2027-12-01',
      availableStock: 120,
      shelfLocation: 'A1',
      isFefoRecommended: true,
    });
    // suggestedAllocations[0] merge stock/kệ từ availableBatches cùng medicineBatchId.
    expect(first.suggestedBatch).toMatchObject({
      batchId: 1001,
      batchCode: 'LO-2601',
      availableStock: 120,
      shelfLocation: 'A1',
      isFefoRecommended: true,
    });
  });

  it('item thiếu lô đủ tồn vẫn map prescribedQuantity và FEFO allocation', () => {
    const parsed = contextResponseSchema.safeParse(REAL_CONTEXT_PAYLOAD);
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;

    const second = toContext(parsed.data).items[1];
    expect(second.orderIndex).toBe(2);
    expect(second.prescribedQty).toBe(20);
    expect(second.batches).toHaveLength(1);
    expect(second.suggestedBatch?.batchId).toBe(2001);
    expect(second.suggestedBatch?.availableStock).toBe(12);
  });

  it('shortage BE (medicineName/requiredQuantity/availableQuantity) map sang nhãn FE', () => {
    const parsed = contextResponseSchema.safeParse(REAL_CONTEXT_PAYLOAD);
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;

    expect(toContext(parsed.data).stock.shortages).toEqual([
      { drugName: 'Paracetamol 500mg', requiredQty: 20, availableQty: 12 },
    ]);
  });
});
