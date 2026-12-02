import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { useRealtimeSubscription } from '@/shared/hooks/use-realtime-subscription';
import { scheduleCoalescedInvalidation, type RealtimeChannel } from '@/shared/lib/realtime-client';

import {
  callDiagnosticQueueEntry,
  callNextDiagnosticPatient,
  cancelDiagnosticQueueEntry,
  completeDiagnosticQueueExecution,
  fetchDiagnosticQueueBoard,
  fetchDiagnosticQueueEntryDetail,
  markDiagnosticQueueMissedTurn,
  markDiagnosticQueueReady,
  restoreDiagnosticQueueTurn,
  startDiagnosticQueueExecution,
  updateDiagnosticQueueStatus,
} from '../api/diagnostic.api';
import type {
  CallNextDiagnosticPatientRequest,
  CancelDiagnosticQueueEntryRequest,
  DiagnosticQueueTurnActionRequest,
  GetDiagnosticQueueParams,
  UpdateDiagnosticQueueStatusRequest,
} from '../types/diagnostic.types';

export const DIAGNOSTIC_QUEUE_QUERY_KEY = ['diagnostic', 'queue'] as const;
const HOSPITAL_QUEUE_CHANNEL: RealtimeChannel = { type: 'hospital-queue' };

export interface DiagnosticQueueMutationOptions {
  /** `false` = caller tự cập nhật/invalidate đúng query đang mở (màn Hàng đợi phòng tôi). */
  invalidateRelatedQueries?: boolean;
}

function invalidateDiagnosticQueueRelated(queryClient: QueryClient, enabled: boolean): void {
  if (!enabled) return;
  void queryClient.invalidateQueries({ queryKey: DIAGNOSTIC_QUEUE_QUERY_KEY });
  void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'worklist'] });
  void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'dashboard'] });
}

export function useDiagnosticQueueBoard(params?: GetDiagnosticQueueParams, enabled = true) {
  const queryClient = useQueryClient();
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);

  const handleRealtimeQueueChanged = useCallback(() => {
    scheduleCoalescedInvalidation(queryClient, DIAGNOSTIC_QUEUE_QUERY_KEY);
    scheduleCoalescedInvalidation(queryClient, ['diagnostic', 'worklist']);
    scheduleCoalescedInvalidation(queryClient, ['diagnostic', 'dashboard']);
  }, [queryClient]);

  const { isLive } = useRealtimeSubscription({
    channel: HOSPITAL_QUEUE_CHANNEL,
    event: 'QueueChanged',
    onEvent: handleRealtimeQueueChanged,
    onReconnected: handleRealtimeQueueChanged,
    enabled: enabled && isAuthenticated,
  });

  return useQuery({
    queryKey: [...DIAGNOSTIC_QUEUE_QUERY_KEY, 'board', params ?? {}],
    queryFn: () => fetchDiagnosticQueueBoard(params),
    enabled,
    staleTime: 30_000,
    refetchInterval: enabled && isAuthenticated ? (isLive ? 30_000 : 15_000) : false,
  });
}

export function useDiagnosticQueueEntryDetail(idOrCode?: string | null, enabled = true) {
  const normalized = idOrCode?.trim() ?? '';
  return useQuery({
    queryKey: [...DIAGNOSTIC_QUEUE_QUERY_KEY, 'detail', normalized],
    queryFn: () => fetchDiagnosticQueueEntryDetail(normalized),
    enabled: enabled && Boolean(normalized),
    staleTime: 30_000,
  });
}

export function useCallNextDiagnosticPatient() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      servicePointId,
      payload,
    }: {
      servicePointId: string;
      payload?: CallNextDiagnosticPatientRequest;
    }) => callNextDiagnosticPatient(servicePointId, payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: DIAGNOSTIC_QUEUE_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'worklist'] });
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'dashboard'] });
    },
  });
}

