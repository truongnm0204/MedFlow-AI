/** Contract CHỐT: GET /api/v1/visits/{idOrCode}/diagnostic-request-slip. */
export interface DiagnosticRequestSlipPatientDto {
  patientCode: string;
  fullName: string;
  dateOfBirth: string | null;
  gender: string | null;
}

export interface DiagnosticRequestSlipDoctorDto {
  doctorCode: string;
  fullName: string;
  professionalTitle: string | null;
}

export interface DiagnosticRequestSlipOrderDto {
  service: string;
  room: string | null;
  amount: number;
  paymentStatus: string;
  hasQr: boolean;
  paymentCode: string | null;
}

export interface DiagnosticRequestSlipPaymentDto {
  totalAmount: number;
  paidAmount: number;
  amountDue: number;
  status: string;
  paymentCode: string | null;
  qrPayload: string | null;
  bankBin: string | null;
  accountNumber: string | null;
  accountName: string | null;
  transferContent: string | null;
  expiresAtLocal: string | null;
}

export interface DiagnosticRequestSlipDto {
  visitId: number;
  visitCode: string;
  patient: DiagnosticRequestSlipPatientDto;
  doctor: DiagnosticRequestSlipDoctorDto;
  orders: DiagnosticRequestSlipOrderDto[];
  payment: DiagnosticRequestSlipPaymentDto;
}
