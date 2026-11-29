import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';

import * as paymentExceptionApi from '../api/payment-exception.api';
import { PaymentExceptionListPage } from '../pages/payment-exception-list-page';
import type {
  PaymentExceptionDto,
  PaymentExceptionListResponseDto,
} from '../types/payment-exception.types';

const OPEN_EXCEPTION: PaymentExceptionDto = {
  id: 501,
  exceptionCode: 'EXC-0001',
  category: 'PAYMENT_MISMATCH',
  status: 'OPEN',
  amount: 250000,
  currency: 'VND',
  reason: 'Cổng thanh toán báo lệch số tiền so với khoản phí',
  hospitalId: 1,
  visitId: 77,
  visitCode: 'VIS-202611-0077',
  visitChargeId: 901,
  paymentId: 880,
  paymentCode: 'PAY-880',
  paymentGatewayEventId: 15,
  gatewayExternalId: 'SEPAY-EXT-15',
  gatewayOutcome: 'MISMATCH',
  openedAt: '2026-11-28T09:15:00Z',
  openedByUserId: 11,
  openedByStaffName: 'QLBV Phan Bình',
  resolvedAt: null,
  resolvedByUserId: null,
  resolvedByStaffName: null,
  resolutionMethod: null,
  refundAmount: null,
  refundReceiptCode: null,
  refundedAt: null,
  resolutionNote: null,
};

const RESOLVED_EXCEPTION: PaymentExceptionDto = {
  ...OPEN_EXCEPTION,
  id: 502,
  exceptionCode: 'EXC-0002',
  status: 'RESOLVED',
  resolvedAt: '2026-11-28T10:00:00Z',
  resolvedByUserId: 11,
  resolvedByStaffName: 'QLBV Phan Bình',
  resolutionMethod: 'CASH',
  refundAmount: 250000,
  refundReceiptCode: 'PT-2026-0001',
  refundedAt: '2026-11-28T10:00:00Z',
  resolutionNote: 'Hoàn tiền mặt tại quầy',
};

const OPEN_LIST: PaymentExceptionListResponseDto = {
  page: 1,
  pageSize: 20,
  totalItems: 1,
  items: [OPEN_EXCEPTION],
};

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/admin/payment-exceptions']}>
        <PaymentExceptionListPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('PaymentExceptionListPage (#872)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    useAuthStore.setState({
      user: {
        id: 11,
        email: 'hospital_admin01@medflow.test',
        fullName: 'QLBV Phan Bình',
        roles: ['HOSPITAL_ADMIN'],
        patientCode: null,
      },
      accessToken: 'tok-hadmin',
      refreshToken: 'rtok-hadmin',
      isAuthenticated: true,
    });

    vi.spyOn(paymentExceptionApi, 'fetchPaymentExceptions').mockResolvedValue(OPEN_LIST);
    vi.spyOn(paymentExceptionApi, 'resolvePaymentException').mockResolvedValue(RESOLVED_EXCEPTION);
  });

  it('hien thi hang doi OPEN va khong co thao tac xoa giao dich goc', async () => {
    renderPage();

    expect(
      await screen.findByRole('heading', { name: 'Hàng đợi ngoại lệ thanh toán' }),
    ).toBeInTheDocument();
    expect(await screen.findByText('EXC-0001')).toBeInTheDocument();
    expect(screen.getByText('Lệch thanh toán')).toBeInTheDocument();
    expect(screen.getByText('VIS-202611-0077')).toBeInTheDocument();
    expect(screen.getByText('250.000 VNĐ')).toBeInTheDocument();
    expect(screen.getByText(/Cổng thanh toán báo lệch số tiền/)).toBeInTheDocument();
    expect(screen.getByText('Đang mở')).toBeInTheDocument();

    expect(screen.queryByRole('button', { name: /xóa|delete/i })).not.toBeInTheDocument();
    expect(paymentExceptionApi.fetchPaymentExceptions).toHaveBeenCalledWith({
      status: 'OPEN',
      page: 1,
      pageSize: 20,
    });
  });

  it('mo chi tiet ngoai le tu danh sach', async () => {
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Xem chi tiết ngoại lệ EXC-0001' }));

    expect(
      await screen.findByRole('heading', { name: 'Chi tiết ngoại lệ thanh toán' }),
    ).toBeInTheDocument();
    expect(screen.getByText('SEPAY-EXT-15')).toBeInTheDocument();
    expect(screen.getAllByText('QLBV Phan Bình').length).toBeGreaterThan(0);
  });

  it('bat buoc hinh thuc, so tien va ma chung tu truoc khi gui hoan tien', async () => {
    renderPage();

    fireEvent.click(
      await screen.findByRole('button', { name: 'Xử lý hoàn tiền ngoại lệ EXC-0001' }),
    );

    expect(
      await screen.findByRole('heading', { name: 'Xử lý ngoại lệ thanh toán' }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận hoàn tiền' }));

    expect(paymentExceptionApi.resolvePaymentException).not.toHaveBeenCalled();
    expect(screen.getByText('Vui lòng chọn hình thức hoàn tiền.')).toBeInTheDocument();
    expect(screen.getByText('Số tiền hoàn phải lớn hơn 0.')).toBeInTheDocument();
    expect(screen.getByText('Vui lòng nhập mã chứng từ hoàn tiền.')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Hình thức hoàn tiền'), {
      target: { value: 'CASH' },
    });
    fireEvent.change(screen.getByLabelText('Số tiền hoàn (VNĐ)'), {
      target: { value: '250000' },
    });
    fireEvent.change(screen.getByLabelText('Mã chứng từ hoàn tiền'), {
      target: { value: 'PT-2026-0001' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận hoàn tiền' }));

    await waitFor(() => {
      expect(paymentExceptionApi.resolvePaymentException).toHaveBeenCalledWith('EXC-0001', {
        method: 'CASH',
        refundAmount: 250000,
        receiptCode: 'PT-2026-0001',
        note: null,
      });
    });
  });

  it('loc theo trang thai RESOLVED va tai lai danh sach', async () => {
    renderPage();
    await screen.findByText('EXC-0001');

    vi.mocked(paymentExceptionApi.fetchPaymentExceptions).mockResolvedValueOnce({
      ...OPEN_LIST,
      items: [RESOLVED_EXCEPTION],
    });

    fireEvent.click(screen.getByRole('button', { name: 'Đã xử lý (RESOLVED)' }));

    await waitFor(() => {
      expect(paymentExceptionApi.fetchPaymentExceptions).toHaveBeenLastCalledWith({
        status: 'RESOLVED',
        page: 1,
        pageSize: 20,
      });
    });
    expect(await screen.findByText('EXC-0002')).toBeInTheDocument();
  });
});