export function useUpdateDiagnosticQueueStatus() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      idOrCode,
      payload,
    }: {
      idOrCode: string;
      payload: UpdateDiagnosticQueueStatusRequest;
    }) => updateDiagnosticQueueStatus(idOrCode, payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: DIAGNOSTIC_QUEUE_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'worklist'] });
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'dashboard'] });
    },
  });
}

export function useMarkDiagnosticQueueReady(options: DiagnosticQueueMutationOptions = {}) {
  const queryClient = useQueryClient();
  const shouldInvalidate = options.invalidateRelatedQueries ?? true;

  return useMutation({
    mutationFn: ({
      idOrCode,
      payload,
    }: {
      idOrCode: string;
      payload?: DiagnosticQueueTurnActionRequest;
    }) => markDiagnosticQueueReady(idOrCode, payload),
    onSuccess: () => {
      invalidateDiagnosticQueueRelated(queryClient, shouldInvalidate);
    },
  });
}

export function useCallDiagnosticQueueEntry(options: DiagnosticQueueMutationOptions = {}) {
  const queryClient = useQueryClient();
  const shouldInvalidate = options.invalidateRelatedQueries ?? true;

  return useMutation({
    mutationFn: ({
      idOrCode,
      payload,
    }: {
      idOrCode: string;
      payload?: DiagnosticQueueTurnActionRequest;
    }) => callDiagnosticQueueEntry(idOrCode, payload),
    onSuccess: () => {
      invalidateDiagnosticQueueRelated(queryClient, shouldInvalidate);
    },
  });
}

export function useStartDiagnosticQueueExecution(options: DiagnosticQueueMutationOptions = {}) {
  const queryClient = useQueryClient();
  const shouldInvalidate = options.invalidateRelatedQueries ?? true;

  return useMutation({
    mutationFn: ({
      idOrCode,
      payload,
    }: {
      idOrCode: string;
      payload?: DiagnosticQueueTurnActionRequest;
    }) => startDiagnosticQueueExecution(idOrCode, payload),
    onSuccess: () => {
      invalidateDiagnosticQueueRelated(queryClient, shouldInvalidate);
    },
  });
}

export function useCompleteDiagnosticQueueExecution(options: DiagnosticQueueMutationOptions = {}) {
  const queryClient = useQueryClient();
  const shouldInvalidate = options.invalidateRelatedQueries ?? true;

  return useMutation({
    mutationFn: ({
      idOrCode,
      payload,
    }: {
      idOrCode: string;
      payload?: DiagnosticQueueTurnActionRequest;
    }) => completeDiagnosticQueueExecution(idOrCode, payload),
    onSuccess: () => {
      invalidateDiagnosticQueueRelated(queryClient, shouldInvalidate);
    },
  });
}

export function useMarkDiagnosticQueueMissedTurn(options: DiagnosticQueueMutationOptions = {}) {
  const queryClient = useQueryClient();
  const shouldInvalidate = options.invalidateRelatedQueries ?? true;

  return useMutation({
    mutationFn: ({
      idOrCode,
      payload,
    }: {
      idOrCode: string;
      payload: DiagnosticQueueTurnActionRequest;
    }) => markDiagnosticQueueMissedTurn(idOrCode, payload),
    onSuccess: () => {
      invalidateDiagnosticQueueRelated(queryClient, shouldInvalidate);
    },
  });
}

export function useRestoreDiagnosticQueueTurn() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      idOrCode,
      payload,
    }: {
      idOrCode: string;
      payload?: DiagnosticQueueTurnActionRequest;
    }) => restoreDiagnosticQueueTurn(idOrCode, payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: DIAGNOSTIC_QUEUE_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'worklist'] });
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'dashboard'] });
    },
  });
}

export function useCancelDiagnosticQueueEntry() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      idOrCode,
      payload,
    }: {
      idOrCode: string;
      payload: CancelDiagnosticQueueEntryRequest;
    }) => cancelDiagnosticQueueEntry(idOrCode, payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: DIAGNOSTIC_QUEUE_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'worklist'] });
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'dashboard'] });
    },
  });
}
