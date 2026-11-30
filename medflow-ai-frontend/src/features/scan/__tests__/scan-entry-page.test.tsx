import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { RequireAuth } from '@/app/router/guards';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { resolvePostLoginRedirect } from '@/features/auth/utils/role-landing';

import { fetchPatientScanResolve, PATIENT_SCAN_NOT_FOUND_MESSAGE } from '../api/patient-scan.api';
import { ScanEntryPage } from '../pages/scan-entry-page';
import type * as PatientScanApi from '../api/patient-scan.api';
import type { PatientScanResolveResponse, PatientScanTarget } from '../types/patient-scan.types';

vi.mock('../api/patient-scan.api', async (importOriginal) => {
  const actual = await importOriginal<typeof PatientScanApi>();
  return {
    ...actual,
    fetchPatientScanResolve: vi.fn(),
  };
});

const CODE = 'RS-7K2MPQ9XTB';

const EMPTY_TARGET: PatientScanTarget = {
  patientCode: null,
  patientName: null,
  status: null,
  statusLabel: null,
  scheduleCode: null,
  visitCode: null,
  scheduledReturnAt: null,
  expectedResultAt: null,
  appointmentCode: null,
  scheduledAt: null,
  scheduledTimeRange: null,
  presenceState: null,
  serviceName: null,
  orderCode: null,
  servicePointName: null,
  queueTicketNo: null,
  roomName: null,
  departmentName: null,
  hospitalName: null,
  doctorName: null,
};

function buildResult(overrides: Partial<PatientScanResolveResponse>): PatientScanResolveResponse {
  return {
    type: 'RETURN_SCHEDULE',
    code: CODE,
    state: 'ACTIVE',
    stateMessage: null,
    target: null,
    allowedActions: ['VIEW'],
    ...overrides,
  };
}

function makeAxiosError(status: number, detail: string): AxiosError {
  const config = { headers: {} } as InternalAxiosRequestConfig;
  const response: AxiosResponse = {
    data: detail ? { detail } : undefined,
    status,
    statusText: String(status),
    headers: {},
    config,
  };
  return new AxiosError(
    detail || 'Request failed',
    `ERR_BAD_REQUEST_${status}`,
    config,
    {},
    response,
  );
}

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-probe">{location.pathname + location.search}</div>;
}

