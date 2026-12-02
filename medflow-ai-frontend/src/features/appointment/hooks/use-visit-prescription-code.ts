import { useQuery } from '@tanstack/react-query';

import { getMyPrescriptions } from '@/features/patient-records/api/patient-records.api';

/**
 * Journey chỉ có `visitCode`, endpoint not-collected cần mã đơn. Đơn thuốc của bệnh nhân
 * mang `visitCode` nên tra trong danh sách đơn để lấy đúng mã của lượt khám hiện tại.
 */
export function useVisitPrescriptionCode(visitCode: string) {
  const code = visitCode.trim();
  return useQuery({
    queryKey: ['patient-prescriptions', 'visit', code] as const,
    queryFn: () => getMyPrescriptions({ page: 1, pageSize: 50 }),
    enabled: code.length > 0,
    retry: false,
    staleTime: 15_000,
    select: (data) => {
      const sameVisit = data.items.filter((item) => item.visitCode === code);
      return (
        sameVisit.find((item) => item.status === 'PREPARING' || item.status === 'READY') ??
        sameVisit[0] ??
        null
      );
    },
  });
}
