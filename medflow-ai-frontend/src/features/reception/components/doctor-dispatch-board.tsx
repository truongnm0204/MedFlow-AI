import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, RefreshCw, Search, Stethoscope, Users } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';

import { getPriceSourceLabel } from '@/features/appointment/utils/price-presentation';
import { useServerToday } from '@/shared/hooks/use-server-today';
import { resolveDoctorCapacityError } from '@/shared/lib/doctor-capacity-error';
import { getErrorMessage } from '@/shared/lib/get-error-message';
import { Alert } from '@/shared/ui/alert';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Input } from '@/shared/ui/input';
import { Pagination } from '@/shared/ui/pagination';
import { Spinner } from '@/shared/ui/spinner';

import { AssignRoomSelector } from './assign-room-selector';
import { CheckInExamFeeStep } from './checkin-exam-fee-step';
import { DispatchDoctorCard } from './dispatch-doctor-card';
import { resolveAssignDoctorError } from '../api/reception.api';
import {
  DOCTOR_DISPATCH_QUERY_ROOT,
  useDoctorDispatch,
  useServiceDoctorDispatch,
} from '../hooks/use-doctor-dispatch';
import {
  useAssignableDoctors,
  useAssignDoctorMutation,
  useAssignRoomMutation,
  useAvailableRooms,
  useReceptionVisitCharges,
} from '../hooks/use-reception-api';
import { useExaminationTicket } from '../hooks/use-visit-ticket';
import type { DoctorChangeSource } from '../types/assign-doctor.types';
import type {
  DispatchMode,
  DispatchServiceSummary,
  DoctorDispatchResponse,
  ServiceDoctorDispatchResponse,
} from '../types/doctor-dispatch.types';
import {
  DISPATCH_PAGE_SIZE_OPTIONS,
  formatDispatchMoney,
  formatHospitalDateTimeInput,
  normalizeScheduledAtParam,
  priceSourceLabel,
} from '../utils/doctor-dispatch';

interface DispatchFilters {
  doctorIdOrCode: string;
  serviceIdOrCode: string;
  scheduledAt: string;
  includeSuggestions: boolean;
}

function readInitialFilters(params: URLSearchParams, fallbackScheduledAt: string): DispatchFilters {
  return {
    doctorIdOrCode:
      params.get('doctorId') ?? params.get('doctorCode') ?? params.get('doctor') ?? '',
    serviceIdOrCode:
      params.get('serviceId') ?? params.get('serviceCode') ?? params.get('service') ?? '',
    scheduledAt: params.get('scheduledAt') ?? fallbackScheduledAt,
    includeSuggestions: params.get('includeSuggestions') !== 'false',
  };
}

function readInitialMode(params: URLSearchParams): DispatchMode {
  return params.get('mode')?.toUpperCase() === 'SERVICE' ? 'SERVICE' : 'DOCTOR';
}

