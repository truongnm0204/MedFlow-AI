import { useQueryClient } from '@tanstack/react-query';
import { AxiosError } from 'axios';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ClipboardList,
  Eye,
  MapPin,
  Megaphone,
  Play,
  RefreshCw,
  Search,
  Stethoscope,
  UserCheck,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { getErrorMessage } from '@/shared/lib/get-error-message';
import { getHospitalTodayIso } from '@/shared/lib/hospital-date';
import { queueStatusLabel } from '@/shared/lib/status-label';
import { useServerToday } from '@/shared/hooks/use-server-today';
import { Alert } from '@/shared/ui/alert';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Card, CardContent, CardHeader } from '@/shared/ui/card';
import { Pagination } from '@/shared/ui/pagination';

import { DiagnosticMyRoomQueueDrawer } from '../components/diagnostic-my-room-queue-drawer';
import { DiagnosticSidebar } from '../components/diagnostic-sidebar';
import {
  useCallDiagnosticQueueEntry,
  useCompleteDiagnosticQueueExecution,
  useMarkDiagnosticQueueMissedTurn,
  useMarkDiagnosticQueueReady,
  useStartDiagnosticQueueExecution,
} from '../hooks/use-diagnostic-queue';
import { useMyDiagnosticAssignment } from '../hooks/use-my-diagnostic-assignment';
import { myRoomQueueBoardQueryKey, useMyRoomQueueBoard } from '../hooks/use-my-room-queue-board';
import { diagnosticAssignments, isDiagnosticAssigned } from '../lib/diagnostic-assignment';
import {
  MY_ROOM_QUEUE_ACTION_SUCCESS,
  MY_ROOM_QUEUE_ALL_POINTS,
  MY_ROOM_QUEUE_DEFAULT_PAGE_SIZE,
  MY_ROOM_QUEUE_TAB_ORDER,
  MY_ROOM_QUEUE_TAB_QUERY,
  POINT_REQUIRED_REASON,
  buildMyRoomQueueActions,
  formatQueueTime,
  isMyRoomQueueServingEntry,
  pickPrimaryMyRoomQueueAction,
  queueStatusTone,
  readMyRoomQueuePointPreference,
  resolveQueueEntryServicePointId,
  writeMyRoomQueuePointPreference,
  type MyRoomQueueActionId,
  type MyRoomQueueActionView,
  type MyRoomQueueTab,
} from '../lib/diagnostic-my-room-queue';
import type {
  DiagnosticQueueBoardResponseDto,
  DiagnosticQueueEntryItemDto,
  DiagnosticQueueTurnActionRequest,
  DiagnosticServicePointQueueBucketDto,
  ManageDiagnosticQueueActionResponseDto,
} from '../types/diagnostic.types';

const MISSED_TURN_REASON = 'Bệnh nhân vắng mặt khi gọi tên 3 lần tại điểm phục vụ cận lâm sàng.';

const TAB_TEST_IDS: Record<MyRoomQueueTab, string> = {
  serving: 'my-room-tab-serving',
  ready: 'my-room-tab-ready',
  waiting: 'my-room-tab-waiting',
  history: 'my-room-tab-history',
};

function QueueEmptyState({
  title,
  description,
  testId,
}: {
  title: string;
  description: string;
  testId: string;
}) {
  return (
    <div
      data-testid={testId}
      className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-canvas/60 px-6 py-10 text-center"
    >
      <AlertCircle className="mb-2 h-6 w-6 text-sub" aria-hidden="true" />
      <p className="text-xs font-semibold text-navy">{title}</p>
      <p className="mt-1 text-[11px] text-sub">{description}</p>
    </div>
  );
}

