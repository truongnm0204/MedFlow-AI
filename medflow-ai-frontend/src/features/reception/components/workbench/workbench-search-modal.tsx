import { RefreshCw, UserPlus, Users } from 'lucide-react';
import { useState } from 'react';

import { useServerToday } from '@/shared/hooks/use-server-today';
import { getErrorMessage } from '@/shared/lib/get-error-message';
import { Alert } from '@/shared/ui/alert';
import { Button } from '@/shared/ui/button';
import { Modal } from '@/shared/ui/modal';
import { Pagination } from '@/shared/ui/pagination';
import { Spinner } from '@/shared/ui/spinner';

import { fetchReceptionAppointmentDetailApi } from '../../api/reception.api';
import { CheckInModal } from '../checkin-modal';
import { PatientSearchEmptyState } from '../patient-search-empty-state';
import { PatientSearchFilterBar } from '../patient-search-filter-bar';
import { PatientSearchResultTable } from '../patient-search-result-table';
import { useCheckInMutation, useReceptionPatientSearch } from '../../hooks/use-reception-api';
import type {
  CheckInFormData,
  CheckInSuccessResult,
  ScheduledCheckInAppointment,
} from '../../types/checkin.types';
import type { PatientSearchResultItem, SearchFilterTab } from '../../types/patient-search.types';
import { buildScheduledCheckInFromDetail } from '../../utils/appointment-detail';
import { toSearchCheckIn } from '../../utils/workbench-checkin';

interface WorkbenchSearchModalProps {
  open: boolean;
  initialTab?: SearchFilterTab;
  onClose: () => void;
  onChanged: () => void;
  onNotice: (message: string) => void;
  onWalkIn: (patientCode?: string) => void;
  onBookAppointment: () => void;
  /** Check-in chưa trả phí khám -> mở kết quả + bước thu phí ở trang cha. */
  onOpenCheckInResult: (result: CheckInSuccessResult, appointmentIdOrCode: string) => void;
}

export function WorkbenchSearchModal({
  open,
  initialTab = 'ALL',
  onClose,
  onChanged,
  onNotice,
  onWalkIn,
  onBookAppointment,
  onOpenCheckInResult,
}: WorkbenchSearchModalProps) {
  const { todayLabel } = useServerToday();
  const [query, setQuery] = useState('');
  const [activeTab, setActiveTab] = useState<SearchFilterTab>(initialTab);
  const [page, setPage] = useState(1);
  const [checkInAppointment, setCheckInAppointment] = useState<ScheduledCheckInAppointment | null>(
    null,
  );
  const [detailError, setDetailError] = useState<string | null>(null);
  const searchQuery = useReceptionPatientSearch(open ? query : '', activeTab, page, 20);
  const checkIn = useCheckInMutation();
  const patients = searchQuery.data?.items ?? [];
  const counts = searchQuery.data?.counts ?? {
    all: 0,
    hasAppointment: 0,
    checkedIn: 0,
    noAppointment: 0,
  };

  const openCheckIn = async (patient: PatientSearchResultItem) => {
    const fallback = toSearchCheckIn(patient, todayLabel);
    if (!fallback) return;
    setDetailError(null);
    try {
      const detail = await fetchReceptionAppointmentDetailApi(patient.todayAppointment!.id);
      setCheckInAppointment(buildScheduledCheckInFromDetail(detail, fallback));
    } catch (error) {
      setDetailError(getErrorMessage(error));
      setCheckInAppointment(fallback);
    }
  };

  const submitCheckIn = async (form: CheckInFormData): Promise<CheckInSuccessResult> => {
    if (!checkInAppointment) throw new Error('Không xác định được lịch hẹn cần tiếp nhận.');
    const result = await checkIn.mutateAsync({
      appointmentIdOrCode: String(checkInAppointment.appointmentId ?? checkInAppointment.id),
      form,
    });
    await searchQuery.refetch();
    onChanged();
    return result;
  };

  return (
    <>
      <Modal open={open} onClose={onClose} maxWidth="max-w-5xl">
        <div className="space-y-4 p-6">
          <div className="flex flex-wrap items-start justify-between gap-3 pr-6">
            <div>
              <h2 className="text-base font-bold text-ink">
                {activeTab === 'HAS_APPOINTMENT'
                  ? 'Lịch hẹn hôm nay'
                  : 'Tra cứu bệnh nhân & lịch hẹn'}
              </h2>
              <p className="text-xs text-sub">
                Tìm theo tên, mã bệnh nhân, CCCD hoặc số điện thoại.
              </p>
            </div>
            <Button variant="secondary" size="sm" type="button" onClick={() => onWalkIn()}>
              <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
              Khám vãng lai
            </Button>
          </div>

          <PatientSearchFilterBar
            query={query}
            onQueryChange={(value) => {
              setQuery(value);
              setPage(1);
            }}
            activeTab={activeTab}
            onTabChange={(tab) => {
              setActiveTab(tab);
              setPage(1);
            }}
            counts={counts}
          />

          {detailError ? <Alert tone="error">{detailError}</Alert> : null}
          {searchQuery.isPending ? (
            <div className="flex items-center justify-center gap-2 py-10 text-xs text-sub">
              <Spinner className="h-4 w-4" />
              Đang tải danh sách bệnh nhân...
            </div>
          ) : null}
          {searchQuery.isError ? (
            <div className="space-y-3">
              <Alert tone="error">{getErrorMessage(searchQuery.error)}</Alert>
              <Button variant="secondary" size="sm" onClick={() => void searchQuery.refetch()}>
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Thử lại
              </Button>
            </div>
          ) : null}
          {!searchQuery.isPending && !searchQuery.isError && patients.length === 0 ? (
            <PatientSearchEmptyState query={query} onClear={() => setQuery('')} />
          ) : null}
          {patients.length > 0 ? (
            <>
              <div className="flex items-center gap-2 text-xs text-sub">
                <Users className="h-4 w-4" aria-hidden="true" />
                {searchQuery.data?.totalCount ?? patients.length} bệnh nhân
              </div>
              <PatientSearchResultTable
                patients={patients}
                onSelectPatient={(patient) => onWalkIn(patient.patientCode)}
                onCheckInPatient={(patient) => void openCheckIn(patient)}
                onWalkInPatient={(patient) => onWalkIn(patient.patientCode)}
                onBookAppointment={onBookAppointment}
              />
              <Pagination
                totalItems={searchQuery.data?.totalCount ?? patients.length}
                currentPage={page}
                pageSize={20}
                onPageChange={setPage}
                itemLabel="bệnh nhân"
                pageSizeOptions={[20]}
              />
            </>
          ) : null}
        </div>
      </Modal>

      <CheckInModal
        isOpen={Boolean(checkInAppointment)}
        onClose={() => {
          setCheckInAppointment(null);
          setDetailError(null);
        }}
        appointment={checkInAppointment}
        onSubmit={submitCheckIn}
        onSuccess={(result) => {
          const appointmentIdOrCode = String(
            checkInAppointment?.appointmentId ?? checkInAppointment?.id ?? '',
          );
          setCheckInAppointment(null);
          onNotice(`Đã check-in cho ${result.patientName ?? 'bệnh nhân'}.`);
          if (result.isExaminationFeePaid !== true && appointmentIdOrCode) {
            onOpenCheckInResult(result, appointmentIdOrCode);
          }
        }}
      />
    </>
  );
}
