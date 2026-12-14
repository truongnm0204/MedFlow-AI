import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Building2,
  CalendarClock,
  ListOrdered,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  QrCode,
  Stethoscope,
} from 'lucide-react';

import { useLogout } from '@/features/auth/hooks/use-auth';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { hasPermission } from '@/features/auth/utils/rbac';
import { useServerToday } from '@/shared/hooks/use-server-today';
import { getErrorMessage } from '@/shared/lib/get-error-message';
import { getHospitalTodayIso } from '@/shared/lib/hospital-date';
import { getNow } from '@/shared/lib/server-clock';
import { Alert } from '@/shared/ui/alert';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Card, CardContent, CardHeader } from '@/shared/ui/card';
import { Spinner } from '@/shared/ui/spinner';
import { Modal } from '@/shared/ui/modal';
import { Pagination } from '@/shared/ui/pagination';
import { ClinicalRecoveryModal } from '@/features/clinical-recovery/components/clinical-recovery-modal';
import { JourneySlipViewer } from '@/features/patient/components/journey-slip';
import { ScanPanel } from '@/features/scan/components/scan-panel';

import { ApplyClinicalPriorityModal } from '../components/apply-clinical-priority-modal';
import { AdministrativeCheckoutModal } from '../components/administrative-checkout-modal';
import { AssignExaminationRoomModal } from '../components/assign-examination-room-modal';
import { CallNextResultBanner } from '../components/call-next-result-banner';
import { CancelQueueEntryModal } from '../components/cancel-queue-entry-modal';
import {
  ConfirmVisitPresenceModal,
  type ConfirmVisitPresenceTarget,
} from '../components/confirm-visit-presence-modal';
import { EarlyArrivalBackfillModal } from '../components/early-arrival-backfill-modal';
import { ExaminationQueueEmptyState } from '../components/examination-queue-empty-state';
import { ExaminationQueueFilterBar } from '../components/examination-queue-filter-bar';
import { ExaminationQueueRoomGrid } from '../components/examination-queue-room-grid';
import {
  ARRIVAL_CLASS_META,
  EXAMINATION_QUEUE_PRIORITY_META,
  ExaminationQueueServicePointCard,
} from '../components/examination-queue-service-point-card';
import { LateArrivalMissedTurnModal } from '../components/late-arrival-missed-turn-modal';
import { ExaminationQueueStatCards } from '../components/examination-queue-stat-cards';
import { PatientDetailModal } from '../components/patient-detail-modal';
import { PrintExaminationTicketModal } from '../components/print-examination-ticket-modal';
import { ReceptionSidebar } from '../components/reception-sidebar';
import {
  ReceptionCashCollectionModal,
  type ReceptionCashCollectionTarget,
} from '../components/reception-cash-collection-modal';
import { ReceptionVisitResumeModal } from '../components/reception-visit-resume-modal';
import { ReturnCoordinationModal } from '../components/return-coordination-modal';
import { TransferVisitRoomModal } from '../components/transfer-visit-room-modal';
import { UpdateQueueStatusModal } from '../components/update-queue-status-modal';
import { ReturnToDoctorQueueModal } from '../components/return-to-doctor-queue-modal';
import { usePatientDetail, useWalkInCatalog } from '../hooks/use-reception-api';
import {
  useCallNextEligiblePatient,
  useExaminationQueue,
  useReceptionRoomSummary,
} from '../hooks/use-examination-queue';
import {
  examinationQueueFilterSchema,
  type ExaminationQueueFilterFormValues,
} from '../schemas/examination-queue-filter.schema';
import type { AssignRoomVisitTarget } from '../types/assign-examination-room.types';
import type { TransferVisitRoomTarget } from '../types/visit-room-transfer.types';
import type {
  CallNextPatientResponseDto,
  CreateReturnToDoctorQueueEntryResponseDto,
  EarlyArrivalBackfillResponseDto,
  EarlyArrivalBackfillTarget,
  ExaminationQueueEntryDto,
  ExaminationQueueQueryParams,
  ExaminationQueueStatus,
  ExaminationQueueStatusFilter,
  LateArrivalMissedTurnTarget,
  QueueTurnActionResponseDto,
  ReturnToDoctorQueueTarget,
  ServicePointQueueDto,
} from '../types/examination-queue.types';
import type {
  CancelQueueEntryResponseDto,
  CancelQueueEntryTarget,
  UpdateQueuePriorityResponseDto,
  UpdateQueueStatusTarget,
} from '../types/queue-status-update.types';
import { recalculateServicePointServingOrder } from '../utils/early-arrival-backfill.utils';
import { resolveQueuePresenceErrorMessage } from '../utils/queue-presence-error';

const DEFAULT_QUEUE_PAGE_SIZE = 20;

/** Khoa mặc định khi chưa có lựa chọn. */
const ALL_DEPARTMENTS = 'ALL';
const DEPARTMENT_STORAGE_KEY = 'medflow.reception.examination-queue.department';

function readStoredDepartment(): string {
  try {
    const stored = localStorage.getItem(DEPARTMENT_STORAGE_KEY);
    return stored && stored.trim() ? stored : ALL_DEPARTMENTS;
  } catch {
    // Storage bị chặn/đầy: mặc định Tất cả khoa, không làm hỏng màn hình.
    return ALL_DEPARTMENTS;
  }
}

function persistDepartment(department: string): void {
  try {
    localStorage.setItem(DEPARTMENT_STORAGE_KEY, department);
  } catch {
    // Storage bị chặn/đầy: bỏ qua, lựa chọn vẫn có hiệu lực trong phiên hiện tại.
  }
}

const STATUS_LABEL: Record<ExaminationQueueStatus, string> = {
  WAITING: 'Đang chờ',
  READY: 'Sẵn sàng',
  CALLED: 'Đã gọi số',
  IN_PROGRESS: 'Đang khám',
  COMPLETED: 'Hoàn tất',
  SKIPPED: 'Qua lượt',
};

function buildInitialQueueFilters(
  queueDate = getHospitalTodayIso(),
): ExaminationQueueFilterFormValues {
  return {
    queueDate,
    servicePointId: 'ALL',
    status: 'ALL',
    priority: 'ALL',
    queueType: 'ALL',
    visitType: 'ALL',
    arrivalClass: 'ALL',
    keyword: '',
  };
}

