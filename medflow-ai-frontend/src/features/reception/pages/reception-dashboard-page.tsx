import { CalendarClock } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { useLogout } from '@/features/auth/hooks/use-auth';
import { hasPermission } from '@/features/auth/utils/rbac';
import { useServerToday } from '@/shared/hooks/use-server-today';
import { resolveArrivalTiming } from '@/shared/lib/appointment-timing';
import { getErrorMessage } from '@/shared/lib/get-error-message';
import { visitStatusLabel } from '@/shared/lib/status-label';
import { Alert } from '@/shared/ui/alert';
import { ArrivalStatusPanel } from '@/shared/ui/arrival-status-panel';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Card, CardContent, CardHeader } from '@/shared/ui/card';
import { Pagination } from '@/shared/ui/pagination';

import { ScanPanel } from '@/features/scan/components/scan-panel';

import { CheckInModal } from '../components/checkin-modal';
import { DiagnosticDeclineRecordModal } from '../components/diagnostic-decline-record-modal';
import { CheckInResultModal } from '../components/checkin-result-modal';
import { CreatePatientModal } from '../components/create-patient-modal';
import { AssignExaminationRoomModal } from '../components/assign-examination-room-modal';
import { PatientDetailModal } from '../components/patient-detail-modal';
import { PrintExaminationTicketModal } from '../components/print-examination-ticket-modal';
import {
  ReceptionCashCollectionModal,
  type ReceptionCashCollectionTarget,
} from '../components/reception-cash-collection-modal';
import { ReceptionVisitResumeModal } from '../components/reception-visit-resume-modal';
import { UpdatePatientModal } from '../components/update-patient-modal';
import { TransferVisitRoomModal } from '../components/transfer-visit-room-modal';
import { QuickActionsPanel } from '../components/quick-actions-panel';
import { fetchCheckInResult, fetchReceptionAppointmentDetailApi } from '../api/reception.api';
import type { CheckInSuccessResult, ScheduledCheckInAppointment } from '../types/checkin.types';
import { buildScheduledCheckInFromDetail } from '../utils/appointment-detail';
import {
  useCheckInMutation,
  useCreatePatientMutation,
  usePatientDetail,
  useReceptionDashboardSummary,
  useReceptionPatientSearch,
  useReceptionUpcomingAppointments,
  useUpdatePatientMutation,
} from '../hooks/use-reception-api';
import { useExaminationQueue } from '../hooks/use-examination-queue';
import { QueuePreviewTable } from '../components/queue-preview-table';
import { ReceptionSidebar } from '../components/reception-sidebar';
import { ReceptionStatCards } from '../components/reception-stat-cards';
import { isPriorityCode, type PriorityCode } from '@/shared/lib/priority';
import { QUICK_ACTIONS_MOCK } from '../data/reception-mock-data';
import type { AssignRoomVisitTarget } from '../types/assign-examination-room.types';
import type {
  QueueEntry,
  ReceptionStats,
  ReceptionUpcomingAppointment,
  QueueStatus,
} from '../types/reception.types';
import type { UpdatePatientFormData } from '../types/update-patient.types';
import type { TransferVisitRoomTarget } from '../types/visit-room-transfer.types';
import {
  formatScheduledClock,
  isAppointmentLate,
  resolveAppointmentDateLabel,
  resolveAppointmentLateMinutes,
} from '../utils/queue-datetime';

const APPOINTMENT_STATUS_LABEL: Record<
  string,
  { label: string; tone: 'sky' | 'emerald' | 'rose' | 'slate' }
> = {
  BOOKED: { label: 'Đã đặt', tone: 'sky' },
  CHECKED_IN: { label: 'Đã check-in', tone: 'emerald' },
  CANCELLED: { label: 'Đã hủy', tone: 'rose' },
  NO_SHOW: { label: 'Không đến', tone: 'slate' },
  IN_CONSULTATION: { label: 'Đang khám', tone: 'emerald' },
};

const APPOINTMENT_PAGE_SIZE = 5;
const QUEUE_PREVIEW_PAGE_SIZE = 10;

