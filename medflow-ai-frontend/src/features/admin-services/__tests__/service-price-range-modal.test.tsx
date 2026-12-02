import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/shared/lib/axios';

import { ServicePriceRangeModal } from '../components/service-price-range-modal';
import { useExaminationServiceStore } from '../store/examination-service.store';
import type { ExaminationService } from '../types/examination-service.types';

vi.mock('@/shared/lib/axios', () => ({
  apiClient: {
    get: vi.fn(),
    put: vi.fn(),
  },
}));

const service: ExaminationService = {
  id: '1',
  code: 'EX-1-01',
  name: 'Khám Nội Tổng quát',
  description: 'Khám tổng quát',
  category: 'Khám Lâm sàng',
  department: 'Khoa Khám bệnh',
  price: 300000,
  onlineBooking: true,
  status: 'ACTIVE',
};

const RANGE_DTO = {
  serviceId: 1,
  serviceCode: 'EX-1-01',
  serviceName: 'Khám Nội Tổng quát',
  minPrice: 200000,
  maxPrice: 400000,
  effectiveFrom: '2026-11-01T00:00:00',
  effectiveTo: null,
  hasActiveRange: true,
  reason: 'Quyết định 120/BV-KH',
  history: [
    {
      id: 9,
      minPrice: 200000,
      maxPrice: 400000,
      effectiveFrom: '2026-11-01T00:00:00',
      effectiveTo: null,
      status: 'ACTIVE',
      reason: 'Quyết định 120/BV-KH',
      createdAt: '2026-10-30T09:00:00',
    },
    {
      id: 8,
      minPrice: 150000,
      maxPrice: 300000,
      effectiveFrom: '2026-01-01T00:00:00',
      effectiveTo: '2026-10-31T00:00:00',
      status: 'EXPIRED',
      reason: 'Quyết định 01/BV-KH',
      createdAt: '2025-12-30T09:00:00',
    },
  ],
};

function renderModal() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ServicePriceRangeModal />
    </QueryClientProvider>,
  );
}

describe('ServicePriceRangeModal (real price-range contract)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useExaminationServiceStore.setState({
      services: [service],
      priceRangeService: service,
    });
    vi.mocked(apiClient.get).mockResolvedValue({ data: RANGE_DTO });
  });

  it('tải khung hiện hành, hiệu lực, lý do và lịch sử; chặn min > max', async () => {
    renderModal();

    const minInput = screen.getByLabelText(/Giá tối thiểu/);
    const maxInput = screen.getByLabelText(/Giá tối đa/);
    await waitFor(() => expect(minInput).toHaveValue(200000));
    expect(maxInput).toHaveValue(400000);

    expect(screen.getByText(/Khung đang hiệu lực: 200\.000 đ – 400\.000 đ/)).toBeInTheDocument();
    expect(screen.getByText(/Lý do: Quyết định 120\/BV-KH/)).toBeInTheDocument();
    expect(screen.getByText('Đang hiệu lực')).toBeInTheDocument();
    expect(screen.getByText('Hết hiệu lực')).toBeInTheDocument();
    expect(screen.getByText('Quyết định 01/BV-KH')).toBeInTheDocument();

    fireEvent.change(minInput, { target: { value: '500000' } });
    fireEvent.change(maxInput, { target: { value: '400000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu khung giá' }));

    expect(
      await screen.findByText('Giá tối thiểu không được lớn hơn giá tối đa'),
    ).toBeInTheDocument();
    expect(apiClient.put).not.toHaveBeenCalled();
  });

  it('gửi PUT đúng body thật gồm hiệu lực và lý do, cập nhật store', async () => {
    vi.mocked(apiClient.put).mockResolvedValue({
      data: { ...RANGE_DTO, minPrice: 250000, maxPrice: 450000, reason: 'Điều chỉnh quý 4' },
    });
    renderModal();

    const minInput = screen.getByLabelText(/Giá tối thiểu/);
    await waitFor(() => expect(minInput).toHaveValue(200000));
    fireEvent.change(minInput, { target: { value: '250000' } });
    fireEvent.change(screen.getByLabelText(/Giá tối đa/), { target: { value: '450000' } });
    fireEvent.change(screen.getByLabelText(/Hiệu lực từ/), { target: { value: '2026-12-01' } });
    fireEvent.change(screen.getByLabelText(/Lý do thay đổi/), {
      target: { value: 'Điều chỉnh quý 4' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu khung giá' }));

    await waitFor(() => {
      expect(apiClient.put).toHaveBeenCalledWith('/admin/examination-services/1/price-range', {
        minPrice: 250000,
        maxPrice: 450000,
        effectiveFrom: '2026-12-01',
        validTo: null,
        reason: 'Điều chỉnh quý 4',
      });
    });
    expect(await screen.findByText('Đã lưu khung giá 250.000 đ – 450.000 đ.')).toBeInTheDocument();
    expect(useExaminationServiceStore.getState().services[0].priceRange).toEqual({
      minPrice: 250000,
      maxPrice: 450000,
    });
  });

  it('hiện message 400 từ BE khi lưu khung thất bại', async () => {
    vi.mocked(apiClient.put).mockRejectedValue(
      new Error('Không thể lưu khung giá: 1 bác sĩ đang có giá ngoài khung mới.'),
    );
    renderModal();

    await waitFor(() => expect(screen.getByLabelText(/Giá tối thiểu/)).toHaveValue(200000));
    fireEvent.click(screen.getByRole('button', { name: 'Lưu khung giá' }));

    expect(await screen.findByText(/1 bác sĩ đang có giá ngoài khung mới/)).toBeInTheDocument();
  });

  it('chặn lý do quá ngắn trước khi gọi API', async () => {
    renderModal();

    await waitFor(() => expect(screen.getByLabelText(/Giá tối thiểu/)).toHaveValue(200000));
    fireEvent.change(screen.getByLabelText(/Lý do thay đổi/), { target: { value: 'ok' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu khung giá' }));

    expect(await screen.findByText('Lý do phải có ít nhất 3 ký tự')).toBeInTheDocument();
    expect(apiClient.put).not.toHaveBeenCalled();
  });
});