export function DoctorDispatchBoard({ visitId }: { visitId: string }) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { now } = useServerToday();
  const fallbackScheduledAt = formatHospitalDateTimeInput(now);

  const [mode, setMode] = useState<DispatchMode>(() => readInitialMode(searchParams));
  const [modeTouched, setModeTouched] = useState(() =>
    Boolean(
      searchParams.get('mode') ??
      searchParams.get('doctorId') ??
      searchParams.get('doctorCode') ??
      searchParams.get('doctor'),
    ),
  );
  const [filters, setFilters] = useState<DispatchFilters>(() =>
    readInitialFilters(searchParams, fallbackScheduledAt),
  );
  const [applied, setApplied] = useState<DispatchFilters>(() =>
    readInitialFilters(searchParams, fallbackScheduledAt),
  );
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [scheduledAtTouched, setScheduledAtTouched] = useState(false);
  const [selectedDoctorId, setSelectedDoctorId] = useState<number | null>(null);
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(null);
  const [roomFlowStarted, setRoomFlowStarted] = useState(false);
  const [examFeeSettled, setExamFeeSettled] = useState(false);
  const [changeSource, setChangeSource] = useState<DoctorChangeSource>('HOSPITAL');
  const [reason, setReason] = useState('');
  const [patientPriceConfirmed, setPatientPriceConfirmed] = useState(false);
  const [priceBeforeAssignment, setPriceBeforeAssignment] = useState<number | null>(null);

  const visitContextQuery = useAssignableDoctors(visitId);
  const chargesQuery = useReceptionVisitCharges(visitId);
  const visitContext = visitContextQuery.data;
  const currentDoctorId = visitContext?.currentDoctorId ?? null;
  const isReassign = Boolean(currentDoctorId);
  const hasPendingQr = chargesQuery.data?.activePendingQrPaymentId != null;
  const confirmedExamCharge = chargesQuery.data?.charges?.find(
    (charge) =>
      (charge.chargeType ?? 'EXAMINATION') === 'EXAMINATION' &&
      (charge.chargeStatus ?? 'ACTIVE') === 'ACTIVE',
  );
  const currentConfirmedPrice =
    confirmedExamCharge?.unitPrice ?? visitContext?.patient.price ?? null;
  const contextDoctor = currentDoctorId ?? '';
  const contextService =
    visitContext?.patient.serviceId != null ? String(visitContext.patient.serviceId) : '';

  // Phiếu khám chỉ tồn tại sau khi lượt đã có cả bác sĩ lẫn buồng (BE chặn in/xem vé khi thiếu),
  // nên không thể dùng vé làm nguồn để biết "đã có buồng" — trạng thái buồng lấy từ
  // `currentExaminationRoom*` của ngữ cảnh available-doctors. Vé chỉ nạp khi thiếu bối cảnh điều
  // phối (lượt dịch vụ chưa điều phối: vé 404/409 → fallback chuỗi rỗng như trước) để không
  // spam request lỗi trên mọi lượt chưa đủ điều kiện in vé.
  const missingForMode = Boolean(
    !(applied.serviceIdOrCode || contextService) ||
    (mode === 'DOCTOR' && !(applied.doctorIdOrCode || contextDoctor)),
  );
  const ticketQuery = useExaminationTicket(visitId && missingForMode ? visitId : null);
  const ticket = ticketQuery.data;
  // Lượt chưa gán bác sĩ/dịch vụ (service booking chưa điều phối): BE vẫn trả phiếu nhưng
  // doctorId/doctorCode/serviceId/serviceCode có thể null hoặc vắng — phải fallback về ''
  // thay vì undefined, nếu không effectiveFilters.<field>.trim() phía dưới ném TypeError và
  // trắng toàn trang routing (React unmount cả cây vì không có error boundary).
  const ticketDoctor = ticket
    ? ticket.doctorId
      ? String(ticket.doctorId)
      : (ticket.doctorCode ?? '')
    : '';
  const ticketService = ticket
    ? ticket.serviceId
      ? String(ticket.serviceId)
      : (ticket.serviceCode ?? '')
    : '';

  // A visit checked in from a service booking has no doctor: open the service dispatcher by default.
  useEffect(() => {
    if (modeTouched || mode !== 'DOCTOR') return;
    if (!visitContext || visitContext.currentDoctorId) return;
    if (ticketQuery.data && ticketDoctor) return;
    setMode('SERVICE');
  }, [mode, modeTouched, ticketDoctor, ticketQuery.data, visitContext]);

  // Seed missing context from the visit/ticket without writing state during an effect.
  const effectiveFilters = useMemo<DispatchFilters>(
    () => ({
      ...applied,
      doctorIdOrCode: applied.doctorIdOrCode || contextDoctor || ticketDoctor,
      serviceIdOrCode: applied.serviceIdOrCode || contextService || ticketService,
    }),
    [applied, contextDoctor, contextService, ticketDoctor, ticketService],
  );
  const displayedDoctor = filters.doctorIdOrCode || contextDoctor || ticketDoctor;
  const displayedService = filters.serviceIdOrCode || contextService || ticketService;

  const scheduledAt = normalizeScheduledAtParam(effectiveFilters.scheduledAt);
  const doctorRef = effectiveFilters.doctorIdOrCode.trim();
  const serviceRef = effectiveFilters.serviceIdOrCode.trim();

  const doctorQuery = useDoctorDispatch(
    mode === 'DOCTOR' && doctorRef && serviceRef && scheduledAt
      ? {
          doctorIdOrCode: doctorRef,
          ...(/^\d+$/.test(serviceRef) ? { serviceId: serviceRef } : { serviceCode: serviceRef }),
          scheduledAt,
          includeSuggestions: effectiveFilters.includeSuggestions,
        }
      : null,
  );

  const serviceQuery = useServiceDoctorDispatch(
    mode === 'SERVICE' && serviceRef && scheduledAt
      ? { serviceIdOrCode: serviceRef, scheduledAt, page, pageSize }
      : null,
  );

  const doctorData = doctorQuery.data;
  const serviceData = serviceQuery.data;

  const selectedDoctor = useMemo(() => {
    if (mode === 'DOCTOR') {
      if (!doctorData) return null;
      if (selectedDoctorId === null) return doctorData.doctor;
      const options = [doctorData.doctor, ...doctorData.suggestions];
      return options.find((doctor) => doctor.doctorId === selectedDoctorId) ?? null;
    }
    return serviceData?.items.find((doctor) => doctor.doctorId === selectedDoctorId) ?? null;
  }, [doctorData, mode, selectedDoctorId, serviceData]);

  const isRegisteredDefault =
    mode === 'DOCTOR' &&
    (selectedDoctorId === null || selectedDoctorId === doctorData?.doctor.doctorId);
  const isCurrentAssignedDoctor = Boolean(
    currentDoctorId &&
    selectedDoctor &&
    String(selectedDoctor.doctorId) === String(currentDoctorId),
  );
  const normalizedScheduledAtInput = filters.scheduledAt.trim().slice(0, 16);
  const isPastScheduledAt = Boolean(
    scheduledAtTouched &&
    normalizedScheduledAtInput &&
    normalizedScheduledAtInput < fallbackScheduledAt,
  );
  const scheduledAtError = isPastScheduledAt
    ? 'Thời điểm khám không được ở trong quá khứ.'
    : undefined;

  const assignDoctor = useAssignDoctorMutation(visitId);
  const assignRoom = useAssignRoomMutation(visitId);
  const assigned = assignDoctor.data;
  const assignedRoom = assignRoom.data;

  // BE 8199d62b: an unpaid examination fee yields queueStatus RESERVED and no queue number.
  const hasQueueContract =
    assigned?.queueStatus != null ||
    assigned?.isExaminationFeePaid != null ||
    assigned?.examinationFeeReason != null;
  const assignmentQueueReserved = Boolean(
    assigned &&
    (assigned.isExaminationFeePaid === false ||
      assigned.queueStatus?.toUpperCase() === 'RESERVED' ||
      (hasQueueContract && assigned.queueNumber == null)),
  );
  const liveQueueQuery = useExaminationTicket(assignmentQueueReserved && visitId ? visitId : null);
  const liveQueueStatus = liveQueueQuery.data?.queueStatus?.toUpperCase() ?? '';
  const liveQueueNumber = liveQueueQuery.data?.queueNumber ?? null;
  const liveQueueReady = liveQueueStatus === 'WAITING' && liveQueueNumber != null;
  const showReservedBlock = assignmentQueueReserved && !examFeeSettled && !liveQueueReady;

  const handleFeeGateChange = useCallback(() => {}, []);
  const handleExamFeePaid = useCallback(() => {
    setExamFeeSettled(true);
    if (!visitId) return;
    void queryClient.invalidateQueries({ queryKey: ['reception'] });
    void queryClient.invalidateQueries({ queryKey: ['reception', 'visit-ticket'] });
    void queryClient.invalidateQueries({ queryKey: ['visit-charges', visitId] });
  }, [queryClient, visitId]);

  const hasAssignedDoctor = Boolean(currentDoctorId || ticketDoctor);
  // "Chưa có buồng" xác định từ sự thật của lượt: `currentExaminationRoomId` BE trả trong
  // ngữ cảnh available-doctors (phiếu khám không dùng được vì vé chỉ tồn tại sau khi đã có
  // buồng). Lượt vừa gán buồng trong phiên hiện tại (assignRoom.data) cũng tính là đã có buồng.
  const hasAssignedRoom = Boolean(assignRoom.data || visitContext?.currentExaminationRoomId);
  // Service bookings start with doctor_id NULL: the visit needs doctor + room before a queue exists.
  // Lượt ĐÃ có bác sĩ nhưng chưa có buồng: không bắt chọn phòng ngay khi đổi bác sĩ (đổi bác sĩ
  // vốn không yêu cầu buồng), nhưng vẫn hiện bước chọn phòng SAU KHI đổi thành công để hoàn tất
  // đưa lượt vào hàng đợi — `assigned` khi đó đã có nên điều kiện `!hasAssignedDoctor` không còn
  // chặn được nữa.
  const roomAssignmentRequired =
    !assignRoom.data &&
    !hasAssignedRoom &&
    (roomFlowStarted || !hasAssignedDoctor || Boolean(assigned));

  const roomsQuery = useAvailableRooms(roomAssignmentRequired ? visitId : '');
  const readyRooms = useMemo(
    () => (roomsQuery.data?.rooms ?? []).filter((room) => room.status === 'READY'),
    [roomsQuery.data],
  );
  const selectedRoom = readyRooms.find((room) => room.id === selectedRoomId) ?? null;

  const handleApply = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedScheduledAt = filters.scheduledAt.trim();
    if (trimmedScheduledAt && trimmedScheduledAt.slice(0, 16) < fallbackScheduledAt) {
      setScheduledAtTouched(true);
      return;
    }
    const next = {
      ...filters,
      doctorIdOrCode: displayedDoctor,
      serviceIdOrCode: displayedService,
      scheduledAt: trimmedScheduledAt,
    };
    setFilters(next);
    setApplied(next);
    setSelectedDoctorId(null);
    setSelectedRoomId(null);
    setRoomFlowStarted(false);
    assignRoom.reset();
    setPage(1);
  };

  const handleModeChange = (nextMode: DispatchMode) => {
    setMode(nextMode);
    setModeTouched(true);
    setSelectedDoctorId(null);
    setSelectedRoomId(null);
    setRoomFlowStarted(false);
    assignRoom.reset();
    setPatientPriceConfirmed(false);
    setPage(1);
  };

  const handleSelectDoctor = (doctorId: number) => {
    setSelectedDoctorId(doctorId);
    setPatientPriceConfirmed(false);
  };

  const dispatchBlockReason =
    scheduledAtError ??
    (mode === 'SERVICE' && !selectedDoctor
      ? 'Chưa chọn bác sĩ điều phối'
      : mode === 'SERVICE' && isCurrentAssignedDoctor
        ? 'Bác sĩ được chọn đang là bác sĩ phụ trách hiện tại'
        : roomAssignmentRequired && !selectedRoom
          ? 'Chưa chọn phòng'
          : null);

  const handleConfirm = async () => {
    if (!visitId || !selectedDoctor || isRegisteredDefault || isCurrentAssignedDoctor) return;
    if (dispatchBlockReason) return;
    if (isReassign && changeSource === 'PATIENT' && !patientPriceConfirmed) return;

    const needsRoom = roomAssignmentRequired;
    const room = selectedRoom;
    if (needsRoom && !room) return;

    if (needsRoom) setRoomFlowStarted(true);
    setPriceBeforeAssignment(currentConfirmedPrice);

    try {
      await assignDoctor.mutateAsync({
        visitId,
        doctorId: String(selectedDoctor.doctorId),
        roomName: '',
        changeSource: isReassign ? changeSource : 'HOSPITAL',
        reason: isReassign ? reason.trim() || undefined : undefined,
      });
      if (needsRoom && room) {
        await assignRoom.mutateAsync(room.id);
        setRoomFlowStarted(false);
      }
      void queryClient.invalidateQueries({ queryKey: DOCTOR_DISPATCH_QUERY_ROOT });
      void queryClient.invalidateQueries({ queryKey: ['reception', 'visit-ticket'] });
      void queryClient.invalidateQueries({ queryKey: ['reception', 'visit', visitId, 'rooms'] });
      void queryClient.invalidateQueries({ queryKey: ['reception'] });
    } catch {
      // Mutation state renders the BE error; keep the room step required for retry.
    }
  };

  const isReadyForDoctorMode = Boolean(doctorRef && serviceRef && scheduledAt);
  const isReadyForServiceMode = Boolean(serviceRef && scheduledAt);
  const needsPatientConfirmation = isReassign && changeSource === 'PATIENT';
  const canConfirm =
    Boolean(visitId && selectedDoctor) &&
    !isRegisteredDefault &&
    !isCurrentAssignedDoctor &&
    !assignDoctor.isPending &&
    !assignRoom.isPending &&
    selectedDoctor?.isEligible !== false &&
    !dispatchBlockReason &&
    (!needsPatientConfirmation || patientPriceConfirmed);

  const visibleQueueNumber = liveQueueReady
    ? liveQueueNumber
    : showReservedBlock
      ? null
      : (assignedRoom?.queueNumber ?? assigned?.queueNumber ?? null);
  const priceDelta =
    assigned?.confirmedPriceAmount != null && priceBeforeAssignment != null
      ? assigned.confirmedPriceAmount - priceBeforeAssignment
      : null;
  const priceChanged = priceDelta != null && priceDelta !== 0;
  const selectedPrice = selectedDoctor?.estimatedPrice?.amount ?? null;
  const selectedPriceDelta =
    selectedPrice != null && currentConfirmedPrice != null
      ? selectedPrice - currentConfirmedPrice
      : null;

  return (
    <div className="space-y-4">
      <section
        aria-label="Bối cảnh điều phối"
        className="rounded-2xl border border-border bg-white p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-navy">Bối cảnh điều phối</h2>
            <p className="text-[11px] text-sub">
              Ca và khung giờ do máy chủ quyết định theo thời điểm khám bên dưới.
            </p>
          </div>
          <div role="tablist" aria-label="Chế độ điều phối" className="flex gap-2">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'DOCTOR'}
              onClick={() => handleModeChange('DOCTOR')}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                mode === 'DOCTOR'
                  ? 'border-primary bg-primary text-white'
                  : 'border-border bg-white text-navy hover:bg-canvas'
              }`}
            >
              <Stethoscope className="h-3.5 w-3.5" aria-hidden="true" />
              Theo bác sĩ
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'SERVICE'}
              onClick={() => handleModeChange('SERVICE')}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                mode === 'SERVICE'
                  ? 'border-primary bg-primary text-white'
                  : 'border-border bg-white text-navy hover:bg-canvas'
              }`}
            >
              <Users className="h-3.5 w-3.5" aria-hidden="true" />
              Theo dịch vụ
            </button>
          </div>
        </div>

        <form onSubmit={handleApply} className="mt-4 grid gap-3 md:grid-cols-4">
          <Input
            label="Thời điểm khám"
            type="datetime-local"
            required
            min={fallbackScheduledAt}
            error={scheduledAtError}
            value={filters.scheduledAt}
            onChange={(event) => {
              setScheduledAtTouched(true);
              setFilters((previous) => ({ ...previous, scheduledAt: event.target.value }));
            }}
          />
          <Input
            label="Dịch vụ (ID hoặc mã)"
            required
            placeholder="Ví dụ: 12 hoặc DV-EX-01"
            value={displayedService}
            onChange={(event) =>
              setFilters((previous) => ({
                ...previous,
                serviceIdOrCode: event.target.value,
              }))
            }
          />
          {mode === 'DOCTOR' ? (
            <Input
              label="Bác sĩ đã đăng ký (ID hoặc mã)"
              required
              placeholder="Ví dụ: 7 hoặc BS-0007"
              value={displayedDoctor}
              onChange={(event) =>
                setFilters((previous) => ({
                  ...previous,
                  doctorIdOrCode: event.target.value,
                }))
              }
            />
          ) : null}
          <div className="flex flex-col justify-end gap-2">
            {mode === 'DOCTOR' ? (
              <label className="flex items-center gap-2 text-[11px] font-semibold text-sub">
                <input
                  type="checkbox"
                  checked={filters.includeSuggestions}
                  onChange={(event) =>
                    setFilters((previous) => ({
                      ...previous,
                      includeSuggestions: event.target.checked,
                    }))
                  }
                />
                Gợi ý bác sĩ thay thế khi quá tải
              </label>
            ) : null}
            <Button type="submit" size="sm" variant="secondary" className="self-start">
              <Search className="h-3.5 w-3.5" aria-hidden="true" />
              Áp dụng bối cảnh
            </Button>
          </div>
        </form>

        {visitContext ? (
          <div
            aria-label="Thông tin lượt khám"
            className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1 rounded-lg border border-border bg-canvas px-3 py-2 text-[11px] text-sub"
          >
            <span>
              Bệnh nhân: <strong className="text-ink">{visitContext.patient.fullName}</strong> (
              {visitContext.patient.patientCode})
            </span>
            <span>
              Dịch vụ: <strong className="text-ink">{visitContext.patient.serviceName}</strong>
            </span>
            <span>
              BS hiện tại:{' '}
              <strong className="text-ink">
                {visitContext.currentDoctorName ?? 'Chưa phân công'}
              </strong>
            </span>
            <span>
              Buồng khám:{' '}
              <strong className="text-ink">
                {visitContext.currentExaminationRoomName ?? 'Chưa phân buồng'}
              </strong>
            </span>
            {assignedRoom ? (
              <span>
                Đã gán buồng:{' '}
                <strong className="text-emerald-700">
                  {assignedRoom.roomName}
                  {assignedRoom.queueNumber != null ? ` — STT ${assignedRoom.queueNumber}` : ''}
                </strong>
              </span>
            ) : null}
            {currentConfirmedPrice != null ? (
              <span>
                Giá hiện tại:{' '}
                <strong className="text-ink">{formatDispatchMoney(currentConfirmedPrice)}</strong>
              </span>
            ) : null}
          </div>
        ) : null}
        {visitContextQuery.isError ? (
          <Alert tone="warning" className="mt-3">
            Không tải được ngữ cảnh lượt khám: {getErrorMessage(visitContextQuery.error)}.
          </Alert>
        ) : null}

        {ticketQuery.data ? (
          <p className="mt-3 text-[11px] text-sub">
            Đã nạp bối cảnh từ phiếu khám <strong>{ticketQuery.data.visitCode}</strong>.
          </p>
        ) : null}
        {ticketQuery.isError ? (
          <Alert tone="warning" className="mt-3">
            Không nạp được phiếu khám: {getErrorMessage(ticketQuery.error)}. Nhập bối cảnh thủ công
            bên trên.
          </Alert>
        ) : null}
      </section>

      {mode === 'DOCTOR' ? (
        <DoctorModeSection
          ready={isReadyForDoctorMode}
          isPending={doctorQuery.isPending}
          isError={doctorQuery.isError}
          error={doctorQuery.error}
          isFetching={doctorQuery.isFetching}
          data={doctorData}
          selectedDoctorId={selectedDoctorId}
          onSelect={handleSelectDoctor}
          onRetry={() => void doctorQuery.refetch()}
        />
      ) : (
        <ServiceModeSection
          ready={isReadyForServiceMode}
          isPending={serviceQuery.isPending}
          isError={serviceQuery.isError}
          error={serviceQuery.error}
          isFetching={serviceQuery.isFetching}
          data={serviceData}
          page={page}
          pageSize={pageSize}
          selectedDoctorId={selectedDoctorId}
          onSelect={handleSelectDoctor}
          onPageChange={(nextPage) => {
            setSelectedDoctorId(null);
            setPage(nextPage);
          }}
          onPageSizeChange={(nextPageSize) => {
            setSelectedDoctorId(null);
            setPageSize(nextPageSize);
            setPage(1);
          }}
          onRetry={() => void serviceQuery.refetch()}
        />
      )}

      {roomAssignmentRequired ? (
        <section
          aria-label="Chọn buồng khám điều phối"
          className="space-y-3 rounded-2xl border border-border bg-white p-5"
        >
          <div>
            <h3 className="text-sm font-bold text-navy">Buồng khám bắt buộc</h3>
            <p className="text-[11px] text-sub">
              {hasAssignedDoctor
                ? 'Lượt khám đã có bác sĩ nhưng chưa có buồng khám: chọn buồng để cấp số thứ tự vào hàng đợi.'
                : 'Lượt khám dịch vụ chưa có bác sĩ: chọn bác sĩ và buồng khám trước khi xác nhận để cấp số thứ tự.'}
            </p>
          </div>

          {roomsQuery.isPending ? (
            <div className="flex items-center justify-center gap-2 py-6 text-xs text-sub">
              <Spinner className="h-4 w-4" />
              Đang tải buồng khám tương thích...
            </div>
          ) : null}

          {roomsQuery.isError ? (
            <div className="space-y-3">
              <Alert tone="error">{getErrorMessage(roomsQuery.error)}</Alert>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void roomsQuery.refetch()}
                loading={roomsQuery.isFetching}
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Thử lại
              </Button>
            </div>
          ) : null}

          {!roomsQuery.isPending && !roomsQuery.isError ? (
            readyRooms.length > 0 ? (
              <AssignRoomSelector
                serviceName={
                  roomsQuery.data?.departmentName ??
                  visitContext?.patient.serviceName ??
                  'Buồng khám lâm sàng'
                }
                requirement="Chỉ buồng còn chỗ (Sẵn sàng) mới được chọn."
                rooms={readyRooms}
                selectedRoomId={selectedRoomId}
                onSelect={(roomId) => {
                  setSelectedRoomId(roomId);
                  assignRoom.reset();
                }}
              />
            ) : (
              <Alert tone="info">Chưa có buồng khám trống cho dịch vụ này.</Alert>
            )
          ) : null}

          {selectedRoom ? (
            <p className="text-xs font-semibold text-emerald-700" aria-live="polite">
              Đã chọn buồng: {selectedRoom.name} ({selectedRoom.location})
            </p>
          ) : null}

          {assigned ? (
            <div className="flex items-center gap-3">
              <Button
                size="sm"
                disabled={!selectedRoom || assignRoom.isPending}
                loading={assignRoom.isPending}
                onClick={() => {
                  if (!selectedRoom) return;
                  void assignRoom
                    .mutateAsync(selectedRoom.id)
                    .then(() => {
                      setRoomFlowStarted(false);
                      void queryClient.invalidateQueries({
                        queryKey: ['reception', 'visit-ticket'],
                      });
                      void queryClient.invalidateQueries({
                        queryKey: ['reception', 'visit', visitId, 'rooms'],
                      });
                      void queryClient.invalidateQueries({ queryKey: ['reception'] });
                    })
                    .catch(() => {
                      // Mutation state renders the BE error above.
                    });
                }}
              >
                Gán buồng khám
              </Button>
              <span className="text-[11px] text-sub">
                Bác sĩ đã được phân công — chỉ còn bước gán buồng để cấp số thứ tự.
              </span>
            </div>
          ) : null}
        </section>
      ) : null}

      {isReassign ? (
        <section
          aria-label="Nguồn đổi bác sĩ"
          className="space-y-3 rounded-2xl border border-border bg-white p-5"
        >
          <h3 className="text-sm font-bold text-navy">Nguồn đổi bác sĩ</h3>
          <div
            role="radiogroup"
            aria-label="Nguồn đổi bác sĩ"
            className="grid gap-2 sm:grid-cols-2"
          >
            <label
              className={`flex cursor-pointer items-start gap-2 rounded-xl border p-3 text-xs ${
                changeSource === 'HOSPITAL'
                  ? 'border-primary bg-primary/5'
                  : 'border-border bg-white'
              }`}
            >
              <input
                type="radio"
                name="changeSource"
                value="HOSPITAL"
                checked={changeSource === 'HOSPITAL'}
                onChange={() => {
                  setChangeSource('HOSPITAL');
                  setPatientPriceConfirmed(false);
                }}
                className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
              />
              <span>
                <span className="block font-bold text-ink">Bệnh viện điều phối</span>
                <span className="text-sub">
                  Không thu thêm; nếu bác sĩ mới rẻ hơn thì giảm theo giá mới.
                </span>
              </span>
            </label>
            <label
              className={`flex cursor-pointer items-start gap-2 rounded-xl border p-3 text-xs ${
                changeSource === 'PATIENT'
                  ? 'border-primary bg-primary/5'
                  : 'border-border bg-white'
              }`}
            >
              <input
                type="radio"
                name="changeSource"
                value="PATIENT"
                checked={changeSource === 'PATIENT'}
                onChange={() => setChangeSource('PATIENT')}
                className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
              />
              <span>
                <span className="block font-bold text-ink">Bệnh nhân yêu cầu</span>
                <span className="text-sub">
                  Áp dụng giá của bác sĩ mới; phải xác nhận mức giá với bệnh nhân.
                </span>
              </span>
            </label>
          </div>

          {needsPatientConfirmation ? (
            <label className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-semibold text-amber-900">
              <input
                type="checkbox"
                checked={patientPriceConfirmed}
                onChange={(event) => setPatientPriceConfirmed(event.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
                aria-label="Xác nhận giá khám mới với bệnh nhân"
              />
              <span>
                Tôi đã thông báo và bệnh nhân đồng ý mức giá khám của bác sĩ mới. Nếu giao dịch đã
                thanh toán và giá thay đổi, hệ thống sẽ chặn (chưa hỗ trợ hoàn tiền).
              </span>
            </label>
          ) : null}

          {hasPendingQr ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                Lượt khám đang có QR chờ thanh toán. Nếu giá khám thay đổi, QR này sẽ bị huỷ — vui
                lòng tạo lại QR sau khi đổi giá.
              </span>
            </div>
          ) : null}

          <div>
            <label htmlFor="reassign-doctor-reason" className="text-xs font-semibold text-navy">
              Lý do đổi bác sĩ (tùy chọn)
            </label>
            <textarea
              id="reassign-doctor-reason"
              rows={2}
              maxLength={500}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Ví dụ: Bác sĩ nghỉ trực, bệnh nhân yêu cầu đổi bác sĩ..."
              className="mt-1 w-full rounded-lg border border-border bg-canvas px-3 py-2 text-xs text-ink outline-none focus:border-primary focus:bg-white"
            />
          </div>
        </section>
      ) : null}

      {assignDoctor.isError ? (
        <Alert tone="error">
          {resolveDoctorCapacityError(assignDoctor.error) ??
            resolveAssignDoctorError(assignDoctor.error)}
        </Alert>
      ) : null}

      {assignRoom.isError ? (
        <Alert tone="error">Không gán được buồng khám: {getErrorMessage(assignRoom.error)}</Alert>
      ) : null}

      {assigned ? (
        <div
          role="status"
          data-testid="dispatch-assign-result"
          className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>
              Đã {assigned.previousDoctorId ? 'đổi' : 'phân bổ'} {assigned.assignedDoctorName}
              {assignedRoom?.roomName || assigned.roomName
                ? ` — ${assignedRoom?.roomName ?? assigned.roomName}`
                : ''}
              {visibleQueueNumber != null ? ` — STT ${visibleQueueNumber}` : ' — STT —'}
            </span>
            {visitId && !assignedRoom ? (
              <Button
                size="sm"
                onClick={() =>
                  navigate(`/reception/assign-room?visitId=${encodeURIComponent(visitId)}`)
                }
              >
                Gán buồng khám
              </Button>
            ) : null}
          </div>
          {priceDelta != null && priceBeforeAssignment != null ? (
            <p className="text-xs">
              Giá khám: {formatDispatchMoney(priceBeforeAssignment)} →{' '}
              <strong>{formatDispatchMoney(assigned.confirmedPriceAmount ?? 0)}</strong>
              {priceChanged ? (
                <span className="ml-1 font-semibold">
                  (chênh {priceDelta > 0 ? '+' : ''}
                  {formatDispatchMoney(priceDelta)})
                </span>
              ) : (
                <span className="ml-1">(không đổi)</span>
              )}
              {getPriceSourceLabel(assigned.priceSource)
                ? ` • ${getPriceSourceLabel(assigned.priceSource)}`
                : ''}
            </p>
          ) : null}
        </div>
      ) : null}

      {assigned && priceChanged ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            Giá khám đã thay đổi sau khi đổi bác sĩ. Mọi QR thanh toán đang chờ của lượt khám đã bị
            huỷ — vui lòng tạo lại QR theo giá mới trước khi bệnh nhân thanh toán.
          </span>
        </div>
      ) : null}

      {showReservedBlock && visitId ? (
        <section
          data-testid="dispatch-exam-fee-reserved"
          aria-label="Phí khám chưa thanh toán"
          className="space-y-3"
        >
          <Alert tone="warning">
            <span className="font-bold">Chưa thanh toán phí khám — lượt đang giữ chỗ. </span>
            Bác sĩ và buồng đã được phân công nhưng chưa cấp số thứ tự. Hoàn tất thu phí để chuyển
            sang hàng đợi.
          </Alert>
          <CheckInExamFeeStep
            visitIdOrCode={visitId}
            patientName={visitContext?.patient.fullName ?? 'Bệnh nhân'}
            patientCode={visitContext?.patient.patientCode}
            isExaminationFeePaid={false}
            examinationFee={null}
            onGateChange={handleFeeGateChange}
            onPaid={handleExamFeePaid}
          />
        </section>
      ) : null}

      {assignmentQueueReserved && examFeeSettled && !liveQueueReady ? (
        <Alert tone="info">Đã thanh toán phí khám — đang cập nhật số thứ tự thật từ máy chủ.</Alert>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-white p-4">
        <div className="space-y-1 text-sm text-sub" data-testid="dispatch-selection">
          {selectedDoctor ? (
            <>
              <div>
                Đang chọn: <strong className="text-navy">{selectedDoctor.doctorName}</strong>
                {isRegisteredDefault ? ' (bác sĩ đã đăng ký — mặc định)' : ' (thay đổi thủ công)'}
              </div>
              {selectedDoctor.estimatedPrice ? (
                <div className="text-[11px]">
                  Giá dự kiến: {formatDispatchMoney(selectedDoctor.estimatedPrice.amount)}
                  {priceSourceLabel(selectedDoctor.estimatedPrice.priceSource)
                    ? ` • ${priceSourceLabel(selectedDoctor.estimatedPrice.priceSource)}`
                    : ''}
                  {selectedPriceDelta != null && selectedPriceDelta !== 0
                    ? ` • chênh ${selectedPriceDelta > 0 ? '+' : ''}${formatDispatchMoney(selectedPriceDelta)}`
                    : ''}
                </div>
              ) : null}
            </>
          ) : (
            'Chưa phân công'
          )}
        </div>
        <div className="flex items-center gap-3">
          {dispatchBlockReason ? (
            <span
              data-testid="dispatch-confirm-reason"
              role="status"
              className="text-[11px] font-semibold text-amber-700"
            >
              {dispatchBlockReason}
            </span>
          ) : null}
          {mode === 'DOCTOR' && isRegisteredDefault ? (
            <span className="text-[11px] text-sub">
              Hệ thống không tự đổi; chọn một gợi ý để đổi thủ công.
            </span>
          ) : null}
          <Button
            onClick={() => void handleConfirm()}
            disabled={!canConfirm}
            loading={assignDoctor.isPending || assignRoom.isPending}
          >
            {isReassign ? 'Xác nhận đổi bác sĩ' : 'Xác nhận gán bác sĩ'}
          </Button>
        </div>
      </div>
    </div>
  );
}

