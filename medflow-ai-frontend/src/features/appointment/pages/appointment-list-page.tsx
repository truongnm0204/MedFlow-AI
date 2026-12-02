import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AlertCircle, ChevronRight, Home, PlusCircle, RotateCcw } from 'lucide-react';

import { AppHeader } from '@/shared/components/layout/app-header';
import { PatientFooter } from '@/shared/components/layout/patient-footer';
import { resolveDoctorCapacityError } from '@/shared/lib/doctor-capacity-error';
import { getErrorMessage } from '@/shared/lib/get-error-message';
import { toast } from '@/shared/ui/toast';

import { AppointmentCancelModal } from '../components/appointment-cancel-modal';
import { AppointmentCard } from '../components/appointment-card';
import { AppointmentEmptyState } from '../components/appointment-empty-state';
import { AppointmentFilterBar } from '../components/appointment-filter-bar';
import { AppointmentQuickViewModal } from '../components/appointment-quick-view-modal';
import { AppointmentReminderBanner } from '../components/appointment-reminder-banner';
import { AppointmentRescheduleModal } from '../components/appointment-reschedule-modal';
import { AppointmentSkeletonList } from '../components/appointment-skeleton-list';
import { AppointmentTipBanner } from '../components/appointment-tip-banner';
import { MOCK_APPOINTMENT_MEMBERS } from '../data/appointment-list-mock';
import {
  useCancelAppointmentMutation,
  useRescheduleAppointmentMutation,
} from '../hooks/use-appointment-detail';
import { useAppointmentListQuery } from '../hooks/use-appointment-list';
import { useBookingStore } from '../store/booking.store';
import type {
  AppointmentListFilterParams,
  AppointmentListItem,
  AppointmentTabGroup,
} from '../types/appointment-list.types';

