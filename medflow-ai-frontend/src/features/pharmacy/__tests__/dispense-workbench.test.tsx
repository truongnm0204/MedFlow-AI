import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { getHospitalTodayIso } from '@/shared/lib/hospital-date';

import { DispenseWorkbenchPage } from '../pages/dispense-workbench-page';
import { makeContext, makeSteps } from './dispense-workbench.fixtures';
import { mockWorkbenchApi } from './dispense-workbench.mock-api';

function renderWorkbench(entry: string) {
  useAuthStore.setState({
    user: {
      id: 5,
      email: 'duocsi@medflow.test',
      fullName: 'DS. Trần Thu Hương',
      roles: ['PHARMACY_STAFF'],
      patientCode: null,
    },
    accessToken: 'tok',
    refreshToken: 'rtok',
    isAuthenticated: true,
  });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/pharmacy/dispense-workbench" element={<DispenseWorkbenchPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('DispenseWorkbenchPage — hàng đợi và khoá bước theo contract', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('render tab theo counts.byTab, ticketNo null thành — và mở stepper khi chọn đơn', async () => {
    mockWorkbenchApi();
    renderWorkbench('/pharmacy/dispense-workbench');

    expect(await screen.findByText('Chờ thanh toán (1)')).toBeInTheDocument();
    expect(screen.getByText('Chờ soạn (1)')).toBeInTheDocument();
    expect(screen.getByText('Đã phát (0)')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'STT' })).toBeInTheDocument();
    expect(screen.getByText('Chọn một đơn từ hàng đợi')).toBeInTheDocument();

    fireEvent.click(screen.getByText('RX-002'));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Kiểm tra đơn & thanh toán/ })).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: /Soạn thuốc \+ chọn lô/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Đối chiếu & tư vấn/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Xác nhận phát/ })).toBeInTheDocument();
    expect(screen.getAllByText('Trần Thị B').length).toBeGreaterThan(0);
  });

  it('gửi date ISO yyyy-MM-dd (giờ bệnh viện) lên dispense-queue, không gửi nhãn vi-VN', async () => {
    const { getSpy } = mockWorkbenchApi();
    const expectedIso = getHospitalTodayIso();
    renderWorkbench('/pharmacy/dispense-workbench');

    await screen.findByText('Chờ thanh toán (1)');

    const queueCall = getSpy.mock.calls.find(([url]) => url === '/pharmacy/dispense-queue');
    const sentParams = queueCall?.[1]?.params as Record<string, unknown> | undefined;
    expect(sentParams?.date).toBe(expectedIso);
    expect(sentParams?.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(sentParams?.sort).toBe('ticket');
  });

  it('khoá bước 2 khi đơn UNPAID và hiển thị disabledReason từ context', async () => {
    mockWorkbenchApi();
    renderWorkbench('/pharmacy/dispense-workbench?order=RX-001');

    expect(
      await screen.findByText('Chưa thể sang bước 2: Chưa thu tiền thuốc'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tiếp tục soạn thuốc' })).toBeDisabled();
  });

  it('khoá bước 2 khi đơn PARTIAL chưa trả đủ', async () => {
    mockWorkbenchApi({
      contextByCode: {
        'RX-001': makeContext('RX-001', {
          payment: { status: 'PARTIAL', total: 150000, paid: 50000, unpaid: 100000 },
          steps: makeSteps({ review: false, reason: 'Chưa thanh toán đủ tiền thuốc thuốc' }),
        }),
      },
    });
    renderWorkbench('/pharmacy/dispense-workbench?order=RX-001');

    expect(
      await screen.findByText('Chưa thể sang bước 2: Chưa thanh toán đủ tiền thuốc thuốc'),
    ).toBeInTheDocument();
  });

  it('UNPRICED chặn thu tiền/phát, không hiện miễn phí/BHYT', async () => {
    mockWorkbenchApi({
      contextByCode: {
        'RX-001': makeContext('RX-001', {
          payment: { status: 'UNPRICED', total: 0, paid: 0, unpaid: 0 },
          steps: makeSteps({ review: false, reason: 'Chưa có giá — báo bộ phận bảng giá' }),
        }),
      },
    });
    renderWorkbench('/pharmacy/dispense-workbench?order=RX-001');

    expect(await screen.findByText('Chưa có giá — báo bộ phận bảng giá')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Thu tiền mặt' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Miễn phí/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/BHYT/i)).not.toBeInTheDocument();
  });

  it('banner giữ chỗ hết hạn + lý do context khoá bước 3', async () => {
    const expired = '2000-01-01T00:00:00Z';
    mockWorkbenchApi({
      contextByCode: {
        'RX-002': makeContext('RX-002', {
          reservation: { active: true, expiresAt: expired },
          steps: makeSteps({ prepare: false, reason: 'Đã hết thời gian giữ chỗ' }),
        }),
      },
    });
    renderWorkbench('/pharmacy/dispense-workbench?order=RX-002');

    fireEvent.click(await screen.findByRole('button', { name: 'Tiếp tục soạn thuốc' }));

    expect(await screen.findByText('Hết hạn giữ thuốc')).toBeInTheDocument();
    expect(screen.getByText('Chưa thể sang bước 3: Đã hết thời gian giữ chỗ')).toBeInTheDocument();
  });

  it('stock.shortages hiện cảnh báo thiếu và chặn theo canProceed', async () => {
    mockWorkbenchApi({
      contextByCode: {
        'RX-002': makeContext('RX-002', {
          stock: {
            sufficient: false,
            shortages: [{ drugName: 'Amoxicillin 500mg', requiredQty: 10, availableQty: 4 }],
          },
          steps: makeSteps({ prepare: false, reason: 'Thiếu tồn kho' }),
        }),
      },
    });
    renderWorkbench('/pharmacy/dispense-workbench?order=RX-002');

    fireEvent.click(await screen.findByRole('button', { name: 'Tiếp tục soạn thuốc' }));

    expect(await screen.findByText('Thiếu tồn kho — chưa thể phát đủ đơn.')).toBeInTheDocument();
    expect(screen.getByText('Amoxicillin 500mg: cần 10, còn 4')).toBeInTheDocument();
    expect(screen.getByText('Chưa thể sang bước 3: Thiếu tồn kho')).toBeInTheDocument();
  });

  it('bắt buộc tick GPP trước khi xác nhận phát', async () => {
    mockWorkbenchApi();
    renderWorkbench('/pharmacy/dispense-workbench?order=RX-002');

    await screen.findByText('1. Kiểm tra đơn & thanh toán');
    fireEvent.click(screen.getByRole('button', { name: /Xác nhận phát/ }));

    expect(await screen.findByText(/Chưa thể xác nhận phát/)).toBeInTheDocument();
    expect(screen.getByText(/Chưa tick đủ checklist GPP/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Xác nhận phát thuốc' })).toBeDisabled();
  });

  it('hiển thị empty state thật khi hàng đợi rỗng', async () => {
    mockWorkbenchApi({
      queue: {
        totalCount: 0,
        counts: {
          byTab: {
            CHO_THANH_TOAN: 0,
            CHO_SOAN: 0,
            DANG_SOAN: 0,
            SAN_SANG_PHAT: 0,
            DA_PHAT: 0,
          },
        },
        items: [],
      },
    });
    renderWorkbench('/pharmacy/dispense-workbench');

    expect(
      await screen.findByText(
        'Không có đơn nào ở trạng thái này. Hãy chọn tab khác hoặc kiểm tra từ khóa.',
      ),
    ).toBeInTheDocument();
  });

  it('hiển thị lỗi hàng đợi và cho phép thử lại', async () => {
    mockWorkbenchApi({ queueError: true });
    renderWorkbench('/pharmacy/dispense-workbench');

    expect(await screen.findByText('Lỗi tải hàng đợi')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Thử lại/ })).toBeInTheDocument();
  });
});