interface DoctorModeSectionProps {
  ready: boolean;
  isPending: boolean;
  isError: boolean;
  error: unknown;
  isFetching: boolean;
  data: DoctorDispatchResponse | undefined;
  selectedDoctorId: number | null;
  onSelect: (doctorId: number) => void;
  onRetry: () => void;
}

function DoctorModeSection({
  ready,
  isPending,
  isError,
  error,
  isFetching,
  data,
  selectedDoctorId,
  onSelect,
  onRetry,
}: DoctorModeSectionProps) {
  if (!ready) {
    return <Alert tone="info">Nhập bác sĩ, dịch vụ và thời điểm khám để xem công suất.</Alert>;
  }
  if (isPending) {
    return (
      <div className="flex items-center justify-center gap-2 py-16 text-xs text-sub">
        <Spinner className="h-4 w-4" />
        Đang tải công suất bác sĩ...
      </div>
    );
  }
  if (isError) {
    return (
      <div className="space-y-3">
        <Alert tone="error">{getErrorMessage(error)}</Alert>
        <Button variant="secondary" size="sm" onClick={onRetry} loading={isFetching}>
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Thử lại
        </Button>
      </div>
    );
  }
  if (!data) return null;

  const registeredSelected = selectedDoctorId === null || selectedDoctorId === data.doctor.doctorId;
  const hasSuggestions = data.suggestions.length > 0;
  const showCapacityWarning =
    data.requiresAlternative || data.isOverCapacity || data.isNearCapacity;

  return (
    <div className="space-y-3">
      <ServiceHeader
        service={data.service}
        shiftCode={data.shiftCode}
        scheduledAt={data.scheduledAt}
      >
        <Badge tone={data.isOverCapacity ? 'rose' : data.isNearCapacity ? 'amber' : 'emerald'}>
          {data.isOverCapacity ? 'Quá tải' : data.isNearCapacity ? 'Gần đầy' : 'Còn công suất'}
        </Badge>
      </ServiceHeader>

      {data.warnings.length > 0 ? (
        <Alert tone="warning">
          <ul className="list-disc space-y-1 pl-4">
            {data.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </Alert>
      ) : null}

      <section aria-label="Bác sĩ đã đăng ký" className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-navy">Bác sĩ đã đăng ký (mặc định)</h3>
          <span className="text-[11px] text-sub">Không tự đổi bác sĩ khi quá tải.</span>
        </div>
        <div role="radiogroup" aria-label="Bác sĩ đã đăng ký">
          <DispatchDoctorCard
            doctor={data.doctor}
            selected={registeredSelected}
            selectable
            onSelect={onSelect}
          />
        </div>
      </section>

      {showCapacityWarning ? (
        <Alert tone="warning">
          Bác sĩ đã đăng ký đang quá tải/gần đầy.{' '}
          {hasSuggestions
            ? 'Chọn thủ công một bác sĩ gợi ý bên dưới nếu cần đổi.'
            : 'Không có bác sĩ thay thế còn công suất cho ca này.'}
        </Alert>
      ) : null}

      {hasSuggestions ? (
        <section aria-label="Gợi ý bác sĩ thay thế" className="space-y-2">
          <h3 className="text-sm font-bold text-navy">Gợi ý bác sĩ thay thế từ máy chủ</h3>
          <div role="radiogroup" aria-label="Bác sĩ gợi ý" className="space-y-2">
            {data.suggestions.map((doctor) => (
              <DispatchDoctorCard
                key={doctor.doctorId}
                doctor={doctor}
                selected={selectedDoctorId === doctor.doctorId}
                selectable={doctor.isEligible}
                onSelect={onSelect}
              />
            ))}
          </div>
        </section>
      ) : null}

      {!showCapacityWarning && !hasSuggestions ? (
        <Alert tone="success">Bác sĩ đã đăng ký còn công suất; không cần đổi bác sĩ.</Alert>
      ) : null}
    </div>
  );
}

interface ServiceModeSectionProps {
  ready: boolean;
  isPending: boolean;
  isError: boolean;
  error: unknown;
  isFetching: boolean;
  data: ServiceDoctorDispatchResponse | undefined;
  page: number;
  pageSize: number;
  selectedDoctorId: number | null;
  onSelect: (doctorId: number) => void;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  onRetry: () => void;
}

function ServiceModeSection({
  ready,
  isPending,
  isError,
  error,
  isFetching,
  data,
  page,
  pageSize,
  selectedDoctorId,
  onSelect,
  onPageChange,
  onPageSizeChange,
  onRetry,
}: ServiceModeSectionProps) {
  if (!ready) {
    return <Alert tone="info">Nhập dịch vụ và thời điểm khám để xem danh sách bác sĩ.</Alert>;
  }
  if (isPending) {
    return (
      <div className="flex items-center justify-center gap-2 py-16 text-xs text-sub">
        <Spinner className="h-4 w-4" />
        Đang tải danh sách bác sĩ...
      </div>
    );
  }
  if (isError) {
    return (
      <div className="space-y-3">
        <Alert tone="error">{getErrorMessage(error)}</Alert>
        <Button variant="secondary" size="sm" onClick={onRetry} loading={isFetching}>
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Thử lại
        </Button>
      </div>
    );
  }
  if (!data) return null;

  return (
    <div className="space-y-3">
      <ServiceHeader
        service={data.service}
        shiftCode={data.shiftCode}
        scheduledAt={data.scheduledAt}
      >
        <Badge tone="sky">{data.total} bác sĩ đủ điều kiện</Badge>
      </ServiceHeader>

      {data.items.length === 0 ? (
        <Alert tone="info">Không có bác sĩ đủ điều kiện và còn công suất cho dịch vụ này.</Alert>
      ) : (
        <section aria-label="Bác sĩ đủ điều kiện" className="space-y-2">
          <h3 className="text-sm font-bold text-navy">Bác sĩ đủ điều kiện, sắp theo tải</h3>
          <div role="radiogroup" aria-label="Danh sách bác sĩ đủ điều kiện" className="space-y-2">
            {data.items.map((doctor) => (
              <DispatchDoctorCard
                key={doctor.doctorId}
                doctor={doctor}
                selected={selectedDoctorId === doctor.doctorId}
                selectable={
                  doctor.isEligible &&
                  doctor.isActive &&
                  !(
                    data.service.departmentId != null &&
                    doctor.departmentId != null &&
                    doctor.departmentId !== data.service.departmentId
                  )
                }
                onSelect={onSelect}
              />
            ))}
          </div>
        </section>
      )}

      {data.total > 0 ? (
        <div className="overflow-hidden rounded-2xl border border-border">
          <Pagination
            totalItems={data.total}
            currentPage={data.page || page}
            pageSize={data.pageSize || pageSize}
            onPageChange={onPageChange}
            onPageSizeChange={onPageSizeChange}
            itemLabel="bác sĩ"
            pageSizeOptions={[...DISPATCH_PAGE_SIZE_OPTIONS]}
          />
        </div>
      ) : null}

      {data.excludedDoctors.length > 0 ? (
        <section aria-label="Bác sĩ bị loại" className="space-y-2">
          <h3 className="text-sm font-bold text-navy">
            Bác sĩ bị loại ({data.excludedDoctors.length})
          </h3>
          <div className="space-y-2">
            {data.excludedDoctors.map((doctor) => (
              <DispatchDoctorCard
                key={doctor.doctorId}
                doctor={doctor}
                selected={false}
                selectable={false}
                onSelect={onSelect}
              />
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

function ServiceHeader({
  service,
  shiftCode,
  scheduledAt,
  children,
}: {
  service: DispatchServiceSummary;
  shiftCode: string;
  scheduledAt: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-white px-4 py-3">
      <div className="min-w-0">
        <div className="truncate text-sm font-bold text-navy">
          {service.serviceName}{' '}
          <span className="font-mono text-[10px] font-semibold text-sub">
            {service.serviceCode}
          </span>
        </div>
        <div className="text-[11px] text-sub">
          {service.departmentName ?? 'Chưa rõ khoa'} • Ca {shiftCode || '—'} •{' '}
          {scheduledAt ? new Date(scheduledAt).toLocaleString('vi-VN') : '—'}
        </div>
      </div>
      {children}
    </div>
  );
}