export function AppointmentListPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const prepareRebook = useBookingStore((s) => s.prepareRebook);

  const initialMemberId = searchParams.get('memberId') ?? 'ALL';
  const initialTab = (searchParams.get('tab') as AppointmentTabGroup | null) ?? 'ALL';

  const [filters, setFilters] = useState<AppointmentListFilterParams>({
    memberId: initialMemberId,
    tab: initialTab,
    keyword: '',
    dateFrom: '',
    dateTo: '',
    page: 1,
    pageSize: 10,
  });

  const [selectedTicketAppointment, setSelectedTicketAppointment] =
    useState<AppointmentListItem | null>(null);
  const [selectedRescheduleAppointment, setSelectedRescheduleAppointment] =
    useState<AppointmentListItem | null>(null);
  const [selectedCancelAppointment, setSelectedCancelAppointment] =
    useState<AppointmentListItem | null>(null);
  const [actionBannerMessage, setActionBannerMessage] = useState<string | null>(null);

  const { data, isLoading, isError, error, refetch } = useAppointmentListQuery(filters);
  const rescheduleMutation = useRescheduleAppointmentMutation();
  const cancelMutation = useCancelAppointmentMutation();
  const appointments = data?.items ?? [];
  const memberCounts =
    data?.memberCounts ??
    MOCK_APPOINTMENT_MEMBERS.map((m) => ({
      ...m,
      appointmentCount: 0,
    }));
  const totalAllMembersCount = data?.totalAllMembersCount ?? 0;
  const tabCounts = data?.tabCounts ?? {
    all: 0,
    upcoming: 0,
    completed: 0,
    cancelled: 0,
  };

  const hasActiveFilters = Boolean(
    (filters.memberId && filters.memberId !== 'ALL') ||
    (filters.tab && filters.tab !== 'ALL') ||
    filters.keyword ||
    filters.dateFrom ||
    filters.dateTo,
  );

  const handleSelectMember = (memberId: string) => {
    setActionBannerMessage(null);
    setFilters((prev) => ({
      ...prev,
      memberId,
      page: 1,
    }));
  };

  const handleSelectTab = (tab: AppointmentTabGroup) => {
    setActionBannerMessage(null);
    setFilters((prev) => ({
      ...prev,
      tab,
      page: 1,
    }));
  };

  const handleApplySearchAndDate = ({
    keyword,
    dateFrom,
    dateTo,
  }: {
    keyword: string;
    dateFrom: string;
    dateTo: string;
  }) => {
    setActionBannerMessage(null);
    setFilters((prev) => ({
      ...prev,
      keyword,
      dateFrom,
      dateTo,
      page: 1,
    }));
  };

  const handleResetFilters = () => {
    setActionBannerMessage(null);
    setFilters({
      memberId: 'ALL',
      tab: 'ALL',
      keyword: '',
      dateFrom: '',
      dateTo: '',
      page: 1,
      pageSize: 10,
    });
  };

  const handleReschedule = (appointment: AppointmentListItem) => {
    prepareRebook({
      doctorId: appointment.doctorId,
      serviceId: appointment.serviceId,
      serviceName: appointment.serviceName,
      patientId: appointment.patientId,
    });
    setActionBannerMessage(null);
    setSelectedRescheduleAppointment(appointment);
  };

  const handleCancelRequest = (appointment: AppointmentListItem) => {
    setActionBannerMessage(null);
    setSelectedCancelAppointment(appointment);
  };

  const handleConfirmReschedule = (payload: { targetSlotId: string; rescheduleNote?: string }) => {
    if (!selectedRescheduleAppointment) return;

    rescheduleMutation.mutate(
      {
        appointmentId: selectedRescheduleAppointment.id,
        targetSlotId: payload.targetSlotId,
        rescheduleNote: payload.rescheduleNote,
      },
      {
        onSuccess: (updated) => {
          setSelectedRescheduleAppointment(null);
          setActionBannerMessage(
            `Đổi lịch khám thành công sang mã #${updated.appointmentCode} (${updated.scheduledTimeRange} • ${updated.scheduledDateFullLabel}).`,
          );
          toast.success('Đổi lịch khám thành công sang khung giờ mới.');
          void refetch();
        },
        onError: (err) => {
          setSelectedRescheduleAppointment(null);
          const errMsg =
            resolveDoctorCapacityError(err) ??
            getErrorMessage(err, 'Không thể đổi lịch khám lúc này.');
          setActionBannerMessage(errMsg);
          toast.error(errMsg);
        },
      },
    );
  };

  const handleConfirmCancel = (cancellationReason: string) => {
    if (!selectedCancelAppointment) return;
    const targetCode = selectedCancelAppointment.appointmentCode;

    cancelMutation.mutate(
      {
        appointmentId: selectedCancelAppointment.id,
        cancellationReason,
      },
      {
        onSuccess: () => {
          setSelectedCancelAppointment(null);
          setActionBannerMessage(
            `Lịch hẹn #${targetCode} đã được hủy và giải phóng slot thành công.`,
          );
          toast.success('Đã hủy lịch hẹn và giải phóng khung giờ khám thành công.');
          void refetch();
        },
        onError: (err) => {
          setSelectedCancelAppointment(null);
          const errMsg = getErrorMessage(err, 'Không thể hủy lịch hẹn lúc này.');
          setActionBannerMessage(errMsg);
          toast.error(errMsg);
        },
      },
    );
  };
  const handleRebookSpecialty = (appointment: AppointmentListItem) => {
    prepareRebook({
      doctorId: appointment.doctorId,
      serviceId: appointment.serviceId,
      serviceName: appointment.serviceName,
      patientId: appointment.patientId,
    });
    if (!appointment.doctorId?.trim() && appointment.serviceId?.trim()) {
      navigate(`/appointment/services/${encodeURIComponent(appointment.serviceId)}/booking`);
      return;
    }
    navigate(`/appointment/doctors?specialty=${encodeURIComponent(appointment.specialtyId)}`);
  };

  return (
    <div className="flex min-h-screen flex-col bg-canvas font-sans text-ink antialiased">
      <AppHeader />

      <main className="flex-1 pt-5 pb-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          {/* Breadcrumb */}
          <nav aria-label="Breadcrumb" className="mb-4 flex items-center gap-2 text-xs text-sub">
            <Link to="/" className="flex items-center gap-1.5 transition-colors hover:text-primary">
              <Home className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Trang chủ</span>
            </Link>
            <ChevronRight className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            <span className="font-semibold text-ink">Lịch hẹn của tôi</span>
          </nav>

          {/* Page Heading & Primary CTA (Figma 17:676) */}
          <div className="mb-6 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-ink sm:text-3xl">
                Lịch Hẹn Của Tôi
              </h1>
              <p className="mt-1 text-xs leading-relaxed text-sub sm:text-sm">
                Quản lý, tra cứu và theo dõi danh sách lịch khám ngoại trú tự nguyện của bạn và
                người thân trong gia đình.
              </p>
            </div>

            <Link
              to="/booking"
              className="inline-flex w-fit items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-xs font-bold text-white shadow-sm transition-colors hover:bg-primary-dark"
            >
              <PlusCircle className="h-4 w-4" aria-hidden="true" />
              <span>+ Đặt lịch khám mới</span>
            </Link>
          </div>

          {/* Upcoming Appointment Reminder Banner (UC17 — driven by active Appointment state, independent of ReadAt) */}
          <AppointmentReminderBanner className="mb-6" />

          {/* Member Filter, Search Form & Status Tabs */}
          <AppointmentFilterBar
            filters={filters}
            memberCounts={memberCounts}
            totalAllMembersCount={totalAllMembersCount}
            tabCounts={tabCounts}
            onSelectMember={handleSelectMember}
            onSelectTab={handleSelectTab}
            onApplySearchAndDate={handleApplySearchAndDate}
            onResetFilters={handleResetFilters}
          />

          {/* Action Info Banner */}
          {actionBannerMessage && (
            <div
              role="status"
              className="mb-5 flex items-center justify-between gap-3 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-xs font-medium text-sky-900"
            >
              <span>{actionBannerMessage}</span>
              <button
                type="button"
                onClick={() => setActionBannerMessage(null)}
                className="font-bold text-primary hover:underline"
              >
                Đóng
              </button>
            </div>
          )}

          {/* Error State */}
          {isError && (
            <div
              role="alert"
              className="mb-6 flex flex-col items-start justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-5 text-xs text-rose-800 sm:flex-row sm:items-center"
            >
              <div className="flex items-center gap-2.5">
                <AlertCircle className="h-5 w-5 shrink-0 text-rose-600" aria-hidden="true" />
                <div>
                  <p className="font-bold text-rose-900">Không thể tải danh sách lịch hẹn</p>
                  <p className="mt-0.5">
                    {getErrorMessage(error, 'Đã xảy ra lỗi khi kết nối máy chủ lịch hẹn.')}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => refetch()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-bold text-white transition-colors hover:bg-rose-700"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Thử lại</span>
              </button>
            </div>
          )}

          {/* Main Appointment Cards List / Loading / Empty */}
          {isLoading ? (
            <AppointmentSkeletonList />
          ) : !isError && appointments.length === 0 ? (
            <AppointmentEmptyState
              hasActiveFilters={hasActiveFilters}
              onResetFilters={handleResetFilters}
            />
          ) : (
            !isError && (
              <div className="space-y-4">
                {appointments.map((apt) => (
                  <AppointmentCard
                    key={apt.id}
                    appointment={apt}
                    onViewTicketModal={(item) => setSelectedTicketAppointment(item)}
                    onViewDetail={(item) => navigate(`/appointments/${item.appointmentCode}`)}
                    onReschedule={handleReschedule}
                    onCancelRequest={handleCancelRequest}
                    onRebookSpecialty={handleRebookSpecialty}
                    onBookNew={() => navigate('/booking')}
                    onViewJourney={(item) => {
                      const visitIdOrCode = item.journey?.visitCode ?? item.visitCode ?? '';
                      if (!visitIdOrCode.trim()) return;
                      navigate(
                        `/patient/visits/${encodeURIComponent(visitIdOrCode.trim())}/timeline`,
                      );
                    }}
                  />
                ))}
              </div>
            )
          )}

          {/* Bottom Fast Reception Tip Banner (Figma 17:676) */}
          <AppointmentTipBanner />
        </div>
      </main>

      <PatientFooter />

      <AppointmentQuickViewModal
        appointment={selectedTicketAppointment}
        onClose={() => setSelectedTicketAppointment(null)}
      />

      <AppointmentRescheduleModal
        appointment={selectedRescheduleAppointment}
        isSubmitting={rescheduleMutation.isPending}
        onClose={() => setSelectedRescheduleAppointment(null)}
        onConfirmReschedule={handleConfirmReschedule}
      />

      <AppointmentCancelModal
        appointment={selectedCancelAppointment}
        isSubmitting={cancelMutation.isPending}
        onClose={() => setSelectedCancelAppointment(null)}
        onConfirmCancel={handleConfirmCancel}
      />
    </div>
  );
}
