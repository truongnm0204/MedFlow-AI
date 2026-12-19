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
  isMyRoomQueueServingEntry,
  normalizeMyRoomQueuePagination,
  type MyRoomQueueTab,
} from '../lib/diagnostic-my-room-queue';
import type {
  DiagnosticQueueBoardResponseDto,
  DiagnosticQueueEntryItemDto,
  GetDiagnosticQueueParams,
} from '../types/diagnostic.types';

const HOSPITAL_QUEUE_CHANNEL: RealtimeChannel = { type: 'hospital-queue' };

/**
 * Số entries tải một lần cho tab "Đang phục vụ". Tab này không phân trang server vì
 * phải gộp CALLED + IN_PROGRESS từ 2 request; một điểm phục vụ chỉ phục vụ 1–vài lượt
 * đồng thời nên ngưỡng này thừa cho nghiệp vụ thực tế.
 */
const MY_ROOM_QUEUE_SERVING_FETCH_SIZE = 100;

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

function buildMyRoomQueueStatusParams(
  scope: MyRoomQueueBoardScope,
  queueStatus: string,
): GetDiagnosticQueueParams {
  const tabQuery = MY_ROOM_QUEUE_TAB_QUERY[scope.tab];
  const allPoints = scope.servicePointId === MY_ROOM_QUEUE_ALL_POINTS;
  const fetchAll = tabQuery.fetchAll === true;
  // COMPLETED là trạng thái kết thúc: activeOnly=true sẽ loại hẳn khỏi kết quả nên
  // nhánh COMPLETED của tab Đang phục vụ phải tắt activeOnly (lọc chờ-nhập-KQ client-side).
  const terminalStatus = queueStatus === 'COMPLETED' || queueStatus === 'CANCELLED';
  return {
    // "Tất cả phòng của tôi" = không gửi servicePointId; BE tự trả mọi điểm được gán.
    ...(allPoints ? {} : { servicePointId: scope.servicePointId }),
    queueDate: scope.date,
    queueStatus,
    activeOnly: terminalStatus ? false : tabQuery.activeOnly,
    // Tab fetchAll (Đang phục vụ) gộp nhiều status nên không phân trang server — luôn
    // trang 1 đủ lớn. Các tab còn lại phân trang server bình thường theo scope.
    page: fetchAll ? 1 : Math.max(1, Math.trunc(scope.page)),
    pageSize: fetchAll ? MY_ROOM_QUEUE_SERVING_FETCH_SIZE : Math.max(1, Math.trunc(scope.pageSize)),
    ...(scope.keyword?.trim() ? { keyword: scope.keyword.trim() } : {}),
  };
}

export function buildMyRoomQueueBoardParams(
  scope: MyRoomQueueBoardScope,
): GetDiagnosticQueueParams {
  return buildMyRoomQueueStatusParams(scope, MY_ROOM_QUEUE_TAB_QUERY[scope.tab].queueStatuses[0]);
}

function entryKey(entry: DiagnosticQueueEntryItemDto): string {
  return entry.formattedQueueEntryId || entry.id || String(entry.queueEntryId);
}

/**
 * Gộp entries từ nhiều response (mỗi response một QueueStatus), dedupe theo lượt, rồi
 * lọc đúng nghiệp vụ tab: COMPLETED đã nhập kết quả không còn thuộc Đang phục vụ.
 * Lượt đang thực hiện xếp trước, sau đó theo thứ tự phục vụ.
 */
function mergeMyRoomQueueServingEntries(
  boards: readonly DiagnosticQueueBoardResponseDto[],
): DiagnosticQueueEntryItemDto[] {
  const merged = new Map<string, DiagnosticQueueEntryItemDto>();
  for (const board of boards) {
    for (const entry of board.entries ?? board.items ?? []) {
      if (!isMyRoomQueueServingEntry(entry)) continue;
      const key = entryKey(entry);
      if (!merged.has(key)) merged.set(key, entry);
    }
  }
  return [...merged.values()].sort(compareMyRoomQueueServingEntries);
}