function QueueTable({
  entries,
  testId,
  onSelectEntry,
}: {
  entries: DiagnosticQueueEntryItemDto[];
  testId: string;
  onSelectEntry: (entry: DiagnosticQueueEntryItemDto) => void;
}) {
  if (entries.length === 0) {
    return (
      <QueueEmptyState
        testId={`${testId}-empty`}
        title="Không có lượt phù hợp"
        description="Chưa có lượt xếp hàng nào thuộc nhóm này tại phòng/điểm đang chọn."
      />
    );
  }

  return (
    <div className="overflow-x-auto">
      <table
        className="w-full border-collapse text-left"
        aria-label="Danh sách hàng đợi phòng tôi"
        data-testid={testId}
      >
        <thead>
          <tr className="border-b border-border text-[11px] font-bold uppercase tracking-wider text-sub">
            <th className="py-2.5 pr-3">Số TT / Phiếu</th>
            <th className="py-2.5 pr-3">Bệnh nhân</th>
            <th className="py-2.5 pr-3">Dịch vụ</th>
            <th className="py-2.5 pr-3">Phòng / Điểm</th>
            <th className="py-2.5 pr-3">Trạng thái</th>
            <th className="py-2.5 pr-3">Thời gian</th>
            <th className="py-2.5 pl-3 text-right">Thao tác</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border text-xs">
          {entries.map((entry) => (
            <tr
              key={entry.formattedQueueEntryId}
              onClick={() => onSelectEntry(entry)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  onSelectEntry(entry);
                }
              }}
              tabIndex={0}
              title="Xem chi tiết lượt hàng đợi"
              data-testid={`my-room-row-${entry.formattedQueueEntryId}`}
              className="cursor-pointer transition-colors hover:bg-canvas/80 focus-visible:bg-sky-50/80 focus-visible:outline-none"
            >
              <td className="py-3 pr-3 align-top">
                <div className="inline-flex h-6 min-w-12 items-center justify-center rounded-md bg-navy px-2 font-mono text-xs font-bold text-white">
                  {entry.ticketNo}
                </div>
                {entry.orderCode && (
                  <div className="mt-1 font-mono text-[10px] font-semibold text-sub">
                    {entry.orderCode}
                  </div>
                )}
              </td>
              <td className="py-3 pr-3 align-top">
                <div className="font-bold text-ink">{entry.patientName}</div>
                <div className="mt-0.5 text-[10px] text-sub">
                  {entry.patientGenderLabel}
                  {entry.patientAge ? ` • ${entry.patientAge} tuổi` : ''}
                </div>
              </td>
              <td className="py-3 pr-3 align-top">
                <div className="font-semibold text-navy">{entry.serviceName}</div>
                <div className="mt-0.5 text-[10px] text-sub">{entry.categoryLabel}</div>
              </td>
              <td className="py-3 pr-3 align-top">
                <div className="font-semibold text-ink">
                  {entry.roomName || entry.servicePointName}
                </div>
                <div className="mt-0.5 text-[10px] text-sub">{entry.servicePointName}</div>
              </td>
              <td className="py-3 pr-3 align-top">
                <div className="flex flex-wrap items-center gap-1">
                  <Badge tone={queueStatusTone(entry.status)}>
                    {entry.statusLabel || queueStatusLabel(entry.status)}
                  </Badge>
                  <Badge tone={entry.presenceStatus === 'PRESENT' ? 'emerald' : 'amber'}>
                    {entry.presenceStatusLabel || 'Chưa rõ hiện diện'}
                  </Badge>
                </div>
              </td>
              <td className="py-3 pr-3 align-top text-[11px] text-sub">
                <div>Đến: {formatQueueTime(entry.arrivedAt)}</div>
                <div>Gọi: {formatQueueTime(entry.calledAt)}</div>
              </td>
              <td
                className="py-3 pl-3 text-right align-top"
                onClick={(event) => {
                  event.stopPropagation();
                }}
              >
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    onSelectEntry(entry);
                  }}
                  aria-label={`Xem chi tiết lượt hàng đợi ${entry.ticketNo} (chỉ mở chi tiết)`}
                  data-testid={`my-room-row-detail-${entry.formattedQueueEntryId}`}
                  className="inline-flex items-center gap-1 rounded-lg border border-border bg-white px-2 py-1 text-[11px] font-semibold text-navy transition-colors hover:bg-canvas"
                >
                  <Eye className="h-3 w-3" aria-hidden="true" />
                  <span>Chi tiết</span>
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function DiagnosticMyRoomQueuePage() {
  const navigate = useNavigate();
  const user = useAuthStore((state) => state.user);
  const queryClient = useQueryClient();
  const { now } = useServerToday();
  const queueDate = getHospitalTodayIso(now);

  // Lựa chọn nhớ qua localStorage; lần đầu (chưa có bản ghi) = "Tất cả phòng của tôi".
  const [selectedPointId, setSelectedPointId] = useState<string>(
    () => readMyRoomQueuePointPreference() ?? MY_ROOM_QUEUE_ALL_POINTS,
  );
  // KTV vừa bấm Gọi/Bắt đầu -> lượt chuyển CALLED/IN_PROGRESS: phải giữ ở tab Đang phục vụ.
  // Tab này do user tự chọn hoặc do thao tác/hàng đợi tự chuyển (xem selection effect bên dưới).
  const [activeTab, setActiveTabState] = useState<MyRoomQueueTab>('ready');
  const [pageState, setPageState] = useState<{ page: number; date: string }>({
    page: 1,
    date: queueDate,
  });
  const [drawerEntryKey, setDrawerEntryKey] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  // Tìm theo mã phiếu/ticket/tên — filter client-side trên entries đang tải để bắt được
  // cả lượt COMPLETED-chờ-KQ đã gộp từ 3 request của tab Đang phục vụ.
  const [keyword, setKeyword] = useState('');
  const pageSize = MY_ROOM_QUEUE_DEFAULT_PAGE_SIZE;

  // Ngày phục vụ đổi (qua nửa đêm) -> dẫn xuất trang 1 cho ngày mới, không cần effect.
  const page = pageState.date === queueDate ? pageState.page : 1;
  const setPage = (nextPage: number) =>
    setPageState({ page: Math.max(1, Math.trunc(nextPage)), date: queueDate });

  const assignmentQuery = useMyDiagnosticAssignment();
  const isAssigned = isDiagnosticAssigned(assignmentQuery.data);

  /**
   * Contract chốt Item 171 QĐ1 trả danh sách điểm phục vụ. Mỗi điểm thành một option.
   * "Tất cả phòng của tôi" gộp hàng đợi mọi điểm; thao tác trên dòng dùng điểm CỦA DÒNG.
   */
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

  // Chỉ khôi phục lựa chọn đã nhớ khi điểm đó còn trong danh sách phân công; nếu không -> ALL.
  const rememberedPointStillAssigned =
    selectedPointId !== MY_ROOM_QUEUE_ALL_POINTS &&
    assignedPoints.some((point) => point.id === selectedPointId);
  const effectivePointId = rememberedPointStillAssigned
    ? selectedPointId
    : MY_ROOM_QUEUE_ALL_POINTS;

  const boardScope = useMemo(
    () => ({
      servicePointId: effectivePointId,
      tab: activeTab,
      date: queueDate,
      page,
      pageSize,
    }),
    [effectivePointId, activeTab, queueDate, page, pageSize],
  );
  const currentBoardQueryKey = useMemo(() => myRoomQueueBoardQueryKey(boardScope), [boardScope]);

  const boardQuery = useMyRoomQueueBoard({ ...boardScope, enabled: isAssigned });

  // Tab Đang phục vụ tải song song CALLED + IN_PROGRESS từ cùng scope (ngày/điểm).
  // Luôn bật kể cả khi đang là tab active: gộp 2 key trong cùng query cache không hại,
  // và cần dữ liệu này để biết có lượt đang phục vụ hay không trước khi tự chuyển tab.
  const servingBoardQuery = useMyRoomQueueBoard({
    servicePointId: effectivePointId,
    tab: 'serving',
    date: queueDate,
    page: 1,
    pageSize,
    enabled: isAssigned,
  });
  const servingTabEntries = useMemo(
    () => servingBoardQuery.data?.entries ?? servingBoardQuery.data?.items ?? [],
    [servingBoardQuery.data?.entries, servingBoardQuery.data?.items],
  );
  const hasServingEntries = servingTabEntries.length > 0;

  // Tự chọn tab Đang phục vụ khi có lượt CALLED/IN_PROGRESS/COMPLETED-chờ-KQ trong phạm
  // vi điểm: lượt không bao giờ "biến mất" khỏi tầm nhìn KTV sau khi gọi/bắt đầu hoặc
  // realtime refetch. Nudge chỉ chạy cho trạng thái mặc định ban đầu của phiên — ngay khi
  // KTV tự bấm một tab (`manualTabChosen`), trang tôn trọng lựa chọn đó, kể cả khi đổi
  // điểm phục vụ (KTV thường so sánh cùng nhóm trạng thái giữa các điểm). Lượt đang phục
  // vụ vẫn luôn hiện ở thẻ "Đang phục vụ" phía trên nên không thể bị mất dấu.
  // Điều chỉnh state trong render theo pattern derive-state của React: set không điều
  // kiện ở đây là an toàn vì sau khi chuyển `activeTab === 'serving'` nhánh không chạy lại.
  const [manualTabChosen, setManualTabChosen] = useState(false);
  if (
    hasServingEntries &&
    activeTab !== 'serving' &&
    !manualTabChosen &&
    !boardQuery.isPending &&
    !boardQuery.isError &&
    !servingBoardQuery.isPending
  ) {
    setActiveTabState('serving');
  }
  const setActiveTab = (tab: MyRoomQueueTab) => {
    setManualTabChosen(true);
    setActiveTabState(tab);
    setPageState({ page: 1, date: queueDate });
  };

  const markReadyMutation = useMarkDiagnosticQueueReady({ invalidateRelatedQueries: false });
  const callEntryMutation = useCallDiagnosticQueueEntry({ invalidateRelatedQueries: false });
  const startExecutionMutation = useStartDiagnosticQueueExecution({
    invalidateRelatedQueries: false,
  });
  const completeExecutionMutation = useCompleteDiagnosticQueueExecution({
    invalidateRelatedQueries: false,
  });
  const missedTurnMutation = useMarkDiagnosticQueueMissedTurn({
    invalidateRelatedQueries: false,
  });

  const isMutating =
    markReadyMutation.isPending ||
    callEntryMutation.isPending ||
    startExecutionMutation.isPending ||
    completeExecutionMutation.isPending ||
    missedTurnMutation.isPending;

  const servicePointBuckets = useMemo(
    () => boardQuery.data?.servicePoints ?? [],
    [boardQuery.data?.servicePoints],
  );
  const rawEntries = useMemo(
    () => boardQuery.data?.entries ?? boardQuery.data?.items ?? [],
    [boardQuery.data?.entries, boardQuery.data?.items],
  );
  const entries = useMemo(() => {
    const needle = keyword.trim().toLowerCase();
    if (!needle) return rawEntries;
    return rawEntries.filter((entry) =>
      [
        entry.formattedQueueEntryId,
        entry.ticketNo ?? '',
        entry.orderCode ?? '',
        entry.visitCode ?? '',
        entry.patientCode ?? '',
        entry.patientName ?? '',
      ]
        .join(' ')
        .toLowerCase()
        .includes(needle),
    );
  }, [rawEntries, keyword]);
  const totalEntries = keyword.trim() ? entries.length : (boardQuery.data?.total ?? entries.length);
  const activePageSize = boardQuery.data?.pageSize ?? pageSize;

  /**
   * "Tất cả phòng của tôi" gộp nhiều điểm: lấy entries của từng bucket để có cả lượt
   * đang phục vụ / đang chiếm điểm nằm ngoài trang hiện tại. Luôn gộp thêm entries của
   * tab Đang phục vụ (dedupe theo lượt) — lượt CALLED/IN_PROGRESS phải luôn nhìn thấy
   * được cho nghiệp vụ khóa điểm bận và giữ selection sau khi Gọi/Bắt đầu.
   */
  const allBoardEntries = useMemo(() => {
    const bucketed = servicePointBuckets.flatMap((bucket) => bucket.entries ?? []);
    const base = bucketed.length > 0 ? bucketed : entries;
    if (servingTabEntries.length === 0) return base;
    const seen = new Set(base.map((entry) => entry.formattedQueueEntryId));
    const extra = servingTabEntries.filter((entry) => !seen.has(entry.formattedQueueEntryId));
    return extra.length > 0 ? [...base, ...extra] : base;
  }, [servicePointBuckets, entries, servingTabEntries]);

  // Ưu tiên dòng thuộc tab/trang đang hiển thị (entries) trước bucket đầy đủ, vì bucket
  // có thể chứa bản ghi cũ của cùng lượt ở điểm khác.
  const selectedEntry = useMemo(
    () =>
      entries.find((entry) => entry.formattedQueueEntryId === drawerEntryKey) ??
      allBoardEntries.find((entry) => entry.formattedQueueEntryId === drawerEntryKey) ??
      null,
    [entries, allBoardEntries, drawerEntryKey],
  );

  /**
   * Điểm chỉ phục vụ một lượt tại một thời điểm. Lượt CALLED/IN_PROGRESS đang chiếm điểm
   * của chính dòng phải khoá Gọi/Bắt đầu cho các lượt khác cùng điểm.
   */
  const busyEntryFor = (entry: DiagnosticQueueEntryItemDto): DiagnosticQueueEntryItemDto | null => {
    const entryPointId = resolveQueueEntryServicePointId(entry);
    if (!entryPointId) return null;
    return (
      allBoardEntries.find(
        (other) =>
          other.formattedQueueEntryId !== entry.formattedQueueEntryId &&
          resolveQueueEntryServicePointId(other) === entryPointId &&
          (other.status === 'CALLED' || other.status === 'IN_PROGRESS'),
      ) ?? null
    );
  };

  const servingEntry = useMemo(
    () =>
      allBoardEntries.find((entry) => entry.status === 'IN_PROGRESS') ??
      allBoardEntries.find((entry) => entry.status === 'CALLED') ??
      null,
    [allBoardEntries],
  );
  const inProgressCount =
    servicePointBuckets.reduce((sum, bucket) => sum + bucket.inProgressCount, 0) ||
    (servingEntry ? 1 : 0);

  const nextEntry = useMemo(() => {
    const called = allBoardEntries.find((entry) => entry.status === 'CALLED');
    if (called) return called;
    return (
      allBoardEntries.find(
        (entry) => entry.isEligible && (entry.status === 'READY' || entry.status === 'WAITING'),
      ) ??
      entries.find((entry) => entry.isEligible) ??
      entries.find((entry) => entry.status === 'CALLED') ??
      null
    );
  }, [allBoardEntries, entries]);

  const tabCounts: Record<MyRoomQueueTab, number> =
    servicePointBuckets.length > 0
      ? servicePointBuckets.reduce(
          (counts, bucket) => ({
            serving: counts.serving + bucket.calledCount + bucket.inProgressCount,
            ready: counts.ready + bucket.readyCount,
            waiting: counts.waiting + bucket.waitingCount,
            history: counts.history + bucket.completedCount,
          }),
          { serving: 0, ready: 0, waiting: 0, history: 0 },
        )
      : {
          serving: allBoardEntries.filter((entry) => isMyRoomQueueServingEntry(entry)).length,
          ready: entries.filter((entry) => entry.status === 'READY').length,
          waiting: entries.filter(
            (entry) => entry.status === 'WAITING' || entry.status === 'RESERVED',
          ).length,
          history: entries.filter((entry) => entry.status === 'COMPLETED').length,
        };

  const tabCountForBucket = (bucket: DiagnosticServicePointQueueBucketDto): number => {
    if (activeTab === 'serving') return bucket.calledCount + bucket.inProgressCount;
    if (activeTab === 'ready') return bucket.readyCount;
    if (activeTab === 'waiting') return bucket.waitingCount;
    return bucket.completedCount;
  };
  const allPointsTabCount = servicePointBuckets.reduce(
    (sum, bucket) => sum + tabCountForBucket(bucket),
    0,
  );

  // Thao tác luôn dùng servicePointId của chính dòng, kể cả khi header đang "Tất cả".
  const servingActions = servingEntry
    ? buildMyRoomQueueActions(
        servingEntry,
        resolveQueueEntryServicePointId(servingEntry),
        busyEntryFor(servingEntry),
      )
    : [];
  const servingPrimary = servingEntry
    ? pickPrimaryMyRoomQueueAction(servingEntry, servingActions)
    : null;

  const nextActions = nextEntry
    ? buildMyRoomQueueActions(
        nextEntry,
        resolveQueueEntryServicePointId(nextEntry),
        busyEntryFor(nextEntry),
      )
    : [];
  const nextPrimary = nextEntry ? pickPrimaryMyRoomQueueAction(nextEntry, nextActions) : null;

  const drawerActions = selectedEntry
    ? buildMyRoomQueueActions(
        selectedEntry,
        resolveQueueEntryServicePointId(selectedEntry),
        busyEntryFor(selectedEntry),
      )
    : [];

  const staffDisplayName =
    user?.fullName?.trim() ||
    boardQuery.data?.staffProfile?.fullName?.trim() ||
    'Nhân viên cận lâm sàng';
  const departmentName =
    boardQuery.data?.departmentName ||
    boardQuery.data?.staffProfile?.departmentName ||
    'Khoa Cận lâm sàng';
  const facilityName =
    boardQuery.data?.facilityName ||
    boardQuery.data?.hospitalName ||
    boardQuery.data?.staffProfile?.hospitalName ||
    '';

  const applyActionToCurrentBoard = (result: ManageDiagnosticQueueActionResponseDto) => {
    const belongsInTab =
      activeTab === 'serving'
        ? isMyRoomQueueServingEntry(result.entry)
        : MY_ROOM_QUEUE_TAB_QUERY[activeTab].queueStatuses.includes(result.entry.status);
    queryClient.setQueryData<DiagnosticQueueBoardResponseDto>(currentBoardQueryKey, (previous) => {
      if (!previous) return previous;

      const entryKey = result.entry.formattedQueueEntryId;
      const previousEntries = previous.entries ?? previous.items ?? [];
      const belongsToTab = belongsInTab;
      const wasOnPage = previousEntries.some((entry) => entry.formattedQueueEntryId === entryKey);
      const previousTotal = previous.total ?? previousEntries.length;
      const nextTotal =
        belongsToTab && !wasOnPage
          ? previousTotal + 1
          : !belongsToTab && wasOnPage
            ? Math.max(0, previousTotal - 1)
            : previousTotal;
      const nextEntries = belongsToTab
        ? previousEntries.some((entry) => entry.formattedQueueEntryId === entryKey)
          ? previousEntries.map((entry) =>
              entry.formattedQueueEntryId === entryKey ? result.entry : entry,
            )
          : [result.entry, ...previousEntries]
        : previousEntries.filter((entry) => entry.formattedQueueEntryId !== entryKey);

      const nextServicePoints = previous.servicePoints.map((bucket) => {
        if (
          result.servicePointBucket &&
          bucket.servicePointId === result.servicePointBucket.servicePointId
        ) {
          return result.servicePointBucket;
        }
        if (bucket.servicePointId !== result.entry.servicePointId) return bucket;

        const entryIsServing =
          result.entry.status === 'CALLED' || result.entry.status === 'IN_PROGRESS';
        return {
          ...bucket,
          currentServingEntry: entryIsServing
            ? result.entry
            : bucket.currentServingEntry?.formattedQueueEntryId === entryKey
              ? null
              : bucket.currentServingEntry,
          nextWaitingEntry: result.entry.isEligible
            ? result.entry
            : bucket.nextWaitingEntry?.formattedQueueEntryId === entryKey
              ? null
              : bucket.nextWaitingEntry,
        };
      });

      return {
        ...previous,
        entries: nextEntries,
        items: nextEntries,
        servicePoints: nextServicePoints,
        total: nextTotal,
      };
    });

    // Refetch đúng tab đang mở + tab Đang phục vụ (lượt vừa chuyển CALLED/IN_PROGRESS/
    // COMPLETED đều chảy vào đó); cache các tab/điểm khác giữ nguyên.
    void queryClient.invalidateQueries({ queryKey: currentBoardQueryKey, exact: true });
    if (activeTab !== 'serving') {
      void queryClient.invalidateQueries({
        queryKey: myRoomQueueBoardQueryKey({ ...boardScope, tab: 'serving', page: 1 }),
        exact: true,
      });
    }
  };

  const runAction = async (entry: DiagnosticQueueEntryItemDto, actionId: MyRoomQueueActionId) => {
    // Điểm phục vụ của chính dòng, không phải điểm đang chọn ở header.
    const entryPointId = resolveQueueEntryServicePointId(entry);
    if (!entryPointId) {
      setActionError(POINT_REQUIRED_REASON);
      return;
    }

    setActionError(null);
    setActionNotice(null);

    const payload: DiagnosticQueueTurnActionRequest = {
      servicePointId: entryPointId,
      presenceStatus: 'PRESENT',
      expectedStateVersion: entry.stateVersion,
    };

    try {
      const result =
        actionId === 'ready'
          ? await markReadyMutation.mutateAsync({
              idOrCode: entry.formattedQueueEntryId,
              payload,
            })
          : actionId === 'call'
            ? await callEntryMutation.mutateAsync({
                idOrCode: entry.formattedQueueEntryId,
                payload,
              })
            : actionId === 'start'
              ? await startExecutionMutation.mutateAsync({
                  idOrCode: entry.formattedQueueEntryId,
                  payload,
                })
              : actionId === 'complete'
                ? await completeExecutionMutation.mutateAsync({
                    idOrCode: entry.formattedQueueEntryId,
                    payload,
                  })
                : await missedTurnMutation.mutateAsync({
                    idOrCode: entry.formattedQueueEntryId,
                    payload: {
                      servicePointId: entryPointId,
                      presenceStatus: 'LEFT',
                      reason: MISSED_TURN_REASON,
                      blockedReason: MISSED_TURN_REASON,
                      expectedStateVersion: entry.stateVersion,
                    },
                  });

      applyActionToCurrentBoard(result);
      setActionNotice(MY_ROOM_QUEUE_ACTION_SUCCESS[actionId]);

      // Sau Gọi/Bắt đầu/Hoàn tất: giữ lượt đang chọn + đưa KTV tới tab Đang phục vụ —
      // lượt CALLED/IN_PROGRESS/COMPLETED-chờ-KQ luôn ở đó nên không bao giờ biến mất,
      // KTV đi tiếp các bước Bắt đầu → Hoàn tất → Nhập KQ + PDF trên cùng màn hình.
      if (actionId === 'call' || actionId === 'start' || actionId === 'complete') {
        setDrawerEntryKey(result.entry.formattedQueueEntryId);
        if (activeTab !== 'serving') {
          setActiveTabState('serving');
          setPageState({ page: 1, date: queueDate });
        }
      }
    } catch (error) {
      if (error instanceof AxiosError && error.response?.status === 409) {
        setActionError(
          `Điểm phục vụ vừa chuyển sang trạng thái bận: ${getErrorMessage(
            error,
            'không thể thực hiện thao tác lúc này.',
          )}`,
        );
        void boardQuery.refetch();
      } else {
        setActionError(
          getErrorMessage(error, 'Không thể thực hiện thao tác điều phối hàng đợi cận lâm sàng.'),
        );
      }
    }
  };

  const openDrawerByKey = (entryKey: string) => {
    setDrawerEntryKey(entryKey);
    setActionError(null);
  };

  const openDrawer = (entry: DiagnosticQueueEntryItemDto) => {
    openDrawerByKey(entry.formattedQueueEntryId);
  };

  const renderPrimaryAction = (
    entry: DiagnosticQueueEntryItemDto,
    action: MyRoomQueueActionView | null,
    testId: string,
  ) => {
    if (!action) return null;
    return (
      <div className="space-y-1.5">
        <Button
          type="button"
          size="sm"
          variant={action.id === 'ready' ? 'secondary' : 'primary'}
          disabled={isMutating || !action.enabled}
          onClick={() => void runAction(entry, action.id)}
          title={!action.enabled ? (action.reason ?? undefined) : undefined}
          aria-describedby={!action.enabled ? `${testId}-reason` : undefined}
          data-testid={testId}
        >
          {action.id === 'ready' && <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />}
          {action.id === 'call' && <Megaphone className="h-3.5 w-3.5" aria-hidden="true" />}
          {action.id === 'start' && <Play className="h-3.5 w-3.5" aria-hidden="true" />}
          {action.id === 'complete' && <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />}
          <span>{isMutating ? 'Đang xử lý...' : action.label}</span>
        </Button>
        {!action.enabled && (
          <div className="space-y-0.5">
            <p
              id={`${testId}-reason`}
              data-testid={`${testId}-reason`}
              className="text-[11px] text-rose-700"
            >
              {action.reason}
            </p>
            {action.blockingEntryKey && (
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  openDrawerByKey(action.blockingEntryKey!);
                }}
                data-testid={`${testId}-blocking-link`}
                className="text-left text-[11px] font-semibold text-primary underline underline-offset-2 hover:text-primary-dark"
              >
                Mở lượt đang chiếm điểm
                {action.blockingEntryLabel ? ` (${action.blockingEntryLabel})` : ''}
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex min-h-screen bg-canvas font-sans text-ink antialiased">
      <DiagnosticSidebar staffName={staffDisplayName} departmentName={departmentName} />

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex min-h-16 flex-wrap items-center justify-between gap-3 border-b border-border bg-white px-6 py-2">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => navigate('/diagnostic')}
              aria-label="Quay lại tổng quan cận lâm sàng"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-white text-navy transition-colors hover:bg-canvas"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            </button>
            <div className="min-w-0">
              <h1 className="truncate text-sm font-bold text-navy">Hàng đợi phòng tôi</h1>
              <div className="truncate text-[11px] text-sub">
                {[facilityName, departmentName].filter(Boolean).join(' • ')}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="my-room-point-select" className="text-[11px] font-semibold text-sub">
              Phòng / điểm phục vụ
            </label>
            <select
              id="my-room-point-select"
              aria-label="Chọn phòng hoặc điểm phục vụ"
              value={effectivePointId}
              onChange={(event) => {
                const nextPointId = event.target.value;
                setSelectedPointId(nextPointId);
                writeMyRoomQueuePointPreference(nextPointId);
                setPage(1);
                setDrawerEntryKey(null);
                setActionError(null);
                setActionNotice(null);
              }}
              className="h-8 max-w-64 rounded-lg border border-border bg-canvas px-2 text-xs font-semibold text-navy focus:border-primary focus:bg-white focus:outline-none"
            >
              <option value={MY_ROOM_QUEUE_ALL_POINTS}>
                Tất cả phòng của tôi • {allPointsTabCount} chờ
              </option>
              {assignedPoints.map((point) => {
                const bucket = servicePointBuckets.find(
                  (item) => item.servicePointId != null && String(item.servicePointId) === point.id,
                );
                return (
                  <option key={point.id} value={point.id}>
                    {point.label}
                    {bucket ? ` • ${tabCountForBucket(bucket)} chờ` : ''}
                  </option>
                );
              })}
            </select>

            <button
              type="button"
              onClick={() => void boardQuery.refetch()}
              disabled={!isAssigned || boardQuery.isFetching}
              aria-label="Làm mới hàng đợi phòng tôi"
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-white px-2.5 py-1.5 text-xs font-semibold text-navy transition-colors hover:bg-canvas disabled:opacity-60"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${boardQuery.isFetching ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span className="hidden sm:inline">Làm mới</span>
            </button>
          </div>
        </header>

        <main className="flex-1 space-y-5 overflow-y-auto p-6">
          {assignmentQuery.isPending && (
            <div
              role="status"
              className="rounded-xl border border-border bg-white px-4 py-3 text-xs text-sub"
            >
              Đang tải phòng cận lâm sàng đang phụ trách...
            </div>
          )}

          {assignmentQuery.isError && (
            <Alert tone="error">
              <div
                className="flex flex-wrap items-center justify-between gap-3"
                data-testid="my-room-assignment-error"
              >
                <span>
                  {getErrorMessage(
                    assignmentQuery.error,
                    'Không tải được phạm vi phòng cận lâm sàng đang phụ trách.',
                  )}
                </span>
                <button
                  type="button"
                  onClick={() => void assignmentQuery.refetch()}
                  className="rounded-lg border border-rose-300 bg-white px-3 py-1 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-50"
                >
                  Thử lại
                </button>
              </div>
            </Alert>
          )}

          {!assignmentQuery.isPending && !assignmentQuery.isError && !isAssigned && (
            <Alert tone="warning">
              <div className="space-y-1" data-testid="my-room-unassigned-banner">
                <div className="text-sm font-bold">Chưa được phân công phòng CLS</div>
                <div>
                  Tài khoản của bạn chưa được gán điểm dịch vụ/phòng cận lâm sàng đang phụ trách.
                  Danh sách bên dưới để trống cho tới khi quản trị cơ sở phân công.
                </div>
              </div>
            </Alert>
          )}

          {actionError && (
            <Alert tone="error">
              <div
                className="flex flex-wrap items-center justify-between gap-3"
                data-testid="my-room-action-error"
              >
                <span>{actionError}</span>
                <button
                  type="button"
                  onClick={() => setActionError(null)}
                  className="rounded-lg border border-rose-300 bg-white px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                >
                  Đóng
                </button>
              </div>
            </Alert>
          )}

          {actionNotice && (
            <div role="status" aria-live="polite">
              <Alert tone="success">
                <div
                  className="flex flex-wrap items-center justify-between gap-3"
                  data-testid="my-room-action-success"
                >
                  <span>{actionNotice}</span>
                  <button
                    type="button"
                    onClick={() => setActionNotice(null)}
                    className="text-xs font-semibold text-emerald-800 underline"
                  >
                    Ẩn thông báo
                  </button>
                </div>
              </Alert>
            </div>
          )}

          {isAssigned && boardQuery.isError && (
            <Alert tone="error">
              <div
                className="flex flex-wrap items-center justify-between gap-3"
                data-testid="my-room-queue-error"
              >
                <span>
                  {getErrorMessage(
                    boardQuery.error,
                    'Không thể tải hàng đợi phòng cận lâm sàng. Vui lòng thử lại.',
                  )}
                </span>
                <button
                  type="button"
                  onClick={() => void boardQuery.refetch()}
                  className="rounded-lg border border-rose-300 bg-white px-3 py-1 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-50"
                  data-testid="my-room-queue-retry"
                >
                  Thử lại
                </button>
              </div>
            </Alert>
          )}

          {isAssigned && (
            <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
              <Card data-testid="my-room-serving-card">
                <CardHeader className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Stethoscope className="h-4 w-4 text-primary" aria-hidden="true" />
                    <div>
                      <div className="text-sm font-bold text-navy">Đang phục vụ</div>
                      <div className="text-[11px] text-sub">
                        Lượt đang thực hiện tại phòng/điểm đã chọn
                      </div>
                    </div>
                  </div>
                  {inProgressCount > 1 && <Badge tone="emerald">{inProgressCount} lượt</Badge>}
                </CardHeader>
                <CardContent>
                  {boardQuery.isPending ? (
                    <div role="status" className="py-6 text-center text-xs text-sub">
                      Đang đồng bộ lượt đang phục vụ...
                    </div>
                  ) : servingEntry ? (
                    <div className="space-y-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="inline-flex h-7 items-center rounded-lg bg-navy px-2.5 font-mono text-sm font-bold text-white">
                              {servingEntry.ticketNo}
                            </span>
                            <Badge tone={queueStatusTone(servingEntry.status)}>
                              {servingEntry.statusLabel || queueStatusLabel(servingEntry.status)}
                            </Badge>
                          </div>
                          <div className="mt-1.5 font-bold text-ink">
                            {servingEntry.patientName}
                          </div>
                          <div className="text-[11px] text-sub">
                            {servingEntry.serviceName} •{' '}
                            {servingEntry.roomName || servingEntry.servicePointName}
                          </div>
                          <div className="mt-0.5 flex items-center gap-1 text-[11px] text-sub">
                            <MapPin className="h-3 w-3" aria-hidden="true" />
                            {servingEntry.servicePointName}
                          </div>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={(event) => {
                            event.stopPropagation();
                            openDrawer(servingEntry);
                          }}
                          data-testid="my-room-serving-detail"
                        >
                          Xem chi tiết
                        </Button>
                      </div>
                      {renderPrimaryAction(
                        servingEntry,
                        servingPrimary,
                        'my-room-serving-primary-action',
                      )}
                    </div>
                  ) : (
                    <QueueEmptyState
                      testId="my-room-serving-empty"
                      title="Chưa có bệnh nhân đang phục vụ"
                      description="Khi bắt đầu một lượt tại phòng/điểm đã chọn, lượt đó sẽ hiển thị tại đây."
                    />
                  )}
                </CardContent>
              </Card>

              <Card data-testid="my-room-next-card">
                <CardHeader className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <ClipboardList className="h-4 w-4 text-primary" aria-hidden="true" />
                    <div>
                      <div className="text-sm font-bold text-navy">Tiếp theo đủ điều kiện</div>
                      <div className="text-[11px] text-sub">
                        Ưu tiên lượt đã gọi, sau đó tới lượt sẵn sàng
                      </div>
                    </div>
                  </div>
                </CardHeader>
                <CardContent>
                  {boardQuery.isPending ? (
                    <div role="status" className="py-6 text-center text-xs text-sub">
                      Đang tìm lượt tiếp theo...
                    </div>
                  ) : nextEntry ? (
                    <div className="space-y-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="inline-flex h-7 items-center rounded-lg bg-navy px-2.5 font-mono text-sm font-bold text-white">
                              {nextEntry.ticketNo}
                            </span>
                            <Badge tone={queueStatusTone(nextEntry.status)}>
                              {nextEntry.statusLabel || queueStatusLabel(nextEntry.status)}
                            </Badge>
                            {nextEntry.orderCode && (
                              <span className="font-mono text-[10px] font-semibold text-sub">
                                Mã phiếu: {nextEntry.orderCode}
                              </span>
                            )}
                          </div>
                          <div className="mt-1.5 font-bold text-ink">{nextEntry.patientName}</div>
                          <div className="text-[11px] text-sub">
                            {nextEntry.serviceName} •{' '}
                            {nextEntry.roomName || nextEntry.servicePointName}
                          </div>
                          <div className="mt-0.5 flex items-center gap-1 text-[11px] text-sub">
                            <MapPin className="h-3 w-3" aria-hidden="true" />
                            {nextEntry.servicePointName} •{' '}
                            {nextEntry.presenceStatusLabel || 'Chưa rõ hiện diện'}
                          </div>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={(event) => {
                            event.stopPropagation();
                            openDrawer(nextEntry);
                          }}
                          data-testid="my-room-next-detail"
                        >
                          Xem chi tiết
                        </Button>
                      </div>
                      {renderPrimaryAction(nextEntry, nextPrimary, 'my-room-next-primary-action')}
                    </div>
                  ) : (
                    <QueueEmptyState
                      testId="my-room-next-empty"
                      title="Không có bệnh nhân đủ điều kiện tiếp theo"
                      description="Tất cả lượt tại phòng/điểm đã chọn đã kết thúc hoặc chưa đủ điều kiện phục vụ."
                    />
                  )}
                </CardContent>
              </Card>
            </div>
          )}

          {isAssigned && (
            <Card>
              <CardHeader className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-bold text-navy">Danh sách hàng đợi</div>
                    <div className="text-[11px] text-sub">
                      Bấm vào một dòng để mở chi tiết và thao tác điều phối.
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-2 text-[11px] font-semibold text-sub">
                    {boardQuery.isFetching && (
                      <span
                        role="status"
                        data-testid="my-room-queue-fetching"
                        className="inline-flex items-center gap-1 text-primary"
                      >
                        <RefreshCw className="h-3 w-3 animate-spin" aria-hidden="true" />
                        Đang cập nhật
                      </span>
                    )}
                    {totalEntries} lượt
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div
                    role="tablist"
                    aria-label="Lọc hàng đợi theo nhóm trạng thái"
                    className="flex flex-wrap gap-1 border-b border-border pb-2"
                  >
                    {MY_ROOM_QUEUE_TAB_ORDER.map((tab) => (
                      <button
                        key={tab}
                        type="button"
                        role="tab"
                        aria-selected={activeTab === tab}
                        onClick={() => {
                          setActiveTab(tab);
                          setPage(1);
                        }}
                        data-testid={TAB_TEST_IDS[tab]}
                        className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                          activeTab === tab
                            ? 'bg-primary text-white'
                            : 'bg-white text-sub hover:text-navy'
                        }`}
                      >
                        {MY_ROOM_QUEUE_TAB_QUERY[tab].label} ({tabCounts[tab]})
                      </button>
                    ))}
                  </div>

                  <div className="relative ml-auto min-w-44 flex-1 sm:max-w-72">
                    <Search
                      className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-sub"
                      aria-hidden="true"
                    />
                    <input
                      type="search"
                      value={keyword}
                      onChange={(event) => {
                        setKeyword(event.target.value);
                        setPage(1);
                      }}
                      placeholder="Tìm mã phiếu / số TT / tên bệnh nhân"
                      aria-label="Tìm kiếm lượt hàng đợi theo mã phiếu, số thứ tự hoặc tên bệnh nhân"
                      data-testid="my-room-queue-search"
                      className="h-8 w-full rounded-lg border border-border bg-canvas pl-8 pr-2 text-xs font-semibold text-navy placeholder:font-normal placeholder:text-sub focus:border-primary focus:bg-white focus:outline-none"
                    />
                  </div>
                </div>
              </CardHeader>
              <CardContent className="p-0 px-5 pb-4 pt-2">
                {boardQuery.isPending ? (
                  <div role="status" className="py-10 text-center text-xs text-sub">
                    Đang đồng bộ hàng đợi phòng cận lâm sàng...
                  </div>
                ) : (
                  <>
                    <QueueTable
                      entries={entries}
                      testId={`my-room-table-${activeTab}`}
                      onSelectEntry={openDrawer}
                    />
                    <Pagination
                      totalItems={totalEntries}
                      currentPage={page}
                      pageSize={activePageSize}
                      onPageChange={setPage}
                      itemLabel="lượt"
                      className="mt-2 rounded-lg border border-border"
                    />
                  </>
                )}
              </CardContent>
            </Card>
          )}

          {!isAssigned && !assignmentQuery.isPending && !assignmentQuery.isError && (
            <Card>
              <CardContent>
                <QueueEmptyState
                  testId="my-room-unassigned-empty"
                  title="Chưa có phòng cận lâm sàng được phân công"
                  description="Bạn cần được quản trị cơ sở gán điểm dịch vụ/phòng CLS trước khi xem hàng đợi."
                />
              </CardContent>
            </Card>
          )}
        </main>
      </div>

      {selectedEntry && (
        <DiagnosticMyRoomQueueDrawer
          entry={selectedEntry}
          actions={drawerActions}
          isSubmitting={isMutating}
          actionError={actionError}
          onClose={() => setDrawerEntryKey(null)}
          onAction={(actionId) => void runAction(selectedEntry, actionId)}
          onOpenBlockingEntry={openDrawerByKey}
          onEnterResult={(target) => navigate(target)}
        />
      )}
    </div>
  );
}
