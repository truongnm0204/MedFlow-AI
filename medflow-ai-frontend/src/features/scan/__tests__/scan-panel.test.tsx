import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { apiClient } from '@/shared/lib/axios';

import { ScanPanel } from '../components/scan-panel';
import type { ScanResolveResponse } from '../types/scan.types';

const CODE = 'RS-7K2MPQ9XTB';

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-probe">{location.pathname + location.search}</div>;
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

function buildResult(): ScanResolveResponse {
  return {
    type: 'RETURN_SCHEDULE',
    code: CODE,
    state: 'ACTIVE',
    stateMessage: null,
    allowedActions: ['ARRIVE', 'VIEW'],
    target: {
      scheduleCode: 'VRS-202611-0001',
      visitCode: 'VIS-202611-1024',
      patientCode: 'BN-000077',
      patientName: 'Nguyễn Thị Mai',
      status: 'SCHEDULED',
      statusLabel: 'Đã lập phiếu hẹn',
      scheduledReturnAt: new Date(Date.now() + 50 * 3_600_000).toISOString(),
      expectedResultAt: new Date(Date.now() + 26 * 3_600_000).toISOString(),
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
    },
  };
}

function installWebcamMocks() {
  const stream = {
    getTracks: () => [{ stop: vi.fn() }],
    getVideoTracks: () => [{ getSettings: () => ({ deviceId: 'cam-back' }) }],
  } as unknown as MediaStream;
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: {
      getUserMedia: vi.fn(async () => stream),
      enumerateDevices: vi.fn(async () => []),
    },
  });
}

function installBarcodeDetector(rawValue: string) {
  class FakeBarcodeDetector {
    detect = vi.fn(async () => [{ rawValue }]);
    constructor(_options?: unknown) {}
  }
  Object.defineProperty(window, 'BarcodeDetector', {
    configurable: true,
    value: FakeBarcodeDetector,
  });
}

function renderPanel(path: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route
            path="/reception"
            element={
              <>
                <LocationProbe />
                <ScanPanel />
              </>
            }
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('ScanPanel', () => {
  beforeEach(() => {
    localStorage.clear();
    useAuthStore.setState({
      user: {
        id: 1,
        email: 'reception@medflow.vn',
        fullName: 'Lễ tân',
        roles: ['RECEPTION'],
        patientCode: null,
      },
      accessToken: 'tok',
      refreshToken: 'rtok',
      isAuthenticated: true,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    Reflect.deleteProperty(window, 'BarcodeDetector');
    Reflect.deleteProperty(navigator, 'mediaDevices');
  });

  it('nhận ?scan=<CODE>, resolve và xoá query param', async () => {
    const getSpy = vi.spyOn(apiClient, 'get').mockResolvedValue({ data: buildResult() });

    renderPanel(`/reception?scan=${CODE}`);

    expect(await screen.findByText('Kết quả quét mã')).toBeInTheDocument();
    expect(screen.getByText('Nguyễn Thị Mai')).toBeInTheDocument();
    expect(getSpy).toHaveBeenCalledWith('/scan/resolve', {
      params: { code: CODE },
      signal: undefined,
    });
    await waitFor(() => {
      expect(screen.getByTestId('location-probe')).toHaveTextContent('/reception');
    });
  });

  it('404 không có ProblemDetails → thông báo tiếng Việt, không mở modal', async () => {
    vi.spyOn(apiClient, 'get').mockRejectedValue(makeAxiosError(404, ''));

    renderPanel(`/reception?scan=${CODE}`);

    expect(
      await screen.findByText('Không tìm thấy mã phiếu hoặc mã thuộc cơ sở khác.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Kết quả quét mã')).not.toBeInTheDocument();
  });

  it('?scan sai format → báo lỗi, không gọi API, vẫn xoá query param', async () => {
    const getSpy = vi.spyOn(apiClient, 'get');

    renderPanel('/reception?scan=khong-hop-le');

    expect(
      await screen.findByText('Mã không hợp lệ. Hãy tắt bộ gõ tiếng Việt rồi quét lại'),
    ).toBeInTheDocument();
    expect(getSpy).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(screen.getByTestId('location-probe')).toHaveTextContent('/reception');
    });
  });

  it('có mediaDevices → hiện nút camera và mở modal quét webcam', async () => {
    installWebcamMocks();
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);

    renderPanel('/reception');
    fireEvent.click(screen.getByRole('button', { name: 'Quét QR bằng camera' }));

    expect(await screen.findByRole('heading', { name: 'Quét QR bằng camera' })).toBeInTheDocument();
  });

  it('webcam decode hợp lệ → handleScan resolve và mở modal kết quả', async () => {
    installWebcamMocks();
    installBarcodeDetector(`https://medflow.vn/s/${CODE}`);
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    const getSpy = vi.spyOn(apiClient, 'get').mockResolvedValue({ data: buildResult() });

    renderPanel('/reception');
    fireEvent.click(screen.getByRole('button', { name: 'Quét QR bằng camera' }));

    expect(await screen.findByText('Kết quả quét mã', {}, { timeout: 5000 })).toBeInTheDocument();
    expect(getSpy).toHaveBeenCalledWith('/scan/resolve', {
      params: { code: CODE },
      signal: undefined,
    });
  });
});
