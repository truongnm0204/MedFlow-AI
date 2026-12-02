import type { VisitChargeLine, VisitChargesResponse } from '@/features/payment/types/payment.types';

export type ExaminationFeeKind = 'loading' | 'paid' | 'unpaid' | 'unknown';

export interface ExaminationFeeState {
  kind: ExaminationFeeKind;
  amount: number;
  chargeIds: number[];
  reason: string | null;
}

const EXAM_REASON_UNPAID = 'Chưa thanh toán phí khám';
const EXAM_REASON_UNKNOWN = 'Chưa có dữ liệu phí khám';

function upper(value: string | null | undefined): string {
  return value?.trim().toUpperCase() ?? '';
}

function isSettled(line: VisitChargeLine): boolean {
  return (
    upper(line.lineSettlementStatus) === 'PAID' ||
    upper(line.lineSettlementStatus) === 'WAIVED' ||
    upper(line.baselineStatus) === 'PAID' ||
    upper(line.paymentStatus) === 'PAID' ||
    upper(line.chargeStatus) === 'PAID'
  );
}

function isCancelled(line: VisitChargeLine): boolean {
  return (
    upper(line.lineSettlementStatus) === 'CANCELLED' ||
    upper(line.baselineStatus) === 'CANCELLED' ||
    upper(line.chargeStatus) === 'CANCELLED'
  );
}

/**
 * Đọc phí khám từ visit charges thật. Không suy từ unpaidAmount của khoản khác:
 * - Không có dòng EXAMINATION -> unknown (khoá + "Chưa có dữ liệu phí khám").
 * - Có dòng chưa PAID/WAIVED -> unpaid, kèm đúng chargeIds + số tiền.
 * - Mọi dòng đã PAID/WAIVED (hoặc bị huỷ) -> paid.
 */
export function resolveExaminationFee(
  charges: VisitChargesResponse | undefined,
  isError = false,
): ExaminationFeeState {
  if (isError) return { kind: 'unknown', amount: 0, chargeIds: [], reason: EXAM_REASON_UNKNOWN };
  if (!charges) return { kind: 'loading', amount: 0, chargeIds: [], reason: null };

  const examLines = charges.charges.filter((line) => upper(line.chargeType) === 'EXAMINATION');
  if (examLines.length === 0) {
    return { kind: 'unknown', amount: 0, chargeIds: [], reason: EXAM_REASON_UNKNOWN };
  }

  const activeLines = examLines.filter((line) => !isCancelled(line) && !isSettled(line));
  if (activeLines.length === 0) {
    return { kind: 'paid', amount: 0, chargeIds: [], reason: null };
  }

  if (activeLines.some((line) => line.chargeId == null || (line.unitPrice ?? 0) <= 0)) {
    return { kind: 'unknown', amount: 0, chargeIds: [], reason: EXAM_REASON_UNKNOWN };
  }

  return {
    kind: 'unpaid',
    amount: activeLines.reduce((sum, line) => sum + (line.unitPrice ?? 0), 0),
    chargeIds: activeLines.map((line) => line.chargeId!).sort((a, b) => a - b),
    reason: EXAM_REASON_UNPAID,
  };
}
