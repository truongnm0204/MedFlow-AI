import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { useRealtimeSubscription } from '@/shared/hooks/use-realtime-subscription';
import { scheduleCoalescedInvalidation, type RealtimeChannel } from '@/shared/lib/realtime-client';

import { fetchDiagnosticQueueBoard } from '../api/diagnostic.api';
import {
  MY_ROOM_QUEUE_ALL_POINTS,
  MY_ROOM_QUEUE_DEFAULT_PAGE_SIZE,
  MY_ROOM_QUEUE_TAB_QUERY,
  normalizeMyRoomQueuePagination,
  type MyRoomQueueTab,
} from '../lib/diagnostic-my-room-queue';
import type { GetDiagnosticQueueParams } from '../types/diagnostic.types';

const HOSPITAL_QUEUE_CHANNEL: RealtimeChannel = { type: 'hospital-queue' };

export interface MyRoomQueueBoardScope {
  servicePointId: string;
  tab: MyRoomQueueTab;
  date: string;
  page: number;
  pageSize: number;
  keyword?: string;
}

/** Query key riêng theo (điểm, tab, ngày, trang) để invalidate/refetch đúng trang đang mở. */
export function myRoomQueueBoardQueryKey(scope: MyRoomQueueBoardScope) {
  return [
    'diagnostic',
    'my-room-queue',
    'board',
    scope.servicePointId,
    scope.tab,
    scope.date,
    scope.page,
    scope.pageSize,
    scope.keyword ?? '',
  ] as const;
}

export function buildMyRoomQueueBoardParams(
  scope: MyRoomQueueBoardScope,
): GetDiagnosticQueueParams {
  const tabQuery = MY_ROOM_QUEUE_TAB_QUERY[scope.tab];
  const allPoints = scope.servicePointId === MY_ROOM_QUEUE_ALL_POINTS;
  return {
    // "Tất cả phòng của tôi" = không gửi servicePointId; BE tự trả mọi điểm được gán.
    ...(allPoints ? {} : { servicePointId: scope.servicePointId }),
    queueDate: scope.date,
    queueStatus: tabQuery.queueStatus,
    activeOnly: tabQuery.activeOnly,
    page: Math.max(1, Math.trunc(scope.page)),
    pageSize: Math.max(1, Math.trunc(scope.pageSize)),
    ...(scope.keyword?.trim() ? { keyword: scope.keyword.trim() } : {}),
  };
}

export interface UseMyRoomQueueBoardOptions extends MyRoomQueueBoardScope {
  enabled?: boolean;
}

/**
 * Chỉ tải đúng điểm + tab + ngày + trang đang mở. Tab/trang đổi -> key đổi -> request mới.
 * `keepPreviousData` giữ bảng cũ trong lúc refetch để không nháy trắng.
 */
export function useMyRoomQueueBoard({
  servicePointId,
  tab,
  date,
  page = 1,
  pageSize = MY_ROOM_QUEUE_DEFAULT_PAGE_SIZE,
  keyword = '',
  enabled = true,
}: UseMyRoomQueueBoardOptions) {
  const queryClient = useQueryClient();
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const safePage = Math.max(1, Math.trunc(page));
  const safePageSize = Math.max(1, Math.trunc(pageSize));

  const scope = useMemo<MyRoomQueueBoardScope>(
    () => ({
      servicePointId,
      tab,
      date,
      page: safePage,
      pageSize: safePageSize,
      keyword: keyword.trim(),
    }),
    [servicePointId, tab, date, safePage, safePageSize, keyword],
  );

  const queryKey = useMemo(() => myRoomQueueBoardQueryKey(scope), [scope]);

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
    queryFn: async () => {
      const board = await fetchDiagnosticQueueBoard(buildMyRoomQueueBoardParams(scope));
      return {
        ...board,
        ...normalizeMyRoomQueuePagination(board, { page: safePage, pageSize: safePageSize }),
      };
    },
    enabled: enabled && Boolean(date),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
    refetchInterval: enabled && isAuthenticated ? 30_000 : false,
  });
}
