import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ReceptionAppointmentDetail } from '@/features/reception/types/checkin.types';
import { apiClient } from '@/shared/lib/axios';

import { ScanResultModal } from '../components/scan-result-modal';
import type { ScanResolveResponse, ScanResolveState, ScanResolveTarget } from '../types/scan.types';

// Đồng hồ server cố định cho test mốc đúng giờ/muộn/quá giờ; useServerToday đọc getNow().
const clock = { now: new Date(2026, 11, 1, 9, 0, 0) };

vi.mock('@/shared/lib/server-clock', () => ({
  getNow: () => clock.now,
  getNowMs: () => clock.now.getTime(),
  getServerClockVersion: () => 0,
  subscribeServerClock: () => () => {},
}));

function setClock(hours: number, minutes: number): void {
  clock.now = new Date(2026, 11, 1, hours, minutes, 0, 0);
}

const CODE = 'RS-7K2MPQ9XTB';
const SCHEDULE_CODE = 'VRS-202611-0001';

const EMPTY_TARGET: ScanResolveTarget = {
  patientCode: null,
  patientName: null,
  status: null,
  statusLabel: null,
  scheduleCode: null,
  visitCode: null,
  scheduledReturnAt: null,
  expectedResultAt: null,
  appointmentId: null,
  appointmentCode: null,
  scheduledAt: null,
  scheduledTimeRange: null,
  serviceName: null,
  roomName: null,
  presenceState: null,
  assignedDoctorDisplay: null,
  diagnosticOrderId: null,
  orderCode: null,
  servicePointName: null,
  queueTicketNo: null,
};

function hoursFromNow(hours: number): string {
  return new Date(clock.now.getTime() + hours * 3_600_000).toISOString();
}

function buildReturnScheduleResult(overrides?: Partial<ScanResolveResponse>): ScanResolveResponse {
  return {
    type: 'RETURN_SCHEDULE',
    code: CODE,
    state: 'ACTIVE',
    stateMessage: null,
    allowedActions: ['ARRIVE', 'VIEW'],
    target: {
      ...EMPTY_TARGET,
      scheduleCode: SCHEDULE_CODE,
      visitCode: 'VIS-202611-1024',
      patientCode: 'BN-000077',
      patientName: 'Nguyễn Thị Mai',
      status: 'SCHEDULED',
      statusLabel: 'Đã lập phiếu hẹn',
      scheduledReturnAt: hoursFromNow(50),
      expectedResultAt: hoursFromNow(26),
    },
    ...overrides,
  };
}

function buildAppointmentResult(overrides?: Partial<ScanResolveResponse>): ScanResolveResponse {
  return {
    type: 'APPOINTMENT',
    code: 'AP-QK4MNP8XZ2',
    state: 'ACTIVE',
    stateMessage: null,
    allowedActions: ['CHECKIN', 'VIEW'],
    target: {
      ...EMPTY_TARGET,
      patientCode: 'BN-000091',
      patientName: 'Trần Quốc Bảo',
      status: 'CONFIRMED',
      statusLabel: 'Đã xác nhận',
      appointmentId: 77,
      appointmentCode: 'APT-2026-0077',
      scheduledAt: '2026-12-05T14:30:00',
      scheduledTimeRange: '14:30 - 15:00',
      lateAfter: '2026-12-05T14:45:00',
      slotEndsAt: '2026-12-05T15:00:00',
      serviceName: 'Khám Nội tổng quát',
      roomName: 'Phòng 205',
    },
    ...overrides,
  };
}

function buildVisitResult(): ScanResolveResponse {
  return {
    type: 'VISIT',
    code: 'VS-7K2MPQ9XTB',
    state: 'ACTIVE',
    stateMessage: null,
    allowedActions: ['VIEW'],
    target: {
      ...EMPTY_TARGET,
      patientCode: 'BN-000102',
      patientName: 'Lê Thị Hà',
      status: 'IN_PROGRESS',
      statusLabel: 'Đang khám',
      visitCode: 'VIS-202612-0102',
      presenceState: 'PRESENT',
      assignedDoctorDisplay: 'BS.CKII Nguyễn Văn Hùng',
      roomName: 'Phòng 206',
    },
  };
}

