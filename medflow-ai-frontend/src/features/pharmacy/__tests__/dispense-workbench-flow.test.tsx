import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';

import {
  PharmacyPrescriptionStepRedirect,
  PharmacyWorkbenchRedirect,
} from '../pages/pharmacy-legacy-redirect';
import { DispenseWorkbenchPage } from '../pages/dispense-workbench-page';
import { makeContext, makeSteps } from './dispense-workbench.fixtures';
import { mockWorkbenchApi } from './dispense-workbench.mock-api';

function makeConflictError(code: string): AxiosError {
  const config = { headers: {} } as InternalAxiosRequestConfig;
  const response: AxiosResponse = {
    data: { code },
    status: 409,
    statusText: 'Conflict',
    headers: {},
    config,
  };
  return new AxiosError(code, 'ERR_BAD_RESPONSE', config, {}, response);
}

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

function tickAllGppCheckboxes() {
  for (const checkbox of screen.getAllByRole('checkbox')) fireEvent.click(checkbox);
}

describe('DispenseWorkbenchPage — mutation, GPP và drawer', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('phát đủ đơn với checksConfirmed, in phiếu và tự chọn đơn kế', async () => {
    const { postSpy } = mockWorkbenchApi();
    renderWorkbench('/pharmacy/dispense-workbench?order=RX-002');

    fireEvent.click(await screen.findByRole('button', { name: 'Tiếp tục soạn thuốc' }));
    tickAllGppCheckboxes();

    const nextToVerify = screen.getByRole('button', { name: /Xác nhận soạn & tiếp tục/ });
    await waitFor(() => expect(nextToVerify).toBeEnabled());
    fireEvent.click(nextToVerify);

    expect(await screen.findByText('3. Đối chiếu mã đơn & người nhận')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Quét mã đơn / nhập mã đơn'), {
      target: { value: 'RX-002' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Đối chiếu mã đơn' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Đã quét và đối chiếu đúng mã đơn' }));
    fireEvent.click(
      screen.getByRole('checkbox', { name: 'Đã hướng dẫn cách dùng, liều và bảo quản' }),
    );

    const nextToConfirm = screen.getByRole('button', { name: 'Tiếp tục xác nhận' });
    await waitFor(() => expect(nextToConfirm).toBeEnabled());
    fireEvent.click(nextToConfirm);

    expect(await screen.findByText('4. Xác nhận phát thuốc')).toBeInTheDocument();
    const confirmButton = screen.getByRole('button', { name: 'Xác nhận phát thuốc' });
    await waitFor(() => expect(confirmButton).toBeEnabled());
    fireEvent.click(confirmButton);

    expect((await screen.findAllByText('DISP-20261202-0002')).length).toBeGreaterThan(0);
    expect(postSpy).toHaveBeenCalledWith(
      '/pharmacy/prescriptions/RX-002/dispense',
      expect.objectContaining({ isIdentityVerified: true, checksConfirmed: true }),
    );
    // Regression BUG-BPH-01: BE trả prescribedQuantity/medicineBatchId -> payload phải mang số thật.
    const dispenseCall = postSpy.mock.calls.find(
      ([url]) => url === '/pharmacy/prescriptions/RX-002/dispense',
    );
    expect(dispenseCall?.[1]).toMatchObject({
      scannedCode: 'RX-002',
      items: [{ prescriptionItemId: 11, medicineBatchId: 101, dispensedQuantity: 10 }],
    });

    fireEvent.click(screen.getByRole('button', { name: 'Đóng' }));
    expect(
      await screen.findByText('Chưa thể sang bước 2: Chưa thu tiền thuốc'),
    ).toBeInTheDocument();
  });

  it('bước 2 xác nhận soạn gửi đúng lô FEFO + số lượng lên endpoint prepare', async () => {
    const { postSpy } = mockWorkbenchApi({
      contextByCode: {
        'RX-002': makeContext('RX-002', {
          steps: makeSteps({
            prepare: false,
            verify: false,
            reason: 'Chưa xác nhận soạn đủ thuốc và chọn lô FEFO.',
          }),
        }),
      },
    });
    renderWorkbench('/pharmacy/dispense-workbench?order=RX-002&step=2');

    await screen.findByText(/Bảng Kiểm Soát An Toàn Dược Lâm Sàng/);
    tickAllGppCheckboxes();
    const submit = await screen.findByRole('button', { name: /Xác nhận soạn & tiếp tục/ });
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith('/pharmacy/prescriptions/RX-002/prepare', {
        items: [
          {
            prescriptionItemId: 11,
            medicineBatchId: 101,
            batchCode: 'LO-2601',
            pickedQuantity: 10,
            overrideReason: null,
          },
        ],
        checksConfirmed: true,
        gppChecks: ['gpp-right-drug', 'gpp-batch', 'gpp-label'],
      });
    });
  });

  it('thu tiền mặt tại bước 1 gọi mutation thanh toán', async () => {
    const { postSpy } = mockWorkbenchApi();
    renderWorkbench('/pharmacy/dispense-workbench?order=RX-001');

    fireEvent.click(await screen.findByRole('button', { name: 'Thu tiền mặt' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Xác nhận thu tiền' }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/pharmacy/visits/1/payments/cash',
        expect.objectContaining({ visitChargeIds: [91] }),
      );
    });
  });

  it('drawer chi tiết chỉ đọc và không gọi thêm API', async () => {
    const { getSpy, postSpy } = mockWorkbenchApi();
    renderWorkbench('/pharmacy/dispense-workbench?order=RX-002');

    expect(await screen.findByText('1. Kiểm tra đơn & thanh toán')).toBeInTheDocument();
    const getCount = getSpy.mock.calls.length;
    const postCount = postSpy.mock.calls.length;

    fireEvent.click(screen.getByRole('button', { name: 'Chi tiết' }));

    expect(screen.getByText('Chi tiết đơn thuốc')).toBeInTheDocument();
    expect(screen.getByText('Danh sách thuốc (1)')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Không lấy thuốc tại viện' })).toBeNull();
    expect(getSpy.mock.calls.length).toBe(getCount);
    expect(postSpy.mock.calls.length).toBe(postCount);
  });

  it('bước 4 đơn READY gửi not-collected đúng endpoint dược', async () => {
    const { postSpy } = mockWorkbenchApi({
      contextByCode: { 'RX-002': makeContext('RX-002', { status: 'READY' }) },
    });
    renderWorkbench('/pharmacy/dispense-workbench?order=RX-002&step=4');

    const declineButton = await screen.findByRole('button', { name: 'Không lấy thuốc' });
    await waitFor(() => expect(declineButton).toBeEnabled());
    fireEvent.click(declineButton);

    fireEvent.change(screen.getByLabelText(/Lý do không lấy thuốc/), {
      target: { value: 'Bệnh nhân xin không lấy thuốc' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận không lấy thuốc' }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/pharmacy/prescriptions/RX-002/not-collected',
        expect.objectContaining({ reason: 'Bệnh nhân xin không lấy thuốc', note: null }),
      );
    });
  });

  it('map 409 PRESCRIPTION_NOT_COLLECTABLE ở bước 4', async () => {
    mockWorkbenchApi({
      contextByCode: { 'RX-002': makeContext('RX-002', { status: 'READY' }) },
      notCollectedError: makeConflictError('PRESCRIPTION_NOT_COLLECTABLE'),
    });
    renderWorkbench('/pharmacy/dispense-workbench?order=RX-002&step=4');

    const declineButton = await screen.findByRole('button', { name: 'Không lấy thuốc' });
    await waitFor(() => expect(declineButton).toBeEnabled());
    fireEvent.click(declineButton);

    fireEvent.change(screen.getByLabelText(/Lý do không lấy thuốc/), {
      target: { value: 'Bệnh nhân xin không lấy thuốc' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận không lấy thuốc' }));

    expect(
      await screen.findByText(
        'Đơn thuốc đã được phát hoặc đã đóng, không thể đánh dấu không lấy thuốc.',
      ),
    ).toBeInTheDocument();
  });
});

function SearchProbe() {
  const location = useLocation();
  return <div data-testid="search-probe">{location.pathname + location.search}</div>;
}

describe('Route cũ chuyển về workbench', () => {
  it('route rỗng /pharmacy chuyển tới /pharmacy/dispense-workbench', () => {
    render(
      <MemoryRouter initialEntries={['/pharmacy']}>
        <Routes>
          <Route path="/pharmacy" element={<PharmacyWorkbenchRedirect />} />
          <Route path="/pharmacy/dispense-workbench" element={<SearchProbe />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByTestId('search-probe')).toHaveTextContent('/pharmacy/dispense-workbench');
  });

  it('route rỗng /pharmacy/fefo-batches chuyển tới workbench', () => {
    render(
      <MemoryRouter initialEntries={['/pharmacy/fefo-batches']}>
        <Routes>
          <Route path="/pharmacy/fefo-batches" element={<PharmacyWorkbenchRedirect />} />
          <Route path="/pharmacy/dispense-workbench" element={<SearchProbe />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByTestId('search-probe')).toHaveTextContent('/pharmacy/dispense-workbench');
  });

  it('deep-link đơn cũ chuyển vào workbench kèm order code', () => {
    render(
      <MemoryRouter initialEntries={['/pharmacy/prescriptions/RX-002/dispense']}>
        <Routes>
          <Route
            path="/pharmacy/prescriptions/:prescriptionCode/dispense"
            element={<PharmacyPrescriptionStepRedirect />}
          />
          <Route path="/pharmacy/dispense-workbench" element={<SearchProbe />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByTestId('search-probe')).toHaveTextContent(
      '/pharmacy/dispense-workbench?order=RX-002',
    );
  });
});
