import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  fetchDoctorPricesForServiceApi,
  fetchDoctorServicePricesApi,
  updateDoctorServicePriceApi,
} from '../api/doctor-service-price.api';
import type { UpdateDoctorServicePricePayload } from '../types/doctor-service-price.types';

export const doctorServicePricesQueryKey = (doctorIdOrCode: string) =>
  ['admin', 'doctors', doctorIdOrCode, 'service-prices'] as const;

export const doctorPricesForServiceQueryKey = (serviceIdOrCode: string) =>
  ['admin', 'examination-services', serviceIdOrCode, 'doctor-prices'] as const;

/** Giá khám của một bác sĩ trên các dịch vụ được phân quyền. */
export function useDoctorServicePrices(doctorIdOrCode: string | null) {
  return useQuery({
    queryKey: doctorServicePricesQueryKey(doctorIdOrCode ?? ''),
    queryFn: () => fetchDoctorServicePricesApi(doctorIdOrCode!),
    enabled: Boolean(doctorIdOrCode && doctorIdOrCode.trim().length > 0),
  });
}

/** Danh sách bác sĩ + lịch sử giá của một dịch vụ (chỉ tải khi mở lịch sử). */
export function useDoctorPricesForService(serviceIdOrCode: string | null) {
  return useQuery({
    queryKey: doctorPricesForServiceQueryKey(serviceIdOrCode ?? ''),
    queryFn: () => fetchDoctorPricesForServiceApi(serviceIdOrCode!),
    enabled: Boolean(serviceIdOrCode && serviceIdOrCode.trim().length > 0),
    staleTime: 0,
  });
}

/** Cập nhật giá riêng của bác sĩ trong khung giá dịch vụ. */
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
      void queryClient.invalidateQueries({
        queryKey: doctorPricesForServiceQueryKey(variables.payload.serviceId),
      });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'examination-services'] });
    },
  });
}
