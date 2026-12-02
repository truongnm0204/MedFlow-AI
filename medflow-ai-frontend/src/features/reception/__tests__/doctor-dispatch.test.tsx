import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/shared/lib/axios';

import { VisitRoutingPage } from '../pages/visit-routing-page';
import type {
  DispatchCapacity,
  DispatchDoctor,
  DispatchPrice,
  DoctorDispatchResponse,
  ServiceDoctorDispatchResponse,
} from '../types/doctor-dispatch.types';

function capacity(overrides: Partial<DispatchCapacity> = {}): DispatchCapacity {
  return {
    date: '2026-12-02',
    shiftCode: 'MORNING',
    dailyUsed: 3,
    dailyLimit: 10,
    dailyRemaining: 7,
    shiftUsed: 2,
    shiftLimit: 5,
    shiftRemaining: 3,
    isDailyFull: false,
    isShiftFull: false,
    isOverCapacity: false,
    isNearCapacity: false,
    ...overrides,
  };
}

function price(overrides: Partial<DispatchPrice> = {}): DispatchPrice {
  return { amount: 250000, priceSource: 'DOCTOR_SERVICE', version: 'v1', ...overrides };
}

function doctor(overrides: Partial<DispatchDoctor> = {}): DispatchDoctor {
  return {
    doctorId: 7,
    doctorCode: 'BS-0007',
    doctorName: 'Nguyễn Văn Hùng',
    professionalTitle: 'ThS.BS',
    specialtyId: 2,
    specialtyCode: 'CK-TH',
    specialtyName: 'Tiêu hóa',
    departmentId: 1,
    departmentCode: 'K-TH',
    departmentName: 'Khoa Tiêu hóa',
    isActive: true,
    isServiceAuthorized: true,
    isEligible: true,
    eligibilityStatus: 'ELIGIBLE',
    exclusionReason: null,
    capacity: capacity(),
    estimatedPrice: price(),
    reason: null,
    ...overrides,
  };
}

const SERVICE = {
  serviceId: 12,
  serviceCode: 'DV-EX-01',
  serviceName: 'Khám chuyên khoa Tiêu hóa',
  departmentId: 1,
  departmentName: 'Khoa Tiêu hóa',
};

function doctorModeResponse(
  overrides: Partial<DoctorDispatchResponse> = {},
): DoctorDispatchResponse {
  return {
    mode: 'DOCTOR',
    hospitalId: 1,
    scheduledAt: '2026-12-02T09:00:00',
    shiftCode: 'MORNING',
    service: SERVICE,
    doctor: doctor(),
    isOverCapacity: false,
    isNearCapacity: false,
    requiresAlternative: false,
    warnings: [],
    suggestions: [],
    ...overrides,
  };
}

function serviceModeResponse(
  overrides: Partial<ServiceDoctorDispatchResponse> = {},
): ServiceDoctorDispatchResponse {
  return {
    mode: 'SERVICE',
    hospitalId: 1,
    scheduledAt: '2026-12-02T09:00:00',
    shiftCode: 'MORNING',
    service: SERVICE,
    page: 1,
    pageSize: 20,
    total: 1,
    totalPages: 1,
    items: [doctor()],
    excludedDoctors: [],
    ...overrides,
  };
}

