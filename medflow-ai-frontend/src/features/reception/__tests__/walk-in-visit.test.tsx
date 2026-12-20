import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { apiClient } from '@/shared/lib/axios';

import { WalkInVisitPage } from '../pages/walk-in-visit-page';

const catalogDto = {
  hospitalId: 1,
  hospitalName: 'Bệnh viện Demo',
  departments: [
    {
      id: 1,
      code: 'GASTRO',
      name: 'Khoa Tiêu hóa',
      location: 'Tầng 1',
      services: [
        {
          id: 11,
          code: 'DV-TH-01',
          name: 'Khám Chuyên khoa Tiêu Hóa Tự Nguyện',
          price: 250000,
          priceFormatted: '250.000 VNĐ',
        },
      ],
    },
    {
      id: 2,
      code: 'CARDIO',
      name: 'Khoa Tim mạch',
      location: 'Tầng 2',
      services: [
        {
          id: 21,
          code: 'DV-TM-01',
          name: 'Khám Chuyên khoa Tim mạch Tự Nguyện',
          price: 300000,
          priceFormatted: '300.000 VNĐ',
        },
      ],
    },
  ],
  symptomOptions: ['Đau tức ngực'],
};

const searchDto = {
  items: [
    {
      id: 21,
      patientCode: 'BN-2024-0021',
      fullName: 'Trần Minh Đức',
      gender: 'MALE',
      dateOfBirth: '1985-03-02',
      identityCardMasked: '0010***678',
      phone: '0912345678',
      address: 'Hà Nội',
      totalPastVisits: 3,
      todayAppointment: null,
    },
  ],
  totalCount: 1,
  page: 1,
  pageSize: 50,
  counts: { all: 1, hasAppointment: 0, checkedIn: 0, noAppointment: 1 },
};

const VISIT_CODE = 'VIS-WALKIN-33';

const basePatientDetail = {
  id: 21,
  patientCode: 'BN-2024-0021',
  fullName: 'Trần Minh Đức',
  gender: 'MALE',
  age: 40,
  dateOfBirth: '1985-03-02',
  cccd: '0010***678',
  phone: '0912345678',
  bhytNumber: null,
  address: 'Hà Nội',
  emergencyContact: null,
  isIdentityVerified: true,
  pastVisits: [],
  todayAppointment: null,
};

const checkedInPatientDetail = {
  ...basePatientDetail,
  todayAppointment: {
    id: 31,
    appointmentCode: 'APT-31',
    time: '08:00',
    timeRange: '08:00 - 08:30',
    doctorName: 'BS. Nguyễn Văn A',
    department: 'Khoa Tiêu hóa',
    roomName: 'P.101',
    status: 'ARRIVED',
    appointmentStatus: 'CHECKED_IN',
    visitId: 900,
    visitCode: VISIT_CODE,
    visitStatus: 'CHECKED_IN',
  },
};

const bookedPatientDetail = {
  ...basePatientDetail,
  todayAppointment: {
    id: 31,
    appointmentCode: 'APT-31',
    time: '08:00',
    timeRange: '08:00 - 08:30',
    doctorName: 'BS. Nguyễn Văn A',
    department: 'Khoa Tiêu hóa',
    roomName: 'P.101',
    status: 'BOOKED',
    appointmentStatus: 'BOOKED',
    visitId: null,
    visitCode: null,
    visitStatus: null,
  },
};

const completedPatientDetail = {
  ...basePatientDetail,
  todayAppointment: {
    ...checkedInPatientDetail.todayAppointment,
    status: 'DONE',
    appointmentStatus: 'COMPLETED',
    visitStatus: 'COMPLETED',
  },
};

