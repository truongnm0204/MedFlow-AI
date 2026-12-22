import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef } from 'react';

import { useRealtimeSubscription } from '@/shared/hooks/use-realtime-subscription';
import { scheduleCoalescedInvalidation, type RealtimeChannel } from '@/shared/lib/realtime-client';

import { fetchVisitChargesApi } from '../api/payment.api';
import type { VisitChargesResponseDto } from '../types/payment.types';
import { PAYMENT_POLL_INTERVAL_MS } from '../utils/payment-format';

const PAYMENT_CONNECTED_POLL_INTERVAL_MS = 15_000;

function isTerminalPaymentState(data: VisitChargesResponseDto | undefined): boolean {
  if (!data) return false;
  if (data.settlementStatus === 'PAID') return true;
  const status = data.paymentStatus?.toUpperCase() ?? '';
  return status === 'CANCELLED' || status === 'FAILED';
}

function hasAnyPendingPayment(data: VisitChargesResponseDto | undefined): boolean {
  if (!data) return false;
  if (data.paymentStatus?.toUpperCase() === 'PENDING') return true;
  return data.charges.some((line) => line.paymentStatus?.toUpperCase() === 'PENDING');
}

export function useVisitChargesQuery(visitIdOrCode: string, options?: { enabled?: boolean }) {
  const enabled = options?.enabled ?? true;
  const queryClient = useQueryClient();
  const trimmed = visitIdOrCode.trim();
  const queryKey = useMemo(() => ['visit-charges', visitIdOrCode] as const, [visitIdOrCode]);

  const cachedData = queryClient.getQueryData<VisitChargesResponseDto>(queryKey);
  const shouldSubscribe = enabled && Boolean(trimmed) && !isTerminalPaymentState(cachedData);

  const channel = useMemo<RealtimeChannel | null>(
    () => (shouldSubscribe ? { type: 'visit-payment', visitIdOrCode: trimmed } : null),
    [shouldSubscribe, trimmed],
  );

  const invalidateRelatedQueries = useCallback(() => {
    if (!trimmed) return;
    scheduleCoalescedInvalidation(queryClient, ['payments', 'charges', visitIdOrCode]);
    scheduleCoalescedInvalidation(queryClient, ['my-visits']);
    scheduleCoalescedInvalidation(queryClient, ['appointments']);
    scheduleCoalescedInvalidation(queryClient, ['appointment']);
    scheduleCoalescedInvalidation(queryClient, ['visits', 'timeline']);
  }, [queryClient, trimmed, visitIdOrCode]);

  const invalidatePaymentQueries = useCallback(() => {
    if (!trimmed) return;
    scheduleCoalescedInvalidation(queryClient, ['visit-charges', visitIdOrCode]);
    invalidateRelatedQueries();
  }, [queryClient, trimmed, visitIdOrCode, invalidateRelatedQueries]);

  const { isLive } = useRealtimeSubscription({
    channel,
    event: 'VisitPaymentChanged',
    onEvent: invalidatePaymentQueries,
    onReconnected: invalidatePaymentQueries,
    enabled: shouldSubscribe,
  });

  const query = useQuery({
    queryKey,
    queryFn: () => fetchVisitChargesApi(visitIdOrCode),
    enabled: enabled && Boolean(trimmed),
    retry: false,
    refetchInterval: (query) => {
      if (isTerminalPaymentState(query.state.data) || !hasAnyPendingPayment(query.state.data)) {
        return false;
      }
      return isLive ? PAYMENT_CONNECTED_POLL_INTERVAL_MS : PAYMENT_POLL_INTERVAL_MS;
    },
  });

  // Polling fallback khi realtime không tới: PAID chạm terminal thì làm mới luôn
  // appointments/timeline/my-visits để journey và thẻ "Bây giờ bạn cần" không kẹt snapshot.
  const wasTerminalRef = useRef(isTerminalPaymentState(cachedData));
  useEffect(() => {
    const terminal = isTerminalPaymentState(query.data);
    if (terminal && !wasTerminalRef.current) {
      invalidateRelatedQueries();
    }
    wasTerminalRef.current = terminal;
  }, [query.data, invalidateRelatedQueries]);

  return query;
}
