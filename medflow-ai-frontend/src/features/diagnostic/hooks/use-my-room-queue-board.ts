import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { useRealtimeSubscription } from '@/shared/hooks/use-realtime-subscription';
import { scheduleCoalescedInvalidation, type RealtimeChannel } from '@/shared/lib/realtime-client';

import { fetchDiagnosticQueueBoard } from '../api/diagnostic.api';
import { MY_ROOM_QUEUE_TAB_QUERY, type MyRoomQueueTab } from '../lib/diagnostic-my-room-queue';
import type { GetDiagnosticQueueParams } from '../types/diagnostic.types';

const HOSPITAL_QUEUE_CHANNEL: RealtimeChannel = { type: 'hospital-queue' };

export interface MyRoomQueueBoardScope {
  servicePointId: string;
  tab: MyRoomQueueTab;
  date: string;
}

/** Query key riêng theo (điểm, tab, ngày) để invalidate/refetch đúng tab đang mở. */
export function myRoomQueueBoardQueryKey(scope: MyRoomQueueBoardScope) {
  return [
    'diagnostic',
    'my-room-queue',
    'board',
    scope.servicePointId,
    scope.tab,
    scope.date,
  ] as const;
}

export function buildMyRoomQueueBoardParams(
  scope: MyRoomQueueBoardScope,
): GetDiagnosticQueueParams {
  const tabQuery = MY_ROOM_QUEUE_TAB_QUERY[scope.tab];
  return {
    servicePointId: scope.servicePointId,
    queueDate: scope.date,
    queueStatus: tabQuery.queueStatus,
    activeOnly: tabQuery.activeOnly,
    limit: tabQuery.limit,
  };
}

export interface UseMyRoomQueueBoardOptions extends MyRoomQueueBoardScope {
  enabled?: boolean;
}

/**
 * Chỉ tải đúng điểm + tab + ngày đang mở. Tab đổi -> key đổi -> request mới.
 * `keepPreviousData` giữ bảng cũ trong lúc refetch để không nháy trắng.
 */
export function useMyRoomQueueBoard({
  servicePointId,
  tab,
  date,
  enabled = true,
}: UseMyRoomQueueBoardOptions) {
  const queryClient = useQueryClient();
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);

  const queryKey = useMemo(
    () => myRoomQueueBoardQueryKey({ servicePointId, tab, date }),
    [servicePointId, tab, date],
  );

  const handleQueueChanged = useCallback(() => {
    scheduleCoalescedInvalidation(queryClient, queryKey);
  }, [queryClient, queryKey]);

  useRealtimeSubscription({
    channel: HOSPITAL_QUEUE_CHANNEL,
    event: 'QueueChanged',
    onEvent: handleQueueChanged,
    onReconnected: handleQueueChanged,
    enabled: enabled && isAuthenticated,
  });

  return useQuery({
    queryKey,
    queryFn: () =>
      fetchDiagnosticQueueBoard(buildMyRoomQueueBoardParams({ servicePointId, tab, date })),
    enabled: enabled && Boolean(servicePointId) && Boolean(date),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
    refetchInterval: enabled && isAuthenticated ? 30_000 : false,
  });
}