function buildCharges(status: 'UNPAID' | 'PAID') {
  return {
    visitId: 900,
    visitCode: VISIT_CODE,
    visitStatus: 'CHECKED_IN',
    patientId: 21,
    charges: [
      {
        chargeId: 1001,
        chargeSource: 'PERSISTED',
        serviceId: 1,
        serviceCode: 'DV-TH-01',
        serviceName: 'Khám Chuyên khoa Tiêu Hóa Tự Nguyện',
        diagnosticOrderId: null,
        unitPrice: 220000,
        paymentRequirement: 'REQUIRED',
        payable: true,
        chargeDataStatus: 'VALID',
        chargeType: 'EXAMINATION',
        chargeStatus: 'ACTIVE',
        lineSettlementStatus: status,
        baselineStatus: status,
        paymentStatus: null,
      },
    ],
    payableTotal: status === 'UNPAID' ? 220000 : 0,
    hasUnpricedPayableCharges: false,
    amountDue: status === 'UNPAID' ? 220000 : 0,
    currency: 'VND',
    recognizedPaidTotal: status === 'UNPAID' ? 0 : 220000,
    settlementStatus: status,
    paymentId: null,
    paymentCode: null,
    paymentStatus: status,
    paymentAmount: status === 'UNPAID' ? null : 220000,
    paymentMethod: null,
    paidAt: null,
    externalReference: null,
    canPayByQr: status === 'UNPAID',
  };
}

const activeQueueDto = {
  queueDate: '2026-12-03',
  facilityName: 'Bệnh viện Demo',
  shiftLabel: 'Ca sáng',
  generatedAtUtc: '2026-12-03T01:00:00Z',
  stats: {
    totalEntries: 1,
    waitingCount: 1,
    calledOrServingCount: 0,
    completedCount: 0,
    skippedCount: 0,
    activeServicePoints: 1,
  },
  servicePoints: [
    {
      servicePointId: 'sp-1',
      servicePointName: 'P.101',
      roomCode: 'P.101',
      roomName: 'P.101',
      departmentName: 'Khoa Tiêu hóa',
      doctorName: 'BS. Nguyễn Văn A',
      isActive: true,
      currentServingTicketNo: null,
      nextTicketNo: 'A007',
      waitingCount: 1,
      inProgressCount: 0,
      completedCount: 0,
      skippedCount: 0,
      entries: [
        {
          id: 'q-1',
          queueNumber: 7,
          ticketNo: 'A007',
          servingOrder: 1,
          visitCode: 'VIS-QUEUE-7',
          patientName: 'Trần Minh Đức',
          patientCode: 'BN-2024-0021',
          visitType: 'WALK_IN',
          servicePointId: 'sp-1',
          roomCode: 'P.101',
          roomName: 'P.101',
          departmentName: 'Khoa Tiêu hóa',
          doctorName: 'BS. Nguyễn Văn A',
          status: 'WAITING',
          priority: 'NORMAL',
          queueType: 'EXAMINATION',
          presenceStatus: 'PRESENT',
          arrivalClass: 'WALK_IN',
          scheduledAt: null,
          checkedInAt: '2026-12-03T01:00:00',
          calledAt: null,
          startedAt: null,
          blockedReason: null,
        },
      ],
    },
  ],
};

interface RenderOptions {
  patientSearch?: typeof searchDto;
  patientDetail?: unknown;
  queue?: unknown;
  charges?: unknown;
}

