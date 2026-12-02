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

function renderModal() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ServicePriceRangeModal />
    </QueryClientProvider>,
  );
}

describe('ServicePriceRangeModal (PROVISIONAL price-range)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useExaminationServiceStore.setState({
      services: [service],
      priceRangeService: service,
    });
    vi.mocked(apiClient.get).mockResolvedValue({
      data: { minPrice: 200000, maxPrice: 400000 },
    });
  });

  it('loads current range and blocks min > max before calling API', async () => {
    vi.mocked(apiClient.put).mockResolvedValue({
      data: { minPrice: 500000, maxPrice: 600000 },
    });
    renderModal();

    const minInput = screen.getByLabelText(/Giá tối thiểu/);
    const maxInput = screen.getByLabelText(/Giá tối đa/);
    await waitFor(() => expect(minInput).toHaveValue(200000));
    expect(maxInput).toHaveValue(400000);

    fireEvent.change(minInput, { target: { value: '500000' } });
    fireEvent.change(maxInput, { target: { value: '400000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu khung giá' }));

    expect(
      await screen.findByText('Giá tối thiểu không được lớn hơn giá tối đa'),
    ).toBeInTheDocument();
    expect(apiClient.put).not.toHaveBeenCalled();
  });

  it('submits PUT /admin/examination-services/:id/price-range and updates the store', async () => {
    vi.mocked(apiClient.put).mockResolvedValue({
      data: { minPrice: 250000, maxPrice: 450000 },
    });
    renderModal();

    const minInput = screen.getByLabelText(/Giá tối thiểu/);
    await waitFor(() => expect(minInput).toHaveValue(200000));
    fireEvent.change(minInput, { target: { value: '250000' } });
    fireEvent.change(screen.getByLabelText(/Giá tối đa/), { target: { value: '450000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu khung giá' }));

    await waitFor(() => {
      expect(apiClient.put).toHaveBeenCalledWith('/admin/examination-services/1/price-range', {
        minPrice: 250000,
        maxPrice: 450000,
      });
    });
    expect(await screen.findByText('Đã lưu khung giá 250.000 đ – 450.000 đ.')).toBeInTheDocument();
    expect(useExaminationServiceStore.getState().services[0].priceRange).toEqual({
      minPrice: 250000,
      maxPrice: 450000,
    });
  });

  it('renders the BE error when saving the range fails', async () => {
    vi.mocked(apiClient.put).mockRejectedValue(new Error('BE từ chối: khung giá không hợp lệ'));
    renderModal();

    await waitFor(() => expect(screen.getByLabelText(/Giá tối thiểu/)).toHaveValue(200000));
    fireEvent.click(screen.getByRole('button', { name: 'Lưu khung giá' }));

    expect(await screen.findByText('BE từ chối: khung giá không hợp lệ')).toBeInTheDocument();
  });
});
