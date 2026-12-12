import { CalendarClock, RefreshCw, UserCheck, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { useLogout } from '@/features/auth/hooks/use-auth';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { useServerToday } from '@/shared/hooks/use-server-today';
import { getErrorMessage } from '@/shared/lib/get-error-message';
import { Alert } from '@/shared/ui/alert';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Spinner } from '@/shared/ui/spinner';

import { fetchReceptionAppointmentDetailApi } from '../api/reception.api';
import { CheckInModal } from '../components/checkin-modal';
import { CheckInResultModal } from '../components/checkin-result-modal';
import { ReceptionSidebar } from '../components/reception-sidebar';
import { useCheckInMutation, useReceptionUpcomingAppointments } from '../hooks/use-reception-api';
import type {
  CheckInFormData,
  CheckInSuccessResult,
  ScheduledCheckInAppointment,
} from '../types/checkin.types';
import type { ReceptionUpcomingAppointment } from '../types/reception.types';
import { buildScheduledCheckInFromDetail } from '../utils/appointment-detail';

const STATUS_LABELS: Record<string, { label: string; tone: 'sky' | 'emerald' | 'rose' | 'amber' }> =
  {
    BOOKED: { label: 'Chờ check-in', tone: 'sky' },
    CHECKED_IN: { label: 'Đã check-in', tone: 'emerald' },
    IN_CONSULTATION: { label: 'Đang khám', tone: 'amber' },
    CANCELLED: { label: 'Đã huỷ', tone: 'rose' },
  };

function formatTime(iso: string | null): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return '—';
  return parsed.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
}

