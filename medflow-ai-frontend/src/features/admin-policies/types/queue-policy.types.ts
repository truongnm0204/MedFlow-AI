export interface WalkinPriorityRatio {
  priority: number;
  normal: number;
}

export interface QueuePolicyDto {
  graceMinutes: number;
  expectedDurationMinutes: number;
  safetyBufferMinutes: number;
  walkinPriorityRatio: WalkinPriorityRatio;
  publicNumberImmutable: boolean;
  manualPriorityRequiresVerification: boolean;
  lastUpdatedAt: string | null;
}

export type UpdateQueuePolicyRequest = Omit<QueuePolicyDto, 'lastUpdatedAt'>;

/** POST /admin/queue-entries/sweep-return — kết quả quét lượt quay lại còn thiếu phiếu. */
export interface ReturnQueueSweepResultDto {
  scanned: number;
  created: number;
  skipped: number;
}
