import type {
  ConsultationPrescriptionItemDto,
  PrescriptionFulfillmentChoice,
} from '../types/consultation-workspace.types';
import {
  blankPrescriptionLine,
  type PrescriptionLineFormValues,
} from '../schemas/create-prescription.schema';

export interface PrescriptionFormSnapshot {
  fulfillmentChoice: PrescriptionFulfillmentChoice;
  items: PrescriptionLineFormValues[];
}

export function normalizeFulfillmentChoice(raw?: string | null): PrescriptionFulfillmentChoice {
  const normalized = raw?.trim().toUpperCase();
  if (normalized === 'HOSPITAL_PHARMACY' || normalized === 'EXTERNAL_PHARMACY') {
    return normalized;
  }
  return 'HOSPITAL';
}

export function buildPrescriptionSnapshotFromItems(
  fulfillmentChoice?: string | null,
  items?: readonly ConsultationPrescriptionItemDto[] | null,
): PrescriptionFormSnapshot {
  const choice = normalizeFulfillmentChoice(fulfillmentChoice);
  if (!items || items.length === 0) {
    return {
      fulfillmentChoice: choice,
      items: [blankPrescriptionLine()],
    };
  }
  return {
    fulfillmentChoice: choice,
    items: items.map((item) => ({
      medicineId: item.medicineId > 0 ? String(item.medicineId) : '',
      medicineCode: item.medicineCode ?? '',
      medicineName: item.medicineName ?? '',
      prescribedQuantity: String(item.prescribedQuantity),
      singleDoseQuantity: item.singleDoseQuantity !== null ? String(item.singleDoseQuantity) : '',
      singleDoseUnit: item.singleDoseUnit ?? '',
      doseScheduleText: item.doseScheduleText ?? '',
      frequency: item.frequency ?? '',
      durationDays: item.durationDays !== null ? String(item.durationDays) : '',
      administrationRoute: item.administrationRoute ?? '',
      instructions: item.instructions ?? '',
    })),
  };
}

export function clonePrescriptionSnapshot(
  snapshot: PrescriptionFormSnapshot,
): PrescriptionFormSnapshot {
  return {
    fulfillmentChoice: snapshot.fulfillmentChoice,
    items: snapshot.items.map((line) => ({ ...line })),
  };
}

export function arePrescriptionSnapshotsEqual(
  left: PrescriptionFormSnapshot,
  right: PrescriptionFormSnapshot,
): boolean {
  if (
    left.fulfillmentChoice !== right.fulfillmentChoice ||
    left.items.length !== right.items.length
  ) {
    return false;
  }
  return left.items.every((line, index) => {
    const other = right.items[index];
    return (
      line.medicineCode === other.medicineCode &&
      line.medicineId === other.medicineId &&
      line.prescribedQuantity === other.prescribedQuantity &&
      line.doseScheduleText === other.doseScheduleText &&
      line.instructions === other.instructions
    );
  });
}
