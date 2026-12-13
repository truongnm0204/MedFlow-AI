import { z } from 'zod';

import type { DispenseStepCode } from '../types/dispense-workbench.types';

const STEP_CODES: DispenseStepCode[] = [
  'review-payment',
  'prepare-fefo',
  'verify-counsel',
  'confirm-dispense',
];

const coercedNumber = z
  .union([z.number(), z.string()])
  .transform((value) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  })
  .catch(0);
const numberOrNull = z
  .union([z.number(), z.string()])
  .nullish()
  .transform((value) => {
    if (value === null || value === undefined || value === '') return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  })
  .catch(null);
const text = z.string().catch('');
const nullableText = z.string().nullable().catch(null);
const bool = z.boolean().catch(false);

export const paymentSchema = z
  .object({
    status: text,
    total: coercedNumber,
    paid: coercedNumber,
    unpaid: coercedNumber,
  })
  .partial()
  .passthrough();

const stepSummarySchema = z.object({ code: text, state: text, canProceed: bool }).passthrough();

const stepStatusSchema = z
  .object({
    code: text,
    state: text,
    canEnter: bool,
    canProceed: bool,
    disabledReason: nullableText,
    disabledReasonCode: nullableText,
    label: nullableText,
  })
  .passthrough();

export const queueItemRawSchema = z
  .object({
    prescriptionId: numberOrNull,
    prescriptionCode: text,
    patientName: text,
    patientCode: text,
    age: coercedNumber,
    visitId: numberOrNull,
    visitCode: text,
    prescribingDoctor: nullableText,
    departmentRoom: nullableText,
    prescribedAt: nullableText,
    itemCount: coercedNumber,
    payment: paymentSchema.optional(),
    queueEntryId: z.union([z.string(), z.number()]).nullish().catch(null),
    queueNumber: numberOrNull,
    ticketNo: nullableText,
    status: text,
    reservationExpiresAt: nullableText,
    isHoldExpired: bool,
    canCollectPayment: bool,
    canPrepare: bool,
    canDispense: bool,
    blockedReasonCode: nullableText,
    blockedReasonMessage: nullableText,
    steps: z.array(stepSummarySchema).catch([]),
    priority: nullableText,
    manualPriority: nullableText,
    // Machine-state vé hàng đợi (ADDITIVE — thiếu thì gating theo queueStatus/needsNewTicket).
    queueStatus: nullableText,
    isClosed: z.boolean().nullish().catch(null),
    queueDate: nullableText,
    isToday: z.boolean().nullish().catch(null),
    closedReason: nullableText,
    needsNewTicket: z.boolean().nullish().catch(null),
    presenceStatus: nullableText,
  })
  .passthrough();

export const countsSchema = z
  .object({
    byTab: z
      .object({
        CHO_THANH_TOAN: coercedNumber,
        CHO_SOAN: coercedNumber,
        DANG_SOAN: coercedNumber,
        SAN_SANG_PHAT: coercedNumber,
        DA_PHAT: coercedNumber,
      })
      .partial()
      .passthrough()
      .optional(),
    byPayment: z.record(z.string(), coercedNumber).optional(),
  })
  .partial()
  .passthrough();

export const queueResponseSchema = z
  .object({
    totalCount: coercedNumber,
    counts: countsSchema.optional(),
    items: z.array(queueItemRawSchema).catch([]),
  })
  .passthrough();

/**
 * Lô thuốc — contract BE là `PharmacyAvailableBatchDto` / `PharmacyFefoSuggestedAllocationDto`
 * (`medicineBatchId`, `availableStock`, `quantity`), giữ alias cũ (`batchId`, `availableQuantity`)
 * để payload legacy không vỡ.
 */
export const batchSchema = z
  .object({
    batchId: numberOrNull,
    medicineBatchId: numberOrNull,
    batchCode: text,
    expiryDate: text,
    availableStock: coercedNumber,
    availableQuantity: coercedNumber,
    quantity: coercedNumber,
    shelfLocation: text,
    isFefoRecommended: bool,
    isSelectable: bool,
    blockReason: nullableText,
  })
  .partial()
  .passthrough();

/** Item — contract BE là `PharmacyDispenseItemDto`; alias cũ optional. */
export const contextItemSchema = z
  .object({
    prescriptionItemId: numberOrNull,
    medicineId: numberOrNull,
    medicineCode: text,
    medicineName: text,
    strength: text,
    orderIndex: coercedNumber,
    drugName: text,
    dosageForm: text,
    usageInstruction: nullableText,
    prescribedQty: coercedNumber,
    prescribedQuantity: coercedNumber,
    unit: text,
    canSelect: bool,
    disabledReason: nullableText,
    suggestedBatch: batchSchema.nullable().catch(null),
    suggestedAllocations: z.array(batchSchema).catch([]),
    batches: z.array(batchSchema).catch([]),
    availableBatches: z.array(batchSchema).catch([]),
  })
  .partial()
  .passthrough();

/** Thiếu tồn — BE `PharmacyDispenseStockShortageDto` (`medicineName`, `requiredQuantity`, `availableQuantity`). */
const shortagesSchema = z
  .object({
    drugName: text,
    medicineName: text,
    requiredQty: coercedNumber,
    requiredQuantity: coercedNumber,
    availableQty: coercedNumber,
    availableQuantity: coercedNumber,
  })
  .partial()
  .passthrough();

export const contextResponseSchema = z
  .object({
    prescriptionId: numberOrNull,
    prescriptionCode: text,
    visitId: numberOrNull,
    visitCode: text,
    patient: z
      .object({
        patientId: numberOrNull,
        patientCode: text,
        fullName: text,
        gender: nullableText,
        dateOfBirth: nullableText,
        age: numberOrNull,
        phone: nullableText,
      })
      .partial()
      .optional(),
    doctorName: nullableText,
    departmentRoom: nullableText,
    prescribedAt: nullableText,
    status: text,
    payment: paymentSchema.optional(),
    reservation: z
      .object({
        active: bool,
        expiresAt: nullableText,
        isPaidHold: bool,
        remainingSeconds: numberOrNull,
        holdMinutes: coercedNumber,
      })
      .partial()
      .optional(),
    stock: z
      .object({
        sufficient: bool,
        shortages: z.array(shortagesSchema).catch([]),
      })
      .partial()
      .optional(),
    items: z.array(contextItemSchema).catch([]),
    steps: z.array(stepStatusSchema).catch([]),
    flags: z
      .object({ canCollectPayment: bool, canPrepare: bool, canDispense: bool })
      .partial()
      .optional(),
    blockedReasonCode: nullableText,
    blockedReasonMessage: nullableText,
    canOverrideFefo: z.boolean().optional().catch(undefined),
  })
  .passthrough();

export function isStepCode(value: string): value is DispenseStepCode {
  return (STEP_CODES as string[]).includes(value);
}
