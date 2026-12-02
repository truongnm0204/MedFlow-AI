/** Contract CHỐT (develop, không đổi): GET /api/v1/visits/{idOrCode}/diagnostic-request-slip.
 * Shape FLAT — khớp DiagnosticRequestSlipDto backend. */
export interface DiagnosticRequestSlipOrderDto {
  orderId: number;
  orderCode?: string | null;
  sequenceNo?: number | null;
  serviceId: number;
  serviceCode: string;
  serviceName: string;
  diagnosticGroup?: string | null;
  roomCode?: string | null;
  roomName?: string | null;
  roomLocation?: string | null;
  amount: number;
  paymentStatus: string;
  paymentStatusLabel: string;
  hasQr: boolean;
  paymentCode?: string | null;
}

export interface DiagnosticRequestSlipPaymentDto {
  totalAmount: number;
  paidAmount: number;
  amountDue: number;
  status: string;
  statusLabel: string;
  paymentCode?: string | null;
  qrPayload?: string | null;
  bankBin?: string | null;
  accountNumber?: string | null;
  accountName?: string | null;
  transferContent?: string | null;
  expiresAtLocal?: string | null;
}

export interface DiagnosticRequestSlipDto {
  visitId: number;
  visitCode: string;
  patientId?: number | null;
  patientCode?: string | null;
  patientName?: string | null;
  patientDateOfBirth?: string | null;
  patientGender?: string | null;
  assignedDoctorDisplay?: string | null;
  generatedAtUtc: string;
  orders: DiagnosticRequestSlipOrderDto[];
  payment: DiagnosticRequestSlipPaymentDto;
}
