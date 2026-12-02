import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  confirmDiagnosticOrder,
  confirmDiagnosticOrdersBatch,
  fetchDiagnosticOrderReviewDetail,
  fetchDiagnosticOrdersForReview,
  reassignDiagnosticOrderApi,
} from '../api/diagnostic.api';
import type {
  ConfirmDiagnosticOrderRequest,
  ConfirmDiagnosticOrdersBatchRequest,
  GetDiagnosticOrdersForReviewParams,
  ReassignDiagnosticOrderRequest,
} from '../types/diagnostic-order-review.types';

const PENDING_ORDER_POLL_INTERVAL_MS = 12_000;

function visiblePendingPollInterval(): number | false {
  if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
    return false;
  }
  return PENDING_ORDER_POLL_INTERVAL_MS;
}

export function useDiagnosticOrdersForReview(
  params?: GetDiagnosticOrdersForReviewParams,
  enabled = true,
) {
  return useQuery({
    queryKey: ['diagnostic', 'orders', 'review', params ?? {}],
    queryFn: () => fetchDiagnosticOrdersForReview(params),
    enabled,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    // Worklist van con phieu cho xac nhan -> tu dong lam moi de bat kip thay doi
    // tu quay thu tien (canConfirm) ma khong can F5.
    refetchInterval: (query) =>
      query.state.data?.items?.some((item) => item.status === 'ORDERED')
        ? visiblePendingPollInterval()
        : false,
  });
}

export function useDiagnosticOrderReviewDetail(idOrCode?: string | null, enabled = true) {
  const normalized = idOrCode?.trim() ?? '';
  return useQuery({
    queryKey: ['diagnostic', 'orders', 'review', 'detail', normalized],
    queryFn: () => fetchDiagnosticOrderReviewDetail(normalized),
    enabled: enabled && Boolean(normalized),
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    // Chi poll khi phieu dang ORDERED (cho xac nhan) va tab dang hien thi;
    // BE la nguon quyet dinh canConfirm nen nut tu mo sau khi dong tien.
    refetchInterval: (query) =>
      query.state.data?.order?.status === 'ORDERED' ? visiblePendingPollInterval() : false,
  });
}

export function useConfirmDiagnosticOrder() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      idOrCode,
      payload,
    }: {
      idOrCode: string;
      payload?: ConfirmDiagnosticOrderRequest;
    }) => confirmDiagnosticOrder(idOrCode, payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'orders', 'review'] });
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'dashboard'] });
    },
  });
}

export function useConfirmDiagnosticOrdersBatch() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: ConfirmDiagnosticOrdersBatchRequest) =>
      confirmDiagnosticOrdersBatch(payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'orders', 'review'] });
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'dashboard'] });
    },
  });
}

export function useReassignDiagnosticOrder() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      idOrCode,
      payload,
    }: {
      idOrCode: string;
      payload: ReassignDiagnosticOrderRequest;
    }) => reassignDiagnosticOrderApi(idOrCode, payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'orders', 'review'] });
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'assignment-slip'] });
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'worklist'] });
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'dashboard'] });
    },
  });
}