function renderPage(entry: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[entry]}>
        <VisitRoutingPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Reception doctor dispatch (B5 real contract)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('doctor mode shows capacity, estimated price and price source when the booked doctor has room', async () => {
    const get = vi.spyOn(apiClient, 'get').mockResolvedValue({
      data: doctorModeResponse(),
    } as never);

    renderPage(
      '/reception/routing?visitId=VIS-1&doctorId=7&serviceId=12&scheduledAt=2026-12-02T09:00',
    );

    expect(await screen.findByText(/ThS.BS Nguyễn Văn Hùng/)).toBeInTheDocument();
    const card = screen.getByTestId('dispatch-doctor-BS-0007');
    expect(card).toHaveTextContent(/Trong ngày 3 \/ 10/);
    expect(card).toHaveTextContent(/Còn 7/);
    expect(card).toHaveTextContent(/Ca MORNING 2 \/ 5/);
    expect(card).toHaveTextContent(/250\.000 VNĐ/);
    expect(card).toHaveTextContent('Giá riêng bác sĩ – dịch vụ');
    expect(card).toHaveTextContent(/Phiên bản v1/);
    expect(screen.getByText(/Bác sĩ đã đăng ký còn công suất/)).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Gợi ý bác sĩ thay thế' })).not.toBeInTheDocument();

    expect(get.mock.calls[0]?.[0]).toBe('/reception/dispatch/doctors/7');
    expect(get.mock.calls[0]?.[1]).toMatchObject({
      params: {
        serviceId: '12',
        scheduledAt: '2026-12-02T09:00:00',
        includeSuggestions: true,
      },
    });
  });

  it('doctor mode keeps the booked doctor as default and only reassigns after a manual suggestion pick', async () => {
    const suggestion = doctor({
      doctorId: 8,
      doctorCode: 'BS-0008',
      doctorName: 'Trần Quốc Tuấn',
      estimatedPrice: price({ amount: 300000, priceSource: 'SERVICE_DEFAULT' }),
      reason: 'Ca sáng còn 2 chỗ trống',
    });
    vi.spyOn(apiClient, 'get').mockResolvedValue({
      data: doctorModeResponse({
        doctor: doctor({
          capacity: capacity({
            dailyUsed: 10,
            dailyRemaining: 0,
            shiftUsed: 5,
            shiftRemaining: 0,
            isDailyFull: true,
            isShiftFull: true,
            isOverCapacity: true,
          }),
          reason: 'Bác sĩ đã quá công suất trong ca',
        }),
        isOverCapacity: true,
        requiresAlternative: true,
        warnings: ['Bác sĩ đã đạt giới hạn 10 bệnh nhân trong ngày.'],
        suggestions: [suggestion],
      }),
    } as never);
    const put = vi.spyOn(apiClient, 'put').mockResolvedValue({
      data: {
        visitCode: 'VIS-1',
        assignedDoctorName: 'Trần Quốc Tuấn',
        roomName: null,
      },
    } as never);

    renderPage(
      '/reception/routing?visitId=VIS-1&doctorId=7&serviceId=12&scheduledAt=2026-12-02T09:00',
    );

    expect(
      await screen.findByText(/Bác sĩ đã đạt giới hạn 10 bệnh nhân trong ngày/),
    ).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Gợi ý bác sĩ thay thế' })).toBeInTheDocument();
    expect(screen.getByTestId('dispatch-doctor-BS-0008')).toHaveTextContent(
      /Ca sáng còn 2 chỗ trống/,
    );
    expect(screen.getByTestId('dispatch-doctor-BS-0008')).toHaveTextContent('Giá dịch vụ mặc định');
    expect(screen.getByTestId('dispatch-selection')).toHaveTextContent(
      'bác sĩ đã đăng ký — mặc định',
    );

    const confirm = screen.getByRole('button', { name: 'Xác nhận phân/đổi bác sĩ' });
    expect(confirm).toBeDisabled();
    expect(put).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('radio', { name: 'Chọn Trần Quốc Tuấn' }));
    expect(screen.getByTestId('dispatch-selection')).toHaveTextContent('thay đổi thủ công');
    expect(confirm).toBeEnabled();

    fireEvent.click(confirm);

    await waitFor(() => expect(put).toHaveBeenCalledTimes(1));
    expect(put.mock.calls[0]?.[0]).toBe('/reception/visits/VIS-1/doctor');
    expect(put.mock.calls[0]?.[1]).toEqual({ doctorId: 8 });
    expect(await screen.findByRole('status')).toHaveTextContent('Đã phân bổ Trần Quốc Tuấn');
  });

  it('service mode pages through eligible doctors on the server and shows exclusion reasons', async () => {
    const get = vi.spyOn(apiClient, 'get').mockImplementation((url, config) => {
      expect(url).toBe('/reception/dispatch/services/12/doctors');
      const requestedPage = (config?.params as { page?: number } | undefined)?.page ?? 1;
      const data = serviceModeResponse({
        page: requestedPage,
        pageSize: 20,
        total: 21,
        totalPages: 2,
        items: [
          requestedPage === 1
            ? doctor()
            : doctor({ doctorId: 9, doctorCode: 'BS-0009', doctorName: 'Phạm Minh Trí' }),
        ],
        excludedDoctors: [
          doctor({
            doctorId: 15,
            doctorCode: 'BS-0015',
            doctorName: 'Lê Văn Bị Loại',
            isEligible: false,
            isServiceAuthorized: false,
            eligibilityStatus: 'SERVICE_NOT_AUTHORIZED',
            exclusionReason: 'Chưa được phân quyền dịch vụ',
          }),
        ],
        ...(requestedPage === 2 ? { page: 2 } : {}),
      });
      return Promise.resolve({ data } as never);
    });

    renderPage(
      '/reception/routing?visitId=VIS-1&mode=SERVICE&serviceId=12&scheduledAt=2026-12-02T09:00',
    );

    expect(await screen.findByText(/ThS.BS Nguyễn Văn Hùng/)).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Bác sĩ bị loại' })).toBeInTheDocument();
    expect(screen.getByText('Chưa được phân quyền dịch vụ')).toBeInTheDocument();
    expect(screen.getByTestId('dispatch-doctor-BS-0007')).toHaveTextContent(
      'Giá riêng bác sĩ – dịch vụ',
    );
    expect(get.mock.calls[0]?.[1]).toMatchObject({
      params: { scheduledAt: '2026-12-02T09:00:00', page: 1, pageSize: 20 },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Trang 2' }));

    expect(await screen.findByText(/Phạm Minh Trí/)).toBeInTheDocument();
    const secondCall = get.mock.calls.find(
      ([, config]) => (config?.params as { page?: number } | undefined)?.page === 2,
    );
    expect(secondCall?.[1]).toMatchObject({
      params: { scheduledAt: '2026-12-02T09:00:00', page: 2, pageSize: 20 },
    });
  });

  it('does not render a suggestions block when the server returns none', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({
      data: doctorModeResponse({
        doctor: doctor({
          capacity: capacity({
            dailyUsed: 10,
            dailyRemaining: 0,
            isDailyFull: true,
            isOverCapacity: true,
          }),
        }),
        isOverCapacity: true,
        requiresAlternative: true,
        warnings: ['Bác sĩ đã đạt giới hạn trong ngày.'],
        suggestions: [],
      }),
    } as never);

    renderPage(
      '/reception/routing?visitId=VIS-1&doctorId=7&serviceId=12&scheduledAt=2026-12-02T09:00',
    );

    expect(
      await screen.findByText(/Không có bác sĩ thay thế còn công suất cho ca này/),
    ).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Gợi ý bác sĩ thay thế' })).not.toBeInTheDocument();
  });

  it('service mode renders the real empty state', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({
      data: serviceModeResponse({ total: 0, totalPages: 0, items: [], excludedDoctors: [] }),
    } as never);

    renderPage(
      '/reception/routing?visitId=VIS-1&mode=SERVICE&serviceId=12&scheduledAt=2026-12-02T09:00',
    );

    expect(
      await screen.findByText('Không có bác sĩ đủ điều kiện và còn công suất cho dịch vụ này.'),
    ).toBeInTheDocument();
  });

  it('surfaces a real API error without falling back to mock doctors', async () => {
    vi.spyOn(apiClient, 'get').mockRejectedValue(new Error('Máy chủ điều phối không phản hồi'));

    renderPage(
      '/reception/routing?visitId=VIS-1&doctorId=7&serviceId=12&scheduledAt=2026-12-02T09:00',
    );

    expect(await screen.findByText('Máy chủ điều phối không phản hồi')).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: /Chọn/ })).not.toBeInTheDocument();
  });
});
