import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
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

const VISIT_CONTEXT = {
  visitId: 1,
  visitCode: 'VIS-1',
  visitStatus: 'CHECKED_IN',
  assignedDoctorId: 7,
  assignedDoctorName: 'BS. Trần Văn Cũ',
  currentExaminationRoomId: 204,
  currentExaminationRoomCode: 'P204',
  currentExaminationRoomName: 'Phòng 204',
  patient: {
    visitNumericId: 1,
    fullName: 'Trần Minh Đức',
    gender: 'MALE',
    age: 41,
    patientCode: 'BN-2024-0021',
    cccdVerified: true,
    serviceId: 11,
    serviceName: 'Khám Nội tổng quát',
    serviceCode: 'DV-01',
    price: 250000,
  },
  doctors: [],
};

const VISIT_CONTEXT_NO_DOCTOR = {
  ...VISIT_CONTEXT,
  assignedDoctorId: null,
  assignedDoctorName: null,
  currentExaminationRoomId: null,
  currentExaminationRoomCode: null,
  currentExaminationRoomName: null,
};

// Lượt đã có bác sĩ phụ trách nhưng chưa được phân buồng khám (BE: `assignedDoctorId` có,
// `currentExaminationRoomId` null) — trạng thái của service booking vừa gán bác sĩ xong.
const VISIT_CONTEXT_DOCTOR_NO_ROOM = {
  ...VISIT_CONTEXT,
  currentExaminationRoomId: null,
  currentExaminationRoomCode: null,
  currentExaminationRoomName: null,
};

const VISIT_CHARGES = {
  activePendingQrPaymentId: 88,
  charges: [
    {
      chargeId: 88,
      chargeType: 'EXAMINATION',
      chargeStatus: 'ACTIVE',
      lineSettlementStatus: 'UNPAID',
      unitPrice: 250000,
      serviceId: 11,
    },
  ],
};

const PAID_VISIT_CHARGES = {
  activePendingQrPaymentId: null,
  charges: [
    {
      chargeId: 88,
      chargeType: 'EXAMINATION',
      chargeStatus: 'PAID',
      lineSettlementStatus: 'PAID',
      unitPrice: 250000,
      serviceId: 11,
    },
  ],
};

const ASSIGN_RESPONSE = {
  visitId: 1,
  visitCode: 'VIS-1',
  visitStatus: 'CHECKED_IN',
  previousDoctorId: 7,
  previousDoctorName: 'BS. Trần Văn Cũ',
  assignedDoctorId: 8,
  assignedDoctorName: 'BS.CKI Trần Quốc Tuấn',
  roomName: 'Phòng 204',
  confirmedPriceAmount: 350000,
  priceSource: 'DOCTOR_SERVICE',
  queueStatus: 'WAITING',
  queueNumber: 12,
  isExaminationFeePaid: true,
  examinationFeeReason: null,
};

const ASSIGN_RESPONSE_RESERVED = {
  ...ASSIGN_RESPONSE,
  previousDoctorId: null,
  previousDoctorName: null,
  roomName: '',
  queueStatus: 'RESERVED',
  queueNumber: null,
  isExaminationFeePaid: false,
  examinationFeeReason: 'UNPAID_EXAMINATION_FEE',
};

const READY_ROOM = {
  id: 204,
  roomCode: 'P204',
  name: 'Phòng 204',
  location: 'Tầng 2 - Nhà A',
  capacity: 10,
  currentOccupancy: 2,
  availableCapacity: 8,
  isCompatible: true,
  isAvailable: true,
  unavailableReason: null,
};

const ROOMS_RESPONSE = {
  visitCode: 'VIS-1',
  requiredDepartmentName: 'Khoa Tiêu hóa',
  rooms: [READY_ROOM],
};

const ROOM_ASSIGN_RESPONSE = { roomName: 'Phòng 204', queueNumber: 12 };
const ROOM_ASSIGN_RESERVED_RESPONSE = { roomName: 'Phòng 204', queueNumber: null };

function ticketResponse(paid: boolean) {
  return {
    visitId: 1,
    visitCode: 'VIS-1',
    doctorId: 7,
    doctorCode: 'BS-0007',
    doctorName: 'Nguyễn Văn Hùng',
    serviceId: 12,
    serviceCode: 'DV-EX-01',
    serviceName: 'Khám chuyên khoa Tiêu hóa',
    queueStatus: paid ? 'WAITING' : 'RESERVED',
    queueNumber: paid ? 12 : null,
  };
}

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

