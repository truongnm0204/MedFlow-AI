import { useMemo, useState } from 'react';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { useRoleAccess } from '@/features/auth/hooks/use-role-access';
import { getHospitalTodayIso } from '@/shared/lib/hospital-date';
import { useServerToday } from '@/shared/hooks/use-server-today';

import type {
  WorkbenchQueueTab,
  WorkbenchQueueTabView,
} from '../components/workbench/workbench-queue-panel';
import { useMyDiagnosticAssignment } from './use-my-diagnostic-assignment';
import { useMyRoomQueueBoard } from './use-my-room-queue-board';
import { useDiagnosticOrdersForResultEntry } from './use-diagnostic-result-entry';
import { diagnosticAssignments, isDiagnosticAssigned } from '../lib/diagnostic-assignment';
import { isLegacyPendingApprovalStatus } from '../lib/diagnostic-result-approval';
import {
  MY_ROOM_QUEUE_ALL_POINTS,
  MY_ROOM_QUEUE_DEFAULT_PAGE_SIZE,
  MY_ROOM_QUEUE_TAB_QUERY,
  readMyRoomQueuePointPreference,
  writeMyRoomQueuePointPreference,
  type MyRoomQueueTab,
} from '../lib/diagnostic-my-room-queue';

export function useDiagnosticWorkbenchQueue() {
  const user = useAuthStore((state) => state.user);
  const { hasPermission } = useRoleAccess();
  const { now } = useServerToday();
  const queueDate = getHospitalTodayIso(now);

  const [selectedPointId, setSelectedPointId] = useState<string>(
    () => readMyRoomQueuePointPreference() ?? MY_ROOM_QUEUE_ALL_POINTS,
  );
  const [activeTab, setActiveTabState] = useState<WorkbenchQueueTab>('ready');
  const [pageState, setPageState] = useState({ page: 1, date: queueDate });
  const [keyword, setKeywordState] = useState('');

  const page = pageState.date === queueDate ? pageState.page : 1;
  const setPage = (next: number) =>
    setPageState({ page: Math.max(1, Math.trunc(next)), date: queueDate });

  const assignmentQuery = useMyDiagnosticAssignment();
  const isAssigned = isDiagnosticAssigned(assignmentQuery.data);
  const assignedPoints = useMemo(
    () =>
      diagnosticAssignments(assignmentQuery.data).map((assignment) => ({
        id: String(assignment.servicePointId),
        label:
          assignment.servicePointName ||
          assignment.roomName ||
          'Điểm phục vụ cận lâm sàng đã phân công',
      })),
    [assignmentQuery.data],
  );
  const rememberedPointStillAssigned =
    selectedPointId !== MY_ROOM_QUEUE_ALL_POINTS &&
    assignedPoints.some((point) => point.id === selectedPointId);
  const effectivePointId = rememberedPointStillAssigned
    ? selectedPointId
    : MY_ROOM_QUEUE_ALL_POINTS;

  const queueTab: MyRoomQueueTab = activeTab === 'verify' ? 'ready' : activeTab;
  const boardQuery = useMyRoomQueueBoard({
    servicePointId: effectivePointId,
    tab: queueTab,
    date: queueDate,
    page,
    pageSize: MY_ROOM_QUEUE_DEFAULT_PAGE_SIZE,
    keyword,
    enabled: isAssigned,
  });

  const canWriteResult = hasPermission('DIAGNOSTIC_RESULT_WRITE');
  const verifyQuery = useDiagnosticOrdersForResultEntry(
    { pendingFinalizationOnly: true, limit: 50 },
    canWriteResult && activeTab === 'verify',
  );

  // Chờ tôi duyệt = kết quả chưa khóa ở PENDING_VERIFY hoặc PENDING_SECOND (tồn từ luật cũ).
  const verifyItems = useMemo(
    () =>
      (verifyQuery.data?.items ?? []).filter((item) =>
        isLegacyPendingApprovalStatus(item.resultStatus),
      ),
    [verifyQuery.data?.items],
  );

  const buckets = useMemo(
    () => boardQuery.data?.servicePoints ?? [],
    [boardQuery.data?.servicePoints],
  );
  const entries = useMemo(
    () => boardQuery.data?.entries ?? boardQuery.data?.items ?? [],
    [boardQuery.data],
  );
  const allEntries = useMemo(
    () =>
      buckets.some((bucket) => (bucket.entries ?? []).length > 0)
        ? buckets.flatMap((bucket) => bucket.entries ?? [])
        : entries,
    [buckets, entries],
  );

  const countForTab = (tab: MyRoomQueueTab, pointId?: string) => {
    const scoped = pointId
      ? buckets.filter((bucket) => String(bucket.servicePointId) === pointId)
      : buckets;
    if (scoped.length === 0) return undefined;
    return scoped.reduce(
      (sum, bucket) =>
        sum +
        (tab === 'serving'
          ? bucket.calledCount + bucket.inProgressCount
          : tab === 'ready'
            ? bucket.readyCount
            : tab === 'waiting'
              ? bucket.waitingCount
              : bucket.completedCount),
      0,
    );
  };

  /**
   * Số trên dropdown chọn phòng trả lời câu hỏi "có gì cho tôi ở điểm này không" —
   * phải đếm MỌI lượt còn active (chờ/sẵn sàng/đã gọi/đang làm), không theo tab đang mở.
   * Bản cũ đếm theo tab: KTV ở tab "Sẵn sàng" thấy "0 chờ" tại điểm có bệnh nhân
   * đang chờ tiếp nhận/đang làm dở → tưởng mất phiếu (demo CLS-EXECUTION).
   */
  const countActiveForPoint = (pointId?: string) => {
    const scoped = pointId
      ? buckets.filter((bucket) => String(bucket.servicePointId) === pointId)
      : buckets;
    if (scoped.length === 0) return undefined;
    return scoped.reduce(
      (sum, bucket) =>
        sum + bucket.waitingCount + bucket.readyCount + bucket.calledCount + bucket.inProgressCount,
      0,
    );
  };

  const tabs: WorkbenchQueueTabView[] = [
    { id: 'serving', label: MY_ROOM_QUEUE_TAB_QUERY.serving.label, count: countForTab('serving') },
    { id: 'ready', label: MY_ROOM_QUEUE_TAB_QUERY.ready.label, count: countForTab('ready') },
    { id: 'waiting', label: MY_ROOM_QUEUE_TAB_QUERY.waiting.label, count: countForTab('waiting') },
    { id: 'history', label: MY_ROOM_QUEUE_TAB_QUERY.history.label, count: countForTab('history') },
    ...(canWriteResult
      ? [
          {
            id: 'verify' as const,
            label: 'Chờ tôi duyệt',
            count: verifyQuery.data ? verifyItems.length : undefined,
          },
        ]
      : []),
  ];

  return {
    user,
    queueDate,
    assignmentQuery,
    isAssigned,
    assignedPoints,
    effectivePointId,
    activeTab,
    page,
    keyword,
    boardQuery,
    buckets,
    entries,
    allEntries,
    verifyQuery,
    verifyItems,
    canWriteResult,
    tabs,
    pointCount: (pointId: string) =>
      activeTab === 'verify' ? undefined : countActiveForPoint(pointId),
    allPointsCount: activeTab === 'verify' ? undefined : countActiveForPoint(),
    setPoint: (value: string) => {
      setSelectedPointId(value);
      writeMyRoomQueuePointPreference(value);
      setPage(1);
    },
    setTab: (tab: WorkbenchQueueTab) => {
      setActiveTabState(tab);
      setPage(1);
    },
    setPage,
    setKeyword: (value: string) => {
      setKeywordState(value);
      setPage(1);
    },
  };
}
