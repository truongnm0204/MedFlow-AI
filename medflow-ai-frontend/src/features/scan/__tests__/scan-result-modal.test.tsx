import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/shared/lib/axios';

import { ScanResultModal } from '../components/scan-result-modal';
import type { ScanResolveResponse, ScanResolveState } from '../types/scan.types';

const CODE = 'RS-7K2MPQ9XTB';
const SCHEDULE_CODE = 'VRS-202611-0001';

function hoursFromNow(hours: number): string {
  return new Date(Date.now() + hours * 3_600_000).toISOString();
}

function buildResult(overrides?: Partial<ScanResolveResponse>): ScanResolveResponse {
  return {
    type: 'RETURN_SCHEDULE',
    code: CODE,
    state: 'ACTIVE',
    stateMessage: null,
    allowedActions: ['ARRIVE', 'VIEW'],
    target: {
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

function makeAxiosError(status: number, detail: string): AxiosError {
  const config = { headers: {} } as InternalAxiosRequestConfig;
  const response: AxiosResponse = {
    data: { detail },
    status,
    statusText: String(status),
    headers: {},
    config,
  };
  return new AxiosError(detail, `ERR_BAD_REQUEST_${status}`, config, {}, response);
}

function renderModal(result: ScanResolveResponse | null = buildResult()) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ScanResultModal open result={result} onClose={() => {}} />
    </QueryClientProvider>,
  );
}

describe('ScanResultModal', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('ACTIVE: hiện thông tin bệnh nhân, cảnh báo đến sớm và nút "Bệnh nhân đã đến"', () => {
    renderModal();

    expect(screen.getByText('Kết quả quét mã')).toBeInTheDocument();
    expect(screen.getByText('Nguyễn Thị Mai')).toBeInTheDocument();
    expect(screen.getByText('BN-000077')).toBeInTheDocument();
    expect(screen.getByText('VIS-202611-1024')).toBeInTheDocument();
    expect(screen.getByText('Phiếu hẹn trả kết quả cận lâm sàng')).toBeInTheDocument();
    expect(screen.getByText('Bệnh nhân đến sớm hơn lịch hẹn')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Bệnh nhân đã đến/i })).toBeInTheDocument();
  });

  it('bấm "Bệnh nhân đã đến" gọi đúng endpoint arrive và mở nút điều phối', async () => {
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({
      data: { id: 1, scheduleCode: SCHEDULE_CODE, status: 'ARRIVED' },
    });

    renderModal();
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

    renderModal();
    fireEvent.click(screen.getByRole('button', { name: /Bệnh nhân đã đến/i }));

    expect(await screen.findByText('Phiếu hẹn đã được ghi nhận trước đó.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Bệnh nhân đã đến/i })).toBeInTheDocument();
  });

  it.each<[ScanResolveState, string]>([
    ['PROCESSED', 'Phiếu hẹn đã được xử lý.'],
    ['EXPIRED', 'Phiếu hẹn đã hết hiệu lực.'],
    ['REVOKED', 'Mã quét đã bị thu hồi.'],
  ])('%s: hiện lý do và không có nút hành động', (state, message) => {
    renderModal(
      buildResult({
        state,
        stateMessage: message,
        allowedActions: state === 'PROCESSED' ? ['VIEW'] : [],
        target: state === 'REVOKED' ? null : buildResult().target,
      }),
    );

    expect(screen.getByText(message)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Bệnh nhân đã đến/i })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Điều phối khám kết luận/i }),
    ).not.toBeInTheDocument();
  });

  it('không có stateMessage → dùng thông điệp dự phòng tiếng Việt', () => {
    renderModal(buildResult({ state: 'REVOKED', stateMessage: null, target: null }));
    expect(
      screen.getByText('Mã quét đã bị thu hồi. Vui lòng in lại phiếu hẹn mới.'),
    ).toBeInTheDocument();
  });
});
