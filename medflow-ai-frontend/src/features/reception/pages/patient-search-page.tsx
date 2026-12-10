import { ArrowLeft, RefreshCw, UserPlus, Users } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';

import { useLogout } from '@/features/auth/hooks/use-auth';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { useServerToday } from '@/shared/hooks/use-server-today';
import { getErrorMessage } from '@/shared/lib/get-error-message';
import { Alert } from '@/shared/ui/alert';
import { Button } from '@/shared/ui/button';
import { Pagination } from '@/shared/ui/pagination';
import { Spinner } from '@/shared/ui/spinner';

import { CheckInModal } from '../components/checkin-modal';
import { PatientSearchEmptyState } from '../components/patient-search-empty-state';
import { PatientSearchFilterBar } from '../components/patient-search-filter-bar';
import { PatientSearchResultTable } from '../components/patient-search-result-table';
import { ReceptionSidebar } from '../components/reception-sidebar';
import { useCheckInMutation, useReceptionPatientSearch } from '../hooks/use-reception-api';
import { fetchReceptionAppointmentDetailApi } from '../api/reception.api';
import type { PatientSearchResultItem, SearchFilterTab } from '../types/patient-search.types';
import type {
  CheckInFormData,
  CheckInSuccessResult,
  ScheduledCheckInAppointment,
} from '../types/checkin.types';
import { buildScheduledCheckInFromDetail } from '../utils/appointment-detail';

const VALID_TABS: readonly SearchFilterTab[] = [
  'ALL',
  'HAS_APPOINTMENT',
  'CHECKED_IN',
  'NO_APPOINTMENT',
];

type PatientSearchView = 'check-in' | 'patients' | 'appointments';

function resolvePatientSearchView(rawView: string | null): PatientSearchView | null {
  if (rawView === 'check-in' || rawView === 'patients' || rawView === 'appointments') {
    return rawView;
  }
  return null;
}

function resolveInitialTab(rawTab: string | null, view: PatientSearchView | null): SearchFilterTab {
  if (rawTab && (VALID_TABS as readonly string[]).includes(rawTab)) {
    return rawTab as SearchFilterTab;
  }
  if (view === 'check-in' || view === 'appointments') {
    return 'HAS_APPOINTMENT';
  }
  return 'ALL';
}