const QUEUE_STATUS_MAP: Record<string, QueueStatus> = {
  WAITING: 'WAITING',
  READY: 'WAITING',
  CALLED: 'CALLED',
  SERVING: 'IN_PROGRESS',
  IN_PROGRESS: 'IN_PROGRESS',
  RESERVED: 'RESERVED_NOT_ARRIVED',
  RESERVED_NOT_ARRIVED: 'RESERVED_NOT_ARRIVED',
  COMPLETED: 'DONE',
  DONE: 'DONE',
  SKIPPED: 'SKIPPED',
};

function toQueueEntry(entry: {
  id: string;
  date?: string | null;
  visitCode: string;
  ticketNo: string;
  patientName: string;
  patientCode: string;
  visitType: string;
  roomCode: string;
  roomName: string;
  doctorName: string;
  departmentName: string;
  status: string;
  priority: string;
  checkedInAt: string;
  appointmentDate?: string | null;
  queueDate?: string | null;
  scheduledAt?: string | null;
  isLate?: boolean;
  lateMinutes?: number | null;
  arrivalClass?: string | null;
}): QueueEntry {
  return {
    id: entry.id,
    visitCode: entry.visitCode,
    ticketNo: entry.ticketNo,
    patientName: entry.patientName,
    patientCode: entry.patientCode,
    visitType: entry.visitType === 'WALK_IN' ? 'WALK_IN' : 'SCHEDULED',
    room: entry.roomCode || entry.roomName,
    doctorName: entry.doctorName,
    departmentName: entry.departmentName,
    status: QUEUE_STATUS_MAP[entry.status?.toUpperCase() ?? ''] ?? 'WAITING',
    checkedInAt: entry.checkedInAt,
    date: entry.date ?? null,
    appointmentDate: entry.appointmentDate ?? null,
    queueDate: entry.queueDate ?? null,
    scheduledAt: entry.scheduledAt ?? null,
    isLate: entry.isLate ?? false,
    lateMinutes: typeof entry.lateMinutes === 'number' ? entry.lateMinutes : null,
    arrivalClass: entry.arrivalClass ?? null,
    priority: isPriorityCode(entry.priority?.toUpperCase() ?? '')
      ? (entry.priority.toUpperCase() as PriorityCode)
      : 'NORMAL',
  };
}

interface DashboardAppointment extends ReceptionUpcomingAppointment {
  appointmentDate: string | null;
  timeRange: string | null;
  lateAfter: string | null;
  slotEndsAt: string | null;
  checkInOpensAt: string | null;
  checkInClosesAt: string | null;
  checkInWindowClosed: boolean | null;
  isLate: boolean;
  lateMinutes: number | null;
}

