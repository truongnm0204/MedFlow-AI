import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  createPaymentException,
  fetchPaymentException,
  fetchPaymentExceptions,
  resolvePaymentException,
} from '../api/payment-exception.api';
import type {
  PaymentExceptionListParams,
  ResolvePaymentExceptionRequest,
} from '../types/payment-exception.types';

export const PAYMENT_EXCEPTIONS_QUERY_KEY = 'payment-exceptions';

export function usePaymentExceptions(params: PaymentExceptionListParams, enabled = true) {
  return useQuery({
    queryKey: [PAYMENT_EXCEPTIONS_QUERY_KEY, 'list', params],
    queryFn: () => fetchPaymentExceptions(params),
    enabled,
    placeholderData: keepPreviousData,
  });
}

export function usePaymentExceptionDetail(idOrCode: string | null, enabled = true) {
  return useQuery({
    queryKey: [PAYMENT_EXCEPTIONS_QUERY_KEY, 'detail', idOrCode],
    queryFn: () => fetchPaymentException(idOrCode!),
    enabled: enabled && Boolean(idOrCode),
  });
}

export function useResolvePaymentException() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { idOrCode: string; body: ResolvePaymentExceptionRequest }) =>
      resolvePaymentException(input.idOrCode, input.body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [PAYMENT_EXCEPTIONS_QUERY_KEY] });
    },
  });
}

export function useCreatePaymentException() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: createPaymentException,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [PAYMENT_EXCEPTIONS_QUERY_KEY] });
    },
  });
}
