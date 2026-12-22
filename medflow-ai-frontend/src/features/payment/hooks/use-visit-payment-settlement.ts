import {
  useQuery,
  useQueryClient,
  type QueryKey,
  type UseQueryResult,
} from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef } from 'react';

import { useRealtimeSubscription } from '@/shared/hooks/use-realtime-subscription';
import { scheduleCoalescedInvalidation, type RealtimeChannel } from '@/shared/lib/realtime-client';

import type { VisitChargesResponse } from '../types/payment.types';
import { PAYMENT_POLL_INTERVAL_MS } from '../utils/payment-format';

const SETTLEMENT_CONNECTED_POLL_INTERVAL_MS = 15_000;

export interface UseVisitPaymentSettlementOptions {
  /** Bật/tắt query — thường truyền `open` của modal để không poll khi đã đóng. */
  enabled?: boolean;
  /** Các queryKey khác cần invalidate cùng (vd ngữ cảnh bàn giao thuốc). */
  additionalInvalidateKeys?: QueryKey[];
}

// UseQueryResult là union theo status nên không `interface extends` được — dùng intersection.
export type VisitPaymentSettlementQuery = UseQueryResult<VisitChargesResponse, Error> & {
  /** Đã realtime-joined kênh visit-payment hay chưa (false → polling fallback nhanh). */
  isLive: boolean;
  /** true khi ít nhất một khoản/payment đang PENDING — lúc đó polling vẫn chạy. */
  hasPendingPayment: boolean;
};

function isTerminalSettlement(data: VisitChargesResponse | undefined): boolean {
  if (!data) return false;
  if (data.settlementStatus === 'PAID') return true;
  const status = data.paymentStatus?.toUpperCase() ?? '';
  return status === 'CANCELLED' || status === 'FAILED';
}

function hasAnyPendingPayment(data: VisitChargesResponse | undefined): boolean {
  if (!data) return false;
  if (data.paymentStatus?.toUpperCase() === 'PENDING') return true;
  return data.charges.some((line) => line.paymentStatus?.toUpperCase() === 'PENDING');
}

/**
 * Query charges theo role (doctor/reception/pharmacy — cùng shape VisitChargesResponse,
 * khác endpoint) với cập nhật trạng thái thanh toán tự động:
 * - Subscribe realtime kênh `visit-payment` sự kiện `VisitPaymentChanged` và invalidate
 *   đúng queryKey của role khi webhook ngân hàng đánh PAID.
 * - Polling fallback ~5s (15s khi realtime đã live) trong lúc còn khoản PENDING;
 *   dừng hẳn khi đạt trạng thái cuối (PAID / CANCELLED / FAILED không còn charge).
 *
 * Mẫu theo `use-visit-charges.ts` (cổng bệnh nhân) nhưng query key/fetcher do caller sở hữu
 * vì mỗi role gọi một endpoint khác nhau.
 */
export function useVisitPaymentSettlement(
  visitIdOrCode: string,
  queryKey: QueryKey,
  fetcher: (visitIdOrCode: string) => Promise<VisitChargesResponse>,
  options?: UseVisitPaymentSettlementOptions,
): VisitPaymentSettlementQuery {
  const enabled = options?.enabled ?? true;
  const queryClient = useQueryClient();
  const trimmed = visitIdOrCode.trim();

  const serializedKey = JSON.stringify(queryKey);
  const additionalKeys = options?.additionalInvalidateKeys ?? [];
  const additionalKeysSerialized = JSON.stringify(additionalKeys);

  const cachedData = queryClient.getQueryData<VisitChargesResponse>(queryKey);
  const shouldSubscribe = enabled && Boolean(trimmed) && !isTerminalSettlement(cachedData);

  const channel = useMemo<RealtimeChannel | null>(
    () => (shouldSubscribe ? { type: 'visit-payment', visitIdOrCode: trimmed } : null),
    [shouldSubscribe, trimmed],
  );

  // useQuery nhận key object trực tiếp (TanStack hash theo structural sharing);
  // refs phục vụ callback realtime ổn định, tránh join/leave group lặp lại.
  const baseKeyRef = useRef(queryKey);
  const additionalKeysRef = useRef(additionalKeys);
  useEffect(() => {
    baseKeyRef.current = queryKey;
    additionalKeysRef.current = additionalKeys;
  }, [serializedKey, additionalKeysSerialized]);

  const wasTerminalRef = useRef(isTerminalSettlement(cachedData));

  const invalidateChargeQueries = useCallback(() => {
    if (!trimmed) return;
    scheduleCoalescedInvalidation(queryClient, baseKeyRef.current);
    for (const extra of additionalKeysRef.current) {
      scheduleCoalescedInvalidation(queryClient, extra);
    }
  }, [queryClient, trimmed]);

  const { isLive } = useRealtimeSubscription({
    channel,
    event: 'VisitPaymentChanged',
    onEvent: invalidateChargeQueries,
    onReconnected: invalidateChargeQueries,
    enabled: shouldSubscribe,
  });

  const query = useQuery({
    queryKey,
    queryFn: () => fetcher(trimmed),
    enabled: enabled && Boolean(trimmed),
    retry: false,
    refetchInterval: (q) => {
      if (isTerminalSettlement(q.state.data) || !hasAnyPendingPayment(q.state.data)) {
        return false;
      }
      return isLive ? SETTLEMENT_CONNECTED_POLL_INTERVAL_MS : PAYMENT_POLL_INTERVAL_MS;
    },
  });

  // Polling cũng có thể là nguồn phát hiện PAID khi realtime không tới: lan invalidation
  // sang các query ngữ cảnh liên quan (queue, bàn giao thuốc...) đúng một lần khi chạm terminal.
  useEffect(() => {
    const terminal = isTerminalSettlement(query.data);
    if (terminal && !wasTerminalRef.current) {
      for (const extra of additionalKeysRef.current) {
        scheduleCoalescedInvalidation(queryClient, extra);
      }
    }
    wasTerminalRef.current = terminal;
  }, [query.data, queryClient]);

  return Object.assign(query, {
    isLive,
    hasPendingPayment: hasAnyPendingPayment(query.data),
  });
}
