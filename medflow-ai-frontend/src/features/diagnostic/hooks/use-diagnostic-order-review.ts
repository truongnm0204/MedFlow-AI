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
    onSuccess: (_data, variables) => {
      const confirmedCode = _data.order?.orderCode?.trim() || variables.idOrCode.trim();
      const requestedKey = variables.idOrCode.trim();
      // Chi tiết phiếu đang mở: invalidate ĐÚNG key […, 'detail', idOrCode] — nếu chỉ invalidate
      // prefix list thì panel chi tiết vẫn giữ snapshot ORDERED cũ (staleTime 30s) trong lúc
      // danh sách đã nhảy sang CONFIRMED → nút Gọi không mở, người dùng bấm xác nhận lại → 409
      // "đã xác nhận trước đó". Key phụ thuộc cách panel resolve idOrCode (code hoặc id) nên
      // phải invalidate cả key người dùng nhập lẫn orderCode BE trả về.
      if (requestedKey) {
        void queryClient.invalidateQueries({
          queryKey: ['diagnostic', 'orders', 'review', 'detail', requestedKey],
        });
      }
      if (confirmedCode && confirmedCode !== requestedKey) {
        void queryClient.invalidateQueries({
          queryKey: ['diagnostic', 'orders', 'review', 'detail', confirmedCode],
        });
      }
      // Bàn làm việc/hàng đợi đọc chi tiết phiếu qua các key này — cũng theo idOrCode tuỳ ý
      // (code, id, ticketNo) nên chỉ biết chắc 2 key trên; các alias còn lại được phủ bằng
      // predicate: mọi detail query vẫn cache ORDERED cho phiếu vừa xác nhận đều bị invalidate.
      void queryClient.invalidateQueries({
        predicate: (query) => {
          const key = query.queryKey;
          if (
            key[0] !== 'diagnostic' ||
            key[1] !== 'orders' ||
            key[2] !== 'review' ||
            key[3] !== 'detail'
          ) {
            return false;
          }
          const cached = query.state.data as
            { order?: { orderCode?: string; status?: string } } | undefined;
          const cachedCode = cached?.order?.orderCode?.trim().toUpperCase();
          return Boolean(
            confirmedCode &&
            cachedCode === confirmedCode.toUpperCase() &&
            cached?.order?.status === 'ORDERED',
          );
        },
      });
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'orders', 'review'] });
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'queue'] });
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'my-room-queue'] });
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'worklist'] });
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'results'] });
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
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'queue'] });
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'my-room-queue'] });
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'worklist'] });
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'results'] });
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