export function ExaminationQueuePage() {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const logout = useLogout();
  const { shift } = useServerToday();

  const canManageQueue = hasPermission(user?.roles, 'QUEUE_MANAGE');
  const canCheckIn = hasPermission(user?.roles, 'PATIENT_CHECKIN');
  const canCollectCash = hasPermission(user?.roles, 'PAYMENT_COLLECT');
  const canAssignVisit = hasPermission(user?.roles, 'VISIT_ASSIGN');
  const [cashTarget, setCashTarget] = useState<ReceptionCashCollectionTarget | null>(null);
  const [printingVisitCode, setPrintingVisitCode] = useState<string | null>(null);
  const [assigningVisitTarget, setAssigningVisitTarget] = useState<AssignRoomVisitTarget | null>(
    null,
  );
  const [transferringTarget, setTransferringTarget] = useState<TransferVisitRoomTarget | null>(
    null,
  );
  const [department, setDepartment] = useState<string>(readStoredDepartment);
  const [checkoutTarget, setCheckoutTarget] = useState<{
    visitCode: string;
    patientName: string;
  } | null>(null);
  const [isCrossDayResumeOpen, setIsCrossDayResumeOpen] = useState(false);
  const [isReturnCoordinationOpen, setIsReturnCoordinationOpen] = useState(false);
  const [isClinicalRecoveryOpen, setIsClinicalRecoveryOpen] = useState(false);
  const [recoveryVisitCode, setRecoveryVisitCode] = useState<string | null>(null);
  const [isJourneySlipOpen, setIsJourneySlipOpen] = useState(false);
  const defaultQueueDate = useMemo(() => getHospitalTodayIso(), []);

  const [showIdleRooms, setShowIdleRooms] = useState(false);
  const [filters, setFilters] = useState<ExaminationQueueFilterFormValues>(() =>
    buildInitialQueueFilters(defaultQueueDate),
  );
  const [appliedFilters, setAppliedFilters] = useState<ExaminationQueueFilterFormValues>(() =>
    buildInitialQueueFilters(defaultQueueDate),
  );
  const [validationError, setValidationError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_QUEUE_PAGE_SIZE);
  const [selectedPatientCode, setSelectedPatientCode] = useState<string | null>(null);
  const [backfillTarget, setBackfillTarget] = useState<EarlyArrivalBackfillTarget | null>(null);
  const [backfillNotice, setBackfillNotice] = useState<string | null>(null);
  const [entryOverridesByServicePoint, setEntryOverridesByServicePoint] = useState<
    Record<string, ExaminationQueueEntryDto[]>
  >({});

  const [updatingQueueTarget, setUpdatingQueueTarget] = useState<UpdateQueueStatusTarget | null>(
    null,
  );
  const [priorityTarget, setPriorityTarget] = useState<ExaminationQueueEntryDto | null>(null);
  const [turnActionTarget, setTurnActionTarget] = useState<LateArrivalMissedTurnTarget | null>(
    null,
  );
  const [cancelTarget, setCancelTarget] = useState<CancelQueueEntryTarget | null>(null);
  const [returnToDoctorTarget, setReturnToDoctorTarget] =
    useState<ReturnToDoctorQueueTarget | null>(null);
  const [confirmPresenceTarget, setConfirmPresenceTarget] = useState<
    | (ConfirmVisitPresenceTarget & {
        entry: ExaminationQueueEntryDto;
        servicePoint: ServicePointQueueDto;
      })
    | null
  >(null);
  const [statusOverrides, setStatusOverrides] = useState<
    Record<string, Partial<ExaminationQueueEntryDto>>
  >({});
  const [updateNotice, setUpdateNotice] = useState<string | null>(null);
  const [callingServicePointId, setCallingServicePointId] = useState<string | null>(null);
  const [callNextResult, setCallNextResult] = useState<CallNextPatientResponseDto | null>(null);
  const [callNextError, setCallNextError] = useState<string | null>(null);
  const callNextMutation = useCallNextEligiblePatient();
  const patientDetailQuery = usePatientDetail(selectedPatientCode);
  const selectedPatient = patientDetailQuery.data ?? null;

  // Danh mục khoa kèm id để lọc server (examination-queue + room-summary).
  const catalogQuery = useWalkInCatalog();
  const departmentOptions = useMemo(
    () =>
      (catalogQuery.data?.departments ?? []).map((dept) => ({
        id: dept.id,
        name: dept.name,
      })),
    [catalogQuery.data?.departments],
  );
  const effectiveDepartmentId = useMemo(
    () =>
      departmentOptions.some((option) => option.id === department) ? department : ALL_DEPARTMENTS,
    [department, departmentOptions],
  );

  const queueQueryParams = useMemo<ExaminationQueueQueryParams>(() => {
    const params: ExaminationQueueQueryParams = {
      date: appliedFilters.queueDate,
      page,
      pageSize,
    };
    const keyword = appliedFilters.keyword.trim();
    // Tìm kiếm áp dụng toàn bộ phòng: không khóa theo phòng đang chọn.
    if (!keyword && appliedFilters.servicePointId !== 'ALL') {
      params.servicePointId = appliedFilters.servicePointId;
    }
    if (appliedFilters.status !== 'ALL') {
      params.status = appliedFilters.status;
    }
    if (appliedFilters.priority !== 'ALL') {
      params.priority = appliedFilters.priority;
    }
    if (appliedFilters.visitType !== 'ALL') {
      params.visitType = appliedFilters.visitType;
    }
    if (appliedFilters.queueType !== 'ALL') {
      params.queueType = appliedFilters.queueType;
    }
    if (keyword) {
      params.keyword = keyword;
    }
    if (effectiveDepartmentId !== ALL_DEPARTMENTS) {
      params.departmentId = Number(effectiveDepartmentId);
    }
    return params;
  }, [appliedFilters, page, pageSize, effectiveDepartmentId]);

  const { data, isPending, isError, error, refetch } = useExaminationQueue(queueQueryParams);

  const isSearchingAllRooms = appliedFilters.keyword.trim().length > 0;
  // Lưới thẻ phòng lấy từ endpoint tổng hợp server theo cùng ngày + khoa.
  const roomSummaryQuery = useReceptionRoomSummary({
    date: appliedFilters.queueDate,
    ...(effectiveDepartmentId !== ALL_DEPARTMENTS
      ? { departmentId: Number(effectiveDepartmentId) }
      : {}),
  });

  // Dọn các bản ghi override lạc hậu trên bảng khi có snapshot mới từ server (giữ nguyên toàn bộ modal/form đang mở #825).
  const lastGeneratedAtRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    const nextStamp = data?.generatedAtUtc;
    if (!nextStamp) return;
    if (lastGeneratedAtRef.current !== undefined && lastGeneratedAtRef.current !== nextStamp) {
      setEntryOverridesByServicePoint({});
      setStatusOverrides({});
    }
    lastGeneratedAtRef.current = nextStamp;
  }, [data?.generatedAtUtc]);

  const handleFilterChange = (patch: Partial<ExaminationQueueFilterFormValues>) => {
    const nextFilters = { ...filters, ...patch };
    setFilters(nextFilters);

    const parsed = examinationQueueFilterSchema.safeParse(nextFilters);
    if (!parsed.success) {
      setValidationError(parsed.error.issues[0]?.message ?? 'Bộ lọc không hợp lệ.');
      return;
    }

    setValidationError(null);
    setAppliedFilters(parsed.data);
    setPage(1);
  };

  const handleResetFilters = () => {
    const resetValues = buildInitialQueueFilters(getHospitalTodayIso());
    setFilters(resetValues);
    setAppliedFilters(resetValues);
    setValidationError(null);
    setPage(1);
    setDepartment(ALL_DEPARTMENTS);
    persistDepartment(ALL_DEPARTMENTS);
  };

  const handleDepartmentChange = (nextDepartment: string) => {
    setDepartment(nextDepartment);
    persistDepartment(nextDepartment);
    if (nextDepartment === ALL_DEPARTMENTS) return;

    const selectedServicePoint = servicePoints.find(
      (sp) => sp.servicePointId === appliedFilters.servicePointId,
    );
    const nextDepartmentName = departmentOptions.find(
      (option) => option.id === nextDepartment,
    )?.name;
    if (
      selectedServicePoint &&
      nextDepartmentName &&
      selectedServicePoint.departmentName !== nextDepartmentName
    ) {
      handleFilterChange({ servicePointId: ALL_DEPARTMENTS });
    }
  };

  const handlePageSizeChange = (nextPageSize: number) => {
    setPageSize(nextPageSize);
    setPage(1);
  };

  const servicePoints = useMemo<ServicePointQueueDto[]>(() => {
    const rawPoints = data?.servicePoints ?? [];
    return rawPoints.map((sp) => {
      const overrideKey = `${appliedFilters.queueDate}:${sp.servicePointId}`;
      const hasEntryOverride = overrideKey in entryOverridesByServicePoint;
      const baseEntries = entryOverridesByServicePoint[overrideKey] ?? sp.entries;
      const entries = baseEntries.map((entry) => {
        const override = statusOverrides[entry.id];
        return override ? { ...entry, ...override } : entry;
      });

      const currentServingEntry =
        entries.find((e) => e.status === 'IN_PROGRESS') ??
        entries.find((e) => e.status === 'CALLED');
      const nextWaitingEntry = entries.find((e) => e.status === 'READY' || e.status === 'WAITING');

      return {
        ...sp,
        entries,
        // Counters và stats do server tính trên toàn tập đã lọc, không tính lại từ trang hiện tại.
        currentServingTicketNo: hasEntryOverride
          ? (currentServingEntry?.ticketNo ?? null)
          : (currentServingEntry?.ticketNo ?? sp.currentServingTicketNo),
        nextTicketNo: nextWaitingEntry?.ticketNo ?? null,
      };
    });
  }, [data, appliedFilters.queueDate, entryOverridesByServicePoint, statusOverrides]);

  const roomGridRooms = roomSummaryQuery.data?.rooms ?? [];
  const activeRoomGridRooms = roomGridRooms.filter(
    (room) => room.waitingCount + room.inProgressCount + room.completedCount > 0,
  );
  const idleRoomCount = roomGridRooms.length - activeRoomGridRooms.length;
  const visibleRoomGridRooms = showIdleRooms ? roomGridRooms : activeRoomGridRooms;

  const effectiveStats = data?.stats ?? null;

  const handleBackfillApplied = (result: EarlyArrivalBackfillResponseDto) => {
    const overrideKey = `${appliedFilters.queueDate}:${result.servicePointId}`;
    const targetSp = servicePoints.find((sp) => sp.servicePointId === result.servicePointId);
    if (targetSp) {
      const mergedEntries = targetSp.entries.map((entry) =>
        entry.id === result.queueEntryId ? result.updatedEntry : entry,
      );
      const recalculated = recalculateServicePointServingOrder(mergedEntries);
      setEntryOverridesByServicePoint((prev) => ({
        ...prev,
        [overrideKey]: recalculated,
      }));
    }

    if (result.isBackfilled) {
      setBackfillNotice(
        `Đã áp dụng Safe Backfill cho phiếu ${result.ticketNo} (${result.patientName}) tại ${result.roomCode} — Thứ tự phục vụ: #${result.servingOrder}, giữ nguyên số phiếu #${result.queueNumber}.`,
      );
    } else {
      setBackfillNotice(
        `Đã ghi nhận giữ chờ theo khung giờ hẹn cho phiếu ${result.ticketNo} (${result.patientName}) tại ${result.roomCode} — Bảo vệ lịch hẹn đúng giờ.`,
      );
    }

    setBackfillTarget(null);
  };

  const handleOpenUpdateStatus = (
    entry: ExaminationQueueEntryDto,
    initialTargetStatus?: ExaminationQueueStatus,
  ) => {
    setUpdateNotice(null);
    setUpdatingQueueTarget({
      entryId: entry.id,
      queueNumber: entry.queueNumber,
      ticketNo: entry.ticketNo,
      visitCode: entry.visitCode,
      patientName: entry.patientName,
      patientCode: entry.patientCode,
      roomCode: entry.roomCode,
      roomName: entry.roomName,
      departmentName: entry.departmentName,
      doctorName: entry.doctorName,
      currentStatus: entry.status,
      presenceStatus: entry.presenceStatus,
      priority: entry.priority,
      blockedReason: entry.blockedReason,
      initialTargetStatus,
    });
  };

  const handlePriorityApplied = (result: UpdateQueuePriorityResponseDto) => {
    if (priorityTarget) {
      const overrideKey = `${appliedFilters.queueDate}:${priorityTarget.servicePointId}`;
      setEntryOverridesByServicePoint((prev) => {
        if (!(overrideKey in prev)) return prev;
        const next = { ...prev };
        delete next[overrideKey];
        return next;
      });
      setUpdateNotice(
        `Đã áp dụng mức ưu tiên ${EXAMINATION_QUEUE_PRIORITY_META[result.priority]?.label ?? result.priority} cho phiếu ${result.ticketNo} (${priorityTarget.patientName}). Thứ tự phục vụ đã được hệ thống tính lại, giữ nguyên số phiếu #${result.queueNumber}.`,
      );
    }
    setPriorityTarget(null);
  };

  const handleTurnActionApplied = (result: QueueTurnActionResponseDto) => {
    const overrideKey = `${appliedFilters.queueDate}:${result.servicePointId}`;
    setEntryOverridesByServicePoint((prev) => {
      if (!(overrideKey in prev)) return prev;
      const next = { ...prev };
      delete next[overrideKey];
      return next;
    });

    setStatusOverrides((prev) => ({
      ...prev,
      [result.queueEntryId]: {
        ...result.updatedEntry,
        status: result.currentStatus,
        presenceStatus: result.presenceStatus,
        arrivalClass: result.arrivalClass,
        servingOrder: result.servingOrder,
        isAppointmentProtected: result.isAppointmentProtected,
        blockedReason: result.blockedReason,
      },
    }));

    if (result.action === 'MISSED_TURN') {
      setUpdateNotice(
        `Đã đánh dấu Qua lượt cho phiếu ${result.ticketNo} (${result.patientName}) — Thứ tự hiển thị: #${result.servingOrder}, giữ nguyên số phiếu #${result.queueNumber}.`,
      );
    } else {
      const arrivalLabel = ARRIVAL_CLASS_META[result.arrivalClass]?.label ?? result.arrivalClass;
      const protectionNote =
        !result.isAppointmentProtected && result.arrivalClass === 'LATE'
          ? ' (mất bảo vệ giờ hẹn cũ)'
          : '';
      setUpdateNotice(
        `Đã khôi phục lượt khám sang Sẵn sàng cho phiếu ${result.ticketNo} (${result.patientName}) — Phân loại: ${arrivalLabel}${protectionNote}, thứ tự phục vụ mới: #${result.servingOrder}, giữ nguyên số phiếu #${result.queueNumber}.`,
      );
    }

    setTurnActionTarget(null);
  };

  const handleQueueEntryCancelled = (result: CancelQueueEntryResponseDto) => {
    if (!cancelTarget) return;
    const { entry, servicePoint } = cancelTarget;
    const overrideKey = `${appliedFilters.queueDate}:${servicePoint.servicePointId}`;

    // Bỏ override cục bộ để danh sách refetch từ BE (đã loại lượt CANCELLED, tính lại servingOrder) được hiển thị.
    setEntryOverridesByServicePoint((prev) => {
      if (!(overrideKey in prev)) return prev;
      const next = { ...prev };
      delete next[overrideKey];
      return next;
    });
    setStatusOverrides((prev) => {
      if (!(entry.id in prev)) return prev;
      const next = { ...prev };
      delete next[entry.id];
      return next;
    });

    setUpdateNotice(
      `Đã hủy lượt khám phiếu ${entry.ticketNo} (${entry.patientName}) tại ${servicePoint.roomCode} — giữ nguyên số phiếu #${result.queueNumber}, thứ tự phục vụ các lượt còn lại đã được hệ thống tính lại.`,
    );
    setCancelTarget(null);
  };

  const handleReturnToDoctorApplied = (result: CreateReturnToDoctorQueueEntryResponseDto) => {
    const overrideKey = `${appliedFilters.queueDate}:${result.servicePointId}`;
    setEntryOverridesByServicePoint((prev) => {
      if (!(overrideKey in prev)) return prev;
      const next = { ...prev };
      delete next[overrideKey];
      return next;
    });

    setStatusOverrides((prev) => {
      const next = { ...prev };
      if (result.previousQueueEntryId && result.previousQueueEntryId in next) {
        delete next[result.previousQueueEntryId];
      }
      next[result.queueEntryId] = {
        ...result.updatedEntry,
        status: result.currentStatus,
        queueType: result.queueType,
        priority: result.priority,
        presenceStatus: result.presenceStatus,
        arrivalClass: result.arrivalClass,
        servingOrder: result.servingOrder,
        isEligible: result.isEligible,
        queueGroup: result.queueGroup,
        ineligibleReason: result.ineligibleReason,
        canSafeBackfill: result.canSafeBackfill,
        isAppointmentProtected: result.isAppointmentProtected,
        holdReason: result.holdReason,
      };
      return next;
    });

    if (result.actionOutcome === 'CREATED') {
      if (result.currentStatus === 'READY') {
        setUpdateNotice(
          `Đã tạo và kích hoạt lượt đọc kết quả CLS sang Sẵn sàng cho phiếu ${result.ticketNo} (${result.patientName}) tại ${result.roomCode} — Đủ KQ CLS, thứ tự phục vụ: #${result.servingOrder}, số phiếu #${result.queueNumber}.`,
        );
      } else {
        setUpdateNotice(
          `Đã tạo lượt chờ đọc kết quả CLS ở trạng thái Đang chờ cho phiếu ${result.ticketNo} (${result.patientName}) tại ${result.roomCode} — Chờ hoàn tất KQ CLS bắt buộc, thứ tự hiển thị: #${result.servingOrder}, số phiếu #${result.queueNumber}.`,
        );
      }
    } else {
      setUpdateNotice(
        `Đã kích hoạt lượt đọc kết quả CLS sang Sẵn sàng cho phiếu ${result.ticketNo} (${result.patientName}) tại ${result.roomCode} — Đủ KQ CLS, thứ tự phục vụ mới: #${result.servingOrder}, giữ nguyên số phiếu #${result.queueNumber}.`,
      );
    }

    setReturnToDoctorTarget(null);
  };

  const handleCallNext = async (servicePoint: ServicePointQueueDto) => {
    setUpdateNotice(null);
    setBackfillNotice(null);
    setCallNextResult(null);
    setCallNextError(null);
    setCallingServicePointId(servicePoint.servicePointId);

    try {
      const result = await callNextMutation.mutateAsync({
        servicePointId: servicePoint.servicePointId,
      });
      const requestedKey = `${appliedFilters.queueDate}:${servicePoint.servicePointId}`;
      const responseKey = `${appliedFilters.queueDate}:${result.servicePointId}`;
      setEntryOverridesByServicePoint((prev) => ({
        ...prev,
        [requestedKey]: result.entries,
        [responseKey]: result.entries,
      }));
      setStatusOverrides((prev) => {
        const entryIdsToClear = new Set([
          ...servicePoint.entries.map((entry) => entry.id),
          ...result.entries.map((entry) => entry.id),
        ]);
        const next = { ...prev };
        let changed = false;
        for (const id of entryIdsToClear) {
          if (id in next) {
            delete next[id];
            changed = true;
          }
        }
        return changed ? next : prev;
      });
      setCallNextResult(result);
    } catch (err) {
      setCallNextError(resolveQueuePresenceErrorMessage(err, 'Không thể gọi bệnh nhân tiếp theo.'));
    } finally {
      setCallingServicePointId(null);
    }
  };

  const servicePointOptions = useMemo(() => {
    const totalCount =
      data?.total ??
      servicePoints.reduce(
        (acc, sp) =>
          acc + sp.waitingCount + sp.inProgressCount + sp.completedCount + sp.skippedCount,
        0,
      );
    return [
      {
        id: 'ALL',
        label: 'Tất cả phòng',
        roomCode: 'ALL',
        count: totalCount,
      },
      ...servicePoints.map((sp) => ({
        id: sp.servicePointId,
        label: `${sp.roomCode} • ${sp.roomName.replace('Phòng khám ', '')}`,
        roomCode: sp.roomCode,
        count: sp.waitingCount + sp.inProgressCount + sp.completedCount + sp.skippedCount,
      })),
    ];
  }, [data?.total, servicePoints]);

  const statusCounts = useMemo<Record<ExaminationQueueStatusFilter, number>>(() => {
    const counts: Record<ExaminationQueueStatusFilter, number> = {
      ALL: 0,
      WAITING: 0,
      READY: 0,
      CALLED: 0,
      IN_PROGRESS: 0,
      COMPLETED: 0,
      SKIPPED: 0,
    };

    for (const sp of servicePoints) {
      if (
        appliedFilters.servicePointId !== 'ALL' &&
        sp.servicePointId !== appliedFilters.servicePointId
      ) {
        continue;
      }
      for (const entry of sp.entries) {
        counts.ALL += 1;
        counts[entry.status] += 1;
      }
    }

    return counts;
  }, [servicePoints, appliedFilters.servicePointId]);

  const visibleServicePoints = useMemo<ServicePointQueueDto[]>(() => {
    // Server đã áp status/priority/queueType/visitType/keyword/khoa và phân trang.
    // arrivalClass chưa có trong contract examination-queue nên vẫn lọc tại client (không sắp lại).
    if (appliedFilters.arrivalClass === 'ALL') {
      return servicePoints;
    }
    return servicePoints
      .map((sp) => ({
        ...sp,
        entries: sp.entries.filter((entry) => entry.arrivalClass === appliedFilters.arrivalClass),
      }))
      .filter((sp) => sp.entries.length > 0);
  }, [servicePoints, appliedFilters.arrivalClass]);

  const visibleUnroutedEntries = useMemo<ExaminationQueueEntryDto[]>(() => {
    if (appliedFilters.servicePointId !== 'ALL') {
      return [];
    }
    const raw = data?.unroutedEntries ?? [];
    if (appliedFilters.arrivalClass === 'ALL') {
      return raw;
    }
    return raw.filter((entry) => entry.arrivalClass === appliedFilters.arrivalClass);
  }, [data?.unroutedEntries, appliedFilters.servicePointId, appliedFilters.arrivalClass]);

  const totalMatchingEntries = useMemo(
    () =>
      visibleUnroutedEntries.length +
      visibleServicePoints.reduce((acc, sp) => acc + sp.entries.length, 0),
    [visibleServicePoints, visibleUnroutedEntries],
  );

  const queueResultsContent = (
    <>
      {visibleUnroutedEntries.length > 0 ? (
        <Card data-testid="unrouted-queue-section" className="border-amber-200 bg-amber-50/40">
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
            <div>
              <h2 className="text-sm font-bold text-ink">Lượt chờ phân buồng / điều phối bác sĩ</h2>
              <p className="text-[11px] text-sub">
                Các lượt vãng lai chưa gán buồng khám đang chờ điều phối.
              </p>
            </div>
            <Badge tone="amber">{visibleUnroutedEntries.length} lượt</Badge>
          </CardHeader>
          <CardContent>
            <ul className="divide-y divide-amber-200/70">
              {visibleUnroutedEntries.map((entry) => (
                <li
                  key={entry.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-xs"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="font-mono text-sm font-bold text-primary">
                      {entry.ticketNo}
                    </span>
                    <div className="min-w-0">
                      <div className="truncate font-semibold text-ink">
                        {entry.patientName} ({entry.patientCode})
                      </div>
                      <div className="truncate text-[11px] text-sub">
                        {entry.visitCode} • {entry.departmentName} • Chưa phân buồng
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone="amber">Chưa phân buồng</Badge>
                    <Button
                      variant="primary"
                      size="sm"
                      type="button"
                      onClick={() =>
                        navigate(
                          `/reception/routing?visitId=${encodeURIComponent(entry.visitCode)}`,
                        )
                      }
                    >
                      <Stethoscope className="h-3.5 w-3.5" aria-hidden="true" />
                      Điều phối bác sĩ / phân buồng
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}
      {totalMatchingEntries > 0 ? (
        visibleServicePoints.map((servicePoint) => (
          <ExaminationQueueServicePointCard
            key={servicePoint.servicePointId}
            servicePoint={servicePoint}
            canManageQueue={canManageQueue}
            onSelectPatient={setSelectedPatientCode}
            onViewJourney={(entry) =>
              navigate(`/reception/visits/${encodeURIComponent(entry.visitCode)}/timeline`)
            }
            onCallNext={canManageQueue ? (sp) => void handleCallNext(sp) : undefined}
            isCallingNext={callingServicePointId === servicePoint.servicePointId}
            onConfirmPresence={(entry, sp) => {
              setUpdateNotice(null);
              setConfirmPresenceTarget({
                visitCode: entry.visitCode,
                patientName: entry.patientName,
                ticketNo: entry.ticketNo,
                roomCode: entry.roomCode,
                entry,
                servicePoint: sp,
              });
            }}
            onOpenEarlyArrivalBackfill={(entry, sp) =>
              setBackfillTarget({ entry, servicePoint: sp })
            }
            onUpdateStatus={canManageQueue ? handleOpenUpdateStatus : undefined}
            onApplyPriority={
              canManageQueue
                ? (entry) => {
                    setUpdateNotice(null);
                    setPriorityTarget(entry);
                  }
                : undefined
            }
            onOpenMissedTurn={
              canManageQueue
                ? (entry, sp) => {
                    setUpdateNotice(null);
                    setTurnActionTarget({
                      entry,
                      servicePoint: sp,
                      mode: 'MISSED_TURN',
                    });
                  }
                : undefined
            }
            onOpenRestoreTurn={
              canManageQueue
                ? (entry, sp) => {
                    setUpdateNotice(null);
                    setTurnActionTarget({
                      entry,
                      servicePoint: sp,
                      mode: 'RESTORE_TURN',
                    });
                  }
                : undefined
            }
            onOpenReturnToDoctor={
              canManageQueue
                ? (entry, sp, mode) => {
                    setUpdateNotice(null);
                    setReturnToDoctorTarget({ entry, servicePoint: sp, mode });
                  }
                : undefined
            }
            onOpenCancelEntry={
              canManageQueue
                ? (entry, sp) => {
                    setUpdateNotice(null);
                    setCancelTarget({ entry, servicePoint: sp });
                  }
                : undefined
            }
            onCollectCash={
              canCollectCash
                ? (entry) => {
                    setUpdateNotice(null);
                    setCashTarget({
                      visitIdOrCode: entry.visitCode,
                      patientName: entry.patientName,
                      patientCode: entry.patientCode,
                    });
                  }
                : undefined
            }
            onCheckOut={(entry) => {
              setUpdateNotice(null);
              setCheckoutTarget({
                visitCode: entry.visitCode,
                patientName: entry.patientName,
              });
            }}
            onPrintTicket={(entry) => {
              setUpdateNotice(null);
              setPrintingVisitCode(entry.visitCode);
            }}
            onAssignRoom={
              canAssignVisit
                ? (entry, sp) => {
                    setUpdateNotice(null);
                    setAssigningVisitTarget({
                      visitIdOrCode: entry.visitCode,
                      patientCode: entry.patientCode,
                      patientName: entry.patientName,
                      currentRoomCode: entry.roomCode,
                      priority: entry.priority,
                      assignedDoctorName: sp.doctorName,
                      departmentName: entry.departmentName,
                    });
                  }
                : undefined
            }
            onTransferRoom={
              canAssignVisit
                ? (entry) => {
                    setUpdateNotice(null);
                    setTransferringTarget({
                      visitIdOrCode: entry.visitCode,
                      patientCode: entry.patientCode,
                      patientName: entry.patientName,
                      currentRoomCode: entry.roomCode,
                      ticketNo: entry.ticketNo,
                      departmentName: entry.departmentName,
                      assignedDoctorName: entry.doctorName,
                    });
                  }
                : undefined
            }
          />
        ))
      ) : (
        <ExaminationQueueEmptyState keyword={appliedFilters.keyword} onReset={handleResetFilters} />
      )}

      {data && data.total > 0 && (
        <Pagination
          totalItems={data.total}
          currentPage={data.page}
          pageSize={data.pageSize}
          onPageChange={setPage}
          onPageSizeChange={handlePageSizeChange}
          itemLabel="lượt"
          pageSizeOptions={[10, 20, 50]}
          className="rounded-2xl border"
        />
      )}
    </>
  );

  return (
    <div className="flex min-h-screen bg-canvas font-sans text-ink antialiased">
      <ReceptionSidebar />

      <div className="flex-1 flex flex-col min-w-0">
        {/* Top bar */}
        <header className="h-16 bg-white border-b border-border px-6 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => navigate('/reception')}
              aria-label="Quay lại tổng quan tiếp đón"
              className="p-2 rounded-xl text-sub hover:text-ink hover:bg-canvas transition-colors"
            >
              <ArrowLeft className="w-5 h-5" aria-hidden="true" />
            </button>
            <div>
              <div className="text-sm font-bold text-navy flex items-center gap-2">
                <span>Hàng đợi khám theo phòng & điểm dịch vụ</span>
                {!canManageQueue && (
                  <Badge tone="amber">
                    <ShieldAlert className="w-3 h-3 mr-1" aria-hidden="true" />
                    Chế độ chỉ xem
                  </Badge>
                )}
              </div>
              <div className="text-[11px] text-sub">
                {data?.facilityName ?? 'Bệnh viện Đa khoa Trung ương MedFlow'} •{' '}
                {data?.shiftLabel ?? shift.label} • Ngày{' '}
                {data?.queueDate ?? appliedFilters.queueDate}
              </div>
            </div>
          </div>

          <ScanPanel compact />

          <div className="flex items-center gap-3">
            {(canManageQueue || canCheckIn) && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setIsReturnCoordinationOpen(true)}
              >
                <Stethoscope className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Điều phối khám kết luận</span>
              </Button>
            )}
            {(canManageQueue || canCheckIn) && (
              <Button variant="secondary" size="sm" onClick={() => setIsClinicalRecoveryOpen(true)}>
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Phục hồi phiên khám</span>
              </Button>
            )}
            {(canManageQueue || canCheckIn) && (
              <Button variant="primary" size="sm" onClick={() => setIsCrossDayResumeOpen(true)}>
                <CalendarClock className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Tiếp tục lượt khám (Qua ngày)</span>
              </Button>
            )}
            {(canManageQueue || canCheckIn) && (
              <Button variant="secondary" size="sm" onClick={() => setIsJourneySlipOpen(true)}>
                <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Phiếu hành trình</span>
              </Button>
            )}
            <Button variant="secondary" size="sm" onClick={() => void refetch()}>
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Làm mới
            </Button>

            <div className="flex items-center gap-2.5 pl-3 border-l border-border">
              <div className="w-9 h-9 rounded-full bg-emerald-100 border border-emerald-200 text-emerald-700 flex items-center justify-center font-bold text-xs">
                {(user?.fullName ?? 'LT').slice(0, 2).toUpperCase()}
              </div>
              <div className="text-right">
                <div className="text-xs font-bold text-navy">
                  {user?.fullName ?? 'Nhân viên tiếp đón'}
                </div>
                <button
                  type="button"
                  onClick={() => logout.mutate()}
                  className="text-[10px] text-sub hover:text-rose-600 transition-colors"
                >
                  Đăng xuất
                </button>
              </div>
            </div>
          </div>
        </header>

        {/* Main Content */}
        <main className="flex-1 p-6 space-y-6 overflow-y-auto">
          {isError && (
            <div role="alert">
              <Alert tone="error">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>{getErrorMessage(error, 'Không thể tải dữ liệu hàng đợi khám')}</span>
                  <Button variant="secondary" size="sm" onClick={() => void refetch()}>
                    Thử lại
                  </Button>
                </div>
              </Alert>
            </div>
          )}

          {backfillNotice && (
            <Alert tone="success">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>{backfillNotice}</span>
                <Button variant="secondary" size="sm" onClick={() => setBackfillNotice(null)}>
                  Đóng thông báo
                </Button>
              </div>
            </Alert>
          )}

          {isPending ? (
            <div
              role="status"
              className="bg-white rounded-2xl border border-border p-12 flex flex-col items-center justify-center gap-3 shadow-sm"
            >
              <Spinner className="h-6 w-6 text-primary" />
              <div className="text-xs font-medium text-sub">Đang tải dữ liệu hàng đợi khám...</div>
            </div>
          ) : (
            data && (
              <>
                {updateNotice && (
                  <div
                    role="status"
                    className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-800 flex items-center justify-between gap-2"
                  >
                    <span>{updateNotice}</span>
                    <button
                      type="button"
                      onClick={() => setUpdateNotice(null)}
                      className="text-[11px] font-bold text-emerald-700 hover:underline"
                    >
                      Đóng
                    </button>
                  </div>
                )}

                <CallNextResultBanner
                  result={callNextResult}
                  error={callNextError}
                  onDismissResult={() => setCallNextResult(null)}
                  onDismissError={() => setCallNextError(null)}
                />

                {effectiveStats && <ExaminationQueueStatCards stats={effectiveStats} />}

                <ExaminationQueueFilterBar
                  filters={filters}
                  department={effectiveDepartmentId}
                  departmentOptions={departmentOptions}
                  servicePointOptions={servicePointOptions}
                  statusCounts={statusCounts}
                  validationError={validationError}
                  onFilterChange={handleFilterChange}
                  onDepartmentChange={handleDepartmentChange}
                  onReset={handleResetFilters}
                />

                {!isSearchingAllRooms && (
                  <section aria-label="Lưới phòng khám theo khoa" className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-sm font-bold text-navy">Phòng khám theo khoa</div>
                        <div className="text-[11px] text-sub">
                          Chỉ hiện phòng có hoạt động hôm nay — bấm thẻ phòng để mở hàng đợi của
                          phòng đó.
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {(idleRoomCount > 0 || showIdleRooms) && (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => setShowIdleRooms((prev) => !prev)}
                            aria-pressed={showIdleRooms}
                          >
                            {showIdleRooms
                              ? 'Ẩn phòng trống'
                              : `Hiện cả phòng trống (${idleRoomCount})`}
                          </Button>
                        )}
                        <Badge tone="sky">{visibleRoomGridRooms.length} phòng</Badge>
                      </div>
                    </div>
                    <ExaminationQueueRoomGrid
                      rooms={visibleRoomGridRooms}
                      selectedServicePointId={appliedFilters.servicePointId}
                      onOpenRoom={(room) =>
                        handleFilterChange({
                          servicePointId: room.servicePointId,
                          keyword: '',
                        })
                      }
                    />
                  </section>
                )}

                {isSearchingAllRooms && (
                  <section aria-label="Kết quả tìm kiếm hàng đợi khám" className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-sm font-bold text-navy">Kết quả tìm kiếm</div>
                        <div className="text-[11px] text-sub">
                          {totalMatchingEntries} lượt khớp trên toàn bộ phòng khám — kèm phòng đang
                          xử lý.
                        </div>
                      </div>
                      <Badge tone="sky">{visibleServicePoints.length} phòng</Badge>
                    </div>
                    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
                      <div className="xl:col-span-12 space-y-6">{queueResultsContent}</div>
                    </div>
                  </section>
                )}

                {!isSearchingAllRooms && (
                  <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
                    {/* Left: Service point queue tables */}
                    <div className="xl:col-span-8 space-y-6">{queueResultsContent}</div>

                    {/* Right: Room summary & Serving order legend */}
                    <div className="xl:col-span-4 space-y-6">
                      <Card>
                        <CardHeader className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <Building2 className="w-4 h-4 text-primary" aria-hidden="true" />
                            <div className="text-sm font-bold text-navy">
                              Tổng hợp theo phòng khám
                            </div>
                          </div>
                          <Badge tone="sky">{servicePoints.length} phòng</Badge>
                        </CardHeader>
                        <CardContent className="p-0">
                          <ul className="divide-y divide-border">
                            {servicePoints.map((sp) => {
                              const isSelected =
                                appliedFilters.servicePointId === sp.servicePointId;
                              return (
                                <li key={sp.servicePointId}>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleFilterChange({
                                        servicePointId: isSelected ? 'ALL' : sp.servicePointId,
                                      })
                                    }
                                    className={`w-full px-6 py-3.5 text-left flex items-center justify-between gap-3 transition-colors ${
                                      isSelected ? 'bg-primary/5' : 'hover:bg-canvas/60'
                                    }`}
                                  >
                                    <div className="min-w-0">
                                      <div className="text-xs font-bold text-navy truncate">
                                        {sp.roomCode} — {sp.roomName}
                                      </div>
                                      <div className="text-[11px] text-sub truncate mt-0.5">
                                        {sp.doctorName} • {sp.departmentName}
                                      </div>
                                    </div>
                                    <div className="text-right shrink-0">
                                      <div className="text-[11px] font-mono font-bold text-emerald-700">
                                        Phục vụ: {sp.currentServingTicketNo ?? 'Chưa gọi'}
                                      </div>
                                      <div className="text-[10px] text-sub">
                                        {sp.waitingCount} đang chờ
                                      </div>
                                    </div>
                                  </button>
                                </li>
                              );
                            })}
                          </ul>
                        </CardContent>
                      </Card>

                      <Card>
                        <CardHeader className="flex items-center gap-2">
                          <ListOrdered className="w-4 h-4 text-primary" aria-hidden="true" />
                          <div className="text-sm font-bold text-navy">Quy tắc thứ tự phục vụ</div>
                        </CardHeader>
                        <CardContent className="space-y-2.5 text-xs text-sub leading-relaxed">
                          <p>
                            Thứ tự phục vụ (#1, #2, ...) tại mỗi điểm dịch vụ được sắp xếp tự động
                            theo nguyên tắc:
                          </p>
                          <ol className="list-decimal list-inside space-y-1.5 text-ink font-medium">
                            <li>Lượt đang khám và đã gọi số</li>
                            <li>
                              Ưu tiên theo quy định: Người cao tuổi (≥ 75 tuổi), Thai phụ — không áp
                              dụng cấp cứu
                            </li>
                            <li>Bệnh nhân đặt lịch hẹn đúng giờ</li>
                            <li>Thời điểm check-in thực tế tại quầy tiếp đón</li>
                            <li>
                              Bệnh nhân đến sớm chỉ được Safe Backfill khi phòng trống lịch hẹn đúng
                              giờ (Appointment Protection) và giữ nguyên số phiếu đã cấp
                            </li>
                            <li>
                              Bệnh nhân đến muộn ngoài thời gian ân hạn mất quyền bảo vệ khung giờ
                              hẹn cũ; lượt qua lượt được khôi phục sang Sẵn sàng khi xác nhận có
                              mặt, giữ nguyên số phiếu và tính lại thứ tự phục vụ từ Backend
                            </li>
                            <li>
                              Lượt bị hủy được loại khỏi hàng đợi; số phiếu đã cấp không được cấp
                              lại và thứ tự phục vụ các lượt còn lại được tính lại từ Backend
                            </li>
                            <li>
                              Bệnh nhân quay lại đọc kết quả cận lâm sàng tách biệt khỏi ưu tiên lâm
                              sàng; chỉ đủ điều kiện gọi khám khi hoàn tất kết quả CLS bắt buộc và
                              có mặt, được luân phiên công bằng từ Backend mà không phá vỡ lịch hẹn
                              được bảo vệ
                            </li>
                          </ol>
                        </CardContent>
                      </Card>
                    </div>
                  </div>
                )}
              </>
            )
          )}
        </main>

        <PatientDetailModal
          patient={selectedPatient}
          onClose={() => setSelectedPatientCode(null)}
        />

        {backfillTarget && (
          <EarlyArrivalBackfillModal
            key={backfillTarget.entry.id}
            open={Boolean(backfillTarget)}
            target={backfillTarget}
            onClose={() => setBackfillTarget(null)}
            onApplied={handleBackfillApplied}
          />
        )}

        {updatingQueueTarget && (
          <UpdateQueueStatusModal
            key={updatingQueueTarget.entryId}
            open={Boolean(updatingQueueTarget)}
            target={updatingQueueTarget}
            onClose={() => setUpdatingQueueTarget(null)}
            onUpdated={(result) => {
              const nowTime = getNow().toLocaleTimeString('vi-VN', {
                hour: '2-digit',
                minute: '2-digit',
                hour12: false,
              });
              setStatusOverrides((prev) => ({
                ...prev,
                [result.entryId]: {
                  status: result.currentStatus,
                  presenceStatus: result.presenceStatus,
                  blockedReason: result.blockedReason,
                  ...(result.currentStatus === 'CALLED' ? { calledAt: nowTime } : {}),
                  ...(result.currentStatus === 'IN_PROGRESS' ? { startedAt: nowTime } : {}),
                },
              }));
              setUpdateNotice(
                `Đã cập nhật trạng thái phiếu ${result.ticketNo} (${result.patientName}) từ ${STATUS_LABEL[result.previousStatus] ?? result.previousStatus} sang ${STATUS_LABEL[result.currentStatus] ?? result.currentStatus}.`,
              );
              setUpdatingQueueTarget(null);
            }}
          />
        )}

        {priorityTarget && (
          <ApplyClinicalPriorityModal
            key={priorityTarget.id}
            open
            entry={priorityTarget}
            onClose={() => setPriorityTarget(null)}
            onApplied={handlePriorityApplied}
          />
        )}

        {turnActionTarget && (
          <LateArrivalMissedTurnModal
            key={`${turnActionTarget.entry.id}:${turnActionTarget.mode}`}
            open={Boolean(turnActionTarget)}
            target={turnActionTarget}
            onClose={() => setTurnActionTarget(null)}
            onApplied={handleTurnActionApplied}
          />
        )}

        {cancelTarget && (
          <CancelQueueEntryModal
            key={cancelTarget.entry.id}
            open
            target={cancelTarget}
            onClose={() => setCancelTarget(null)}
            onCancelled={handleQueueEntryCancelled}
          />
        )}

        {returnToDoctorTarget && (
          <ReturnToDoctorQueueModal
            key={`${returnToDoctorTarget.entry.id}:${returnToDoctorTarget.mode}`}
            open={Boolean(returnToDoctorTarget)}
            target={returnToDoctorTarget}
            onClose={() => setReturnToDoctorTarget(null)}
            onApplied={handleReturnToDoctorApplied}
          />
        )}

        {cashTarget && (
          <ReceptionCashCollectionModal
            open
            target={cashTarget}
            onClose={() => setCashTarget(null)}
            onCollected={(receipt) => {
              void refetch();
              setUpdateNotice(
                `Đã thu tiền mặt ${receipt.paymentCode} (${receipt.amount.toLocaleString('vi-VN')} VNĐ) cho bệnh nhân ${cashTarget.patientName}.`,
              );
            }}
          />
        )}

        {printingVisitCode && (
          <PrintExaminationTicketModal
            key={printingVisitCode}
            open
            initialVisitCode={printingVisitCode}
            onClose={() => setPrintingVisitCode(null)}
            onPrinted={(ticket) => {
              setUpdateNotice(
                `Đã in phiếu khám ${ticket.ticketNo} (${ticket.visitCode}) cho bệnh nhân ${ticket.patientName}.`,
              );
            }}
          />
        )}

        {assigningVisitTarget && (
          <AssignExaminationRoomModal
            open
            target={assigningVisitTarget}
            onClose={() => setAssigningVisitTarget(null)}
            onAssigned={(result) => {
              void refetch();
              setAssigningVisitTarget(null);
              setUpdateNotice(
                `Đã phân buồng khám ${result.roomCode} (${result.roomName}) cho lượt khám ${result.visitCode}.`,
              );
            }}
          />
        )}

        {transferringTarget && (
          <TransferVisitRoomModal
            open
            target={transferringTarget}
            onClose={() => setTransferringTarget(null)}
            onTransferred={(result) => {
              void refetch();
              setTransferringTarget(null);
              setUpdateNotice(
                `Đã chuyển phòng khám cho ${transferringTarget.patientName} từ ${result.previousRoomCode} sang ${result.currentRoomCode} (${result.currentRoomName}).`,
              );
            }}
          />
        )}

        {checkoutTarget && (
          <AdministrativeCheckoutModal
            open
            initialVisitCode={checkoutTarget.visitCode}
            onClose={() => setCheckoutTarget(null)}
            onCheckedOut={(status) => {
              void refetch();
              setUpdateNotice(
                `Đã check-out hành chính cho ${checkoutTarget.patientName} (${status.visitCode ?? checkoutTarget.visitCode}).`,
              );
            }}
          />
        )}

        {isCrossDayResumeOpen && (
          <ReceptionVisitResumeModal
            open
            onClose={() => setIsCrossDayResumeOpen(false)}
            onResumed={(res) => {
              void refetch();
              setUpdateNotice(
                `Đã xác nhận có mặt và tiếp tục lượt khám ${res.visitCode} (${res.target}).`,
              );
            }}
            onDeferred={(res) => {
              void refetch();
              setUpdateNotice(`Đã ghi nhận tạm hoãn / rời viện cho lượt khám ${res.visitCode}.`);
            }}
          />
        )}

        {confirmPresenceTarget && (
          <ConfirmVisitPresenceModal
            open
            target={confirmPresenceTarget}
            onClose={() => setConfirmPresenceTarget(null)}
            onConfirmed={(ticket) => {
              const target = confirmPresenceTarget;
              setStatusOverrides((prev) => ({
                ...prev,
                [target.entry.id]: {
                  ...prev[target.entry.id],
                  presenceStatus: 'PRESENT',
                },
              }));
              void refetch();
              setConfirmPresenceTarget(null);
              setUpdateNotice(
                `Đã xác nhận có mặt cho phiếu ${ticket.ticketNo ?? target.entry.ticketNo} (${target.entry.patientName}) — có thể gọi vào phòng.`,
              );
            }}
          />
        )}

        {isReturnCoordinationOpen && (
          <ReturnCoordinationModal
            open
            onClose={() => setIsReturnCoordinationOpen(false)}
            onRecoveryRequired={(visitCode) => {
              setIsReturnCoordinationOpen(false);
              setRecoveryVisitCode(visitCode);
              setIsClinicalRecoveryOpen(true);
            }}
            onEnrolled={(res) => {
              void refetch();
              setIsReturnCoordinationOpen(false);
              setUpdateNotice(
                `Đã cấp số khám kết luận ${res.ticket.queueNumber} cho ${res.visitCode} — BS ${res.assignedDoctorName}.`,
              );
            }}
          />
        )}

        {isClinicalRecoveryOpen && (
          <ClinicalRecoveryModal
            open
            initialVisitCode={recoveryVisitCode}
            onClose={() => setIsClinicalRecoveryOpen(false)}
            onApplied={(message) => {
              void refetch();
              setUpdateNotice(message);
            }}
          />
        )}

        {isJourneySlipOpen && (
          <Modal open onClose={() => setIsJourneySlipOpen(false)} maxWidth="max-w-2xl">
            <div className="p-6">
              <h2 className="mb-4 text-lg font-semibold text-ink">Phiếu hành trình khám</h2>
              <JourneySlipViewer />
            </div>
          </Modal>
        )}
      </div>
    </div>
  );
}
