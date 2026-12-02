import { ArrowLeft, RefreshCw, Search, Stethoscope, Users } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';

import { useServerToday } from '@/shared/hooks/use-server-today';
import { resolveDoctorCapacityError } from '@/shared/lib/doctor-capacity-error';
import { getErrorMessage } from '@/shared/lib/get-error-message';
import { Alert } from '@/shared/ui/alert';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Input } from '@/shared/ui/input';
import { Pagination } from '@/shared/ui/pagination';
import { Spinner } from '@/shared/ui/spinner';

import { DispatchDoctorCard } from '../components/dispatch-doctor-card';
import { ReceptionSidebar } from '../components/reception-sidebar';
import {
  DOCTOR_DISPATCH_QUERY_ROOT,
  useDoctorDispatch,
  useServiceDoctorDispatch,
} from '../hooks/use-doctor-dispatch';
import { useAssignDoctorMutation } from '../hooks/use-reception-api';
import { useExaminationTicket } from '../hooks/use-visit-ticket';
import type {
  DispatchMode,
  DispatchServiceSummary,
  DoctorDispatchResponse,
  ServiceDoctorDispatchResponse,
} from '../types/doctor-dispatch.types';
import {
  DISPATCH_PAGE_SIZE_OPTIONS,
  formatHospitalDateTimeInput,
  normalizeScheduledAtParam,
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

export function DoctorDispatchPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { now } = useServerToday();
  const visitId = searchParams.get('visitId')?.trim() ?? '';
  const fallbackScheduledAt = formatHospitalDateTimeInput(now);

  const [mode, setMode] = useState<DispatchMode>(() => readInitialMode(searchParams));
  const [filters, setFilters] = useState<DispatchFilters>(() =>
    readInitialFilters(searchParams, fallbackScheduledAt),
  );
  const [applied, setApplied] = useState<DispatchFilters>(() =>
    readInitialFilters(searchParams, fallbackScheduledAt),
  );
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [selectedDoctorId, setSelectedDoctorId] = useState<number | null>(null);

  const needsVisitSeed = Boolean(visitId && (!applied.doctorIdOrCode || !applied.serviceIdOrCode));
  const ticketQuery = useExaminationTicket(needsVisitSeed ? visitId : null);
  const seededFromTicket = useRef(false);

  useEffect(() => {
    if (seededFromTicket.current || !ticketQuery.data) return;
    const ticketDoctor = ticketQuery.data.doctorId
      ? String(ticketQuery.data.doctorId)
      : ticketQuery.data.doctorCode;
    const ticketService = ticketQuery.data.serviceId
      ? String(ticketQuery.data.serviceId)
      : (ticketQuery.data.serviceCode ?? '');
    seededFromTicket.current = true;
    if (!ticketDoctor && !ticketService) return;

    const fill = (previous: DispatchFilters): DispatchFilters => ({
      ...previous,
      doctorIdOrCode: previous.doctorIdOrCode || ticketDoctor,
      serviceIdOrCode: previous.serviceIdOrCode || ticketService,
    });
    setFilters(fill);
    setApplied(fill);
  }, [ticketQuery.data]);

  useEffect(() => {
    setSelectedDoctorId(null);
    setPage(1);
  }, [applied, mode]);

  const scheduledAt = normalizeScheduledAtParam(applied.scheduledAt);
  const doctorRef = applied.doctorIdOrCode.trim();
  const serviceRef = applied.serviceIdOrCode.trim();

  const doctorQuery = useDoctorDispatch(
    mode === 'DOCTOR' && doctorRef && serviceRef && scheduledAt
      ? {
          doctorIdOrCode: doctorRef,
          ...(/^\d+$/.test(serviceRef) ? { serviceId: serviceRef } : { serviceCode: serviceRef }),
          scheduledAt,
          includeSuggestions: applied.includeSuggestions,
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

  const assignDoctor = useAssignDoctorMutation(visitId);

  const handleApply = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setApplied({ ...filters, scheduledAt: filters.scheduledAt.trim() });
    setPage(1);
  };

  const handleConfirm = () => {
    if (!visitId || !selectedDoctor || isRegisteredDefault) return;
    assignDoctor.mutate(
      { visitId, doctorId: String(selectedDoctor.doctorId), roomName: '' },
      {
        onSuccess: () => {
          void queryClient.invalidateQueries({ queryKey: DOCTOR_DISPATCH_QUERY_ROOT });
          void queryClient.invalidateQueries({ queryKey: ['reception', 'visit', visitId] });
          void queryClient.invalidateQueries({ queryKey: ['reception', 'visit-ticket'] });
        },
      },
    );
  };

  const isReadyForDoctorMode = Boolean(doctorRef && serviceRef && scheduledAt);
  const isReadyForServiceMode = Boolean(serviceRef && scheduledAt);
  const canConfirm =
    Boolean(visitId && selectedDoctor) &&
    !isRegisteredDefault &&
    !assignDoctor.isPending &&
    selectedDoctor?.isEligible !== false;

  return (
    <div className="flex min-h-screen bg-canvas font-sans text-ink antialiased">
      <ReceptionSidebar activeItem="dispatch" />

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 items-center gap-3 border-b border-border bg-white px-6">
          <button
            type="button"
            onClick={() => navigate('/reception')}
            aria-label="Quay lại dashboard tiếp đón"
            className="rounded-xl p-2 text-sub transition-colors hover:bg-canvas hover:text-navy"
          >
            <ArrowLeft className="h-5 w-5" aria-hidden="true" />
          </button>
          <div>
            <div className="text-sm font-bold text-navy">Điều phối bác sĩ theo công suất</div>
            <div className="text-[11px] text-sub">
              Bảng công suất ngày/ca và danh sách bác sĩ đủ điều kiện
            </div>
          </div>
          {visitId ? (
            <Badge tone="sky" className="ml-auto">
              Lượt khám {visitId}
            </Badge>
          ) : null}
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 space-y-4 p-6">
          {!visitId ? (
            <Alert tone="warning">
              Chưa gắn lượt khám. Bạn vẫn xem được công suất/gợi ý, nhưng chỉ phân bổ được bác sĩ
              khi mở màn này từ luồng tiếp đón có mã lượt khám.
            </Alert>
          ) : null}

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
                  onClick={() => setMode('DOCTOR')}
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
                  onClick={() => setMode('SERVICE')}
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
                value={filters.scheduledAt}
                onChange={(event) =>
                  setFilters((previous) => ({ ...previous, scheduledAt: event.target.value }))
                }
              />
              <Input
                label="Dịch vụ (ID hoặc mã)"
                required
                placeholder="Ví dụ: 12 hoặc DV-EX-01"
                value={filters.serviceIdOrCode}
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
                  value={filters.doctorIdOrCode}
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

            {ticketQuery.data ? (
              <p className="mt-3 text-[11px] text-sub">
                Đã nạp bối cảnh từ phiếu khám <strong>{ticketQuery.data.visitCode}</strong>.
              </p>
            ) : null}
            {ticketQuery.isError ? (
              <Alert tone="warning" className="mt-3">
                Không nạp được phiếu khám: {getErrorMessage(ticketQuery.error)}. Nhập bối cảnh thủ
                công bên trên.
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
              onSelect={setSelectedDoctorId}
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
              onSelect={setSelectedDoctorId}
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

          {assignDoctor.isError ? (
            <Alert tone="error">
              {resolveDoctorCapacityError(assignDoctor.error) ??
                getErrorMessage(assignDoctor.error)}
            </Alert>
          ) : null}

          {assignDoctor.data ? (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700"
            >
              <span>
                Đã phân bổ {assignDoctor.data.doctorName}
                {assignDoctor.data.roomName ? ` — ${assignDoctor.data.roomName}` : ''}
              </span>
              {visitId ? (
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
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-white p-4">
            <div className="text-sm text-sub" data-testid="dispatch-selection">
              {selectedDoctor ? (
                <>
                  Đang chọn: <strong className="text-navy">{selectedDoctor.doctorName}</strong>
                  {isRegisteredDefault ? ' (bác sĩ đã đăng ký — mặc định)' : ' (thay đổi thủ công)'}
                </>
              ) : (
                'Chưa chọn bác sĩ'
              )}
            </div>
            <div className="flex items-center gap-3">
              {mode === 'DOCTOR' && isRegisteredDefault ? (
                <span className="text-[11px] text-sub">
                  Hệ thống không tự đổi; chọn một gợi ý để đổi thủ công.
                </span>
              ) : null}
              <Button
                onClick={handleConfirm}
                disabled={!canConfirm}
                loading={assignDoctor.isPending}
              >
                Xác nhận phân/đổi bác sĩ
              </Button>
            </div>
          </div>
        </main>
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
  const requiresAlternative =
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

      {requiresAlternative ? (
        <section aria-label="Gợi ý bác sĩ thay thế" className="space-y-2">
          <Alert tone="warning">
            Bác sĩ đã đăng ký đang quá tải/gần đầy.{' '}
            {hasSuggestions
              ? 'Chọn thủ công một bác sĩ gợi ý bên dưới nếu cần đổi.'
              : 'Không có bác sĩ thay thế còn công suất cho ca này.'}
          </Alert>
          {hasSuggestions ? (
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
          ) : null}
        </section>
      ) : (
        <Alert tone="success">Bác sĩ đã đăng ký còn công suất; không cần đổi bác sĩ.</Alert>
      )}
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
                selectable={doctor.isEligible}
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
