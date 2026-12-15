import { useMemo } from 'react';

import { useServerToday } from '@/shared/hooks/use-server-today';
import { getHospitalTodayIso } from '@/shared/lib/hospital-date';

import type { ExaminationQueueQueryParams } from '../types/examination-queue.types';
import type { PatientSearchResultItem } from '../types/patient-search.types';
import type { QueueFilterState } from '../types/workbench.types';
import { buildExceptionRows } from '../utils/workbench-exceptions';
import {
  buildCheckInRows,
  buildPaymentRows,
  buildWorkbenchAppointments,
  flattenQueueEntries,
  hasUnpaidData,
} from '../utils/workbench-derive';
import { useExaminationQueue } from './use-examination-queue';
import {
  useReceptionDashboardSummary,
  useReceptionPatientSearch,
  useReceptionUpcomingAppointments,
  useWalkInCatalog,
} from './use-reception-api';

const QUEUE_PAGE_SIZE = 20;
const OVERVIEW_PAGE_SIZE = 100;

export function useReceptionWorkbench(filters: QueueFilterState, enabled = true) {
  const { now, todayLabel } = useServerToday();
  const todayIso = getHospitalTodayIso(now);
  const summaryQuery = useReceptionDashboardSummary(enabled);
  const appointmentsQuery = useReceptionUpcomingAppointments();
  const patientRowsQuery = useReceptionPatientSearch('', 'ALL', 1, 100);
  const catalogQuery = useWalkInCatalog();
  const overviewQuery = useExaminationQueue(
    { page: 1, pageSize: OVERVIEW_PAGE_SIZE, sort: 'checkin' },
    enabled,
  );

  const queueParams = useMemo<ExaminationQueueQueryParams>(() => {
    const params: ExaminationQueueQueryParams = {
      page: filters.page,
      pageSize: QUEUE_PAGE_SIZE,
      sort: 'default',
    };
    // Mặc định chỉ lượt đang xử lý; chọn trạng thái cụ thể (vd COMPLETED) thì bỏ activeOnly để tra cứu lượt đã xong.
    if (!filters.status || filters.status === 'ACTIVE') {
      params.activeOnly = true;
    } else {
      params.status = filters.status as ExaminationQueueQueryParams['status'];
    }
    if (filters.departmentId !== 'ALL') params.departmentId = Number(filters.departmentId);
    if (filters.servicePointId !== 'ALL') params.servicePointId = filters.servicePointId;
    return params;
  }, [filters]);
  const queueQuery = useExaminationQueue(queueParams, enabled);

  const overviewEntries = useMemo(
    () => flattenQueueEntries(overviewQuery.data),
    [overviewQuery.data],
  );
  const appointments = useMemo(
    () =>
      buildWorkbenchAppointments(
        appointmentsQuery.data?.items ?? [],
        (patientRowsQuery.data?.items ?? []) as PatientSearchResultItem[],
        now.getTime(),
        todayLabel,
      ),
    [appointmentsQuery.data?.items, patientRowsQuery.data?.items, now, todayLabel],
  );
  const checkInRows = useMemo(
    () => buildCheckInRows(appointments, overviewEntries, todayIso),
    [appointments, overviewEntries, todayIso],
  );
  const paymentRows = useMemo(() => buildPaymentRows(overviewEntries), [overviewEntries]);
  const exceptionRows = useMemo(
    () => buildExceptionRows(appointments, overviewEntries),
    [appointments, overviewEntries],
  );
  const payableDataAvailable = useMemo(() => hasUnpaidData(overviewEntries), [overviewEntries]);

  const departmentOptions = useMemo(
    () =>
      (catalogQuery.data?.departments ?? []).map((department) => ({
        id: department.id,
        name: department.name,
      })),
    [catalogQuery.data?.departments],
  );

  const roomOptions = useMemo(() => {
    const rooms = [
      ...(overviewQuery.data?.servicePoints ?? []),
      ...(queueQuery.data?.servicePoints ?? []),
    ].map((point) => ({
      servicePointId: point.servicePointId,
      roomCode: point.roomCode,
      roomName: point.roomName,
    }));
    const unique = new Map<string, { id: string; label: string }>();
    for (const room of rooms) {
      if (!unique.has(room.servicePointId)) {
        unique.set(room.servicePointId, {
          id: room.servicePointId,
          label: `${room.roomCode} • ${room.roomName}`,
        });
      }
    }
    return [...unique.values()];
  }, [overviewQuery.data?.servicePoints, queueQuery.data?.servicePoints]);

  const counts = {
    checkin: summaryQuery.data?.waitingCheckIn,
    payments: payableDataAvailable ? paymentRows.length : undefined,
    queue:
      queueQuery.data != null
        ? queueQuery.data.total + (queueQuery.data.unroutedEntries?.length ?? 0)
        : undefined,
    exceptions:
      appointmentsQuery.isSuccess && overviewQuery.isSuccess ? exceptionRows.length : undefined,
  };

  return {
    now,
    todayLabel,
    summaryQuery,
    appointmentsQuery,
    patientRowsQuery,
    catalogQuery,
    overviewQuery,
    queueQuery,
    overviewEntries,
    appointments,
    checkInRows,
    paymentRows,
    exceptionRows,
    payableDataAvailable,
    departmentOptions,
    roomOptions,
    counts,
    refresh: () => {
      void summaryQuery.refetch();
      void appointmentsQuery.refetch();
      void patientRowsQuery.refetch();
      void overviewQuery.refetch();
      void queueQuery.refetch();
    },
  };
}
