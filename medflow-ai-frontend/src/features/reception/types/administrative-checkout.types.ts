export interface AdministrativeCheckoutStatusDto {
  visitId: number;
  visitCode: string | null;
  visitStatus: string | null;
  clinicalCompleted: boolean;
  clinicalCompletedAt: string | null;
  administrativeStatus: string;
  checkedOutAt: string | null;
  checkedOutByUserId: number | null;
  checkedOutByStaffName: string | null;
  note: string | null;
  totalUnpaidChargeAmount: number;
  exceptionCoveredAmount: number;
  netOutstandingDebt: number;
  currency: string;
  canCheckOut: boolean;
  blocked: boolean;
  blockingReasons: string[];
  openExceptionIds: number[];
}

export interface AdministrativeCheckoutRequest {
  note?: string | null;
}