/** IN_PROGRESS trước, rồi CALLED, rồi COMPLETED chờ nhập KQ; cùng nhóm theo thứ tự phục vụ. */
export function compareMyRoomQueueServingEntries(
  a: DiagnosticQueueEntryItemDto,
  b: DiagnosticQueueEntryItemDto,
): number {
  const rank = (entry: DiagnosticQueueEntryItemDto) =>
    entry.status === 'IN_PROGRESS' ? 0 : entry.status === 'CALLED' ? 1 : 2;
  const rankDiff = rank(a) - rank(b);
  if (rankDiff !== 0) return rankDiff;
  return (a.servingOrder ?? 0) - (b.servingOrder ?? 0);
}

/**
 * Gộp buckets servicePoints theo formattedServicePointId; entries của bucket dedupe theo lượt.
 * Các count ưu tiên bucket đầu tiên rồi cộng phần chênh của các bucket sau (phòng trường hợp
 * BE trả count của cả điểm trong mọi response — cộng thẳng sẽ đếm trùng).
 */
function mergeMyRoomQueueServicePointBuckets(boards: readonly DiagnosticQueueBoardResponseDto[]) {
  const merged = new Map<string, DiagnosticQueueBoardResponseDto['servicePoints'][number]>();
  const countFields = [
    'waitingCount',
    'readyCount',
    'calledCount',
    'inProgressCount',
    'completedCount',
    'skippedCount',
    'cancelledCount',
    'totalEntriesCount',
  ] as const;

  for (const board of boards) {
    for (const bucket of board.servicePoints ?? []) {
      const key =
        bucket.formattedServicePointId ||
        (bucket.servicePointId != null ? String(bucket.servicePointId) : bucket.roomCode);
      const existing = merged.get(key);
      if (!existing) {
        merged.set(key, { ...bucket, entries: [...(bucket.entries ?? [])] });
        continue;
      }

      const seen = new Set(existing.entries.map((entry) => entryKey(entry)));
      for (const entry of bucket.entries ?? []) {
        const keyOfEntry = entryKey(entry);
        if (!seen.has(keyOfEntry)) {
          seen.add(keyOfEntry);
          existing.entries.push(entry);
        }
      }
      if (bucket.currentServingEntry && !existing.currentServingEntry) {
        existing.currentServingEntry = bucket.currentServingEntry;
      }
      if (bucket.nextWaitingEntry && !existing.nextWaitingEntry) {
        existing.nextWaitingEntry = bucket.nextWaitingEntry;
      }
      for (const field of countFields) {
        existing[field] = Math.max(existing[field] ?? 0, bucket[field] ?? 0);
      }
    }
  }
  return [...merged.values()];
}

/**
 * Tải board cho tab có nhiều QueueStatus (BE chỉ nhận một status/request): gọi song song
 * từng status rồi gộp client-side. Tab fetchAll (Đang phục vụ) lấy đủ entries active,
 * không phân trang server — pagination client đơn giản hoá thành một trang đủ dài.
 */
async function fetchMyRoomQueueBoardMerged(
  scope: MyRoomQueueBoardScope,
): Promise<DiagnosticQueueBoardResponseDto> {
  const tabQuery = MY_ROOM_QUEUE_TAB_QUERY[scope.tab];
  const statuses = tabQuery.queueStatuses;
  const safePage = Math.max(1, Math.trunc(scope.page));
  const safePageSize = Math.max(1, Math.trunc(scope.pageSize));

  const boards = await Promise.all(
    statuses.map((status) =>
      fetchDiagnosticQueueBoard(buildMyRoomQueueStatusParams(scope, status)),
    ),
  );
  const first = boards[0];

  if (statuses.length === 1 && !tabQuery.fetchAll) {
    return {
      ...first,
      ...normalizeMyRoomQueuePagination(first, { page: safePage, pageSize: safePageSize }),
    };
  }

  const mergedEntries = mergeMyRoomQueueServingEntries(boards);
  return {
    ...first,
    servicePoints: mergeMyRoomQueueServicePointBuckets(boards),
    entries: mergedEntries,
    items: mergedEntries,
    // Stats của response nào cũng tính theo cả hàng đợi tại điểm; giữ của response đầu.
    stats: first.stats,
    total: mergedEntries.length,
    page: 1,
    pageSize: Math.max(mergedEntries.length, safePageSize),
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
    queryFn: () => fetchMyRoomQueueBoardMerged(scope),
    enabled: enabled && Boolean(date),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
    refetchInterval: enabled && isAuthenticated ? 30_000 : false,
  });
}
