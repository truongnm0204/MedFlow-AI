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
  batchSchema,
  contextItemSchema,
  contextResponseSchema,
  countsSchema,
  isStepCode,
  paymentSchema,
  queueItemRawSchema,
} from './dispense-workbench.schemas';
import { pharmacyTicketLabel } from '../dispense-workbench.logic';

function toPayment(raw?: z.infer<typeof paymentSchema>): DispensePaymentInfo {
  return {
    status: raw?.status || 'UNPAID',
    total: raw?.total ?? 0,
    paid: raw?.paid ?? 0,
    unpaid: raw?.unpaid ?? 0,
  };
}

/** `HH:mm` theo giờ máy; trả null để UI ẩn thay vì bịa giờ. */
function toClockTime(raw: string | null): string | null {
  if (!raw) return null;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
}

export function toQueueItem(raw: z.infer<typeof queueItemRawSchema>): DispenseQueueItem {
  const payment = toPayment(raw.payment);
  return {
    id:
      (raw.queueEntryId != null ? String(raw.queueEntryId) : '') ||
      raw.prescriptionCode ||
      (raw.prescriptionId != null ? String(raw.prescriptionId) : ''),
    prescriptionId: raw.prescriptionId,
    prescriptionCode: raw.prescriptionCode,
    patientName: raw.patientName || 'Chưa cập nhật',
    patientCode: raw.patientCode || '—',
    patientAge: raw.age > 0 ? raw.age : null,
    visitId: raw.visitId,
    visitCode: raw.visitCode || '',
    prescribingDoctor: raw.prescribingDoctor?.trim() || null,
    departmentRoom: raw.departmentRoom?.trim() || '',
    prescribedAt: toClockTime(raw.prescribedAt),
    itemCount: raw.itemCount > 0 ? raw.itemCount : null,
    payment,
    queueEntryId: raw.queueEntryId ?? null,
    queueNumber: raw.queueNumber,
    ticketNo: pharmacyTicketLabel(raw.ticketNo, payment.status),
    status: raw.status || '',
    reservationExpiresAt: raw.reservationExpiresAt,
    isHoldExpired: raw.isHoldExpired,
    canCollectPayment: raw.canCollectPayment,
    canPrepare: raw.canPrepare,
    canDispense: raw.canDispense,
    blockedReasonCode: raw.blockedReasonCode,
    blockedReasonMessage: raw.blockedReasonMessage,
    priority: raw.priority?.trim() || null,
    manualPriority: raw.manualPriority?.trim() || null,
    queueStatus: raw.queueStatus?.trim() || null,
    isClosed: raw.isClosed ?? null,
    queueDate: raw.queueDate?.trim() || null,
    isToday: raw.isToday ?? null,
    closedReason: raw.closedReason?.trim() || null,
    needsNewTicket: raw.needsNewTicket ?? null,
    presenceStatus: raw.presenceStatus?.trim() || null,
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

type RawBatch = z.infer<typeof batchSchema>;

function toBatch(raw: RawBatch): DispenseContextItem['batches'][number] {
  return {
    batchId: raw.batchId ?? raw.medicineBatchId ?? null,
    batchCode: raw.batchCode ?? '',
    expiryDate: raw.expiryDate ?? '',
    availableStock: raw.availableStock || raw.availableQuantity || raw.quantity || 0,
    shelfLocation: raw.shelfLocation ?? '',
    isFefoRecommended: raw.isFefoRecommended ?? false,
  };
}

function toContextItem(raw: z.infer<typeof contextItemSchema>, index: number): DispenseContextItem {
  const rawBatches =
    raw.availableBatches && raw.availableBatches.length > 0
      ? raw.availableBatches
      : (raw.batches ?? []);
  const batches = rawBatches.map(toBatch);

  const allocation = raw.suggestedAllocations?.[0];
  const allocationBatch = allocation ? toBatch(allocation) : null;
  const allocationMatch = allocationBatch
    ? batches.find((batch) => batch.batchId === allocationBatch.batchId)
    : undefined;
  const suggestedBatch =
    (raw.suggestedBatch ? toBatch(raw.suggestedBatch) : null) ??
    (allocationBatch
      ? {
          ...allocationBatch,
          availableStock: allocationMatch
            ? allocationMatch.availableStock
            : allocationBatch.availableStock,
          shelfLocation: allocationMatch?.shelfLocation || allocationBatch.shelfLocation,
        }
      : null) ??
    batches.find((batch) => batch.isFefoRecommended) ??
    batches[0] ??
    null;

  return {
    prescriptionItemId: raw.prescriptionItemId ?? null,
    medicineCode: raw.medicineCode || '',
    strength: raw.strength || '',
    orderIndex: raw.orderIndex && raw.orderIndex > 0 ? raw.orderIndex : index + 1,
    drugName: raw.drugName || raw.medicineName || 'Chưa cập nhật',
    dosageForm: raw.dosageForm ?? '',
    usageInstruction: raw.usageInstruction?.trim() || null,
    prescribedQty: raw.prescribedQty || raw.prescribedQuantity || 0,
    unit: raw.unit ?? '',
    canSelect: raw.canSelect ?? true,
    disabledReason: raw.disabledReason ?? null,
    suggestedBatch,
    batches,
  };
}

export function toContext(raw: z.infer<typeof contextResponseSchema>): DispenseContext {
  return {
    prescriptionId: raw.prescriptionId,
    prescriptionCode: raw.prescriptionCode,
    visitId: raw.visitId,
    visitCode: raw.visitCode || '',
    patient: {
      patientId: raw.patient?.patientId ?? null,
      patientCode: raw.patient?.patientCode || '—',
      fullName: raw.patient?.fullName || 'Chưa cập nhật',
      gender: raw.patient?.gender ?? null,
      dateOfBirth: raw.patient?.dateOfBirth ?? null,
      age: raw.patient?.age ?? null,
      phone: raw.patient?.phone ?? null,
    },
    doctorName: raw.doctorName?.trim() || null,
    departmentRoom: raw.departmentRoom?.trim() || null,
    prescribedAt: raw.prescribedAt,
    status: raw.status,
    payment: toPayment(raw.payment),
    reservation: {
      active: raw.reservation?.active ?? false,
      expiresAt: raw.reservation?.expiresAt ?? null,
      isPaidHold: raw.reservation?.isPaidHold ?? false,
      remainingSeconds: raw.reservation?.remainingSeconds ?? null,
      holdMinutes: raw.reservation?.holdMinutes || 0,
    },
    stock: {
      sufficient: raw.stock?.sufficient ?? true,
      shortages: (raw.stock?.shortages ?? []).map((shortage) => ({
        drugName: shortage.drugName || shortage.medicineName || '',
        requiredQty: shortage.requiredQty || shortage.requiredQuantity || 0,
        availableQty: shortage.availableQty || shortage.availableQuantity || 0,
      })),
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
        disabledReasonCode: step.disabledReasonCode,
        label: step.label,
      })),
    flags: {
      canCollectPayment: raw.flags?.canCollectPayment ?? false,
      canPrepare: raw.flags?.canPrepare ?? false,
      canDispense: raw.flags?.canDispense ?? false,
    },
    blockedReasonCode: raw.blockedReasonCode,
    blockedReasonMessage: raw.blockedReasonMessage,
    canOverrideFefo: raw.canOverrideFefo ?? undefined,
  };
}
