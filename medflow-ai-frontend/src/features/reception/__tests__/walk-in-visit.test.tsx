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

function renderPage(patientSearch: Record<string, unknown> = searchDto) {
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
      await screen.findByText(/Bắt buộc xác nhận giấy tờ đối tượng ưu tiên/i),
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
    fireEvent.click(screen.getByRole('button', { name: /Người khuyết tật nặng/i }));

    fireEvent.change(await screen.findByLabelText(/Lý do đến khám/i), {
      target: { value: 'Khám sức khỏe cho người khuyết tật nặng.' },
    });
    fireEvent.click(
      screen.getByRole('button', { name: /Tạo lượt khám & Chuyển sang phân buồng/i }),
    );

    expect(
      await screen.findByText(/Bắt buộc xác nhận giấy tờ đối tượng ưu tiên/i),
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
      await screen.findByText(/Bắt buộc xác nhận giấy tờ đối tượng ưu tiên/i),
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
      expect(screen.getByText(/Lý do đến khám phải có ít nhất 5 ký tự/i)).toBeInTheDocument();
    });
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

  it('shows BOOKED today appointment status, check-in guidance alert, and disables walk-in submit (#947)', async () => {
    renderPage({
      ...searchDto,
      items: [
        {
          ...searchDto.items[0],
          todayAppointment: {
            id: 'apt-101',
            time: '09:00',
            timeRange: '09:00 - 09:30',
            doctorName: 'BS Nguyễn Văn Hùng',
            department: 'Khoa Tiêu hóa',
            roomName: 'Phòng 101',
            status: 'BOOKED',
          },
        },
      ],
    });

    expect(
      await screen.findByText(/● Đã đặt lịch hẹn \(09:00 - 09:30\) — Chưa check-in/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /Bệnh nhân đã có lịch hẹn hôm nay \(09:00 - 09:30 • BS Nguyễn Văn Hùng • Phòng 101\) và đang chờ check-in/i,
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Chuyển tới Check-in' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Tạo lượt khám & Chuyển sang phân buồng/i }),
    ).toBeDisabled();
  });

  it('shows CHECKED_IN today appointment status and blocks duplicate walk-in submit (#947)', async () => {
    renderPage({
      ...searchDto,
      items: [
        {
          ...searchDto.items[0],
          todayAppointment: {
            id: 'apt-102',
            time: '10:00',
            timeRange: null,
            doctorName: 'BS Trần Thu Hà',
            department: 'Khoa Tim mạch',
            roomName: 'Phòng 202',
            status: 'CHECKED_IN',
          },
        },
      ],
    });

    expect(
      await screen.findByText(/● Đã đặt lịch hẹn \(10:00\) — Đã check-in/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /Bệnh nhân đã có lịch hẹn hôm nay \(10:00 • BS Trần Thu Hà • Phòng 202\) đã được tiếp nhận \(Đã check-in\)/i,
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Quay lại Bàn tiếp đón' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Tạo lượt khám & Chuyển sang phân buồng/i }),
    ).toBeDisabled();
  });
});
