import { useCallback } from 'react';
import { useQuery } from '@tanstack/react-query';

import { fetchReceptionVisitChargesApi } from '../api/reception-cash-payment.api';
import { resolveExaminationFee } from '../utils/examination-fee';
import { CheckInExamFeeStep } from './checkin-exam-fee-step';

interface WalkInOutstandingFeeProps {
  visitIdOrCode: string;
  patientName: string;
  patientCode?: string;
}

/**
 * Khối thu phí khám cho bệnh nhân đã có lượt khám hôm nay.
 * Chỉ render khi dòng EXAMINATION còn UNPAID/MISMATCH; PAID/WAIVED/không có dữ liệu -> ẩn.
 */
export function WalkInOutstandingFee({
  visitIdOrCode,
  patientName,
  patientCode,
}: WalkInOutstandingFeeProps) {
  const noopGateChange = useCallback(() => {}, []);
  const chargesQuery = useQuery({
    queryKey: ['reception-visit-charges', visitIdOrCode],
    queryFn: () => fetchReceptionVisitChargesApi(visitIdOrCode),
    enabled: Boolean(visitIdOrCode),
    retry: false,
  });
  const charges =
    chargesQuery.data && Array.isArray(chargesQuery.data.charges) ? chargesQuery.data : undefined;
  const fee = resolveExaminationFee(charges, chargesQuery.isError);

  if (!visitIdOrCode || fee.kind !== 'unpaid') return null;

  return (
    <div data-testid="walk-in-outstanding-fee">
      <CheckInExamFeeStep
        visitIdOrCode={visitIdOrCode}
        patientName={patientName}
        patientCode={patientCode}
        onGateChange={noopGateChange}
      />
    </div>
  );
}