function renderPage(options: typeof searchDto | RenderOptions = {}) {
  const opts: RenderOptions = 'items' in options ? { patientSearch: options } : options;
  const patientSearch = opts.patientSearch ?? searchDto;

  useAuthStore.setState({
    user: {
      id: 2,
      email: 'letan@medflow.test',
      fullName: 'Nhân viên Lễ tân',
      roles: ['RECEPTION'],
      patientCode: null,
    },
    accessToken: 'tok',
    refreshToken: 'rtok',
    isAuthenticated: true,
  });

  vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
    if (url === '/reception/walk-in/catalog') return { data: catalogDto } as never;
    if (url === '/reception/patients/search') return { data: patientSearch } as never;
    if (url === '/reception/patients/21') return { data: opts.patientDetail ?? {} } as never;
    if (url === '/reception/examination-queue') return { data: opts.queue ?? {} } as never;
    if (typeof url === 'string' && /^\/reception\/visits\/[^/]+\/charges$/.test(url)) {
      return { data: opts.charges ?? {} } as never;
    }
    return { data: {} } as never;
  });
  vi.spyOn(apiClient, 'post').mockResolvedValue({
    data: {
      visitId: 11,
      visitCode: 'VIS-2026-0415-0145',
      ticketNo: 'A019',
      patientName: 'Trần Minh Đức',
      departmentName: 'Khoa Tiêu hóa',
      checkedInAt: '09:20',
    },
  } as never);

  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/reception/walk-in?patientCode=BN-2024-0021']}>
        <WalkInVisitPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('WalkInVisitPage (Issue #75)', () => {
  it('renders patient demographics loaded through the search API', async () => {
    renderPage();

    expect(await screen.findByText('Trần Minh Đức')).toBeInTheDocument();
    expect(screen.getByText('BN-2024-0021')).toBeInTheDocument();
    expect(screen.getByText(/CCCD đã xác thực/i)).toBeInTheDocument();
  });

  it('renders all 7 priority options without EMERGENCY/URGENT and requires verification for elevated groups', async () => {
    renderPage();

    const elderlyBtn = await screen.findByRole('button', {
      name: /Người cao tuổi/i,
    });
    for (const label of [
      'Bình thường',
      'Người cao tuổi',
      'Phụ nữ có thai',
      'Trẻ em dưới 6 tuổi',
      'Người khuyết tật nặng',
      'Người khuyết tật đặc biệt nặng',
      'Người có công với cách mạng',
    ]) {
      expect(screen.getByRole('button', { name: new RegExp(label, 'i') })).toBeInTheDocument();
    }
    expect(screen.queryByRole('button', { name: /Cấp cứu|Khẩn cấp/i })).not.toBeInTheDocument();

    fireEvent.click(elderlyBtn);
    expect(elderlyBtn).toHaveClass('ring-2');

    const reasonInput = await screen.findByLabelText(/Lý do đến khám/i);
    fireEvent.change(reasonInput, {
      target: { value: 'Đau thượng vị kéo dài 2 ngày nay.' },
    });

    fireEvent.click(
      screen.getByRole('button', { name: /Tạo lượt khám & Chuyển sang phân buồng/i }),
    );

    expect(
      await screen.findByText(/Bắt buộc xác nhận giấy tờ đối tượng ưu tiên/i, {
        selector: '#priorityVerificationConfirmed-error',
      }),
    ).toBeInTheDocument();

    const confirmCheckbox = screen.getByRole('checkbox', {
      name: /Đã đối chiếu giấy tờ xác nhận đối tượng ưu tiên/i,
    });
    fireEvent.click(confirmCheckbox);
    expect(confirmCheckbox).toBeChecked();
  });

  it('blocks DISABLED_SEVERE submit until verification is confirmed and sends the machine-readable value', async () => {
    renderPage();

    await screen.findByText('Trần Minh Đức');
    fireEvent.click(await screen.findByRole('button', { name: /Người khuyết tật nặng/i }));

    fireEvent.change(await screen.findByLabelText(/Lý do đến khám/i), {
      target: { value: 'Khám sức khỏe cho người khuyết tật nặng.' },
    });
    fireEvent.click(
      screen.getByRole('button', { name: /Tạo lượt khám & Chuyển sang phân buồng/i }),
    );

    expect(
      await screen.findByText(/Bắt buộc xác nhận giấy tờ đối tượng ưu tiên/i, {
        selector: '#priorityVerificationConfirmed-error',
      }),
    ).toBeInTheDocument();
    expect(apiClient.post).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole('checkbox', {
        name: /Đã đối chiếu giấy tờ xác nhận đối tượng ưu tiên/i,
      }),
    );
    fireEvent.click(
      screen.getByRole('button', { name: /Tạo lượt khám & Chuyển sang phân buồng/i }),
    );

    await waitFor(
      () => {
        expect(apiClient.post).toHaveBeenCalledWith(
          '/reception/visits/walk-in',
          expect.objectContaining({ priority: 'DISABLED_SEVERE' }),
        );
      },
      { timeout: 2000 },
    );

    const body = vi.mocked(apiClient.post).mock.calls[0]?.[1] as Record<string, unknown>;
    expect(body).toMatchObject({
      priority: 'DISABLED_SEVERE',
      clinicalPriority: 'DISABLED_SEVERE',
      priorityVerificationConfirmed: true,
    });
  });

  it('prefills CHILD_UNDER_6 for a patient under 6 and requires verification before submit', async () => {
    const currentYear = new Date().getFullYear();
    const childSearchDto = {
      ...searchDto,
      items: [{ ...searchDto.items[0], dateOfBirth: `${currentYear - 3}-05-01` }],
    };
    renderPage(childSearchDto);

    const childBtn = await screen.findByRole('button', { name: /Trẻ em dưới 6 tuổi/i });
    await waitFor(() => expect(childBtn).toHaveClass('ring-2'));

    fireEvent.change(await screen.findByLabelText(/Lý do đến khám/i), {
      target: { value: 'Trẻ ho sốt cao 2 ngày nay.' },
    });
    fireEvent.click(
      screen.getByRole('button', { name: /Tạo lượt khám & Chuyển sang phân buồng/i }),
    );

    expect(
      await screen.findByText(/Bắt buộc xác nhận giấy tờ đối tượng ưu tiên/i, {
        selector: '#priorityVerificationConfirmed-error',
      }),
    ).toBeInTheDocument();
    expect(apiClient.post).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole('checkbox', {
        name: /Đã đối chiếu giấy tờ xác nhận đối tượng ưu tiên/i,
      }),
    );
    fireEvent.click(
      screen.getByRole('button', { name: /Tạo lượt khám & Chuyển sang phân buồng/i }),
    );

    await waitFor(
      () => {
        expect(apiClient.post).toHaveBeenCalledWith(
          '/reception/visits/walk-in',
          expect.objectContaining({ priority: 'CHILD_UNDER_6' }),
        );
      },
      { timeout: 2000 },
    );

    const body = vi.mocked(apiClient.post).mock.calls[0]?.[1] as Record<string, unknown>;
    expect(body).toMatchObject({
      priority: 'CHILD_UNDER_6',
      clinicalPriority: 'CHILD_UNDER_6',
      priorityVerificationConfirmed: true,
    });
  });

  it('updates available services when changing department', async () => {
    renderPage();

    const deptSelect = await screen.findByLabelText(/Khoa khám tiếp nhận/i);
    fireEvent.change(deptSelect, { target: { value: '2' } });

    expect(screen.getByText(/Khám Chuyên khoa Tim mạch Tự Nguyện/i)).toBeInTheDocument();
  });

  it('toggles symptoms on click', async () => {
    renderPage();

    const chestPainBtn = await screen.findByRole('button', { name: /Đau tức ngực/i });
    fireEvent.click(chestPainBtn);

    expect(screen.getByRole('button', { name: /Đau tức ngực ✓/i })).toBeInTheDocument();
  });

  it('displays validation error if reason for visit is too short', async () => {
    renderPage();

    const reasonInput = await screen.findByLabelText(/Lý do đến khám/i);
    fireEvent.change(reasonInput, { target: { value: 'Đau' } });

    fireEvent.click(
      screen.getByRole('button', { name: /Tạo lượt khám & Chuyển sang phân buồng/i }),
    );

    await waitFor(() => {
      // Lỗi inline phải hiện tại ô lý do (selector #reasonForVisit-error), không chỉ cạnh nút.
      expect(
        screen.getByText(/Lý do đến khám phải có ít nhất 5 ký tự/i, {
          selector: '#reasonForVisit-error',
        }),
      ).toBeInTheDocument();
    });
  });

  it('hiện lỗi ngay tại ô lý do khi submit để trống — không gọi API, không im lặng', async () => {
    renderPage();

    // Không nhập gì vào reasonForVisit. Nút phải click được (user input invalid, không disable)
    // để validation zod chạy và hiện lỗi inline.
    const submitBtn = await screen.findByRole('button', {
      name: /Tạo lượt khám & Chuyển sang phân buồng/i,
    });
    expect(submitBtn).not.toBeDisabled();

    // Lý do chặn hiển thị cạnh nút ngay cả trước khi bấm — user không bị "im lặng".
    expect(screen.getByTestId('walk-in-submit-blocked-reason')).toHaveTextContent(
      /Vui lòng nhập lý do đến khám/i,
    );

    fireEvent.click(submitBtn);

    // Lỗi field-level xuất hiện ngay tại ô lý do với role=alert (a11y).
    const reasonError = await screen.findByText(/Vui lòng nhập lý do đến khám/i, {
      selector: '#reasonForVisit-error',
    });
    expect(reasonError).toBeInTheDocument();
    expect(reasonError).toHaveAttribute('role', 'alert');

    // Textarea liên kết với lỗi qua aria-invalid/aria-describedby.
    const reasonInput = screen.getByLabelText(/Lý do đến khám/i);
    expect(reasonInput).toHaveAttribute('aria-invalid', 'true');
    expect(reasonInput).toHaveAttribute('aria-describedby', 'reasonForVisit-error');

    // API không được gọi.
    expect(apiClient.post).not.toHaveBeenCalled();
  });

  it('ưu tiên khác Bình thường chưa tick xác nhận → hiện lỗi kèm lý do, không gọi API', async () => {
    renderPage();

    // Nhập lý do hợp lệ, nhưng chọn ưu tiên cao mà không tick xác nhận giấy tờ.
    fireEvent.change(await screen.findByLabelText(/Lý do đến khám/i), {
      target: { value: 'Đau quặn vùng thượng vị 2 ngày nay.' },
    });
    fireEvent.click(await screen.findByRole('button', { name: /Người cao tuổi/i }));

    // Lý do chặn hiển thị cạnh nút.
    expect(screen.getByTestId('walk-in-submit-blocked-reason')).toHaveTextContent(
      /Bắt buộc xác nhận giấy tờ đối tượng ưu tiên/i,
    );

    const submitBtn = screen.getByRole('button', {
      name: /Tạo lượt khám & Chuyển sang phân buồng/i,
    });
    expect(submitBtn).not.toBeDisabled();
    fireEvent.click(submitBtn);

    // Lỗi field-level với role=alert gắn vào checkbox xác nhận.
    const priorityError = await screen.findByText(/Bắt buộc xác nhận giấy tờ đối tượng ưu tiên/i, {
      selector: '#priorityVerificationConfirmed-error',
    });
    expect(priorityError).toHaveAttribute('role', 'alert');

    const confirmCheckbox = screen.getByRole('checkbox', {
      name: /Đã đối chiếu giấy tờ xác nhận đối tượng ưu tiên/i,
    });
    expect(confirmCheckbox).toHaveAttribute('aria-invalid', 'true');
    expect(confirmCheckbox).toHaveAttribute(
      'aria-describedby',
      'priorityVerificationConfirmed-error',
    );

    expect(apiClient.post).not.toHaveBeenCalled();
  });

  it('submits the walk-in visit through the API and shows the ticket', async () => {
    renderPage();

    const reasonInput = await screen.findByLabelText(/Lý do đến khám/i);
    fireEvent.change(reasonInput, {
      target: { value: 'Đau quặn vùng thượng vị sau ăn 2 ngày nay.' },
    });

    fireEvent.click(
      screen.getByRole('button', { name: /Tạo lượt khám & Chuyển sang phân buồng/i }),
    );

    await waitFor(
      () => {
        expect(apiClient.post).toHaveBeenCalledWith(
          '/reception/visits/walk-in',
          expect.objectContaining({ patientCode: 'BN-2024-0021' }),
        );
      },
      { timeout: 2000 },
    );

    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText(/Đã Tạo Lượt Khám Vãng Lai/i)).toBeInTheDocument();
    expect(screen.getByText('A019')).toBeInTheDocument();
    expect(screen.getByText('VIS-2026-0415-0145')).toBeInTheDocument();
  });

  it('sends visitPurpose (no followUpOfVisitId field) for a follow-up walk-in visit', async () => {
    renderPage();

    const reasonInput = await screen.findByLabelText(/Lý do đến khám/i);
    fireEvent.change(reasonInput, {
      target: { value: 'Tái khám sau điều trị viêm dạ dày.' },
    });
    fireEvent.change(screen.getByLabelText(/Mục đích lượt khám/i), {
      target: { value: 'FOLLOW_UP' },
    });
    // Backend auto-links the prior visit; no editable field exists.
    expect(screen.queryByLabelText(/Mã lượt khám cũ/i)).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: /Tạo lượt khám & Chuyển sang phân buồng/i }),
    );

    await waitFor(
      () => {
        expect(apiClient.post).toHaveBeenCalledWith(
          '/reception/visits/walk-in',
          expect.objectContaining({ visitPurpose: 'FOLLOW_UP' }),
        );
      },
      { timeout: 2000 },
    );
    const body = vi.mocked(apiClient.post).mock.calls[0]?.[1] as Record<string, unknown>;
    expect(body).not.toHaveProperty('followUpOfVisitId');
  });

  it('omits visit purpose from the walk-in payload when left unset', async () => {
    renderPage();

    const reasonInput = await screen.findByLabelText(/Lý do đến khám/i);
    fireEvent.change(reasonInput, {
      target: { value: 'Khám sức khỏe tổng quát định kỳ.' },
    });

    fireEvent.click(
      screen.getByRole('button', { name: /Tạo lượt khám & Chuyển sang phân buồng/i }),
    );

    await waitFor(
      () => {
        expect(apiClient.post).toHaveBeenCalledWith(
          '/reception/visits/walk-in',
          expect.objectContaining({ patientCode: 'BN-2024-0021' }),
        );
      },
      { timeout: 2000 },
    );

    const body = vi.mocked(apiClient.post).mock.calls[0]?.[1] as Record<string, unknown>;
    expect(body).not.toHaveProperty('visitPurpose');
    expect(body).not.toHaveProperty('followUpOfVisitId');
  });

  it('hiển thị đúng loại hình vãng lai khi bệnh nhân không có lịch hẹn hôm nay', async () => {
    renderPage();

    expect(await screen.findByText(/Vãng lai trực tiếp tại quầy/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Lý do đến khám/i)).toBeInTheDocument();
  });

  it('hiển thị "Đặt lịch hẹn trước" khi lịch hẹn hôm nay đã hoàn tất', async () => {
    renderPage({ patientDetail: completedPatientDetail });

    expect(await screen.findByText(/Đặt lịch hẹn trước/i)).toBeInTheDocument();
    expect(screen.getByText(/BS\. Nguyễn Văn A/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Lý do đến khám/i)).toBeInTheDocument();
  });

  it('không render form walk-in khi bệnh nhân đã check-in hôm nay', async () => {
    renderPage({
      patientDetail: checkedInPatientDetail,
      charges: buildCharges('UNPAID'),
    });

    expect(await screen.findByTestId('walk-in-blocked-notice')).toBeInTheDocument();
    expect(screen.getByText(/Bệnh nhân đã check-in, đang chờ khám/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Mở hàng đợi khám/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Xem kết quả tiếp nhận/i })).toBeInTheDocument();
    expect(screen.queryByLabelText(/Lý do đến khám/i)).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Tạo lượt khám & Chuyển sang phân buồng/i }),
    ).not.toBeInTheDocument();
    expect(apiClient.post).not.toHaveBeenCalled();
  });

  it('không render form walk-in khi lịch hẹn hôm nay chưa check-in và mở lối check-in', async () => {
    renderPage({ patientDetail: bookedPatientDetail });

    expect(await screen.findByTestId('walk-in-blocked-notice')).toBeInTheDocument();
    expect(screen.getByText(/chưa check-in/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Check-in theo lịch hẹn/i })).toBeInTheDocument();
    expect(screen.queryByLabelText(/Lý do đến khám/i)).not.toBeInTheDocument();
    expect(apiClient.post).not.toHaveBeenCalled();
  });

  it('ẩn khối phí khám khi phí khám đã PAID', async () => {
    renderPage({
      patientDetail: checkedInPatientDetail,
      charges: buildCharges('PAID'),
    });

    expect(await screen.findByTestId('walk-in-blocked-notice')).toBeInTheDocument();
    await waitFor(() =>
      expect(apiClient.get).toHaveBeenCalledWith(`/reception/visits/${VISIT_CODE}/charges`),
    );
    expect(screen.queryByTestId('walk-in-outstanding-fee')).not.toBeInTheDocument();
    expect(screen.queryByText(/Chưa thanh toán phí khám/i)).not.toBeInTheDocument();
  });

  it('hiện đúng số còn thiếu khi phí khám UNPAID', async () => {
    renderPage({
      patientDetail: checkedInPatientDetail,
      charges: buildCharges('UNPAID'),
    });

    expect(await screen.findByTestId('walk-in-outstanding-fee')).toBeInTheDocument();
    expect(await screen.findByText(/Chưa thanh toán phí khám/i)).toBeInTheDocument();
    expect(screen.getByText('220.000 VNĐ')).toBeInTheDocument();
  });

  it('chặn tạo lượt mới khi bệnh nhân đang có lượt khám trong hàng đợi hôm nay', async () => {
    renderPage({ queue: activeQueueDto });

    expect(await screen.findByTestId('walk-in-blocked-notice')).toBeInTheDocument();
    expect(
      screen.getByText(/Bệnh nhân đang có lượt khám trong hàng đợi hôm nay/i),
    ).toBeInTheDocument();
    expect(screen.getByText('A007')).toBeInTheDocument();
    expect(screen.queryByLabelText(/Lý do đến khám/i)).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Tạo lượt khám & Chuyển sang phân buồng/i }),
    ).not.toBeInTheDocument();
    expect(apiClient.post).not.toHaveBeenCalled();
  });

  it('chặn tạo lượt mới khi bệnh nhân có lượt vãng lai chưa phân buồng trong unroutedEntries (#1073)', async () => {
    const unroutedQueueDto = {
      ...activeQueueDto,
      servicePoints: [],
      unroutedEntries: [
        {
          ...activeQueueDto.servicePoints[0]!.entries[0]!,
          servicePointId: '',
          roomCode: '',
          roomName: 'Chưa phân buồng',
          departmentName: 'Khoa Tiêu hóa',
          doctorName: 'Chưa phân bác sĩ',
          visitType: 'WALK_IN',
        },
      ],
    };
    renderPage({ queue: unroutedQueueDto });

    expect(await screen.findByTestId('walk-in-blocked-notice')).toBeInTheDocument();
    expect(screen.getByText('A007')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Điều phối bác sĩ \/ phân buồng/i }),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText(/Lý do đến khám/i)).not.toBeInTheDocument();
    expect(apiClient.post).not.toHaveBeenCalled();
  });
});
