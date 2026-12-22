import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef } from 'react';

import { useRealtimeSubscription } from '@/shared/hooks/use-realtime-subscription';
import { scheduleCoalescedInvalidation, type RealtimeChannel } from '@/shared/lib/realtime-client';

import { fetchVisitChargesApi, generateQrPaymentApi } from '../api/payment.api';
import type { VisitChargesResponse } from '../types/payment.types';

const PAYMENT_DISCONNECTED_POLL_MS = 5_000;
const PAYMENT_CONNECTED_POLL_MS = 15_000;

const chargesKey = (visitCode: string) => ['payments', 'charges', visitCode] as const;

function hasAnyPendingQr(data: VisitChargesResponse | undefined): boolean {
  if (!data) return false;
  if (data.paymentStatus?.toUpperCase() === 'PENDING') return true;
  return data.charges.some((line) => line.paymentStatus?.toUpperCase() === 'PENDING');
}

function isTerminalCharges(data: VisitChargesResponse | undefined): boolean {
  if (!data) return false;
  if (data.settlementStatus === 'PAID') return true;
  const status = data.paymentStatus?.toUpperCase() ?? '';
  return status === 'CANCELLED' || status === 'FAILED';
}

/** Poll 15 giây khi đang kết nối SignalR, 5 giây dự phòng khi mất kết nối cho mã PENDING. */
export function useVisitChargesQuery(visitCode: string) {
  const queryClient = useQueryClient();
  const trimmed = visitCode.trim();
  const key = useMemo(() => chargesKey(visitCode), [visitCode]);

  const cached = queryClient.getQueryData<VisitChargesResponse>(key);
  const shouldSubscribe = Boolean(trimmed) && !isTerminalCharges(cached);
  const channel = useMemo<RealtimeChannel | null>(
    () => (shouldSubscribe ? { type: 'visit-payment', visitIdOrCode: trimmed } : null),
    [shouldSubscribe, trimmed],
  );

  const invalidateRelatedQueries = useCallback(() => {
    if (!trimmed) return;
    scheduleCoalescedInvalidation(queryClient, ['visit-charges', visitCode]);
    scheduleCoalescedInvalidation(queryClient, ['my-visits']);
    scheduleCoalescedInvalidation(queryClient, ['appointments']);
    scheduleCoalescedInvalidation(queryClient, ['appointment']);
    scheduleCoalescedInvalidation(queryClient, ['visits', 'timeline']);
  }, [queryClient, trimmed, visitCode]);

  const invalidatePaymentQueries = useCallback(() => {
    if (!trimmed) return;
    scheduleCoalescedInvalidation(queryClient, chargesKey(visitCode));
    invalidateRelatedQueries();
  }, [queryClient, trimmed, visitCode, invalidateRelatedQueries]);

  const { isLive } = useRealtimeSubscription({
    channel,
    event: 'VisitPaymentChanged',
    onEvent: invalidatePaymentQueries,
    onReconnected: invalidatePaymentQueries,
    enabled: shouldSubscribe,
  });

  const query = useQuery({
    queryKey: key,
    queryFn: () => fetchVisitChargesApi(visitCode),
    enabled: Boolean(visitCode),
    refetchInterval: (query) => {
      if (isTerminalCharges(query.state.data) || !hasAnyPendingQr(query.state.data)) {
        return false;
      }
      return isLive ? PAYMENT_CONNECTED_POLL_MS : PAYMENT_DISCONNECTED_POLL_MS;
    },
    refetchIntervalInBackground: false,
  });

  // Polling fallback khi realtime không tới: PAID chạm terminal thì làm mới luôn
  // appointments/timeline/my-visits để danh sách lịch hẹn không kẹt nhãn chưa thanh toán.
  const wasTerminalRef = useRef(isTerminalCharges(cached));
  useEffect(() => {
    const terminal = isTerminalCharges(query.data);
    if (terminal && !wasTerminalRef.current) {
      invalidateRelatedQueries();
    }
    wasTerminalRef.current = terminal;
  }, [query.data, invalidateRelatedQueries]);

  return query;
}

export function useGenerateQrPaymentMutation(visitCode: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input?: Parameters<typeof generateQrPaymentApi>[1]) =>
      generateQrPaymentApi(visitCode, input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: chargesKey(visitCode) }),
  });
}
