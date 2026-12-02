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
  Stethoscope,
  UserCheck,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { getErrorMessage } from '@/shared/lib/get-error-message';
import { queueStatusLabel } from '@/shared/lib/status-label';
import { Alert } from '@/shared/ui/alert';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Card, CardContent, CardHeader } from '@/shared/ui/card';

import { DiagnosticMyRoomQueueDrawer } from '../components/diagnostic-my-room-queue-drawer';
import { DiagnosticSidebar } from '../components/diagnostic-sidebar';
import {
  useCallDiagnosticQueueEntry,
  useCompleteDiagnosticQueueExecution,
  useDiagnosticQueueBoard,
  useMarkDiagnosticQueueMissedTurn,
  useMarkDiagnosticQueueReady,
  useStartDiagnosticQueueExecution,
} from '../hooks/use-diagnostic-queue';
import { useMyDiagnosticAssignment } from '../hooks/use-my-diagnostic-assignment';
import {
  MY_ROOM_QUEUE_ACTION_SUCCESS,
  POINT_REQUIRED_REASON,
  buildMyRoomQueueActions,
  formatQueueTime,
  pickPrimaryMyRoomQueueAction,
  queueStatusTone,
  type MyRoomQueueActionId,
  type MyRoomQueueActionView,
} from '../lib/diagnostic-my-room-queue';
import type {
  DiagnosticQueueEntryItemDto,
  DiagnosticQueueTurnActionRequest,
} from '../types/diagnostic.types';

type QueueTab = 'ready' | 'waiting' | 'history';

const MISSED_TURN_REASON = 'Bệnh nhân vắng mặt khi gọi tên 3 lần tại điểm phục vụ cận lâm sàng.';

const TERMINAL_STATUS: Record<string, true> = {
  COMPLETED: true,
  SKIPPED: true,
  CANCELLED: true,
};
const NEXT_QUEUE_STATUS: Record<string, true> = {
  CALLED: true,
  READY: true,
  WAITING: true,
  RESERVED: true,
};

const TAB_TEST_IDS: Record<QueueTab, string> = {
  ready: 'my-room-tab-ready',
  waiting: 'my-room-tab-waiting',
  history: 'my-room-tab-history',
};