function buildDiagnosticOrderResult(): ScanResolveResponse {
  return {
    type: 'DIAGNOSTIC_ORDER',
    code: 'DO-7K2MPQ9XTB',
    state: 'ACTIVE',
    stateMessage: null,
    allowedActions: ['VIEW'],
    target: {
      ...EMPTY_TARGET,
      patientCode: 'BN-000103',
      patientName: 'Phạm Minh Khoa',
      status: 'IN_PROGRESS',
      statusLabel: 'Đang thực hiện',
      visitCode: 'VIS-202612-0103',
      diagnosticOrderId: 501,
      orderCode: 'CLS-202612-0501',
      serviceName: 'Xét nghiệm công thức máu',
      servicePointName: 'Điểm lấy mẫu 01',
      roomName: 'Phòng lấy mẫu 201',
      queueTicketNo: 'A005',
    },
  };
}

function buildAppointmentDetail(): ReceptionAppointmentDetail {
  return {
    appointmentId: 77,
    appointmentCode: 'APT-2026-0077',
    patientCode: 'BN-000091',
    patientName: 'Trần Quốc Bảo',
    gender: 'MALE',
    birthYear: 1986,
    identityCard: '079******123',
    phoneNumber: '0912 345 678',
    doctorName: 'BS.CKII Nguyễn Văn Hùng',
    department: 'Khoa Nội',
    roomName: 'Phòng 205',
    scheduledAt: '2026-12-01T09:00:00',
    timeRange: '09:00 - 09:30',
    status: 'CONFIRMED',
  };
}

function buildCheckInResponse() {
  return {
    visitId: 9001,
    visitCode: 'VIS-202612-9001',
    ticketNo: 'A018',
    queueNumber: 18,
    priority: 'NORMAL',
    patientCode: 'BN-000091',
    patientName: 'Trần Quốc Bảo',
    departmentName: 'Khoa Nội',
    roomName: 'Phòng 205',
    doctorName: 'BS.CKII Nguyễn Văn Hùng',
    waitingCountBefore: 3,
    estimatedWaitMinutes: 15,
    checkedInAt: '09:10',
    nextStepInstructions: ['Di chuyển đến trước Phòng 205.'],
  };
}

function makeAxiosError(status: number, detail: string, code?: string): AxiosError {
  const config = { headers: {} } as InternalAxiosRequestConfig;
  const response: AxiosResponse = {
    data: code ? { detail, code } : { detail },
    status,
    statusText: String(status),
    headers: {},
    config,
  };
  return new AxiosError(detail, `ERR_BAD_REQUEST_${status}`, config, {}, response);
}

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{`${location.pathname}${location.search}`}</div>;
}