interface MockRoutingApiOptions {
  dispatch?: DoctorDispatchResponse | Error;
  service?: ServiceDoctorDispatchResponse | Error;
  visitContext?:
    typeof VISIT_CONTEXT | typeof VISIT_CONTEXT_NO_DOCTOR | typeof VISIT_CONTEXT_DOCTOR_NO_ROOM;
  charges?: typeof VISIT_CHARGES | { activePendingQrPaymentId: number | null };
  rooms?: typeof ROOMS_RESPONSE;
}

function mockRoutingApi({
  dispatch = doctorModeResponse(),
  service = serviceModeResponse(),
  visitContext = VISIT_CONTEXT_NO_DOCTOR,
  charges = VISIT_CHARGES,
  rooms = ROOMS_RESPONSE,
}: MockRoutingApiOptions = {}) {
  return vi.spyOn(apiClient, 'get').mockImplementation((url) => {
    const path = String(url);
    if (path.includes('/available-doctors'))
      return Promise.resolve({ data: visitContext } as never);
    if (path.includes('/available-rooms')) return Promise.resolve({ data: rooms } as never);
    if (path.includes('/charges')) return Promise.resolve({ data: charges } as never);
    if (path.startsWith('/reception/dispatch/services/')) {
      return service instanceof Error
        ? Promise.reject(service)
        : Promise.resolve({ data: service } as never);
    }
    if (path.startsWith('/reception/dispatch/doctors/')) {
      return dispatch instanceof Error
        ? Promise.reject(dispatch)
        : Promise.resolve({ data: dispatch } as never);
    }
    return Promise.reject(new Error(`Unexpected GET ${path}`));
  });
}

