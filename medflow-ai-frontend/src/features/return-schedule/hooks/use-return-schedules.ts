import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';

import {
  arriveReturnSchedule,
  cancelReturnSchedule,
  createReturnSchedule,
  fetchReturnSchedule,
  fetchReturnSchedules,
  fetchReturnScheduleTicket,
  noShowReturnSchedule,
  printReturnSchedule,
  rescheduleReturnSchedule,
} from '../api/return-schedule.api';
import type {
  CancelVisitReturnScheduleRequest,
  CreateVisitReturnScheduleRequest,
  GetVisitReturnSchedulesParams,
  RescheduleVisitReturnScheduleRequest,
} from '../types/return-schedule.types';

const RETURN_SCHEDULE_QUERY_ROOT = ['return-schedule'] as const;

function invalidateReturnScheduleQueries(queryClient: QueryClient) {
  void queryClient.invalidateQueries({ queryKey: RETURN_SCHEDULE_QUERY_ROOT });
}

export function useReturnSchedules(params?: GetVisitReturnSchedulesParams, enabled = true) {
  return useQuery({
    queryKey: [...RETURN_SCHEDULE_QUERY_ROOT, 'list', params ?? null],
    queryFn: () => fetchReturnSchedules(params),
    enabled,
    staleTime: 15_000,
  });
}

export function useReturnScheduleDetail(idOrCode: string | null, enabled = true) {
  const normalized = idOrCode?.trim() ?? '';
  return useQuery({
    queryKey: [...RETURN_SCHEDULE_QUERY_ROOT, 'detail', normalized || null],
    queryFn: () => fetchReturnSchedule(normalized),
    enabled: enabled && Boolean(normalized),
    staleTime: 15_000,
  });
}

export function useReturnScheduleTicket(idOrCode: string | null, enabled = true) {
  const normalized = idOrCode?.trim() ?? '';
  return useQuery({
    queryKey: [...RETURN_SCHEDULE_QUERY_ROOT, 'ticket', normalized || null],
    queryFn: () => fetchReturnScheduleTicket(normalized),
    enabled: enabled && Boolean(normalized),
    staleTime: 15_000,
  });
}

export function useCreateReturnSchedule() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: CreateVisitReturnScheduleRequest) => createReturnSchedule(payload),
    onSuccess: () => {
      invalidateReturnScheduleQueries(queryClient);
    },
  });
}

export function useRescheduleReturnSchedule() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      idOrCode,
      payload,
    }: {
      idOrCode: string;
      payload: RescheduleVisitReturnScheduleRequest;
    }) => rescheduleReturnSchedule(idOrCode, payload),
    onSuccess: () => {
      invalidateReturnScheduleQueries(queryClient);
    },
  });
}

export function useArriveReturnSchedule() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ idOrCode, note }: { idOrCode: string; note?: string }) =>
      arriveReturnSchedule(idOrCode, note),
    onSuccess: () => {
      invalidateReturnScheduleQueries(queryClient);
    },
  });
}

export function useNoShowReturnSchedule() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ idOrCode, reason }: { idOrCode: string; reason?: string }) =>
      noShowReturnSchedule(idOrCode, reason),
    onSuccess: () => {
      invalidateReturnScheduleQueries(queryClient);
    },
  });
}

export function useCancelReturnSchedule() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      idOrCode,
      payload,
    }: {
      idOrCode: string;
      payload: CancelVisitReturnScheduleRequest;
    }) => cancelReturnSchedule(idOrCode, payload),
    onSuccess: () => {
      invalidateReturnScheduleQueries(queryClient);
      // #1007: huỷ phiếu có thể ảnh hưởng journey/timeline của lượt khám liên quan.
      void queryClient.invalidateQueries({ queryKey: ['visits', 'timeline'] });
      void queryClient.invalidateQueries({ queryKey: ['journey-slip'] });
    },
  });
}

export function usePrintReturnSchedule() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ idOrCode, copies }: { idOrCode: string; copies?: number }) =>
      printReturnSchedule(idOrCode, copies),
    onSuccess: (data, variables) => {
      queryClient.setQueryData(
        [...RETURN_SCHEDULE_QUERY_ROOT, 'ticket', variables.idOrCode.trim()],
        data,
      );
      invalidateReturnScheduleQueries(queryClient);
    },
  });
}
