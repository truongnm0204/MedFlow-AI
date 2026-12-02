import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  fetchDoctorServicePricesApi,
  updateDoctorServicePriceApi,
} from '../api/doctor-service-price.api';
import type { UpdateDoctorServicePricePayload } from '../types/doctor-service-price.types';

export const doctorServicePricesQueryKey = (doctorIdOrCode: string) =>
  ['admin', 'doctors', doctorIdOrCode, 'service-prices'] as const;

/** PROVISIONAL: giá khám theo bác sĩ; thay theo contract BE. */
export function useDoctorServicePrices(doctorIdOrCode: string | null) {
  return useQuery({
    queryKey: doctorServicePricesQueryKey(doctorIdOrCode ?? ''),
    queryFn: () => fetchDoctorServicePricesApi(doctorIdOrCode!),
    enabled: Boolean(doctorIdOrCode && doctorIdOrCode.trim().length > 0),
  });
}

/** PROVISIONAL: cập nhật giá khám riêng của bác sĩ; thay theo contract BE. */
export function useUpdateDoctorServicePriceMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      doctorIdOrCode,
      payload,
    }: {
      doctorIdOrCode: string;
      payload: UpdateDoctorServicePricePayload;
    }) => updateDoctorServicePriceApi(doctorIdOrCode, payload),
    onSuccess: (_result, variables) => {
      void queryClient.invalidateQueries({
        queryKey: doctorServicePricesQueryKey(variables.doctorIdOrCode),
      });
    },
  });
}