function renderAt(path: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route
            path="/s/:code"
            element={
              <RequireAuth>
                <ScanEntryPage />
              </RequireAuth>
            }
          />
          <Route path="/login" element={<LocationProbe />} />
          <Route path="/reception" element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function signIn(roles: string[]) {
  useAuthStore.setState({
    user: {
      id: 1,
      email: 'user@medflow.vn',
      fullName: 'Người dùng',
      roles,
      patientCode: null,
    },
    accessToken: 'tok',
    refreshToken: 'rtok',
    isAuthenticated: true,
  });
}

describe('ScanEntryPage /s/:code', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    useAuthStore.setState({
      user: null,
      accessToken: null,
      refreshToken: null,
      isAuthenticated: false,
    });
  });

  it('chưa đăng nhập → /login?returnUrl giữ nguyên /s/<CODE>, không thấy trang đưa phiếu cho quầy', () => {
    renderAt(`/s/${CODE}`);

    expect(screen.getByTestId('location-probe')).toHaveTextContent(
      `/login?returnUrl=%2Fs%2F${CODE}`,
    );
    expect(screen.queryByText(/Vui lòng đưa phiếu này cho quầy tiếp đón/i)).not.toBeInTheDocument();
  });

  it('lễ tân đã login → chuyển sang /reception?scan=<CODE>, không gọi API bệnh nhân', () => {
    signIn(['RECEPTION']);

    renderAt(`/s/${CODE.toLowerCase()}`);

    expect(screen.getByTestId('location-probe')).toHaveTextContent(`/reception?scan=${CODE}`);
    expect(fetchPatientScanResolve).not.toHaveBeenCalled();
  });

  it('tài khoản vừa lễ tân vừa bệnh nhân → ưu tiên luồng lễ tân', () => {
    signIn(['PATIENT', 'RECEPTION']);

    renderAt(`/s/${CODE}`);

    expect(screen.getByTestId('location-probe')).toHaveTextContent(`/reception?scan=${CODE}`);
    expect(fetchPatientScanResolve).not.toHaveBeenCalled();
  });

  it('role khác (bác sĩ) → thông báo đưa phiếu cho quầy tiếp đón, không gọi API', () => {
    signIn(['DOCTOR']);

    renderAt(`/s/${CODE}`);

    expect(screen.getByText('Phiếu hẹn điện tử')).toBeInTheDocument();
    expect(screen.getByText(/Vui lòng đưa phiếu này cho quầy tiếp đón/i)).toBeInTheDocument();
    expect(fetchPatientScanResolve).not.toHaveBeenCalled();
  });

  it('bệnh nhân + RETURN_SCHEDULE → gọi patient endpoint, render thẻ phiếu trả kết quả', async () => {
    signIn(['PATIENT']);
    vi.mocked(fetchPatientScanResolve).mockResolvedValue(
      buildResult({
        target: {
          ...EMPTY_TARGET,
          patientCode: 'BN-000077',
          patientName: 'Nguyễn Thị Mai',
          scheduleCode: 'VRS-202611-0001',
          visitCode: 'VIS-202611-1024',
          scheduledReturnAt: '2026-12-02T08:30:00',
          expectedResultAt: '2026-12-02T15:00:00',
          status: 'SCHEDULED',
          statusLabel: 'Đã lập phiếu hẹn',
          hospitalName: 'Bệnh viện MedFlow',
        },
      }),
    );

    renderAt(`/s/${CODE}`);

    expect(await screen.findByText('Phiếu hẹn trả kết quả cận lâm sàng')).toBeInTheDocument();
    expect(fetchPatientScanResolve).toHaveBeenCalledWith(CODE, expect.anything());
    expect(screen.getByText('Nguyễn Thị Mai')).toBeInTheDocument();
    expect(screen.getByText('VRS-202611-0001')).toBeInTheDocument();
    expect(screen.getByText('Đã lập phiếu hẹn')).toBeInTheDocument();
    expect(screen.getByText('Giờ hẹn quay lại')).toBeInTheDocument();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('bệnh nhân + APPOINTMENT → render lịch hẹn, dịch vụ, bác sĩ', async () => {
    signIn(['PATIENT']);
    vi.mocked(fetchPatientScanResolve).mockResolvedValue(
      buildResult({
        type: 'APPOINTMENT',
        code: 'AP-7K2MPQ9XTB',
        target: {
          ...EMPTY_TARGET,
          patientName: 'Nguyễn Thị Mai',
          appointmentCode: 'APT-77',
          scheduledAt: '2026-12-05T09:00:00',
          scheduledTimeRange: '09:00 - 09:30',
          serviceName: 'Khám nội tổng quát',
          roomName: 'P.201',
          departmentName: 'Khoa Nội',
          doctorName: 'BS. Lê Hoàng Minh',
          status: 'SCHEDULED',
          statusLabel: 'Đã đặt lịch',
        },
      }),
    );

    renderAt('/s/AP-7K2MPQ9XTB');

    expect(await screen.findByText('Phiếu hẹn khám')).toBeInTheDocument();
    expect(fetchPatientScanResolve).toHaveBeenCalledWith('AP-7K2MPQ9XTB', expect.anything());
    expect(screen.getByText('Khám nội tổng quát')).toBeInTheDocument();
    expect(screen.getByText('BS. Lê Hoàng Minh')).toBeInTheDocument();
    expect(screen.getByText('P.201')).toBeInTheDocument();
    expect(screen.getByText('Giờ hẹn khám')).toBeInTheDocument();
  });

  it('404 → hiển thị đúng message chung của backend (không lộ sở hữu)', async () => {
    signIn(['PATIENT']);
    vi.mocked(fetchPatientScanResolve).mockRejectedValue(
      makeAxiosError(404, PATIENT_SCAN_NOT_FOUND_MESSAGE),
    );

    renderAt(`/s/${CODE}`);

    expect(await screen.findByText(PATIENT_SCAN_NOT_FOUND_MESSAGE)).toBeInTheDocument();
    expect(screen.getByText('Không tra cứu được phiếu')).toBeInTheDocument();
  });

  it('REVOKED target null → chỉ alert stateMessage, không render dữ liệu phiếu', async () => {
    signIn(['PATIENT']);
    const revokedMessage = 'Mã quét đã bị thu hồi. Vui lòng in lại phiếu hẹn mới.';
    vi.mocked(fetchPatientScanResolve).mockResolvedValue(
      buildResult({
        state: 'REVOKED',
        stateMessage: revokedMessage,
        target: null,
        allowedActions: [],
      }),
    );

    renderAt(`/s/${CODE}`);

    expect(await screen.findByText(revokedMessage)).toBeInTheDocument();
    expect(screen.queryByText('Bệnh nhân')).not.toBeInTheDocument();
    expect(screen.queryByText('Mã bệnh nhân')).not.toBeInTheDocument();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('viewport điện thoại 360px → render thẻ bệnh nhân không crash', async () => {
    const originalWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      writable: true,
      value: 360,
    });
    window.dispatchEvent(new Event('resize'));
    signIn(['PATIENT']);
    vi.mocked(fetchPatientScanResolve).mockResolvedValue(
      buildResult({
        type: 'DIAGNOSTIC_ORDER',
        code: 'DO-7K2MPQ9XTB',
        target: {
          ...EMPTY_TARGET,
          patientName: 'Nguyễn Thị Mai',
          orderCode: 'CLS-501',
          serviceName: 'X-quang ngực thẳng',
          servicePointName: 'Phòng X-quang 1',
          queueTicketNo: 'A012',
          status: 'WAITING',
          statusLabel: 'Chờ thực hiện',
        },
      }),
    );

    renderAt('/s/DO-7K2MPQ9XTB');

    expect(await screen.findByText('Phiếu chỉ định cận lâm sàng')).toBeInTheDocument();
    expect(screen.getByText('A012')).toBeInTheDocument();
    expect(document.querySelector('main')).not.toBeNull();

    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      writable: true,
      value: originalWidth,
    });
  });

  it.each(['RECEPTION', 'PATIENT', 'DOCTOR'])(
    'returnUrl /s/<CODE> được giữ sau đăng nhập cho role %s',
    (role) => {
      expect(resolvePostLoginRedirect(`/s/${CODE}`, [role])).toBe(`/s/${CODE}`);
    },
  );
});
