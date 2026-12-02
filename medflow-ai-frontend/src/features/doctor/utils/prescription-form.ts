import type { PrescriptionFulfillmentChoice } from '../types/consultation-workspace.types';
import type { PrescriptionLineFormValues } from '../schemas/create-prescription.schema';

export interface PrescriptionFormSnapshot {
  fulfillmentChoice: PrescriptionFulfillmentChoice;
  items: PrescriptionLineFormValues[];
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