export function PatientSearchPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const user = useAuthStore((s) => s.user);
  const logout = useLogout();

  const view = resolvePatientSearchView(searchParams.get('view'));
  const activeTab = resolveInitialTab(searchParams.get('tab'), view);
  const urlQuery = searchParams.get('query') ?? '';

  const [query, setQuery] = useState(urlQuery);
  const [prevUrlQuery, setPrevUrlQuery] = useState(urlQuery);
  const [prevView, setPrevView] = useState<PatientSearchView | null>(view);
  const [page, setPage] = useState(1);
  if (urlQuery !== prevUrlQuery) {
    setPrevUrlQuery(urlQuery);
    setQuery(urlQuery);
    setPage(1);
  }
  if (view !== prevView) {
    setPrevView(view);
    setPage(1);
  }
  const [pageSize, setPageSize] = useState(20);
  const [checkInAppointment, setCheckInAppointment] = useState<ScheduledCheckInAppointment | null>(
    null,
  );
  const [checkInDetailError, setCheckInDetailError] = useState<string | null>(null);
  const { todayLabel } = useServerToday();

  const headerTitle =
    view === 'check-in'
      ? 'Check-in & Tiếp nhận'
      : view === 'appointments'
        ? 'Lịch hẹn hôm nay'
        : view === 'patients'
          ? 'Hồ sơ bệnh nhân'
          : 'Tra cứu Bệnh nhân & Lịch hẹn';

  const headerSubtitle =
    view === 'check-in'
      ? `Tiếp nhận bệnh nhân đặt lịch hẹn hoặc khám vãng lai ngày ${todayLabel}`
      : view === 'appointments'
        ? `Danh sách bệnh nhân có lịch hẹn khám ngày ${todayLabel}`
        : `Hôm nay, ${todayLabel}`;

  const searchQuery = useReceptionPatientSearch(query, activeTab, page, pageSize);
  const checkIn = useCheckInMutation();

  const patients = searchQuery.data?.items ?? [];
  const totalCount = searchQuery.data?.totalCount ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const counts = searchQuery.data?.counts ?? {
    all: 0,
    hasAppointment: 0,
    checkedIn: 0,
    noAppointment: 0,
  };

  const handlePageChange = (nextPage: number) => {
    setPage(Math.min(Math.max(nextPage, 1), totalPages));
  };

  const handleQueryChange = (nextQuery: string) => {
    setQuery(nextQuery);
    setPage(1);
  };

  const handleTabChange = (nextTab: SearchFilterTab) => {
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('tab', nextTab);
    setSearchParams(nextParams, { replace: true });
    setPage(1);
  };

  const handlePageSizeChange = (nextPageSize: number) => {
    setPageSize(nextPageSize);
    setPage(1);
  };

  const buildCheckInFallback = (
    patient: PatientSearchResultItem,
  ): ScheduledCheckInAppointment | null => {
    const appointment = patient.todayAppointment;
    if (!appointment) return null;
    const birthYear = Number.parseInt(patient.dateOfBirth.slice(0, 4), 10);
    return {
      id: patient.id,
      appointmentId: Number(appointment.id),
      appointmentCode: `#${appointment.id}`,
      patientCode: patient.patientCode,
      patientName: patient.fullName,
      gender: patient.gender,
      birthYear: Number.isFinite(birthYear) ? birthYear : 0,
      identityCard: patient.identityCard,
      dateOfBirth: patient.dateOfBirth || null,
      phoneNumber: patient.phoneNumber,
      doctorName: appointment.doctorName,
      department: appointment.department,
      roomName: appointment.roomName,
      time: appointment.time,
      date: todayLabel,
      status: appointment.status === 'CHECKED_IN' ? 'CHECKED_IN' : 'BOOKED',
      appointmentDate: appointment.appointmentDate ?? null,
      scheduledAt: appointment.scheduledAt ?? null,
      timeRange: appointment.timeRange ?? appointment.time,
      lateAfter: appointment.lateAfter,
      slotEndsAt: appointment.slotEndsAt,
      checkInOpensAt: appointment.checkInOpensAt,
    };
  };

  /** Mở check-in với chi tiết lịch hẹn (Reason/DOB/ScheduledAt/TimeRange); lỗi mạng thì dùng dữ liệu danh sách. */
  const handleOpenCheckIn = async (patient: PatientSearchResultItem) => {
    const fallback = buildCheckInFallback(patient);
    if (!fallback || !patient.todayAppointment) return;

    setCheckInDetailError(null);
    try {
      const detail = await fetchReceptionAppointmentDetailApi(patient.todayAppointment.id);
      setCheckInAppointment(buildScheduledCheckInFromDetail(detail, fallback));
    } catch (error) {
      setCheckInDetailError(getErrorMessage(error));
      setCheckInAppointment(fallback);
    }
  };

  const handleSubmitCheckIn = async (form: CheckInFormData): Promise<CheckInSuccessResult> => {
    if (!checkInAppointment) throw new Error('Không xác định được lịch hẹn cần tiếp nhận.');
    const result = await checkIn.mutateAsync({
      appointmentIdOrCode: String(checkInAppointment.appointmentId ?? checkInAppointment.id),
      form,
    });
    await searchQuery.refetch();
    return result;
  };

  const handleWalkInPatient = (patient: PatientSearchResultItem) => {
    navigate(`/reception/walk-in?patientCode=${encodeURIComponent(patient.patientCode)}`);
  };

  const handleBookAppointment = () => {
    navigate('/booking');
  };

  const handleCheckInSuccess = (result: CheckInSuccessResult) => {
    setCheckInAppointment(null);
    setCheckInDetailError(null);
    if (result.visitCode) {
      navigate(`/reception/routing?visitId=${encodeURIComponent(result.visitCode)}`);
    }
  };

  return (
    <div className="flex min-h-screen bg-canvas font-sans text-ink antialiased">
      <ReceptionSidebar />

      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-16 bg-white border-b border-slate-200 px-6 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => navigate('/reception')}
              aria-label="Quay lại dashboard tiếp đón"
              className="p-2 rounded-xl text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors"
            >
              <ArrowLeft className="w-5 h-5" aria-hidden="true" />
            </button>
            <div>
              <h1 className="text-sm font-bold text-slate-900">{headerTitle}</h1>
              <div className="text-[11px] text-slate-500">{headerSubtitle}</div>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => navigate('/reception/walk-in')}
              className="gap-2"
            >
              <UserPlus className="w-4 h-4" aria-hidden="true" />
              Khám vãng lai
            </Button>
            <div className="flex items-center gap-2.5 pl-3 border-l border-slate-200">
              <div className="w-9 h-9 rounded-full bg-emerald-100 border border-emerald-200 text-emerald-700 flex items-center justify-center font-bold text-xs">
                {(user?.fullName ?? 'LT').slice(0, 2).toUpperCase()}
              </div>
              <div className="text-right">
                <div className="text-xs font-bold text-slate-800">
                  {user?.fullName ?? 'Nhân viên tiếp đón'}
                </div>
                <button
                  type="button"
                  onClick={() => logout.mutate()}
                  className="text-[10px] text-slate-400 hover:text-rose-600 transition-colors"
                >
                  Đăng xuất
                </button>
              </div>
            </div>
          </div>
        </header>

        <main className="flex-1 p-6 space-y-5 max-w-7xl w-full mx-auto">
          <PatientSearchFilterBar
            query={query}
            onQueryChange={handleQueryChange}
            activeTab={activeTab}
            onTabChange={handleTabChange}
            counts={counts}
          />

          {checkInDetailError ? <Alert tone="error">{checkInDetailError}</Alert> : null}

          {searchQuery.isPending ? (
            <div className="flex items-center justify-center gap-2 py-16 text-xs text-sub">
              <Spinner className="h-4 w-4" />
              Đang tải danh sách bệnh nhân...
            </div>
          ) : null}

          {searchQuery.isError ? (
            <div className="space-y-3">
              <Alert tone="error">{getErrorMessage(searchQuery.error)}</Alert>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void searchQuery.refetch()}
                loading={searchQuery.isFetching}
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Thử lại
              </Button>
            </div>
          ) : null}

          {!searchQuery.isPending && !searchQuery.isError && patients.length === 0 ? (
            <PatientSearchEmptyState query={query} onClear={() => handleQueryChange('')} />
          ) : null}

          {patients.length > 0 ? (
            <>
              <div className="flex items-center gap-2 text-xs text-sub">
                <Users className="h-4 w-4" aria-hidden="true" />
                {searchQuery.data?.totalCount ?? patients.length} bệnh nhân
              </div>
              <PatientSearchResultTable
                patients={patients}
                onSelectPatient={(patient) =>
                  navigate(
                    `/reception/walk-in?patientCode=${encodeURIComponent(patient.patientCode)}`,
                  )
                }
                onCheckInPatient={(patient) => {
                  void handleOpenCheckIn(patient);
                }}
                onWalkInPatient={handleWalkInPatient}
                onBookAppointment={handleBookAppointment}
              />
              <Pagination
                totalItems={totalCount}
                currentPage={page}
                pageSize={pageSize}
                onPageChange={handlePageChange}
                onPageSizeChange={handlePageSizeChange}
                itemLabel="bệnh nhân"
                pageSizeOptions={[10, 20, 50, 100]}
                className="rounded-xl border border-slate-200 shadow-2xs"
              />
            </>
          ) : null}
        </main>
      </div>

      <CheckInModal
        isOpen={Boolean(checkInAppointment)}
        onClose={() => {
          setCheckInAppointment(null);
          setCheckInDetailError(null);
        }}
        appointment={checkInAppointment}
        onSubmit={handleSubmitCheckIn}
        onSuccess={handleCheckInSuccess}
      />
    </div>
  );
}