/** Lịch hẹn trong ngày của cơ sở — `GET /reception/upcoming-appointments?days=1`. */
export function ReceptionAppointmentsPage() {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const logout = useLogout();
  const { todayLabel } = useServerToday();

  const appointmentsQuery = useReceptionUpcomingAppointments(1);
  const checkIn = useCheckInMutation();

  const [checkInAppointment, setCheckInAppointment] = useState<ScheduledCheckInAppointment | null>(
    null,
  );
  const [checkInDetailError, setCheckInDetailError] = useState<string | null>(null);
  const [checkInResult, setCheckInResult] = useState<CheckInSuccessResult | null>(null);
  const [checkInResultIdOrCode, setCheckInResultIdOrCode] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const items = appointmentsQuery.data?.items ?? [];
  const bookableItems = items.filter((item) => item.status !== 'CANCELLED');

  const buildFallback = (item: ReceptionUpcomingAppointment): ScheduledCheckInAppointment => ({
    id: String(item.appointmentId),
    appointmentId: item.appointmentId,
    appointmentCode: item.appointmentCode ?? `#${item.appointmentId}`,
    patientCode: item.patientCode,
    patientName: item.patientName,
    gender: 'OTHER',
    birthYear: 0,
    identityCard: '',
    phoneNumber: item.phone ?? '',
    doctorName: item.doctorName ?? '',
    department: item.departmentName ?? '',
    roomName: item.roomName ?? '',
    time: formatTime(item.scheduledAt),
    date: todayLabel,
    status: item.status === 'CHECKED_IN' ? 'CHECKED_IN' : 'BOOKED',
    scheduledAt: item.scheduledAt,
  });

  /** Mở check-in với chi tiết lịch hẹn (Reason/DOB/ScheduledAt/TimeRange); lỗi mạng thì dùng dữ liệu danh sách. */
  const handleOpenCheckIn = async (item: ReceptionUpcomingAppointment) => {
    const fallback = buildFallback(item);
    setCheckInDetailError(null);
    try {
      const detail = await fetchReceptionAppointmentDetailApi(item.appointmentId);
      setCheckInAppointment(buildScheduledCheckInFromDetail(detail, fallback));
    } catch (error) {
      setCheckInDetailError(getErrorMessage(error));
      setCheckInAppointment(fallback);
    }
  };

  const handleSubmitCheckIn = async (form: CheckInFormData): Promise<CheckInSuccessResult> => {
    if (!checkInAppointment) throw new Error('Không xác định được lịch hẹn cần tiếp nhận.');
    return checkIn.mutateAsync({
      appointmentIdOrCode: String(checkInAppointment.appointmentId ?? checkInAppointment.id),
      form,
    });
  };

  const handleCheckInSuccess = (result: CheckInSuccessResult) => {
    setNotice(
      result.ticketNo
        ? `Đã check-in cho ${result.patientName} — STT ${result.ticketNo}.`
        : `Đã check-in cho ${result.patientName} — chờ thanh toán phí khám để cấp STT.`,
    );
    const checkedInIdOrCode = checkInAppointment
      ? String(checkInAppointment.appointmentId ?? checkInAppointment.id)
      : null;
    setCheckInResultIdOrCode(checkedInIdOrCode);
    setCheckInAppointment(null);
    setCheckInDetailError(null);
    void appointmentsQuery.refetch();
    if (result.isExaminationFeePaid !== true) {
      setCheckInResult(result);
    }
  };

  const handleGoToRouting = (result: CheckInSuccessResult) => {
    const visitIdOrCode = result.visitCode ?? result.visitId;
    setCheckInResult(null);
    if (visitIdOrCode) {
      navigate(`/reception/routing?visitId=${encodeURIComponent(visitIdOrCode)}`);
    }
  };

  return (
    <div className="flex min-h-screen bg-canvas font-sans text-ink antialiased">
      <ReceptionSidebar />

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 items-center justify-between border-b border-slate-200 bg-white px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-50 text-sky-600">
              <CalendarClock className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <div className="text-sm font-bold text-slate-900">Lịch hẹn hôm nay</div>
              <div className="text-[11px] text-slate-500">
                Hôm nay, {todayLabel} — lịch hẹn của cơ sở tiếp đón
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void appointmentsQuery.refetch()}
              loading={appointmentsQuery.isFetching}
              className="gap-2"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Làm mới
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => navigate('/reception/walk-in')}
              className="gap-2"
            >
              <UserPlus className="h-4 w-4" aria-hidden="true" />
              Khám vãng lai
            </Button>
            <div className="flex items-center gap-2.5 border-l border-slate-200 pl-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-full border border-emerald-200 bg-emerald-100 text-xs font-bold text-emerald-700">
                {(user?.fullName ?? 'LT').slice(0, 2).toUpperCase()}
              </div>
              <div className="text-right">
                <div className="text-xs font-bold text-slate-800">
                  {user?.fullName ?? 'Nhân viên tiếp đón'}
                </div>
                <button
                  type="button"
                  onClick={() => logout.mutate()}
                  className="text-[10px] text-slate-400 transition-colors hover:text-rose-600"
                >
                  Đăng xuất
                </button>
              </div>
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 space-y-4 p-6">
          {notice ? (
            <div
              role="status"
              className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-800"
            >
              <span>{notice}</span>
              <button
                type="button"
                onClick={() => setNotice(null)}
                className="text-[11px] font-bold text-emerald-700 hover:underline"
              >
                Đóng
              </button>
            </div>
          ) : null}
          {checkInDetailError ? <Alert tone="error">{checkInDetailError}</Alert> : null}

          {appointmentsQuery.isPending ? (
            <div
              role="status"
              className="flex items-center justify-center gap-2 rounded-xl border border-border bg-white px-4 py-16 text-xs font-medium text-sub"
            >
              <Spinner className="h-4 w-4" />
              Đang tải lịch hẹn hôm nay...
            </div>
          ) : null}

          {appointmentsQuery.isError ? (
            <div className="space-y-3">
              <Alert tone="error">{getErrorMessage(appointmentsQuery.error)}</Alert>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void appointmentsQuery.refetch()}
                loading={appointmentsQuery.isFetching}
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Thử lại
              </Button>
            </div>
          ) : null}

          {!appointmentsQuery.isPending && !appointmentsQuery.isError && items.length === 0 ? (
            <div
              data-testid="appointments-empty"
              className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border bg-white px-4 py-16 text-center"
            >
              <CalendarClock className="h-8 w-8 text-slate-300" aria-hidden="true" />
              <p className="text-sm font-semibold text-ink">Không có lịch hẹn nào hôm nay</p>
              <p className="text-xs text-sub">
                Cơ sở của bạn chưa có lịch hẹn nào trong ngày hôm nay. Bệnh nhân đến trực tiếp có
                thể tiếp nhận qua luồng Khám vãng lai.
              </p>
            </div>
          ) : null}

          {items.length > 0 ? (
            <>
              <div className="flex items-center gap-2 text-xs text-sub">
                <UserCheck className="h-4 w-4" aria-hidden="true" />
                {appointmentsQuery.data?.total ?? items.length} lịch hẹn trong ngày
              </div>
              <div className="overflow-hidden rounded-xl border border-border bg-white">
                <div
                  aria-hidden="true"
                  className="hidden grid-cols-[72px_minmax(0,2fr)_minmax(0,2fr)_minmax(0,1fr)_auto] gap-3 border-b border-border bg-canvas px-4 py-2 text-[10px] font-bold tracking-wide text-sub uppercase md:grid"
                >
                  <span>Giờ hẹn</span>
                  <span>Bệnh nhân</span>
                  <span>Bác sĩ / phòng</span>
                  <span>Trạng thái</span>
                  <span className="text-right">Thao tác</span>
                </div>
                <ul className="divide-y divide-border">
                  {items.map((item) => {
                    const status = STATUS_LABELS[item.status] ?? {
                      label: item.status,
                      tone: 'slate' as const,
                    };
                    const canCheckIn = item.status === 'BOOKED';
                    return (
                      <li
                        key={item.appointmentId}
                        className="grid grid-cols-1 items-center gap-2 px-4 py-3 md:grid-cols-[72px_minmax(0,2fr)_minmax(0,2fr)_minmax(0,1fr)_auto] md:gap-3"
                      >
                        <div className="font-mono text-sm font-bold text-navy">
                          {formatTime(item.scheduledAt)}
                        </div>
                        <div className="min-w-0">
                          <div className="truncate text-sm font-semibold text-ink">
                            {item.patientName}
                          </div>
                          <div className="truncate text-[11px] text-sub">
                            {item.patientCode}
                            {item.phone ? ` • ${item.phone}` : ''}
                          </div>
                        </div>
                        <div className="min-w-0 text-[11px] text-sub">
                          <div className="truncate text-ink">{item.doctorName ?? '—'}</div>
                          <div className="truncate">
                            {item.departmentName ?? '—'} • {item.roomName ?? '—'}
                          </div>
                        </div>
                        <div>
                          <Badge tone={status.tone}>{status.label}</Badge>
                        </div>
                        <div className="flex items-center justify-end gap-2">
                          {canCheckIn ? (
                            <Button
                              size="sm"
                              type="button"
                              onClick={() => void handleOpenCheckIn(item)}
                              className="gap-1.5"
                            >
                              <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                              Check-in
                            </Button>
                          ) : (
                            <span className="text-[11px] text-sub">—</span>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
              {bookableItems.length < items.length ? (
                <p className="text-[11px] text-sub">
                  Lịch hẹn đã huỷ/đã xử lý vẫn hiển thị để đối chiếu nhưng không thể check-in lại.
                </p>
              ) : null}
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
        onGoToRouting={(result) => {
          setCheckInAppointment(null);
          handleGoToRouting(result);
        }}
      />

      <CheckInResultModal
        isOpen={Boolean(checkInResult)}
        result={checkInResult}
        appointmentIdOrCode={checkInResultIdOrCode}
        onClose={() => setCheckInResult(null)}
        onViewJourney={() => setCheckInResult(null)}
        onGoToRouting={handleGoToRouting}
        withExamFee
      />
    </div>
  );
}
