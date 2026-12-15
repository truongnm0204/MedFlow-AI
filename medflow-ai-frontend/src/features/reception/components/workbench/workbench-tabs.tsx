import { RoleQueueList, type RoleQueueTab } from '@/shared/components/journey';

import type {
  ExaminationQueueEntryDto,
  ExaminationQueueResponseDto,
  ServicePointQueueDto,
} from '../../types/examination-queue.types';
import type {
  QueueFilterState,
  WorkbenchAppointment,
  WorkbenchEntry,
  WorkbenchException,
  WorkbenchTabId,
} from '../../types/workbench.types';
import { CheckInTab } from './checkin-tab';
import { ExceptionsTab } from './exceptions-tab';
import { PaymentsTab } from './payments-tab';
import { QueueTab } from './queue-tab';

interface WorkbenchTabsPanelProps {
  tabs: RoleQueueTab[];
  activeTab: WorkbenchTabId;
  onTabChange: (id: string) => void;
  onRetry: () => void;
  checkInRows: WorkbenchAppointment[];
  checkInLoading: boolean;
  checkInError?: string | null;
  paymentRows: WorkbenchEntry[];
  payableDataAvailable: boolean;
  overviewLoading: boolean;
  overviewError?: string | null;
  queueData: ExaminationQueueResponseDto | undefined;
  queueLoading: boolean;
  queueError?: string | null;
  exceptions: WorkbenchException[];
  filters: QueueFilterState;
  departmentOptions: Array<{ id: string; name: string }>;
  roomOptions: Array<{ id: string; label: string }>;
  onFilterChange: (patch: Partial<QueueFilterState>) => void;
  onPageChange: (page: number) => void;
  onOpenAppointment: (row: WorkbenchAppointment) => void;
  onOpenPayment: (row: WorkbenchEntry) => void;
  onOpenQueue: (entry: ExaminationQueueEntryDto, servicePoint: ServicePointQueueDto | null) => void;
  onOpenException: (row: WorkbenchException) => void;
}

export function WorkbenchTabsPanel({
  tabs,
  activeTab,
  onTabChange,
  onRetry,
  checkInRows,
  checkInLoading,
  checkInError,
  paymentRows,
  payableDataAvailable,
  overviewLoading,
  overviewError,
  queueData,
  queueLoading,
  queueError,
  exceptions,
  filters,
  departmentOptions,
  roomOptions,
  onFilterChange,
  onPageChange,
  onOpenAppointment,
  onOpenPayment,
  onOpenQueue,
  onOpenException,
}: WorkbenchTabsPanelProps) {
  return (
    <RoleQueueList tabs={tabs} activeTab={activeTab} onTabChange={onTabChange}>
      {activeTab === 'checkin' ? (
        <CheckInTab
          rows={checkInRows}
          loading={checkInLoading}
          errorText={checkInError}
          onRetry={onRetry}
          onOpen={onOpenAppointment}
        />
      ) : null}
      {activeTab === 'payments' ? (
        <PaymentsTab
          rows={paymentRows}
          payableDataAvailable={payableDataAvailable}
          loading={overviewLoading}
          errorText={overviewError}
          onRetry={onRetry}
          onOpen={onOpenPayment}
        />
      ) : null}
      {activeTab === 'queue' ? (
        <QueueTab
          data={queueData}
          loading={queueLoading}
          errorText={queueError}
          onRetry={onRetry}
          filters={filters}
          departmentOptions={departmentOptions}
          roomOptions={roomOptions}
          onFilterChange={onFilterChange}
          onPageChange={onPageChange}
          onOpen={onOpenQueue}
        />
      ) : null}
      {activeTab === 'exceptions' ? (
        <ExceptionsTab
          rows={exceptions}
          loading={overviewLoading}
          errorText={overviewError}
          onRetry={onRetry}
          onOpen={onOpenException}
        />
      ) : null}
    </RoleQueueList>
  );
}