export function ReceptionDashboardPage() {
  const navigate = useNavigate();
  const openVisitJourney = (visitIdOrCode: string) =>
    navigate(`/reception/visits/${encodeURIComponent(visitIdOrCode)}/timeline`);
  const user = useAuthStore((s) => s.user);
  const logout = useLogout();
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedPatientCode, setSelectedPatientCode] = useState<string | null>(null);
  const patientDetailQuery = usePatientDetail(selectedPatientCode);
  const selectedPatient = patientDetailQuery.data ?? null;
  const canAssignVisit = hasPermission(user?.roles, 'VISIT_ASSIGN');
  const canCheckInOrQueue =
    hasPermission(user?.roles, 'PATIENT_CHECKIN') || hasPermission(user?.roles, 'QUEUE_MANAGE');
  const canCollectCash = hasPermission(user?.roles, 'PAYMENT_COLLECT');
  const [cashTarget, setCashTarget] = useState<ReceptionCashCollectionTarget | null>(null);
  const [isCrossDayResumeOpen, setIsCrossDayResumeOpen] = useState(false);
  const { todayLabel, shift, now } = useServerToday();
  const [appointmentPage, setAppointmentPage] = useState(1);
  const [queuePage, setQueuePage] = useState(1);
  const summaryQuery = useReceptionDashboardSummary();
  const searchQuery = useReceptionPatientSearch('', 'ALL', 1, 100);
  const checkInMutation = useCheckInMutation();
  const createPatientMutation = useCreatePatientMutation();
  const updatePatientMutation = useUpdatePatientMutation();
  // Dashboard "Hàng đợi hiện tại": server lọc lượt đang xử lý và sắp theo giờ check-in.
  const queueQuery = useExaminationQueue({
    page: queuePage,
    pageSize: QUEUE_PREVIEW_PAGE_SIZE,
    activeOnly: true,
    sort: 'checkin',
  });
  const upcomingAppointmentsQuery = useReceptionUpcomingAppointments();
  const [selectedCheckIn, setSelectedCheckIn] = useState<ScheduledCheckInAppointment | null>(null);
  const [resultError, setResultError] = useState<string | null>(null);
  const [selectedCheckInResult, setSelectedCheckInResult] = useState<CheckInSuccessResult | null>(
    null,
  );
  const [selectedCheckInResultAppointmentId, setSelectedCheckInResultAppointmentId] = useState<
    string | null
  >(null);
  const [editingPatient, setEditingPatient] = useState<UpdatePatientFormData | null>(null);
  const [updateNotice, setUpdateNotice] = useState<string | null>(null);
  const [transferringTarget, setTransferringTarget] = useState<TransferVisitRoomTarget | null>(
    null,
  );
  const [printingVisitCode, setPrintingVisitCode] = useState<string | null>(null);
  const [assigningVisitTarget, setAssigningVisitTarget] = useState<AssignRoomVisitTarget | null>(
    null,
  );
  const [diagnosticDeclineTarget, setDiagnosticDeclineTarget] = useState<{
    visitIdOrCode: string;
    patientName: string;
  } | null>(null);

  const queueEntries = (queueQuery.data?.servicePoints ?? []).flatMap((sp) =>
    (sp.entries ?? []).map(toQueueEntry),
  );

  const patientRows = searchQuery.data?.items ?? [];
  const stats: ReceptionStats | null =
    summaryQuery.data ?? searchQuery.data?.dashboardSummary ?? null;
  // Server đã sắp scheduledAt tăng dần; FE chỉ phân trang hiển thị.
  // DTO upcoming không có lateAfter/slotEndsAt/checkInOpensAt → join theo appointmentId với
  // danh sách tìm kiếm hôm nay; thiếu dữ liệu thì ẩn panel tình trạng đến (không tự suy đoán).
  const appointments: DashboardAppointment[] = (upcomingAppointmentsQuery.data?.items ?? []).map(
    (appointment) => {
      const todayAppointment = patientRows.find(
        (row) => row.todayAppointment?.id === String(appointment.appointmentId),
      )?.todayAppointment;
      return {
        ...appointment,
        appointmentDate: todayAppointment?.appointmentDate ?? null,
        timeRange: todayAppointment?.timeRange ?? null,
        lateAfter: todayAppointment?.lateAfter ?? null,
        slotEndsAt: todayAppointment?.slotEndsAt ?? null,
        checkInOpensAt: todayAppointment?.checkInOpensAt ?? null,
        checkInClosesAt: todayAppointment?.checkInClosesAt ?? null,
        checkInWindowClosed: todayAppointment?.checkInWindowClosed ?? null,
        isLate: todayAppointment?.isLate ?? false,
        lateMinutes: todayAppointment?.lateMinutes ?? null,
      };
    },
  );
  const appointmentTotal = upcomingAppointmentsQuery.data?.total ?? appointments.length;
  const appointmentTotalPages = Math.max(1, Math.ceil(appointments.length / APPOINTMENT_PAGE_SIZE));
  const safeAppointmentPage = Math.min(appointmentPage, appointmentTotalPages);
  const visibleAppointments = appointments.slice(
    (safeAppointmentPage - 1) * APPOINTMENT_PAGE_SIZE,
    safeAppointmentPage * APPOINTMENT_PAGE_SIZE,
  );

  const toScheduledCheckIn = (appointment: DashboardAppointment): ScheduledCheckInAppointment => ({
    id: String(appointment.appointmentId),
    appointmentId: appointment.appointmentId,
    appointmentCode: appointment.appointmentCode ?? `#${appointment.appointmentId}`,
    patientCode: appointment.patientCode,
    patientName: appointment.patientName,
    gender: 'OTHER',
    birthYear: 0,
    identityCard: '',
    dateOfBirth: null,
    phoneNumber: appointment.phone ?? '',
    doctorName: appointment.doctorName ?? '',
    department: appointment.departmentName ?? '',
    roomName: appointment.roomName ?? '',
    time: formatScheduledClock(appointment.scheduledAt),
    date: resolveAppointmentDateLabel(appointment, todayLabel),
    status: appointment.status === 'CHECKED_IN' ? 'CHECKED_IN' : 'BOOKED',
    appointmentDate: appointment.appointmentDate ?? appointment.scheduledAt?.slice(0, 10) ?? null,
    scheduledAt: appointment.scheduledAt,
    timeRange: appointment.timeRange,
    lateAfter: appointment.lateAfter,
    slotEndsAt: appointment.slotEndsAt,
    checkInOpensAt: appointment.checkInOpensAt,
    checkInClosesAt: appointment.checkInClosesAt,
    checkInWindowClosed: appointment.checkInWindowClosed,
  });

  /** Mở check-in với chi tiết lịch hẹn (Reason/DOB/ScheduledAt/TimeRange); lỗi mạng thì dùng dữ liệu danh sách. */
  const openScheduledCheckIn = async (appointment: DashboardAppointment) => {
    setResultError(null);
    const fallback = toScheduledCheckIn(appointment);
    setSelectedCheckIn(fallback);
    try {
      const detail = await fetchReceptionAppointmentDetailApi(String(appointment.appointmentId));
      setSelectedCheckIn(buildScheduledCheckInFromDetail(detail, fallback));
    } catch (error) {
      setResultError(getErrorMessage(error));
    }
  };

  const openCheckInResult = async (appointmentId: string) => {
    setResultError(null);
    try {
      setSelectedCheckInResult(await fetchCheckInResult(appointmentId));
      setSelectedCheckInResultAppointmentId(appointmentId);
    } catch (error) {
      setResultError(getErrorMessage(error));
    }
  };

  return (
    <div className="flex min-h-screen bg-canvas font-sans text-ink antialiased">
      <ReceptionSidebar />

      <div className="flex-1 flex flex-col min-w-0">
        {/* Top bar */}
        <header className="h-16 bg-white border-b border-slate-200 px-6 flex items-center justify-between gap-4">
          <div>
            <div className="text-sm font-bold text-slate-900">Tổng quan quầy tiếp đón</div>
            <div className="text-[11px] text-slate-500">
              {shift.label} • Hôm nay, {todayLabel}
            </div>
          </div>
          <ScanPanel />
          <div className="flex items-center gap-3">
            {canCheckInOrQueue && (
              <Button variant="primary" size="sm" onClick={() => setIsCrossDayResumeOpen(true)}>
                <CalendarClock className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Tiếp tục lượt khám (Qua ngày)</span>
              </Button>
            )}
            <button
              type="button"
              aria-label="Thông báo"
              className="p-2 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors relative"
              title="Thông báo"
            >
              <svg
                aria-hidden="true"
                className="w-5 h-5"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth="2"
                  d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9"
                />
              </svg>
              <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-rose-500" />
            </button>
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

        {/* Main */}
        <main className="flex-1 p-6 space-y-6 overflow-y-auto">
          {updateNotice && (
            <div
              role="status"
              className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-700"
            >
              {updateNotice}
            </div>
          )}

          {resultError ? <Alert tone="error">{resultError}</Alert> : null}
          {searchQuery.isError ? (
            <Alert tone="error">{getErrorMessage(searchQuery.error)}</Alert>
          ) : null}

          <ReceptionStatCards
            stats={stats}
            isLoading={stats === null && summaryQuery.isPending}
            isError={summaryQuery.isError && stats === null}
          />

          <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
            {/* Queue preview */}
            <Card className="xl:col-span-2">
              <CardHeader className="flex items-center justify-between">
                <div>
                  <div className="text-sm font-bold text-slate-900">Hàng đợi hiện tại</div>
                  <div className="text-[11px] text-slate-500">
                    {queueQuery.data?.total ?? queueEntries.length} lượt • cập nhật theo thời gian
                    thực
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => navigate('/reception/queue')}
                    className="text-xs font-semibold text-primary hover:underline"
                  >
                    Xem theo phòng khám
                  </button>
                  <Badge tone="sky">Trực tiếp</Badge>
                </div>
              </CardHeader>
              <CardContent className="p-0 px-6 pb-4">
                <QueuePreviewTable
                  entries={queueEntries}
                  queueDate={queueQuery.data?.queueDate}
                  totalItems={queueQuery.data?.total ?? 0}
                  currentPage={queueQuery.data?.page ?? queuePage}
                  pageSize={queueQuery.data?.pageSize ?? QUEUE_PREVIEW_PAGE_SIZE}
                  onPageChange={setQueuePage}
                  onSelectPatient={setSelectedPatientCode}
                  onAssignRoom={
                    canAssignVisit
                      ? (entry) => {
                          setUpdateNotice(null);
                          setAssigningVisitTarget({
                            visitIdOrCode: entry.visitCode ?? entry.ticketNo,
                            patientCode: entry.patientCode,
                            patientName: entry.patientName,
                            currentRoomCode: entry.room,
                            priority: entry.priority,
                            assignedDoctorName: entry.doctorName,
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
                            visitIdOrCode: entry.visitCode ?? entry.ticketNo,
                            patientCode: entry.patientCode,
                            patientName: entry.patientName,
                            currentRoomCode: entry.room,
                            ticketNo: entry.ticketNo,
                          });
                        }
                      : undefined
                  }
                  onPrintTicket={(entry) => setPrintingVisitCode(entry.visitCode ?? entry.ticketNo)}
                  onViewJourney={(entry) => {
                    if (entry.visitCode) openVisitJourney(entry.visitCode);
                  }}
                  onRecordDiagnosticDecline={(entry) => {
                    setUpdateNotice(null);
                    setResultError(null);
                    setDiagnosticDeclineTarget({
                      visitIdOrCode: entry.visitCode ?? entry.ticketNo,
                      patientName: entry.patientName,
                    });
                  }}
                  onCollectCash={
                    canCollectCash
                      ? (entry) => {
                          setUpdateNotice(null);
                          setCashTarget({
                            visitIdOrCode: entry.visitCode ?? entry.ticketNo,
                            patientName: entry.patientName,
                            patientCode: entry.patientCode,
                          });
                        }
                      : undefined
                  }
                />
              </CardContent>
            </Card>

            {/* Right column */}
            <div className="space-y-6">
              <Card>
                <CardHeader>
                  <div className="text-sm font-bold text-slate-900">Thao tác nhanh</div>
                </CardHeader>
                <CardContent className="pt-0">
                  <QuickActionsPanel
                    actions={QUICK_ACTIONS_MOCK.filter(
                      (action) =>
                        (action.id !== 'transfer-room' && action.id !== 'assign-room') ||
                        canAssignVisit,
                    )}
                    onAction={(id) => {
                      if (id === 'check-in') {
                        const next = appointments.find((item) => item.status === 'BOOKED');
                        if (next) void openScheduledCheckIn(next);
                      } else if (id === 'new-patient') {
                        setCreateOpen(true);
                      } else if (id === 'walk-in') {
                        navigate('/reception/walk-in');
                      } else if (id === 'search') {
                        navigate('/reception/patients');
                      } else if (id === 'update-patient') {
                        setUpdateNotice(null);
                        navigate('/reception/patients?action=update');
                      } else if (id === 'transfer-room') {
                        setUpdateNotice(null);
                        const candidate =
                          queueEntries.find(
                            (q) => q.status === 'WAITING' || q.status === 'CALLED',
                          ) ?? queueEntries[0];
                        if (candidate) {
                          setTransferringTarget({
                            visitIdOrCode: candidate.visitCode ?? candidate.ticketNo,
                            patientCode: candidate.patientCode,
                            patientName: candidate.patientName,
                            currentRoomCode: candidate.room,
                            ticketNo: candidate.ticketNo,
                          });
                        }
                      } else if (id === 'print-ticket') {
                        setUpdateNotice(null);
                        setPrintingVisitCode(
                          queueEntries[0]?.visitCode ?? queueEntries[0]?.ticketNo ?? null,
                        );
                      } else if (id === 'assign-room') {
                        setUpdateNotice(null);
                        const candidate =
                          queueEntries.find(
                            (q) => q.status === 'WAITING' || q.status === 'CALLED',
                          ) ?? queueEntries[0];
                        if (candidate) {
                          setAssigningVisitTarget({
                            visitIdOrCode: candidate.visitCode ?? candidate.ticketNo,
                            patientCode: candidate.patientCode,
                            patientName: candidate.patientName,
                            currentRoomCode: candidate.room,
                            priority: candidate.priority,
                            assignedDoctorName: candidate.doctorName,
                            departmentName: candidate.departmentName,
                          });
                        }
                      }
                    }}
                  />
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="flex items-center justify-between">
                  <div className="text-sm font-bold text-slate-900">Lịch hẹn sắp tới</div>
                  <Badge tone="amber">{appointmentTotal} ca</Badge>
                </CardHeader>
                <CardContent className="p-0">
                  <ul className="divide-y divide-slate-100">
                    {visibleAppointments.map((ap) => {
                      const arrivalTiming = resolveArrivalTiming(
                        {
                          lateAfter: ap.lateAfter,
                          slotEndsAt: ap.slotEndsAt,
                          checkInOpensAt: ap.checkInOpensAt,
                          scheduledAt: ap.scheduledAt,
                          appointmentDate: ap.appointmentDate,
                          timeRange: ap.timeRange,
                        },
                        now.getTime(),
                      );
                      const isSlotExpired = arrivalTiming?.state === 'expired';
                      const isCheckInLocked = arrivalTiming?.state === 'not-open';
                      return (
                        <li
                          key={ap.appointmentId}
                          className="px-6 py-3 flex flex-wrap items-center gap-3"
                        >
                          <div className="w-14 text-center shrink-0">
                            <div className="font-mono text-xs font-bold text-slate-700">
                              {formatScheduledClock(ap.scheduledAt) || '—'}
                            </div>
                            <div className="text-[9px] font-mono text-slate-500">
                              {resolveAppointmentDateLabel(ap, todayLabel)}
                            </div>
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="text-xs font-semibold text-slate-800 truncate">
                              {ap.patientName}
                            </div>
                            <div className="text-[10px] text-slate-500 truncate">
                              {ap.doctorName ?? '—'} • {ap.departmentName ?? '—'}
                            </div>
                          </div>
                          <Badge tone={APPOINTMENT_STATUS_LABEL[ap.status]?.tone ?? 'slate'}>
                            {APPOINTMENT_STATUS_LABEL[ap.status]?.label ??
                              visitStatusLabel(ap.status)}
                          </Badge>
                          {isAppointmentLate(ap) && <Badge tone="amber">Đến muộn</Badge>}
                          {isAppointmentLate(ap) &&
                            (resolveAppointmentLateMinutes(ap) ?? 0) > 0 && (
                              <span className="text-[10px] font-semibold text-amber-700 shrink-0">
                                {resolveAppointmentLateMinutes(ap)} phút
                              </span>
                            )}
                          {ap.status === 'BOOKED' && !isSlotExpired && (
                            <button
                              type="button"
                              disabled={isCheckInLocked}
                              onClick={() => void openScheduledCheckIn(ap)}
                              className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-[11px] shadow-2xs transition-colors shrink-0 disabled:cursor-not-allowed disabled:opacity-60"
                            >
                              Check-in
                            </button>
                          )}
                          {ap.status === 'CHECKED_IN' && (
                            <button
                              type="button"
                              onClick={() => void openCheckInResult(String(ap.appointmentId))}
                              className="px-2.5 py-1 rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200 font-semibold text-[11px] transition-colors shrink-0"
                            >
                              Xem kết quả
                            </button>
                          )}
                          {arrivalTiming ? (
                            <ArrivalStatusPanel
                              compact
                              timing={arrivalTiming}
                              checkInAt={now}
                              className="basis-full"
                              onWalkIn={
                                isSlotExpired
                                  ? () =>
                                      navigate(
                                        `/reception/walk-in?patientCode=${encodeURIComponent(
                                          ap.patientCode,
                                        )}`,
                                      )
                                  : undefined
                              }
                              onBookNew={isSlotExpired ? () => navigate('/booking') : undefined}
                            />
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                  {appointments.length > 0 ? (
                    <Pagination
                      totalItems={appointments.length}
                      currentPage={safeAppointmentPage}
                      pageSize={APPOINTMENT_PAGE_SIZE}
                      onPageChange={setAppointmentPage}
                      itemLabel="lịch hẹn"
                    />
                  ) : null}
                </CardContent>
              </Card>
            </div>
          </div>
        </main>

        <PatientDetailModal
          patient={selectedPatient}
          onClose={() => setSelectedPatientCode(null)}
        />
      </div>

      <CheckInModal
        isOpen={!!selectedCheckIn}
        onClose={() => setSelectedCheckIn(null)}
        appointment={selectedCheckIn}
        onSubmit={(form) =>
          checkInMutation.mutateAsync({
            appointmentIdOrCode: String(
              selectedCheckIn?.appointmentId ?? selectedCheckIn?.id ?? '',
            ),
            form,
          })
        }
        onSuccess={() => {
          void searchQuery.refetch();
        }}
        onGoToRouting={(result) => {
          setSelectedCheckIn(null);
          if (result.visitCode) {
            navigate(`/reception/routing?visitId=${encodeURIComponent(result.visitCode)}`);
          }
        }}
        onViewJourney={(result) => {
          setSelectedCheckIn(null);
          openVisitJourney(result.visitCode ?? result.visitId);
        }}
      />
      <CheckInResultModal
        isOpen={!!selectedCheckInResult}
        onClose={() => setSelectedCheckInResult(null)}
        result={selectedCheckInResult}
        appointmentIdOrCode={selectedCheckInResultAppointmentId}
        withExamFee
        onViewJourney={(result) => {
          setSelectedCheckInResult(null);
          openVisitJourney(result.visitCode ?? result.visitId);
        }}
      />
      <CreatePatientModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onSubmit={async (form) => {
          try {
            const created = await createPatientMutation.mutateAsync(form);
            return created;
          } catch (error) {
            setResultError(getErrorMessage(error));
            throw error;
          }
        }}
      />

      {editingPatient && (
        <UpdatePatientModal
          open
          patient={editingPatient}
          onClose={() => setEditingPatient(null)}
          onSubmit={async (code, values) => {
            try {
              await updatePatientMutation.mutateAsync({ idOrCode: code, values });
              setEditingPatient(null);
              setUpdateNotice(`Đã cập nhật hồ sơ ${code} — ${values.fullName}`);
            } catch (error) {
              setUpdateNotice(null);
              setResultError(getErrorMessage(error));
              setEditingPatient(null);
            }
          }}
        />
      )}

      {transferringTarget && (
        <TransferVisitRoomModal
          open
          target={transferringTarget}
          onClose={() => setTransferringTarget(null)}
          onTransferred={(result) => {
            void queueQuery.refetch();
            setTransferringTarget(null);
            setUpdateNotice(
              `Đã chuyển phòng khám cho ${transferringTarget.patientName} từ ${result.previousRoomCode} sang ${result.currentRoomCode} (${result.currentRoomName})`,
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
              `Đã in phiếu khám ${ticket.ticketNo} (${ticket.visitCode}) cho bệnh nhân ${ticket.patientName}`,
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
            void queueQuery.refetch();
            setAssigningVisitTarget(null);
            setUpdateNotice(
              `Đã phân buồng khám ${result.roomCode} (${result.roomName}) cho lượt khám ${result.visitCode}`,
            );
          }}
        />
      )}

      {diagnosticDeclineTarget && (
        <DiagnosticDeclineRecordModal
          key={diagnosticDeclineTarget.visitIdOrCode}
          open
          visitIdOrCode={diagnosticDeclineTarget.visitIdOrCode}
          patientName={diagnosticDeclineTarget.patientName}
          onClose={() => setDiagnosticDeclineTarget(null)}
          onRecorded={(result) => {
            void queueQuery.refetch();
            setUpdateNotice(
              `Đã ghi nhận bệnh nhân ${diagnosticDeclineTarget.patientName} từ chối chỉ định ${result.orderCode ?? ''} — ${result.doctorNotified ? 'đã thông báo bác sĩ' : 'chưa thông báo bác sĩ'}`,
            );
          }}
        />
      )}

      {cashTarget && (
        <ReceptionCashCollectionModal
          open
          target={cashTarget}
          onClose={() => setCashTarget(null)}
          onCollected={(receipt) => {
            void queueQuery.refetch();
            setUpdateNotice(
              `Đã thu tiền mặt ${receipt.paymentCode} (${receipt.amount.toLocaleString('vi-VN')} VNĐ) cho bệnh nhân ${cashTarget.patientName}`,
            );
          }}
        />
      )}

      {isCrossDayResumeOpen && (
        <ReceptionVisitResumeModal
          open
          onClose={() => setIsCrossDayResumeOpen(false)}
          onResumed={(res) => {
            void queueQuery.refetch();
            setUpdateNotice(
              `Đã xác nhận có mặt và tiếp tục lượt khám ${res.visitCode} (${res.target})`,
            );
          }}
          onDeferred={(res) => {
            void queueQuery.refetch();
            setUpdateNotice(`Đã ghi nhận tạm hoãn / rời viện cho lượt khám ${res.visitCode}`);
          }}
        />
      )}
    </div>
  );
}