function renderPage(entry: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/reception/routing/:visitIdOrCode?" element={<VisitRoutingPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Reception doctor dispatch (B5 real contract)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('doctor mode accepts visitIdOrCode and shows capacity, estimated price and price source', async () => {
    const get = mockRoutingApi();

    renderPage('/reception/routing/VIS-1?doctorId=7&serviceId=12&scheduledAt=2026-12-02T09:00');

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

    const dispatchCall = get.mock.calls.find(([url]) =>
      String(url).startsWith('/reception/dispatch/doctors/'),
    );
    expect(dispatchCall?.[0]).toBe('/reception/dispatch/doctors/7');
    expect(dispatchCall?.[1]).toMatchObject({
      params: {
        serviceId: '12',
        scheduledAt: '2026-12-02T09:00:00',
        includeSuggestions: true,
      },
    });
  });

  it('preselects the registered doctor and only reassigns after a manual suggestion pick', async () => {
    const suggestion = doctor({
      doctorId: 8,
      doctorCode: 'BS-0008',
      doctorName: 'Trần Quốc Tuấn',
      estimatedPrice: price({ amount: 350000, priceSource: 'DOCTOR_SERVICE' }),
      reason: 'Ca sáng còn 2 chỗ trống',
    });
    mockRoutingApi({
      dispatch: doctorModeResponse({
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
      visitContext: VISIT_CONTEXT,
    });
    const put = vi.spyOn(apiClient, 'put').mockResolvedValue({ data: ASSIGN_RESPONSE } as never);

    renderPage('/reception/routing?visitId=VIS-1');

    expect(
      await screen.findByText(/Bác sĩ đã đạt giới hạn 10 bệnh nhân trong ngày/),
    ).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Gợi ý bác sĩ thay thế' })).toBeInTheDocument();
    expect(screen.getByText(/Ca sáng còn 2 chỗ trống/)).toBeInTheDocument();
    expect(screen.getByText(/Lượt khám đang có QR chờ thanh toán/)).toBeInTheDocument();
    expect(screen.getByTestId('dispatch-selection')).toHaveTextContent(
      'bác sĩ đã đăng ký — mặc định',
    );

    const confirm = screen.getByRole('button', { name: 'Xác nhận đổi bác sĩ' });
    expect(confirm).toBeDisabled();
    expect(put).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('radio', { name: 'Chọn Trần Quốc Tuấn' }));
    expect(screen.getByTestId('dispatch-selection')).toHaveTextContent('thay đổi thủ công');
    expect(confirm).toBeEnabled();

    fireEvent.click(confirm);

    await waitFor(() => expect(put).toHaveBeenCalledTimes(1));
    expect(put.mock.calls[0]?.[0]).toBe('/reception/visits/VIS-1/doctor');
    expect(put.mock.calls[0]?.[1]).toEqual({
      doctorId: 8,
      changeSource: 'HOSPITAL',
      reason: null,
    });
    const status = await screen.findByRole('status');
    expect(status).toHaveTextContent('Đã đổi BS.CKI Trần Quốc Tuấn');
    expect(status).toHaveTextContent(/chênh \+100\.000 VNĐ/);
    expect(screen.getByText(/Mọi QR thanh toán đang chờ/)).toBeInTheDocument();
  });

  it('requires patient price confirmation when the patient requests the doctor change', async () => {
    const suggestion = doctor({
      doctorId: 8,
      doctorCode: 'BS-0008',
      doctorName: 'Trần Quốc Tuấn',
      estimatedPrice: price({ amount: 350000 }),
      reason: 'Ca sáng còn chỗ',
    });
    mockRoutingApi({
      dispatch: doctorModeResponse({
        isNearCapacity: true,
        requiresAlternative: true,
        suggestions: [suggestion],
      }),
      visitContext: VISIT_CONTEXT,
      charges: { activePendingQrPaymentId: null },
    });
    const put = vi.spyOn(apiClient, 'put').mockResolvedValue({ data: ASSIGN_RESPONSE } as never);

    renderPage('/reception/routing?visitId=VIS-1');

    fireEvent.click(await screen.findByRole('radio', { name: 'Chọn Trần Quốc Tuấn' }));
    fireEvent.click(screen.getByRole('radio', { name: /Bệnh nhân yêu cầu/ }));

    const confirm = screen.getByRole('button', { name: 'Xác nhận đổi bác sĩ' });
    expect(confirm).toBeDisabled();
    fireEvent.click(screen.getByLabelText('Xác nhận giá khám mới với bệnh nhân'));
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);

    await waitFor(() => expect(put).toHaveBeenCalledTimes(1));
    expect(put.mock.calls[0]?.[1]).toMatchObject({ changeSource: 'PATIENT' });
  });

  it('service mode pages through eligible doctors on the server and shows exclusion reasons', async () => {
    const get = mockRoutingApi({
      visitContext: VISIT_CONTEXT_NO_DOCTOR,
      charges: { activePendingQrPaymentId: null },
    });
    get.mockImplementation((url, config) => {
      const path = String(url);
      if (path.includes('/available-doctors')) {
        return Promise.resolve({ data: VISIT_CONTEXT_NO_DOCTOR } as never);
      }
      if (path.includes('/available-rooms')) {
        return Promise.resolve({ data: ROOMS_RESPONSE } as never);
      }
      if (path.includes('/charges')) {
        return Promise.resolve({ data: { activePendingQrPaymentId: null } } as never);
      }
      expect(path).toBe('/reception/dispatch/services/12/doctors');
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

    fireEvent.click(screen.getByRole('button', { name: 'Trang 2' }));

    expect(await screen.findByText(/Phạm Minh Trí/)).toBeInTheDocument();
    const secondCall = get.mock.calls.find(
      ([, config]) => (config?.params as { page?: number } | undefined)?.page === 2,
    );
    expect(secondCall?.[1]).toMatchObject({
      params: { scheduledAt: '2026-12-02T09:00:00', page: 2, pageSize: 20 },
    });
  });

  it('requires doctor and room for a service booking without doctor, then assigns both and shows the server queue', async () => {
    mockRoutingApi({
      visitContext: VISIT_CONTEXT_NO_DOCTOR,
      charges: { activePendingQrPaymentId: null },
    });
    const put = vi.spyOn(apiClient, 'put').mockImplementation(async (url) => {
      if (String(url).endsWith('/doctor')) return { data: ASSIGN_RESPONSE } as never;
      if (String(url).endsWith('/examination-room')) {
        return { data: ROOM_ASSIGN_RESPONSE } as never;
      }
      throw new Error(`Unexpected PUT ${url}`);
    });

    renderPage(
      '/reception/routing?visitId=VIS-1&mode=SERVICE&serviceId=12&scheduledAt=2026-12-02T09:00',
    );

    expect(await screen.findByText(/ThS.BS Nguyễn Văn Hùng/)).toBeInTheDocument();
    expect(screen.getByTestId('dispatch-selection')).toHaveTextContent('Chưa phân công');
    expect(screen.getByText(/BS hiện tại:/).closest('span')).toHaveTextContent('Chưa phân công');

    const confirm = screen.getByRole('button', { name: 'Xác nhận gán bác sĩ' });
    expect(confirm).toBeDisabled();
    expect(screen.getByTestId('dispatch-confirm-reason')).toHaveTextContent(
      'Chưa chọn bác sĩ điều phối',
    );

    fireEvent.click(screen.getByRole('radio', { name: 'Chọn Nguyễn Văn Hùng' }));
    expect(screen.getByTestId('dispatch-confirm-reason')).toHaveTextContent('Chưa chọn phòng');
    expect(confirm).toBeDisabled();

    fireEvent.click(await screen.findByRole('radio', { name: 'Chọn Phòng 204' }));
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);

    await waitFor(() => expect(put).toHaveBeenCalledTimes(2));
    expect(put.mock.calls[0]?.[0]).toBe('/reception/visits/VIS-1/doctor');
    expect(put.mock.calls[0]?.[1]).toMatchObject({
      doctorId: 7,
      changeSource: 'HOSPITAL',
    });
    expect(put.mock.calls[1]?.[0]).toBe('/reception/visits/VIS-1/examination-room');
    expect(put.mock.calls[1]?.[1]).toEqual({ examinationRoomId: 204 });

    expect(await screen.findByTestId('dispatch-assign-result')).toHaveTextContent('STT 12');
    expect(screen.queryByTestId('dispatch-exam-fee-reserved')).not.toBeInTheDocument();
  });

  it('shows the reserved-state fee block when the examination fee is unpaid and refreshes to the real STT after cash collection', async () => {
    let paid = false;
    vi.spyOn(apiClient, 'get').mockImplementation((url) => {
      const path = String(url);
      if (path.includes('/available-doctors')) {
        return Promise.resolve({ data: VISIT_CONTEXT_NO_DOCTOR } as never);
      }
      if (path.includes('/available-rooms')) {
        return Promise.resolve({ data: ROOMS_RESPONSE } as never);
      }
      if (path.includes('/charges')) {
        return Promise.resolve({ data: paid ? PAID_VISIT_CHARGES : VISIT_CHARGES } as never);
      }
      if (path.endsWith('/ticket')) {
        return Promise.resolve({ data: ticketResponse(paid) } as never);
      }
      if (path.startsWith('/reception/dispatch/services/')) {
        return Promise.resolve({ data: serviceModeResponse() } as never);
      }
      return Promise.reject(new Error(`Unexpected GET ${path}`));
    });
    const put = vi.spyOn(apiClient, 'put').mockImplementation(async (url) => {
      if (String(url).endsWith('/doctor')) return { data: ASSIGN_RESPONSE_RESERVED } as never;
      if (String(url).endsWith('/examination-room')) {
        return { data: ROOM_ASSIGN_RESERVED_RESPONSE } as never;
      }
      throw new Error(`Unexpected PUT ${url}`);
    });
    const post = vi.spyOn(apiClient, 'post').mockImplementation(async (url) => {
      if (String(url).endsWith('/payments/cash')) {
        paid = true;
        return { data: {} } as never;
      }
      throw new Error(`Unexpected POST ${url}`);
    });

    renderPage(
      '/reception/routing?visitId=VIS-1&mode=SERVICE&serviceId=12&scheduledAt=2026-12-02T09:00',
    );

    fireEvent.click(await screen.findByRole('radio', { name: 'Chọn Nguyễn Văn Hùng' }));
    fireEvent.click(await screen.findByRole('radio', { name: 'Chọn Phòng 204' }));
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận gán bác sĩ' }));

    await waitFor(() => expect(put).toHaveBeenCalledTimes(2));
    expect(await screen.findByTestId('dispatch-exam-fee-reserved')).toHaveTextContent(
      'Chưa thanh toán phí khám — lượt đang giữ chỗ',
    );
    const result = screen.getByTestId('dispatch-assign-result');
    expect(result).toHaveTextContent('STT —');
    expect(result).not.toHaveTextContent('STT 12');

    fireEvent.click(await screen.findByRole('button', { name: /Thu tiền mặt/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Xác nhận đã thu tiền' }));

    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.getByTestId('dispatch-assign-result')).toHaveTextContent('STT 12'),
    );
    await waitFor(() =>
      expect(screen.queryByTestId('dispatch-exam-fee-reserved')).not.toBeInTheDocument(),
    );
  });

  it('auto-opens service dispatch for a checked-in visit without a doctor', async () => {
    mockRoutingApi({
      visitContext: VISIT_CONTEXT_NO_DOCTOR,
      charges: { activePendingQrPaymentId: null },
    });

    renderPage('/reception/routing?visitId=VIS-1');

    const serviceTab = await screen.findByRole('tab', { name: /Theo dịch vụ/ });
    await waitFor(() => expect(serviceTab).toHaveAttribute('aria-selected', 'true'));
    expect(
      await screen.findByRole('region', { name: 'Chọn buồng khám điều phối' }),
    ).toBeInTheDocument();
    expect(await screen.findByText(/ThS.BS Nguyễn Văn Hùng/)).toBeInTheDocument();
  });

  it('does not require a room for doctor-mode visits that already have an assigned doctor and room', async () => {
    mockRoutingApi({ visitContext: VISIT_CONTEXT });
    const put = vi.spyOn(apiClient, 'put').mockResolvedValue({ data: ASSIGN_RESPONSE } as never);

    renderPage('/reception/routing?visitId=VIS-1');

    expect(await screen.findByText(/ThS.BS Nguyễn Văn Hùng/)).toBeInTheDocument();
    expect(screen.getByText(/Buồng khám:/).closest('span')).toHaveTextContent('Phòng 204');
    expect(
      screen.queryByRole('region', { name: 'Chọn buồng khám điều phối' }),
    ).not.toBeInTheDocument();
    expect(put).not.toHaveBeenCalled();
  });

  it('lượt đã có bác sĩ nhưng chưa có buồng (service mode): đổi bác sĩ xong hiện bước chọn phòng và gán được buồng', async () => {
    mockRoutingApi({
      visitContext: VISIT_CONTEXT_DOCTOR_NO_ROOM,
      charges: { activePendingQrPaymentId: null },
      service: serviceModeResponse({
        items: [
          doctor(),
          doctor({ doctorId: 8, doctorCode: 'BS-0008', doctorName: 'Trần Quốc Tuấn' }),
        ],
        total: 2,
      }),
    });
    const put = vi.spyOn(apiClient, 'put').mockImplementation(async (url) => {
      if (String(url).endsWith('/doctor')) return { data: ASSIGN_RESPONSE } as never;
      if (String(url).endsWith('/examination-room')) {
        return { data: ROOM_ASSIGN_RESPONSE } as never;
      }
      throw new Error(`Unexpected PUT ${url}`);
    });

    renderPage('/reception/routing?visitId=VIS-1&mode=SERVICE&serviceId=12');

    await screen.findByText(/ThS.BS Nguyễn Văn Hùng/);
    expect(screen.getByText(/Buồng khám:/).closest('span')).toHaveTextContent('Chưa phân buồng');

    // Chưa đổi bác sĩ: không bắt chọn phòng (đổi bác sĩ vốn không yêu cầu buồng).
    expect(
      screen.queryByRole('region', { name: 'Chọn buồng khám điều phối' }),
    ).not.toBeInTheDocument();

    // Nút mang nghĩa đổi vì lượt đã có bác sĩ phụ trách.
    fireEvent.click(screen.getByRole('radio', { name: 'Chọn Trần Quốc Tuấn' }));
    const confirm = screen.getByRole('button', { name: 'Xác nhận đổi bác sĩ' });
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);

    await waitFor(() => expect(put).toHaveBeenCalledTimes(1));
    expect(put.mock.calls[0]?.[0]).toBe('/reception/visits/VIS-1/doctor');

    // Sau khi đổi thành công: bước chọn buồng hiện ra để hoàn tất đưa lượt vào hàng đợi.
    expect(
      await screen.findByRole('region', { name: 'Chọn buồng khám điều phối' }),
    ).toBeInTheDocument();

    fireEvent.click(await screen.findByRole('radio', { name: 'Chọn Phòng 204' }));
    const roomSection = screen.getByRole('region', { name: 'Chọn buồng khám điều phối' });
    fireEvent.click(within(roomSection).getByRole('button', { name: 'Gán buồng khám' }));

    await waitFor(() => expect(put).toHaveBeenCalledTimes(2));
    expect(put.mock.calls[1]?.[0]).toBe('/reception/visits/VIS-1/examination-room');
    expect(put.mock.calls[1]?.[1]).toEqual({ examinationRoomId: 204 });
    expect(await screen.findByText(/Đã gán buồng:/)).toHaveTextContent('Phòng 204');
  });

  it('does not render a suggestions block when the server returns none', async () => {
    mockRoutingApi({
      dispatch: doctorModeResponse({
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
      visitContext: VISIT_CONTEXT,
    });

    renderPage('/reception/routing?visitId=VIS-1');

    expect(
      await screen.findByText(/Không có bác sĩ thay thế còn công suất cho ca này/),
    ).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Gợi ý bác sĩ thay thế' })).not.toBeInTheDocument();
  });

  it('service mode renders the real empty state', async () => {
    mockRoutingApi({
      service: serviceModeResponse({
        total: 0,
        totalPages: 0,
        items: [],
        excludedDoctors: [],
      }),
      visitContext: VISIT_CONTEXT_NO_DOCTOR,
      charges: { activePendingQrPaymentId: null },
    });

    renderPage(
      '/reception/routing?visitId=VIS-1&mode=SERVICE&serviceId=12&scheduledAt=2026-12-02T09:00',
    );

    expect(
      await screen.findByText('Không có bác sĩ đủ điều kiện và còn công suất cho dịch vụ này.'),
    ).toBeInTheDocument();
  });

  it('surfaces a real API error without falling back to mock doctors', async () => {
    mockRoutingApi({
      dispatch: new Error('Máy chủ điều phối không phản hồi'),
      visitContext: VISIT_CONTEXT,
    });

    renderPage('/reception/routing?visitId=VIS-1');

    expect(await screen.findByText('Máy chủ điều phối không phản hồi')).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: /Chọn/ })).not.toBeInTheDocument();
  });

  it('blocks selecting the same current doctor in service mode and blocks past scheduledAt edits', async () => {
    const otherDoctor = doctor({
      doctorId: 8,
      doctorCode: 'BS-0008',
      doctorName: 'Trần Quốc Tuấn',
    });
    mockRoutingApi({
      service: serviceModeResponse({ items: [doctor(), otherDoctor], total: 2 }),
      visitContext: VISIT_CONTEXT,
      charges: { activePendingQrPaymentId: null },
    });
    const put = vi.spyOn(apiClient, 'put').mockResolvedValue({ data: ASSIGN_RESPONSE } as never);

    renderPage('/reception/routing?visitId=VIS-1&mode=SERVICE&serviceId=12');

    await screen.findByText(/ThS.BS Nguyễn Văn Hùng/);

    // Same current doctor (doctorId 7) in SERVICE mode must be blocked.
    fireEvent.click(screen.getByRole('radio', { name: 'Chọn Nguyễn Văn Hùng' }));
    const confirm = screen.getByRole('button', { name: 'Xác nhận đổi bác sĩ' });
    expect(confirm).toBeDisabled();
    expect(screen.getByTestId('dispatch-confirm-reason')).toHaveTextContent(
      'Bác sĩ được chọn đang là bác sĩ phụ trách hiện tại',
    );

    // Selecting a different doctor enables confirm, unless scheduledAt is changed to the past.
    fireEvent.click(screen.getByRole('radio', { name: 'Chọn Trần Quốc Tuấn' }));
    expect(confirm).toBeEnabled();

    const dateInput = screen.getByLabelText('Thời điểm khám');
    fireEvent.change(dateInput, { target: { value: '2020-01-01T08:00' } });
    expect(screen.getByTestId('dispatch-confirm-reason')).toHaveTextContent(
      'Thời điểm khám không được ở trong quá khứ.',
    );
    expect(confirm).toBeDisabled();

    fireEvent.submit(dateInput.closest('form')!);
    expect(put).not.toHaveBeenCalled();
  });
});