function renderModal(
  result: ScanResolveResponse | null = buildReturnScheduleResult(),
  open = true,
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const ui = (isOpen: boolean) => (
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/reception']}>
        <LocationProbe />
        <Routes>
          <Route
            path="*"
            element={<ScanResultModal open={isOpen} result={result} onClose={() => {}} />}
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
  return { queryClient, ui, ...render(ui(open)) };
}

function noShowAppointmentResult(): ScanResolveResponse {
  const base = buildAppointmentResult();
  return {
    ...base,
    target: {
      ...base.target!,
      status: 'NO_SHOW',
      statusLabel: 'Không đến',
    },
  };
}

describe('ScanResultModal', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    setClock(9, 0);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('RETURN_SCHEDULE: hiện thông tin bệnh nhân, cảnh báo đến sớm và nút "Bệnh nhân đã đến"', () => {
    renderModal(buildReturnScheduleResult());

    expect(screen.getByText('Kết quả quét mã')).toBeInTheDocument();
    expect(screen.getByText('Nguyễn Thị Mai')).toBeInTheDocument();
    expect(screen.getByText('BN-000077')).toBeInTheDocument();
    expect(screen.getByText('VIS-202611-1024')).toBeInTheDocument();
    expect(screen.getByText('Phiếu hẹn trả kết quả cận lâm sàng')).toBeInTheDocument();
    expect(screen.getByText('Bệnh nhân đến sớm hơn lịch hẹn')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Bệnh nhân đã đến/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Check-in bệnh nhân/i })).not.toBeInTheDocument();
  });

  it('bấm "Bệnh nhân đã đến" gọi đúng endpoint arrive và mở nút điều phối', async () => {
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({
      data: { id: 1, scheduleCode: SCHEDULE_CODE, status: 'ARRIVED' },
    });

    renderModal(buildReturnScheduleResult());
    fireEvent.click(screen.getByRole('button', { name: /Bệnh nhân đã đến/i }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(`/visit-return-schedules/${SCHEDULE_CODE}/arrive`, {});
    });
    expect(
      await screen.findByRole('button', { name: /Điều phối khám kết luận/i }),
    ).toBeInTheDocument();
  });

  it('arrive bị 409 → hiện lỗi từ ProblemDetails', async () => {
    vi.spyOn(apiClient, 'post').mockRejectedValue(
      makeAxiosError(409, 'Phiếu hẹn đã được ghi nhận trước đó.'),
    );

    renderModal(buildReturnScheduleResult());
    fireEvent.click(screen.getByRole('button', { name: /Bệnh nhân đã đến/i }));

    expect(await screen.findByText('Phiếu hẹn đã được ghi nhận trước đó.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Bệnh nhân đã đến/i })).toBeInTheDocument();
  });

  it('APPOINTMENT ACTIVE: hiện lịch hẹn, cảnh báo đến sớm và nút check-in', () => {
    renderModal(buildAppointmentResult());

    expect(screen.getByText('Phiếu hẹn khám')).toBeInTheDocument();
    expect(screen.getByText('APT-2026-0077')).toBeInTheDocument();
    expect(screen.getAllByText('Khám Nội tổng quát').length).toBeGreaterThan(0);
    expect(screen.getByText('Phòng 205')).toBeInTheDocument();
    expect(screen.getAllByText(/Đến sớm .* phút/).length).toBeGreaterThan(0);
    // Ngày + giờ hẹn cùng hiển thị, không chỉ giờ.
    expect(screen.getAllByText(/05\/12\/2026/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/14:30/).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: /Check-in bệnh nhân/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Đổi bác sĩ \/ ca khác/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Huỷ lịch hẹn/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Bệnh nhân đã đến/i })).not.toBeInTheDocument();
  });

  it('APPOINTMENT ACTIVE: đổi ca gọi reassign-slot rồi hướng dẫn quét mã mới', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({
      data: {
        slots: [
          {
            slotId: 5,
            doctorId: 9,
            doctorName: 'BS. Lê Văn Mới',
            roomCode: 'P208',
            roomName: 'Phòng 208',
            startsAt: '2026-12-02T10:00:00',
            timeRange: '10:00 - 10:30',
            shift: 'MORNING',
            remainingSlots: 3,
          },
        ],
      },
    });
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({
      data: {
        appointmentId: 77,
        appointmentCode: 'APT-2026-0077',
        newAppointmentId: 91,
        newAppointmentCode: 'APT-2026-0091',
        newSlotId: 5,
        doctorId: 9,
        doctorName: 'BS. Lê Văn Mới',
        roomCode: 'P208',
        roomName: 'Phòng 208',
        startsAt: '2026-12-02T10:00:00',
        timeRange: '10:00 - 10:30',
        status: 'BOOKED',
      },
    });

    renderModal(buildAppointmentResult());
    fireEvent.click(screen.getByRole('button', { name: /Đổi bác sĩ \/ ca khác/i }));

    fireEvent.click(await screen.findByRole('radio', { name: /BS\. Lê Văn Mới/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Bác sĩ bận' }));
    fireEvent.click(screen.getByRole('button', { name: /Xác nhận đổi lịch hẹn/i }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith('/reception/appointments/77/reassign-slot', {
        targetSlotId: 5,
        reason: 'Bác sĩ bận',
      });
    });
    expect(await screen.findByText(/Vui lòng quét mã QR mới của lịch hẹn/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Check-in bệnh nhân/i })).not.toBeInTheDocument();
  });

  it('APPOINTMENT NO_SHOW: cảnh báo vắng mặt + nút walk-in/đặt lịch, không còn check-in', () => {
    setClock(8, 0);
    renderModal(noShowAppointmentResult());

    expect(screen.getByText('Lịch hẹn đã được ghi nhận vắng mặt.')).toBeInTheDocument();
    expect(screen.getByText('Quá khung giờ tiếp đón — lịch hẹn vắng mặt')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Tạo lượt walk-in/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Đặt lịch mới/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Check-in bệnh nhân/i })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Đổi bác sĩ \/ ca khác/i }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Huỷ lịch hẹn/i })).not.toBeInTheDocument();
  });

  it('APPOINTMENT NO_SHOW: "Tạo lượt walk-in" điều hướng kèm patientCode', () => {
    renderModal(noShowAppointmentResult());

    fireEvent.click(screen.getByRole('button', { name: /Tạo lượt walk-in/i }));

    expect(screen.getByTestId('location')).toHaveTextContent(
      '/reception/walk-in?patientCode=BN-000091',
    );
  });

  it('APPOINTMENT NO_SHOW: "Đặt lịch mới" điều hướng sang luồng đặt lịch', () => {
    renderModal(noShowAppointmentResult());

    fireEvent.click(screen.getByRole('button', { name: /Đặt lịch mới/i }));

    expect(screen.getByTestId('location')).toHaveTextContent(/^\/booking$/);
  });

  it('APPOINTMENT: check-in 409 APPOINTMENT_NO_SHOW → đóng form, hiện thông báo + lối tắt', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: buildAppointmentDetail() });
    vi.spyOn(apiClient, 'post').mockRejectedValue(
      makeAxiosError(
        409,
        '[APPOINTMENT_NO_SHOW] Lịch hẹn đã được ghi nhận vắng mặt. Vui lòng tạo lượt khám vãng lai hoặc đặt lịch mới.',
        'APPOINTMENT_NO_SHOW',
      ),
    );

    renderModal(buildAppointmentResult());
    fireEvent.click(screen.getByRole('button', { name: /Check-in bệnh nhân/i }));

    // Timeout 10s (testTimeout 15s): chuỗi 4 bước async độc lập trong 1 test —
    // mount CheckInModal → change reason commit → click CCCD/Xác nhận → mutation reject 409
    // → đóng form + re-render thông báo — cần khoảng cách xa thời gian thực để chịu tải CI.
    fireEvent.change(
      await screen.findByLabelText(/Lý do đến khám hôm nay/i, {}, { timeout: 10000 }),
      {
        target: { value: 'Tái khám cao huyết áp định kỳ' },
      },
    );
    fireEvent.click(screen.getByLabelText(/Đã đối chiếu thông tin CCCD/i));
    // Chờ nút Xác nhận commit xong sau khi đổi form để tránh click khi React chưa kịp render.
    fireEvent.click(
      await screen.findByRole(
        'button',
        { name: /Xác nhận Check-in & Cấp STT/i },
        { timeout: 10000 },
      ),
    );

    expect(
      await screen.findByText(/Lịch hẹn đã được ghi nhận vắng mặt\./, {}, { timeout: 10000 }),
    ).toBeInTheDocument();
    expect(screen.queryByText('Xác Nhận Check-in Lịch Hẹn Khám')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Tạo lượt walk-in/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Đặt lịch mới/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Check-in bệnh nhân/i })).not.toBeInTheDocument();
  });

  it('APPOINTMENT đúng giờ: chip Đúng giờ, check-in vẫn bật', () => {
    setClock(9, 0);
    renderModal(
      buildAppointmentResult({
        target: {
          ...buildAppointmentResult().target!,
          scheduledAt: '2026-12-01T09:00:00',
          scheduledTimeRange: '09:00 - 09:30',
          lateAfter: '2026-12-01T09:15:00',
          slotEndsAt: '2026-12-01T09:30:00',
        },
      }),
    );

    expect(screen.getAllByText('Đúng giờ').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: /Check-in bệnh nhân/i })).toBeInTheDocument();
  });

  it('APPOINTMENT trong [lateAfter, slotEndsAt): Đến muộn đúng X phút + hạn chót, check-in vẫn bật', () => {
    setClock(9, 16);
    renderModal(
      buildAppointmentResult({
        target: {
          ...buildAppointmentResult().target!,
          scheduledAt: '2026-12-01T09:00:00',
          scheduledTimeRange: '09:00 - 09:30',
          lateAfter: '2026-12-01T09:15:00',
          slotEndsAt: '2026-12-01T09:30:00',
        },
      }),
    );

    expect(screen.getAllByText('Đến muộn 16 phút').length).toBeGreaterThan(0);
    expect(
      screen.getByText(/Vẫn được check-in vào khám theo lịch, GIỮ STT, mất ưu tiên giờ hẹn/),
    ).toBeInTheDocument();
    expect(screen.getByText(/Hạn chót 09:30/)).toBeInTheDocument();
    expect(
      screen.getByText(/Giữ STT nhưng xếp theo giờ check-in \(09:16\), sau các lịch hẹn đúng giờ/),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Check-in bệnh nhân/i })).toBeInTheDocument();
  });

  it('APPOINTMENT đúng mốc lateAfter: đã tính là đến muộn', () => {
    setClock(9, 15);
    renderModal(
      buildAppointmentResult({
        target: {
          ...buildAppointmentResult().target!,
          scheduledAt: '2026-12-01T09:00:00',
          scheduledTimeRange: '09:00 - 09:30',
          lateAfter: '2026-12-01T09:15:00',
          slotEndsAt: '2026-12-01T09:30:00',
        },
      }),
    );

    expect(screen.getAllByText('Đến muộn 15 phút').length).toBeGreaterThan(0);
  });

  it('APPOINTMENT thiếu lateAfter/slotEndsAt: không có trạng thái đến khám, check-in vẫn bật', () => {
    setClock(9, 16);
    renderModal(
      buildAppointmentResult({
        target: {
          ...buildAppointmentResult().target!,
          scheduledAt: '2026-12-01T09:00:00',
          scheduledTimeRange: '09:00 - 09:30',
          lateAfter: undefined,
          slotEndsAt: undefined,
        },
      }),
    );

    expect(screen.queryByText(/Đến muộn|Đến sớm|Đúng giờ|Chưa tới giờ check-in/)).toBeNull();
    expect(screen.getByRole('button', { name: /Check-in bệnh nhân/i })).toBeInTheDocument();
  });

  it('APPOINTMENT >= slotEndsAt: Quá khung giờ tiếp đón, ẩn check-in, hiện walk-in/đặt lịch', () => {
    setClock(9, 30);
    renderModal(
      buildAppointmentResult({
        target: {
          ...buildAppointmentResult().target!,
          scheduledAt: '2026-12-01T09:00:00',
          scheduledTimeRange: '09:00 - 09:30',
          lateAfter: '2026-12-01T09:15:00',
          slotEndsAt: '2026-12-01T09:30:00',
        },
      }),
    );

    expect(screen.getAllByText('Quá khung giờ tiếp đón').length).toBeGreaterThan(0);
    expect(screen.getByText('Quá khung giờ tiếp đón — lịch hẹn vắng mặt')).toBeInTheDocument();
    expect(
      screen.getByText(
        /Không check-in theo lịch được. Tạo lượt walk-in \(STT mới\) hoặc đặt lịch mới/,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Check-in bệnh nhân/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Tạo lượt walk-in/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Đặt lịch mới/i })).toBeInTheDocument();
  });

  it('APPOINTMENT trước checkInOpensAt: Chưa tới giờ check-in, khoá nút Check-in', () => {
    setClock(9, 0);
    renderModal(
      buildAppointmentResult({
        target: {
          ...buildAppointmentResult().target!,
          scheduledAt: '2026-12-01T09:00:00',
          scheduledTimeRange: '09:00 - 09:30',
          lateAfter: '2026-12-01T09:15:00',
          slotEndsAt: '2026-12-01T09:30:00',
          checkInOpensAt: '2026-12-01T09:20:00',
        },
      }),
    );

    expect(screen.getAllByText('Chưa tới giờ check-in').length).toBeGreaterThan(0);
    expect(screen.getByText('Check-in mở từ 09:20')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Check-in bệnh nhân/i })).toBeDisabled();
  });

  it('APPOINTMENT đã tới checkInOpensAt: mở khoá check-in và vẫn hiện giờ mở', () => {
    setClock(9, 20);
    renderModal(
      buildAppointmentResult({
        target: {
          ...buildAppointmentResult().target!,
          scheduledAt: '2026-12-01T09:00:00',
          scheduledTimeRange: '09:00 - 09:30',
          lateAfter: '2026-12-01T09:15:00',
          slotEndsAt: '2026-12-01T09:30:00',
          checkInOpensAt: '2026-12-01T09:20:00',
        },
      }),
    );

    expect(screen.queryByText('Chưa tới giờ check-in')).not.toBeInTheDocument();
    expect(screen.getByText('Check-in mở từ 09:20')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Check-in bệnh nhân/i })).toBeEnabled();
  });

  it('APPOINTMENT tự cập nhật trạng thái khi giờ server đổi (tick 30s)', () => {
    vi.useFakeTimers();
    setClock(8, 59);
    renderModal(
      buildAppointmentResult({
        target: {
          ...buildAppointmentResult().target!,
          scheduledAt: '2026-12-01T09:00:00',
          scheduledTimeRange: '09:00 - 09:30',
          lateAfter: '2026-12-01T09:15:00',
          slotEndsAt: '2026-12-01T09:30:00',
        },
      }),
    );

    expect(screen.getAllByText(/Đến sớm .* phút/).length).toBeGreaterThan(0);

    act(() => {
      setClock(9, 16);
      vi.advanceTimersByTime(30_000);
    });

    expect(screen.getAllByText('Đến muộn 16 phút').length).toBeGreaterThan(0);
  });

  it('APPOINTMENT PROCESSED: không còn nút check-in', () => {
    renderModal(
      buildAppointmentResult({
        state: 'PROCESSED',
        stateMessage: 'Lịch hẹn đã được xử lý (đã check-in, đã hoàn tất hoặc đã hủy).',
        allowedActions: ['VIEW'],
      }),
    );

    expect(
      screen.getByText('Lịch hẹn đã được xử lý (đã check-in, đã hoàn tất hoặc đã hủy).'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Check-in bệnh nhân/i })).not.toBeInTheDocument();
  });

  it('APPOINTMENT: check-in tải chi tiết lịch hẹn rồi mở CheckInModal', async () => {
    const getSpy = vi.spyOn(apiClient, 'get').mockResolvedValue({ data: buildAppointmentDetail() });

    renderModal(buildAppointmentResult());
    fireEvent.click(screen.getByRole('button', { name: /Check-in bệnh nhân/i }));

    expect(await screen.findByText('Xác Nhận Check-in Lịch Hẹn Khám')).toBeInTheDocument();
    // Hộp kết quả quét nhường chỗ cho form check-in: heading không còn trong document.
    expect(screen.queryByText('Kết quả quét mã')).not.toBeInTheDocument();
    // Endpoint RECEPTION (không phải appointments/{id} của patient) — lễ tân không 403.
    expect(getSpy).toHaveBeenCalledWith('/reception/appointments/77');
    // Modal check-in nhận ScheduledCheckInAppointment build từ detail (giới tính/năm sinh).
    expect(screen.getAllByText('APT-2026-0077').length).toBeGreaterThan(0);
    expect(screen.getByText('079******123')).toBeInTheDocument();
    expect(screen.getByText(/Nam \(40 tuổi\)/)).toBeInTheDocument();
    // Form check-in hiện cả ngày + giờ hẹn lấy từ scheduledAt của lịch hẹn.
    expect(screen.getByText(/Giờ hẹn/)).toBeInTheDocument();
    expect(screen.getByText(/01\/12\/2026/)).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Xác nhận Check-in & Cấp STT/i }),
    ).toBeInTheDocument();
  });

  it('APPOINTMENT: detail rescheduleRequired → check-in cảnh báo cần đổi ca/huỷ', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({
      data: { ...buildAppointmentDetail(), rescheduleRequired: true },
    });

    renderModal(buildAppointmentResult());
    fireEvent.click(screen.getByRole('button', { name: /Check-in bệnh nhân/i }));

    expect(await screen.findByText(/Bác sĩ\/ca hiện tại không khả dụng/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Đổi bác sĩ \/ ca khác/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Huỷ lịch hẹn/i })).toBeInTheDocument();
  });

  it('APPOINTMENT: lỗi tải chi tiết → alert lỗi, không mở CheckInModal', async () => {
    vi.spyOn(apiClient, 'get').mockRejectedValue(makeAxiosError(404, 'Không tìm thấy lịch hẹn.'));

    renderModal(buildAppointmentResult());
    fireEvent.click(screen.getByRole('button', { name: /Check-in bệnh nhân/i }));

    expect(await screen.findByText('Không tìm thấy lịch hẹn.')).toBeInTheDocument();
    expect(screen.queryByText('Xác Nhận Check-in Lịch Hẹn Khám')).not.toBeInTheDocument();
  });

  it('APPOINTMENT: submit form check-in gọi đúng endpoint rồi đóng form, hiện STT và ẩn nút check-in', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: buildAppointmentDetail() });
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({ data: buildCheckInResponse() });

    renderModal(buildAppointmentResult());
    fireEvent.click(screen.getByRole('button', { name: /Check-in bệnh nhân/i }));

    fireEvent.change(await screen.findByLabelText(/Lý do đến khám hôm nay/i), {
      target: { value: 'Tái khám cao huyết áp định kỳ' },
    });
    fireEvent.click(screen.getByLabelText(/Đã đối chiếu thông tin CCCD/i));
    fireEvent.click(screen.getByRole('button', { name: /Xác nhận Check-in & Cấp STT/i }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/reception/appointments/77/check-in',
        expect.objectContaining({
          reasonForVisit: 'Tái khám cao huyết áp định kỳ',
          isIdentityVerified: true,
        }),
      );
    });

    const body = postSpy.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(body).not.toHaveProperty('bloodPressure');
    expect(body).not.toHaveProperty('heartRate');
    expect(body).not.toHaveProperty('temperature');
    expect(body).not.toHaveProperty('isInsuranceVerified');

    // Form đóng sau khi thành công; hộp kết quả hiện lại với thông báo STT.
    expect(screen.queryByText('Xác Nhận Check-in Lịch Hẹn Khám')).not.toBeInTheDocument();
    expect(await screen.findByText(/STT A018/)).toBeInTheDocument();
    expect(screen.getByText('Kết quả quét mã')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Check-in bệnh nhân/i })).not.toBeInTheDocument();
  });

  it('APPOINTMENT: hủy form check-in quay lại hộp kết quả quét', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: buildAppointmentDetail() });

    renderModal(buildAppointmentResult());
    fireEvent.click(screen.getByRole('button', { name: /Check-in bệnh nhân/i }));

    expect(await screen.findByText('Xác Nhận Check-in Lịch Hẹn Khám')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Hủy bỏ$/i }));

    expect(await screen.findByText('Kết quả quét mã')).toBeInTheDocument();
    expect(screen.queryByText('Xác Nhận Check-in Lịch Hẹn Khám')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Check-in bệnh nhân/i })).toBeInTheDocument();
  });

  it('edge: hộp kết quả bị đóng từ ngoài khi form đang mở → đóng luôn form', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: buildAppointmentDetail() });

    const view = renderModal(buildAppointmentResult());
    fireEvent.click(screen.getByRole('button', { name: /Check-in bệnh nhân/i }));
    expect(await screen.findByText('Xác Nhận Check-in Lịch Hẹn Khám')).toBeInTheDocument();

    view.rerender(view.ui(false));

    expect(screen.queryByText('Xác Nhận Check-in Lịch Hẹn Khám')).not.toBeInTheDocument();
    expect(screen.queryByText('Kết quả quét mã')).not.toBeInTheDocument();
  });

  it('VISIT: hiện lượt khám, hiện diện, bác sĩ và phòng — chỉ xem', () => {
    renderModal(buildVisitResult());

    expect(screen.getByText('Phiếu lượt khám')).toBeInTheDocument();
    expect(screen.getByText('VIS-202612-0102')).toBeInTheDocument();
    expect(screen.getByText('Đang có mặt tại cơ sở')).toBeInTheDocument();
    expect(screen.getByText('BS.CKII Nguyễn Văn Hùng')).toBeInTheDocument();
    expect(screen.getByText('Phòng 206')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Check-in bệnh nhân/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Bệnh nhân đã đến/i })).not.toBeInTheDocument();
  });

  it('DIAGNOSTIC_ORDER: hiện mã chỉ định, dịch vụ, điểm thực hiện, STT — chỉ xem', () => {
    renderModal(buildDiagnosticOrderResult());

    expect(screen.getByText('Phiếu chỉ định cận lâm sàng')).toBeInTheDocument();
    expect(screen.getByText('CLS-202612-0501')).toBeInTheDocument();
    expect(screen.getByText('Xét nghiệm công thức máu')).toBeInTheDocument();
    expect(screen.getByText('Điểm lấy mẫu 01')).toBeInTheDocument();
    expect(screen.getByText('Phòng lấy mẫu 201')).toBeInTheDocument();
    expect(screen.getByText('A005')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Check-in bệnh nhân/i })).not.toBeInTheDocument();
  });

  it.each<[ScanResolveState, string]>([
    ['PROCESSED', 'Phiếu hẹn đã được xử lý.'],
    ['EXPIRED', 'Phiếu hẹn đã hết hiệu lực.'],
    ['REVOKED', 'Mã quét đã bị thu hồi.'],
  ])('%s: hiện lý do và không có nút hành động', (state, message) => {
    renderModal(
      buildReturnScheduleResult({
        state,
        stateMessage: message,
        allowedActions: state === 'PROCESSED' ? ['VIEW'] : [],
        target: state === 'REVOKED' ? null : buildReturnScheduleResult().target,
      }),
    );

    expect(screen.getByText(message)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Bệnh nhân đã đến/i })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Điều phối khám kết luận/i }),
    ).not.toBeInTheDocument();
  });

  it('không có stateMessage → dùng thông điệp dự phòng tiếng Việt', () => {
    renderModal(buildReturnScheduleResult({ state: 'REVOKED', stateMessage: null, target: null }));
    expect(
      screen.getByText('Mã quét đã bị thu hồi. Vui lòng in lại phiếu hẹn mới.'),
    ).toBeInTheDocument();
  });
});
