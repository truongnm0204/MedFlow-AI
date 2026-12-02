export type NotCollectedActor = 'patient' | 'pharmacy';

export interface MarkNotCollectedPayload {
  reason: string;
  note?: string | null;
}

export interface NotCollectedResult {
  prescriptionId: number | null;
  prescriptionCode: string;
  status: 'NOT_COLLECTED' | (string & {});
  queueEntryStatus: string | null;
  visitStatus: string | null;
  closedAt: string | null;
}
