import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

import {
  createExaminationServiceApi,
  deactivateExaminationServiceApi,
  fetchAdminServicePricesApi,
  fetchExaminationServicePriceRangeApi,
  fetchExaminationServicesApi,
  fetchServiceDepartmentsApi,
  fetchServicePriceHistoryApi,
  reactivateExaminationServiceApi,
  updateExaminationServiceApi,
  updateExaminationServicePriceRangeApi,
  updateServicePriceApi,
} from '../api/examination-service.api';
import type { ExaminationServiceFormValues } from '../schemas/examination-service.schema';
import { useExaminationServiceStore } from '../store/examination-service.store';
import type {
  SetExaminationPriceRangePayload,
  UpdateServicePricePayload,
} from '../types/examination-service.types';

export const adminExaminationServicesQueryKey = ['admin', 'examination-services'] as const;
export const adminServicePricesQueryKey = ['admin', 'service-prices'] as const;

export function useServiceDepartments() {
  return useQuery({
    queryKey: ['admin', 'examination-services', 'departments'] as const,
    queryFn: fetchServiceDepartmentsApi,
  });
}

export function useAdminExaminationServices() {
  const query = useQuery({
    queryKey: adminExaminationServicesQueryKey,
    queryFn: fetchExaminationServicesApi,
  });

  useEffect(() => {
    if (query.data) {
      useExaminationServiceStore.setState({ services: query.data });
    }
  }, [query.data]);

  return query;
}

export function useAdminServicePrices() {
  const query = useQuery({
    queryKey: adminServicePricesQueryKey,
    queryFn: fetchAdminServicePricesApi,
  });

  useEffect(() => {
    if (query.data) {
      useExaminationServiceStore.setState({ services: query.data });
    }
  }, [query.data]);

  return query;
}

export function useServicePriceHistory(idOrCode: string | null) {
  return useQuery({
    queryKey: ['admin', 'service-prices', 'history', idOrCode ?? ''] as const,
    queryFn: () => fetchServicePriceHistoryApi(idOrCode!),
    enabled: Boolean(idOrCode && idOrCode.trim().length > 0),
  });
}

/** Khung giá min–max hiện hành + lịch sử của dịch vụ khám. */
export function useExaminationServicePriceRange(idOrCode: string | null) {
  return useQuery({
    queryKey: ['admin', 'examination-services', 'price-range', idOrCode ?? ''] as const,
    queryFn: () => fetchExaminationServicePriceRangeApi(idOrCode!),
    enabled: Boolean(idOrCode && idOrCode.trim().length > 0),
  });
}

/** POST|PUT khung giá min–max kèm hiệu lực và lý do. */
export function useUpdateExaminationServicePriceRangeMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      idOrCode,
      payload,
    }: {
      idOrCode: string;
      payload: SetExaminationPriceRangePayload;
    }) => updateExaminationServicePriceRangeApi(idOrCode, payload),
    onSuccess: (_range, variables) => {
      void queryClient.invalidateQueries({ queryKey: adminExaminationServicesQueryKey });
      void queryClient.invalidateQueries({ queryKey: adminServicePricesQueryKey });
      void queryClient.invalidateQueries({
        queryKey: ['admin', 'examination-services', 'price-range', variables.idOrCode],
      });
    },
  });
}

export function useCreateExaminationServiceMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (
      input:
        | ExaminationServiceFormValues
        | { values: ExaminationServiceFormValues; departmentId?: number | null },
    ) => {
      if ('values' in input) {
        return createExaminationServiceApi(input.values, input.departmentId);
      }
      return createExaminationServiceApi(input);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminExaminationServicesQueryKey });
      void queryClient.invalidateQueries({ queryKey: adminServicePricesQueryKey });
    },
  });
}

export function useUpdateExaminationServiceMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      serviceId,
      values,
      departmentId,
    }: {
      serviceId: string;
      values: Partial<ExaminationServiceFormValues> & { price?: number };
      departmentId?: number | null;
    }) => updateExaminationServiceApi(serviceId, values, departmentId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminExaminationServicesQueryKey });
      void queryClient.invalidateQueries({ queryKey: adminServicePricesQueryKey });
    },
  });
}

export function useDeactivateExaminationServiceMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ idOrCode, reason }: { idOrCode: string; reason?: string }) =>
      deactivateExaminationServiceApi(idOrCode, reason),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminExaminationServicesQueryKey });
      void queryClient.invalidateQueries({ queryKey: adminServicePricesQueryKey });
    },
  });
}

export function useReactivateExaminationServiceMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: reactivateExaminationServiceApi,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminExaminationServicesQueryKey });
      void queryClient.invalidateQueries({ queryKey: adminServicePricesQueryKey });
    },
  });
}

export function useUpdateServicePriceMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      serviceId,
      payload,
    }: {
      serviceId: string;
      payload: UpdateServicePricePayload;
    }) => updateServicePriceApi(serviceId, payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminServicePricesQueryKey });
      void queryClient.invalidateQueries({ queryKey: adminExaminationServicesQueryKey });
    },
  });
}
