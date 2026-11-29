export interface DeclineDiagnosticOrderByReceptionRequest {
  reason?: string | null;
  confirmAbandonPaid?: boolean | null;
}

export interface DeclineDiagnosticOrderByReceptionResponse {
  visitId: number;
  visitCode: string | null;
  visitStatus: string | null;
  orderId: number;
  orderCode: string | null;
  orderStatus: string;
  selectionStatus: string;
  visitChargeId: number | null;
  chargeStatus: string | null;
  wasAlreadyPaid: boolean;
  cancelledPendingQrCount: number;
  transitionedToReturnConsultation: boolean;
  doctorNotified: boolean;
  refusalRecorded: boolean;
  notifiedDoctorId: number | null;
}
