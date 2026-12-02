import type { z } from 'zod';

import type {
  DispenseContext,
  DispenseContextItem,
  DispensePaymentInfo,
  DispenseQueueCounts,
  DispenseQueueItem,
  DispenseStepCode,
  DispenseStepStatus,
} from '../types/dispense-workbench.types';

import {
  contextItemSchema,
  contextResponseSchema,
  countsSchema,
  isStepCode,
  paymentSchema,
  queueItemRawSchema,
} from './dispense-workbench.schemas';

function toPayment(raw?: z.infer<typeof paymentSchema>): DispensePaymentInfo {
  return {
    status: raw?.status || 'UNPAID',
    total: raw?.total ?? 0,
    paid: raw?.paid ?? 0,
    unpaid: raw?.unpaid ?? 0,
  };
}

export function toQueueItem(raw: z.infer<typeof queueItemRawSchema>): DispenseQueueItem {
  return {
    id:
      (raw.queueEntryId != null ? String(raw.queueEntryId) : '') ||
      raw.prescriptionCode ||
      (raw.prescriptionId != null ? String(raw.prescriptionId) : ''),
    prescriptionId: raw.prescriptionId,
    prescriptionCode: raw.prescriptionCode,
    patientName: raw.patientName || 'Chưa cập nhật',
    visitId: raw.visitId,
    payment: toPayment(raw.payment),
    queueEntryId: raw.queueEntryId ?? null,
    ticketNo: raw.ticketNo?.trim() || '—',
    canCollectPayment: raw.canCollectPayment,
    canPrepare: raw.canPrepare,
    canDispense: raw.canDispense,
    steps: raw.steps
      .filter((step) => isStepCode(step.code))
      .map((step) => ({
        code: step.code as DispenseStepCode,
        state: step.state,
        canProceed: step.canProceed,
      })),
  };
}

export function toQueueCounts(raw?: z.infer<typeof countsSchema>): DispenseQueueCounts {
  return {
    byTab: {
      CHO_THANH_TOAN: raw?.byTab?.CHO_THANH_TOAN ?? 0,
      CHO_SOAN: raw?.byTab?.CHO_SOAN ?? 0,
      DANG_SOAN: raw?.byTab?.DANG_SOAN ?? 0,
      SAN_SANG_PHAT: raw?.byTab?.SAN_SANG_PHAT ?? 0,
      DA_PHAT: raw?.byTab?.DA_PHAT ?? 0,
    },
    byPayment: raw?.byPayment,
  };
}

function toContextItem(raw: z.infer<typeof contextItemSchema>): DispenseContextItem {
  return {
    prescriptionItemId: raw.prescriptionItemId,
    orderIndex: raw.orderIndex,
    drugName: raw.drugName,
    dosageForm: raw.dosageForm,
    usageInstruction: raw.usageInstruction,
    prescribedQty: raw.prescribedQty,
    unit: raw.unit,
    suggestedBatch: raw.suggestedBatch,
    batches: raw.batches,
  };
}

export function toContext(raw: z.infer<typeof contextResponseSchema>): DispenseContext {
  return {
    prescriptionId: raw.prescriptionId,
    prescriptionCode: raw.prescriptionCode,
    visitId: raw.visitId,
    status: raw.status,
    payment: toPayment(raw.payment),
    reservation: {
      active: raw.reservation?.active ?? false,
      expiresAt: raw.reservation?.expiresAt ?? null,
    },
    stock: {
      sufficient: raw.stock?.sufficient ?? true,
      shortages: raw.stock?.shortages ?? [],
    },
    items: raw.items.map(toContextItem),
    steps: raw.steps
      .filter((step) => isStepCode(step.code))
      .map((step): DispenseStepStatus => ({
        code: step.code as DispenseStepCode,
        state: step.state,
        canEnter: step.canEnter,
        canProceed: step.canProceed,
        disabledReason: step.disabledReason,
      })),
  };
}
