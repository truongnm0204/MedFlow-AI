/** Stage E2 — minimal operational journey slip (QE-21 / E2-R09). Read-only; no payment or PHI detail. */

export interface JourneySlipTicketDto {
  queueEntryId: string | null;
  queueType: string;
  ticketNo: string;
  servicePointName: string | null;
  status: string;
}

export interface JourneySlipDto {
  visitId: number;
  visitCode: string;
  presenceState: string;
  currentAssignedDoctorDisplay: string | null;
  currentExaminationRoomDisplay: string | null;
  tickets: JourneySlipTicketDto[];
  servingDate: string;
  generatedAtUtc: string;
  /** Opaque lookup token `MEDFLOW-VISIT:{visitCode}` — fallback khi dữ liệu cũ chưa có `scanUrl`. */
  internalLookupQr: string;
  /** QR thật trỏ `/s/{scanCode}`; null với dữ liệu cũ. */
  scanCode?: string | null;
  scanUrl?: string | null;
}

export interface JourneySlipPrintResultDto {
  visitId: number;
  printedAtUtc: string;
  printAuditRecorded: boolean;
  note: string;
}
