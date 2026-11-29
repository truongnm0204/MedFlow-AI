export interface PaymentReceiptLineDto {
  visitChargeId: number | null;
  chargeType: string;
  serviceCode: string | null;
  serviceName: string | null;
  amount: number;
}

export interface PaymentReceiptDto {
  paymentId: number;
  receiptNumber: string;
  receiptKind: string;
  issuedAt: string | null;
  currency: string;
  hospitalId: number | null;
  hospitalCode: string | null;
  hospitalName: string | null;
  visitCode: string | null;
  patientCode: string | null;
  patientName: string | null;
  lines: PaymentReceiptLineDto[];
  totalAmount: number;
  paymentMethod: string | null;
  paymentMethodLabel: string | null;
  collectedByStaffName: string | null;
  externalReference: string | null;
}

export const CHARGE_TYPE_LABEL: Record<string, string> = {
  EXAMINATION: 'Phí khám bệnh',
  DIAGNOSTIC: 'Phí cận lâm sàng',
  MEDICINE: 'Tiền thuốc',
  SERVICE: 'Dịch vụ',
};

export function chargeTypeLabel(chargeType: string | null | undefined): string {
  if (!chargeType) return 'Khoản phí';
  return CHARGE_TYPE_LABEL[chargeType] ?? chargeType;
}