function nextCandidateScore(entry: DiagnosticQueueEntryItemDto): number {
  if (entry.status === 'CALLED') return 0;
  if (entry.status === 'READY') return 1;
  if (entry.status === 'WAITING' || entry.status === 'RESERVED') return 2;
  return 3;
}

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

  const [selectedPointId, setSelectedPointId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<QueueTab>('ready');
  const [drawerEntryKey, setDrawerEntryKey] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const assignmentQuery = useMyDiagnosticAssignment();
  const isAssigned = assignmentQuery.data?.isAssigned === true;

  const boardQuery = useDiagnosticQueueBoard(
    { ...(selectedPointId ? { servicePointId: selectedPointId } : {}), limit: 100 },
    isAssigned,
  );

  const markReadyMutation = useMarkDiagnosticQueueReady();
  const callEntryMutation = useCallDiagnosticQueueEntry();
  const startExecutionMutation = useStartDiagnosticQueueExecution();
  const completeExecutionMutation = useCompleteDiagnosticQueueExecution();
  const missedTurnMutation = useMarkDiagnosticQueueMissedTurn();

  const isMutating =
    markReadyMutation.isPending ||
    callEntryMutation.isPending ||
    startExecutionMutation.isPending ||
    completeExecutionMutation.isPending ||
    missedTurnMutation.isPending;

  /**
   * Contract `GET /diagnostic/me/assignment` hiện trả một điểm phục vụ.
   * Khi backend trả danh sách điểm, thay block này bằng map toàn bộ list và giữ nguyên
   * option "Tất cả phòng của tôi" ở đầu.
   */
  const assignedPoints = useMemo(() => {
    const assignment = assignmentQuery.data;
    if (!assignment?.isAssigned || assignment.servicePointId == null) return [];
    return [
      {
        id: String(assignment.servicePointId),
        label:
          assignment.servicePointName ||
          assignment.roomName ||
          'Điểm phục vụ cận lâm sàng đã phân công',
      },
    ];
  }, [assignmentQuery.data]);

  const entries = useMemo(
    () => boardQuery.data?.entries ?? boardQuery.data?.items ?? [],
    [boardQuery.data?.entries, boardQuery.data?.items],
  );

  const inProgressEntries = useMemo(
    () => entries.filter((entry) => entry.status === 'IN_PROGRESS'),
    [entries],
  );
  const servingEntry = inProgressEntries[0] ?? null;

  const nextEntry = useMemo(() => {
    const candidates = entries.filter((entry) => NEXT_QUEUE_STATUS[entry.status]);
    return (
      [...candidates].sort(
        (left, right) =>
          nextCandidateScore(left) - nextCandidateScore(right) ||
          left.servingOrder - right.servingOrder,
      )[0] ?? null
    );
  }, [entries]);

  const readyEntries = useMemo(
    () => entries.filter((entry) => entry.status === 'READY' || entry.status === 'CALLED'),
    [entries],
  );
  const waitingEntries = useMemo(
    () => entries.filter((entry) => entry.status === 'WAITING' || entry.status === 'RESERVED'),
    [entries],
  );
  const historyEntries = useMemo(
    () => entries.filter((entry) => TERMINAL_STATUS[entry.status]),
    [entries],
  );

  const selectedEntry = useMemo(
    () => entries.find((entry) => entry.formattedQueueEntryId === drawerEntryKey) ?? null,
    [entries, drawerEntryKey],
  );

  /**
   * Điểm chỉ phục vụ một lượt tại một thời điểm. Lượt CALLED/IN_PROGRESS đang chiếm điểm
   * phải khoá Gọi/Bắt đầu cho các lượt khác trước khi bấm, thay vì chờ backend trả 409.
   */
  const pointBusyEntry = useMemo(() => {
    if (!selectedPointId) return null;
    const pointEntries = entries.filter(
      (entry) => entry.servicePointId != null && String(entry.servicePointId) === selectedPointId,
    );
    return (
      pointEntries.find((entry) => entry.status === 'CALLED') ??
      pointEntries.find((entry) => entry.status === 'IN_PROGRESS') ??
      null
    );
  }, [entries, selectedPointId]);

  const servingActions = useMemo(
    () =>
      servingEntry ? buildMyRoomQueueActions(servingEntry, selectedPointId, pointBusyEntry) : [],
    [servingEntry, selectedPointId, pointBusyEntry],
  );
  const servingPrimary = servingEntry
    ? pickPrimaryMyRoomQueueAction(servingEntry, servingActions)
    : null;

  const nextActions = useMemo(
    () => (nextEntry ? buildMyRoomQueueActions(nextEntry, selectedPointId, pointBusyEntry) : []),
    [nextEntry, selectedPointId, pointBusyEntry],
  );
  const nextPrimary = nextEntry ? pickPrimaryMyRoomQueueAction(nextEntry, nextActions) : null;

  const drawerActions = useMemo(
    () =>
      selectedEntry ? buildMyRoomQueueActions(selectedEntry, selectedPointId, pointBusyEntry) : [],
    [selectedEntry, selectedPointId, pointBusyEntry],
  );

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

  const runAction = async (entry: DiagnosticQueueEntryItemDto, actionId: MyRoomQueueActionId) => {
    if (!selectedPointId) {
      setActionError(POINT_REQUIRED_REASON);
      return;
    }

    setActionError(null);
    setActionNotice(null);

    const payload: DiagnosticQueueTurnActionRequest = {
      servicePointId: selectedPointId,
      presenceStatus: 'PRESENT',
      expectedStateVersion: entry.stateVersion,
    };

    try {
      if (actionId === 'ready') {
        await markReadyMutation.mutateAsync({
          idOrCode: entry.formattedQueueEntryId,
          payload,
        });
      } else if (actionId === 'call') {
        await callEntryMutation.mutateAsync({
          idOrCode: entry.formattedQueueEntryId,
          payload,
        });
      } else if (actionId === 'start') {
        await startExecutionMutation.mutateAsync({
          idOrCode: entry.formattedQueueEntryId,
          payload,
        });
      } else if (actionId === 'complete') {
        await completeExecutionMutation.mutateAsync({
          idOrCode: entry.formattedQueueEntryId,
          payload,
        });
      } else {
        await missedTurnMutation.mutateAsync({
          idOrCode: entry.formattedQueueEntryId,
          payload: {
            servicePointId: selectedPointId,
            presenceStatus: 'LEFT',
            reason: MISSED_TURN_REASON,
            blockedReason: MISSED_TURN_REASON,
            expectedStateVersion: entry.stateVersion,
          },
        });
      }
      setActionNotice(MY_ROOM_QUEUE_ACTION_SUCCESS[actionId]);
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

  const tabEntries: Record<QueueTab, DiagnosticQueueEntryItemDto[]> = {
    ready: readyEntries,
    waiting: waitingEntries,
    history: historyEntries,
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
              value={selectedPointId ?? 'ALL'}
              onChange={(event) => {
                setSelectedPointId(event.target.value === 'ALL' ? null : event.target.value);
                setDrawerEntryKey(null);
                setActionError(null);
                setActionNotice(null);
              }}
              className="h-8 max-w-64 rounded-lg border border-border bg-canvas px-2 text-xs font-semibold text-navy focus:border-primary focus:bg-white focus:outline-none"
            >
              <option value="ALL">Tất cả phòng của tôi</option>
              {assignedPoints.map((point) => (
                <option key={point.id} value={point.id}>
                  {point.label}
                </option>
              ))}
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
                  {inProgressEntries.length > 1 && (
                    <Badge tone="emerald">{inProgressEntries.length} lượt</Badge>
                  )}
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
                  <span className="text-[11px] font-semibold text-sub">{entries.length} lượt</span>
                </div>

                <div
                  role="tablist"
                  aria-label="Lọc hàng đợi theo nhóm trạng thái"
                  className="flex flex-wrap gap-1 border-b border-border pb-2"
                >
                  {(
                    [
                      ['ready', 'Sẵn sàng', readyEntries.length],
                      ['waiting', 'Chờ tiếp nhận', waitingEntries.length],
                      ['history', 'Lịch sử', historyEntries.length],
                    ] as const
                  ).map(([tab, label, count]) => (
                    <button
                      key={tab}
                      type="button"
                      role="tab"
                      aria-selected={activeTab === tab}
                      onClick={() => setActiveTab(tab)}
                      data-testid={TAB_TEST_IDS[tab]}
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                        activeTab === tab
                          ? 'bg-primary text-white'
                          : 'bg-white text-sub hover:text-navy'
                      }`}
                    >
                      {label} ({count})
                    </button>
                  ))}
                </div>
              </CardHeader>
              <CardContent className="p-0 px-5 pb-4 pt-2">
                {boardQuery.isPending ? (
                  <div role="status" className="py-10 text-center text-xs text-sub">
                    Đang đồng bộ hàng đợi phòng cận lâm sàng...
                  </div>
                ) : (
                  <QueueTable
                    entries={tabEntries[activeTab]}
                    testId={`my-room-table-${activeTab}`}
                    onSelectEntry={openDrawer}
                  />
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
          onClose={() => setDrawerEntryKey(null)}
          onAction={(actionId) => void runAction(selectedEntry, actionId)}
          onOpenBlockingEntry={openDrawerByKey}
        />
      )}
    </div>
  );
}
