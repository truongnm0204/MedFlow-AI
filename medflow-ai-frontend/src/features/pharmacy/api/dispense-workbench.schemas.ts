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
  })
  .passthrough();

export const queueItemRawSchema = z
  .object({
    prescriptionId: numberOrNull,
    prescriptionCode: text,
    patientName: text,
    visitId: numberOrNull,
    payment: paymentSchema.optional(),
    queueEntryId: z.union([z.string(), z.number()]).nullish().catch(null),
    ticketNo: nullableText,
    canCollectPayment: bool,
    canPrepare: bool,
    canDispense: bool,
    steps: z.array(stepSummarySchema).catch([]),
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

export const batchSchema = z
  .object({
    batchId: numberOrNull,
    batchCode: text,
    expiryDate: text,
    availableStock: coercedNumber,
    shelfLocation: text,
    isFefoRecommended: bool,
  })
  .passthrough();

export const contextItemSchema = z
  .object({
    prescriptionItemId: numberOrNull,
    orderIndex: coercedNumber,
    drugName: text,
    dosageForm: text,
    usageInstruction: text,
    prescribedQty: coercedNumber,
    unit: text,
    suggestedBatch: batchSchema.nullable().catch(null),
    batches: z.array(batchSchema).catch([]),
  })
  .passthrough();

const shortagesSchema = z
  .object({
    drugName: text,
    requiredQty: coercedNumber,
    availableQty: coercedNumber,
  })
  .passthrough();

export const contextResponseSchema = z
  .object({
    prescriptionId: numberOrNull,
    prescriptionCode: text,
    visitId: numberOrNull,
    status: text,
    payment: paymentSchema.optional(),
    reservation: z.object({ active: bool, expiresAt: nullableText }).partial().optional(),
    stock: z
      .object({
        sufficient: bool,
        shortages: z.array(shortagesSchema).catch([]),
      })
      .partial()
      .optional(),
    items: z.array(contextItemSchema).catch([]),
    steps: z.array(stepStatusSchema).catch([]),
  })
  .passthrough();

export function isStepCode(value: string): value is DispenseStepCode {
  return (STEP_CODES as string[]).includes(value);
}
