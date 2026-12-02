import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/shared/lib/axios';

import { DoctorServicePricesPage } from '../pages/doctor-service-prices-page';

vi.mock('@/shared/lib/axios', () => ({
  apiClient: {
    get: vi.fn(),
    put: vi.fn(),
  },
}));

const DOCTOR_DTO = {
  id: 142,
  doctorCode: 'DOC-0142',
  staffCode: 'NV-1142',
  fullName: 'BS. CKI Lê Hoàng Minh',
  email: 'minh.le@medflow.vn',
  degree: 'Bác sĩ Chuyên khoa I',
  specialtyName: 'Nội Tiêu hóa',
  departmentName: 'Khoa Nội Tiêu hóa',
  licenseNumber: '014200/BYT-CCHN',
  yearsOfExperience: 10,
  isActive: true,
};

const PRICE_ENTRY = {
  doctorId: 142,
  serviceId: 11,
  serviceCode: 'DV-TH-01',
  serviceName: 'Khám Chuyên khoa Tiêu Hóa',
  priceAmount: 350000,
  effectiveFrom: '2026-11-01T00:00:00',
  effectiveTo: null,
  priceSource: 'DOCTOR_SERVICE',
  minPrice: 250000,
  maxPrice: 450000,
};

const BY_DOCTOR_DTO = {
  doctorId: 142,
  doctorCode: 'DOC-0142',
  doctorName: 'BS. CKI Lê Hoàng Minh',
  professionalTitle: 'Bác sĩ Chuyên khoa I',
  services: [
    PRICE_ENTRY,
    {
      doctorId: 142,
      serviceId: 12,
      serviceCode: 'DV-TH-02',
      serviceName: 'Nội soi Tiêu hóa không gây mê',
      priceAmount: 700000,
      effectiveFrom: '2026-11-01T00:00:00',
      effectiveTo: null,
      priceSource: 'SERVICE_DEFAULT',
      minPrice: 600000,
      maxPrice: 900000,
    },
  ],
};

const SERVICE_DOCTOR_PRICES_DTO = {
  serviceId: 11,
  serviceCode: 'DV-TH-01',
  serviceName: 'Khám Chuyên khoa Tiêu Hóa',
  minPrice: 250000,
  maxPrice: 450000,
  doctors: [
    {
      doctorId: 142,
      doctorCode: 'DOC-0142',
      doctorName: 'BS. CKI Lê Hoàng Minh',
      professionalTitle: 'Bác sĩ Chuyên khoa I',
      isAuthorized: true,
      currentPriceAmount: 350000,
      currentSource: 'DOCTOR_SERVICE',
      effectiveFrom: '2026-11-01T00:00:00',
      effectiveTo: null,
      history: [
        {
          id: 1,
          priceAmount: 350000,
          effectiveFrom: '2026-11-01T00:00:00',
          effectiveTo: null,
          status: 'ACTIVE',
          reason: 'Áp dụng giá riêng',
          setByUserId: 2,
          createdAt: '2026-10-30T09:00:00',
        },
      ],
    },
  ],
};

function makeAxiosError(status: number, detail: string): AxiosError {
  const config = { headers: {} } as InternalAxiosRequestConfig;
  const response: AxiosResponse = {
    data: { detail },
    status,
    statusText: String(status),
    headers: {},
    config,
  };
  return new AxiosError(detail, 'ERR_BAD_REQUEST', config, {}, response);
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/admin/doctors/prices?doctorId=DOC-0142']}>
        <DoctorServicePricesPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('DoctorServicePricesPage (real B3 contract)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apiClient.get).mockImplementation(async (url) => {
      if (String(url) === '/admin/doctors') {
        return { data: { data: [DOCTOR_DTO], total: 1 } } as never;
      }
      if (String(url).includes('/doctor-prices')) {
        return { data: SERVICE_DOCTOR_PRICES_DTO } as never;
      }
      return { data: BY_DOCTOR_DTO } as never;
    });
    vi.mocked(apiClient.put).mockResolvedValue({
      data: { ...PRICE_ENTRY, priceAmount: 400000 },
    });
  });

  it('hiển thị dịch vụ được phân quyền, khung giá, giá + nguồn và lịch sử', async () => {
    renderPage();

    expect(await screen.findByText('Khám Chuyên khoa Tiêu Hóa')).toBeInTheDocument();
    expect(screen.getByText('DV-TH-01')).toBeInTheDocument();
    expect(screen.getByText('250.000 đ – 450.000 đ')).toBeInTheDocument();
    expect(screen.getByText('350.000 đ')).toBeInTheDocument();
    expect(screen.getByText('Giá riêng bác sĩ')).toBeInTheDocument();
    expect(screen.getByText('Giá dịch vụ mặc định')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Lịch sử giá Khám Chuyên khoa Tiêu Hóa' }));
    expect(await screen.findByText('Áp dụng giá riêng')).toBeInTheDocument();
    expect(screen.getByText('Đang hiệu lực')).toBeInTheDocument();
    expect(apiClient.get).toHaveBeenCalledWith('/admin/examination-services/11/doctor-prices');
  });

  it('chặn giá ngoài khung trước khi gọi PUT', async () => {
    renderPage();

    const input = await screen.findByLabelText('Giá khám Khám Chuyên khoa Tiêu Hóa');
    fireEvent.change(input, { target: { value: '100000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu giá Khám Chuyên khoa Tiêu Hóa' }));

    expect(
      await screen.findByText(/Giá khám phải nằm trong khung 250\.000 – 450\.000 đ\./),
    ).toBeInTheDocument();
    expect(apiClient.put).not.toHaveBeenCalled();
  });

  it('lưu giá trong khung kèm lý do và hiện phản hồi', async () => {
    renderPage();

    const input = await screen.findByLabelText('Giá khám Khám Chuyên khoa Tiêu Hóa');
    fireEvent.change(input, { target: { value: '400000' } });
    fireEvent.change(screen.getByLabelText('Lý do giá Khám Chuyên khoa Tiêu Hóa'), {
      target: { value: 'Điều chỉnh giá' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu giá Khám Chuyên khoa Tiêu Hóa' }));

    await waitFor(() => {
      expect(apiClient.put).toHaveBeenCalledWith('/admin/doctors/142/service-prices', {
        serviceId: '11',
        priceAmount: 400000,
        effectiveFrom: null,
        validTo: null,
        reason: 'Điều chỉnh giá',
      });
    });
    expect(
      await screen.findByText('Đã lưu giá khám 400.000 đ cho Khám Chuyên khoa Tiêu Hóa.'),
    ).toBeInTheDocument();
  });

  it('hiện message 400 từ BE trên dòng khi server từ chối giá', async () => {
    vi.mocked(apiClient.put).mockRejectedValue(
      makeAxiosError(400, 'Giá khám của bác sĩ phải nằm trong khung giá của dịch vụ.'),
    );
    renderPage();

    const input = await screen.findByLabelText('Giá khám Khám Chuyên khoa Tiêu Hóa');
    fireEvent.change(input, { target: { value: '400000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu giá Khám Chuyên khoa Tiêu Hóa' }));

    expect(await screen.findByText(/phải nằm trong khung giá của dịch vụ/)).toBeInTheDocument();
  });
});
