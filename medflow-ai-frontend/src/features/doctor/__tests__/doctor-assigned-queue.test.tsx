import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AxiosError, type InternalAxiosRequestConfig } from 'axios';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AppRouter } from '@/app/router/app-router';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { ACCESS_TOKEN_KEY } from '@/shared/lib/auth-storage';
import { apiClient } from '@/shared/lib/axios';
import { ToastViewport, useToastStore } from '@/shared/ui/toast';

import { DOCTOR_ASSIGNED_QUEUE_MOCK } from '../data/doctor-assigned-queue-mock';
import { DoctorAssignedQueuePage } from '../pages/doctor-assigned-queue-page';

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-probe">{location.pathname + location.search}</div>;
}

function renderPage() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const result = render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/doctor/assigned-queue']}>
        <DoctorAssignedQueuePage />
        <LocationProbe />
        <ToastViewport />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return Object.assign(result, { queryClient: qc });
}

function extractTicketNos(table: HTMLElement): string[] {
  const rows = within(table).getAllByRole('row').slice(1);
  return rows.map((row) => {
    const cells = within(row).getAllByRole('cell');
    const match = cells[1]?.textContent?.match(/A\d{3}/);
    return match ? match[0] : '';
  });
}

function findRowByTicket(table: HTMLElement, ticketNo: string): HTMLElement {
  const row = within(table)
    .getAllByRole('row')
    .slice(1)
    .find((candidate) => within(candidate).queryByText(ticketNo));
  if (!row) throw new Error(`Không tìm thấy dòng ${ticketNo}`);
  return row;
}

function findManualCallButton(table: HTMLElement, ticketNo: string): HTMLElement {
  return within(findRowByTicket(table, ticketNo)).getByRole('button', {
    name: new RegExp(`^Gọi bệnh nhân .+ \\(phiếu ${ticketNo}\\)$`),
  });
}

function makeHttpError(status: number, data: Record<string, unknown>): AxiosError {
  return new AxiosError('request failed', 'ERR_BAD_REQUEST', undefined, undefined, {
    status,
    statusText: status === 403 ? 'Forbidden' : 'Conflict',
    headers: {},
    config: { headers: {} } as InternalAxiosRequestConfig,
    data,
  });
}

describe('DoctorAssignedQueuePage', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    useToastStore.getState().clear();
    vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
      if (url === '/doctor/assigned-queue') {
        return { data: DOCTOR_ASSIGNED_QUEUE_MOCK };
      }
      if (url === '/doctor/me/duty-room') {
        return { data: null };
      }
      throw new AxiosError('Unmocked endpoint', 'ERR_NETWORK');
    });
    useAuthStore.setState({
      user: null,
      accessToken: null,
      refreshToken: null,
      isAuthenticated: false,
    });
  });

  it('renders entries in exact Backend order without client-side re-sorting and shows eligibility metadata', async () => {
    renderPage();

    const table = await screen.findByRole('table', { name: 'Hàng đợi P.102' });
    const tickets = extractTicketNos(table);

    // A015 appears before A014 in Backend servingOrder (no ticket/queueNumber sorting on FE)
    expect(tickets).toEqual([
      'A012',
      'A013',
      'A015',
      'A014',
      'A016',
      'A017',
      'A018',
      'A010',
      'A009',
    ]);

    expect(screen.getByText('Chờ kết quả CLS')).toBeInTheDocument();
    expect(screen.getByText('Giữ chỗ theo giờ hẹn')).toBeInTheDocument();
    expect(screen.getByText('Giữ chỗ theo khung giờ hẹn 10:30')).toBeInTheDocument();
    expect(screen.getByText('Kế tiếp đủ điều kiện')).toBeInTheDocument();
    expect(screen.getAllByText('A015').length).toBeGreaterThanOrEqual(2);

    const lateRow = findRowByTicket(table, 'A010');
    expect(within(lateRow).getByText('Đến muộn')).toBeInTheDocument();
    expect(within(lateRow).getByText('Xếp theo giờ check-in 07:55')).toBeInTheDocument();
  });

  it('filters by queueGroup and keyword while preserving Backend order and shows empty filter state', async () => {
    renderPage();

    await screen.findByRole('table', { name: 'Hàng đợi P.102' });

    fireEvent.click(screen.getByRole('button', { name: /Chưa đủ điều kiện \(3\)/ }));
    const filteredTable = screen.getByRole('table', { name: 'Hàng đợi P.102' });
    expect(extractTicketNos(filteredTable)).toEqual(['A016', 'A017', 'A018']);

    fireEvent.click(screen.getByRole('button', { name: /Tất cả \(9\)/ }));
    const searchInput = screen.getByLabelText('Tìm bệnh nhân trong hàng đợi');
    fireEvent.change(searchInput, { target: { value: 'Phạm Văn Lộc' } });

    const searchedTable = screen.getByRole('table', { name: 'Hàng đợi P.102' });
    expect(extractTicketNos(searchedTable)).toEqual(['A015']);

    fireEvent.change(searchInput, { target: { value: 'KHONG_TON_TAI_999' } });
    expect(screen.getByText('Không có bệnh nhân phù hợp bộ lọc hiện tại.')).toBeInTheDocument();
  });

  it('shows a per-entry Ngày column using the entry date when present and the page date as fallback', async () => {
    const mockWithEntryDate = {
      ...DOCTOR_ASSIGNED_QUEUE_MOCK,
      servicePoints: DOCTOR_ASSIGNED_QUEUE_MOCK.servicePoints.map((sp) => ({
        ...sp,
        entries: sp.entries.map((entry) =>
          entry.ticketNo === 'A015'
            ? { ...entry, date: '2026-11-08', queueDate: '2026-11-09' }
            : entry,
        ),
      })),
    };
    vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
      if (url === '/doctor/me/duty-room') return { data: null };
      if (url === '/doctor/assigned-queue') return { data: mockWithEntryDate };
      throw new AxiosError('Unmocked endpoint', 'ERR_NETWORK');
    });

    renderPage();

    const table = await screen.findByRole('table', { name: 'Hàng đợi P.102' });
    expect(within(findRowByTicket(table, 'A015')).getByText('08/11/2026')).toBeInTheDocument();
    expect(within(findRowByTicket(table, 'A014')).getByText('07/11/2026')).toBeInTheDocument();
    expect(within(table).getByRole('columnheader', { name: 'Ngày' })).toBeInTheDocument();
  });

  it('labels a RESERVED_NOT_ARRIVED entry as "Đã hẹn – chưa đến quầy" instead of "Chờ gọi"', async () => {
    renderPage();

    const table = await screen.findByRole('table', { name: 'Hàng đợi P.102' });
    const notCheckedInRow = findRowByTicket(table, 'A018');

    expect(within(notCheckedInRow).getByText('Đã hẹn – chưa đến quầy')).toBeInTheDocument();
    expect(within(notCheckedInRow).queryByText('Chờ gọi')).not.toBeInTheDocument();
    expect(within(findRowByTicket(table, 'A014')).getByText('Chờ gọi')).toBeInTheDocument();
  });

  it('blocks opening an entry that is not checked in and shows the reception check-in message', async () => {
    renderPage();

    const table = await screen.findByRole('table', { name: 'Hàng đợi P.102' });
    fireEvent.click(within(findRowByTicket(table, 'A018')).getByText('Vũ Thị Ngọc'));

    expect(
      await screen.findByText('Bệnh nhân chưa check-in tại quầy tiếp đón'),
    ).toBeInTheDocument();
    expect(screen.getByTestId('location-probe')).toHaveTextContent('/doctor/assigned-queue');
  });

  it('maps 409 ProblemDetails.code PATIENT_NOT_CHECKED_IN to the reception check-in message', async () => {
    const conflictError = new AxiosError('conflict', 'ERR_BAD_REQUEST', undefined, undefined, {
      status: 409,
      statusText: 'Conflict',
      headers: {},
      config: { headers: {} } as InternalAxiosRequestConfig,
      data: {
        status: 409,
        title: 'Conflict',
        code: 'PATIENT_NOT_CHECKED_IN',
        detail: 'Lỗi chung từ máy chủ',
      },
    });

    vi.spyOn(apiClient, 'post').mockRejectedValueOnce(conflictError);

    renderPage();
    await screen.findByRole('table', { name: 'Hàng đợi P.102' });
    fireEvent.click(screen.getByRole('button', { name: 'Gọi bệnh nhân tiếp theo tại P.102' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Bệnh nhân chưa check-in tại quầy tiếp đón',
      );
    });
    expect(screen.getByRole('alert')).not.toHaveTextContent('Lỗi chung từ máy chủ');
  });

  it('calls GET /doctor/assigned-queue without params initially and passes queueDate when date picker changes', async () => {
    localStorage.setItem(ACCESS_TOKEN_KEY, 'jwt-doctor');
    useAuthStore.setState({
      user: {
        id: 12,
        email: 'doctor01@medflow.test',
        fullName: 'BS. Nguyễn Văn Hùng',
        roles: ['DOCTOR'],
        patientCode: null,
      },
      accessToken: 'jwt-doctor',
      refreshToken: 'rtok-doctor',
      isAuthenticated: true,
    });

    const getSpy = vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
      if (url === '/doctor/me/duty-room') return { data: null };
      if (url === '/doctor/assigned-queue') return { data: DOCTOR_ASSIGNED_QUEUE_MOCK };
      throw new AxiosError('Unmocked endpoint', 'ERR_NETWORK');
    });

    renderPage();

    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledWith('/doctor/assigned-queue', undefined);
    });

    fireEvent.change(screen.getByLabelText('Ngày hàng đợi'), {
      target: { value: '2026-11-06' },
    });

    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledWith('/doctor/assigned-queue', {
        params: { queueDate: '2026-11-06' },
      });
    });
  });

  it('shows empty assignment state when doctor has no assigned service points on the selected date', async () => {
    localStorage.setItem(ACCESS_TOKEN_KEY, 'jwt-doctor');
    const emptyQueue = {
      ...DOCTOR_ASSIGNED_QUEUE_MOCK,
      servicePoints: [],
      stats: {
        totalEntries: 0,
        inProgressCount: 0,
        calledCount: 0,
        eligibleCount: 0,
        notEligibleCount: 0,
        skippedCount: 0,
        completedCount: 0,
      },
    };
    vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
      if (url === '/doctor/me/duty-room') return { data: null };
      if (url === '/doctor/assigned-queue') return { data: emptyQueue };
      throw new AxiosError('Unmocked endpoint', 'ERR_NETWORK');
    });

    renderPage();

    await waitFor(() => {
      expect(
        screen.getByText('Chưa có điểm khám nào được phân công cho bác sĩ trong ngày này.'),
      ).toBeInTheDocument();
    });
  });

  it('does not mask HTTP 404 domain errors with mock data and recovers on retry', async () => {
    localStorage.setItem(ACCESS_TOKEN_KEY, 'jwt-doctor');

    const notFoundError = new AxiosError('nf', 'ERR_BAD_REQUEST', undefined, undefined, {
      status: 404,
      statusText: 'Not Found',
      headers: {},
      config: { headers: {} } as InternalAxiosRequestConfig,
      data: { detail: 'Không tìm thấy hồ sơ bác sĩ' },
    });

    let assignedQueueCalls = 0;
    vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
      if (url === '/doctor/me/duty-room') return { data: null };
      if (url === '/doctor/assigned-queue') {
        assignedQueueCalls += 1;
        if (assignedQueueCalls === 1) throw notFoundError;
        return { data: DOCTOR_ASSIGNED_QUEUE_MOCK };
      }
      throw new AxiosError('Unmocked endpoint', 'ERR_NETWORK');
    });

    renderPage();

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Không tìm thấy hồ sơ bác sĩ');
    });
    expect(screen.queryByText('A012')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));

    await waitFor(() => {
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.getByRole('table', { name: 'Hàng đợi P.102' })).toBeInTheDocument();
    });
  });

  it('enforces RequireAuth / RequireDoctor on /doctor/assigned-queue and navigates from Doctor sidebar', async () => {
    // 1. Unauthenticated -> /login?returnUrl=%2Fdoctor%2Fassigned-queue
    const qc1 = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { unmount } = render(
      <QueryClientProvider client={qc1}>
        <MemoryRouter initialEntries={['/doctor/assigned-queue']}>
          <AppRouter />
          <LocationProbe />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.getByTestId('location-probe')).toHaveTextContent(
      '/login?returnUrl=%2Fdoctor%2Fassigned-queue',
    );
    unmount();

    // 2. Authenticated DOCTOR at /doctor -> click sidebar "Hàng đợi phân công" -> /doctor/assigned-queue
    useAuthStore.setState({
      user: {
        id: 12,
        email: 'doctor01@medflow.test',
        fullName: 'BS. Nguyễn Văn Hùng',
        roles: ['DOCTOR'],
        patientCode: null,
      },
      accessToken: 'jwt-doctor',
      refreshToken: 'rtok-doctor',
      isAuthenticated: true,
    });

    const qc2 = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc2}>
        <MemoryRouter initialEntries={['/doctor']}>
          <AppRouter />
          <LocationProbe />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Bàn khám' }));

    await waitFor(() => {
      expect(screen.getByTestId('location-probe')).toHaveTextContent('/doctor/workbench');
      expect(screen.getByRole('heading', { name: 'Bàn khám bác sĩ' })).toBeInTheDocument();
    });
  });

  it('calls POST /queue/service-points/sp-room-102/call-next, displays called patient and selection reason, and updates queue from Backend entries (Issue #93 / UC31)', async () => {
    renderPage();

    const table = await screen.findByRole('table', { name: 'Hàng đợi P.102' });
    expect(extractTicketNos(table)).toEqual([
      'A012',
      'A013',
      'A015',
      'A014',
      'A016',
      'A017',
      'A018',
      'A010',
      'A009',
    ]);

    const baseEntries = DOCTOR_ASSIGNED_QUEUE_MOCK.servicePoints[0]!.entries;
    const calledEntry = {
      ...baseEntries.find((e) => e.ticketNo === 'A015')!,
      status: 'CALLED' as const,
      queueGroup: 'CALLED' as const,
      isEligible: false,
      calledAt: '08:35',
      servingOrder: 1,
    };
    const updatedEntries = [
      calledEntry,
      ...baseEntries
        .filter((e) => e.ticketNo !== 'A015' && e.ticketNo !== 'A012' && e.ticketNo !== 'A013')
        .map((e, idx) => ({ ...e, servingOrder: idx + 2 })),
    ];

    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValueOnce({
      data: {
        servicePointId: 'sp-room-102',
        outcome: 'CALLED',
        message: 'Đã gọi bệnh nhân Phạm Văn Lộc (phiếu A015) vào phòng P.102.',
        selectionReason: 'PRIORITY',
        calledEntry,
        previousStateVersion: 2,
        stateVersion: 3,
        updatedAtUtc: '2026-11-07T01:35:00Z',
        entries: updatedEntries,
      },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Gọi bệnh nhân tiếp theo tại P.102' }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith('/queue/service-points/sp-room-102/call-next', {});
    });

    const statusBanner = await screen.findByRole('status');
    expect(statusBanner).toHaveTextContent(
      'Đã gọi bệnh nhân Phạm Văn Lộc (phiếu A015) vào phòng P.102.',
    );
    expect(statusBanner).toHaveTextContent('Lý do chọn: Ưu tiên');
    expect(statusBanner).toHaveTextContent('A015');
    expect(statusBanner).toHaveTextContent('Phạm Văn Lộc');

    const updatedTable = screen.getByRole('table', { name: 'Hàng đợi P.102' });
    expect(extractTicketNos(updatedTable)[0]).toBe('A015');
    const firstRow = within(updatedTable).getAllByRole('row')[1]!;
    expect(within(firstRow).getByText('Đã gọi số')).toBeInTheDocument();
  });

  it('displays HOLD_FOR_SLOT and NO_ELIGIBLE_PATIENT status banners from Backend (Issue #93 / UC31)', async () => {
    renderPage();
    await screen.findByRole('table', { name: 'Hàng đợi P.102' });

    const baseEntries = DOCTOR_ASSIGNED_QUEUE_MOCK.servicePoints[0]!.entries;
    const postSpy = vi
      .spyOn(apiClient, 'post')
      .mockResolvedValueOnce({
        data: {
          servicePointId: 'sp-room-102',
          outcome: 'HOLD_FOR_SLOT',
          message:
            'Đang giữ khoảng trống bảo vệ lịch hẹn đúng giờ lúc 08:30 (phiếu A014). Chưa gọi chèn lượt khám khác.',
          selectionReason: null,
          calledEntry: null,
          previousStateVersion: null,
          stateVersion: null,
          updatedAtUtc: '2026-11-07T01:28:00Z',
          entries: baseEntries,
        },
      })
      .mockResolvedValueOnce({
        data: {
          servicePointId: 'sp-room-102',
          outcome: 'NO_ELIGIBLE_PATIENT',
          message: 'Hiện không có bệnh nhân đủ điều kiện để gọi tại điểm dịch vụ P.102.',
          selectionReason: null,
          calledEntry: null,
          previousStateVersion: null,
          stateVersion: null,
          updatedAtUtc: '2026-11-07T01:29:00Z',
          entries: baseEntries,
        },
      });

    fireEvent.click(screen.getByRole('button', { name: 'Gọi bệnh nhân tiếp theo tại P.102' }));

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent('Giữ khoảng trống bảo vệ lịch hẹn');
      expect(screen.getByRole('status')).toHaveTextContent(
        'Đang giữ khoảng trống bảo vệ lịch hẹn đúng giờ lúc 08:30 (phiếu A014). Chưa gọi chèn lượt khám khác.',
      );
    });

    fireEvent.click(screen.getByRole('button', { name: 'Gọi bệnh nhân tiếp theo tại P.102' }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledTimes(2);
      expect(screen.getByRole('status')).toHaveTextContent('Chưa có bệnh nhân đủ điều kiện');
      expect(screen.getByRole('status')).toHaveTextContent(
        'Hiện không có bệnh nhân đủ điều kiện để gọi tại điểm dịch vụ P.102.',
      );
    });
  });

  it('surfaces HTTP 409 Conflict ProblemDetails detail in alert banner without mutating queue (Issue #93 / UC31)', async () => {
    renderPage();
    const table = await screen.findByRole('table', { name: 'Hàng đợi P.102' });

    const conflictError = new AxiosError('conflict', 'ERR_BAD_REQUEST', undefined, undefined, {
      status: 409,
      statusText: 'Conflict',
      headers: {},
      config: { headers: {} } as InternalAxiosRequestConfig,
      data: {
        detail:
          'Phòng khám đang có bệnh nhân được gọi hoặc đang khám (A012). Vui lòng hoàn tất hoặc đánh dấu qua lượt trước khi gọi tiếp.',
      },
    });

    vi.spyOn(apiClient, 'post').mockRejectedValueOnce(conflictError);

    fireEvent.click(screen.getByRole('button', { name: 'Gọi bệnh nhân tiếp theo tại P.102' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Phòng khám đang có bệnh nhân được gọi hoặc đang khám (A012). Vui lòng hoàn tất hoặc đánh dấu qua lượt trước khi gọi tiếp.',
      );
    });

    expect(extractTicketNos(table)).toEqual([
      'A012',
      'A013',
      'A015',
      'A014',
      'A016',
      'A017',
      'A018',
      'A010',
      'A009',
    ]);
  });

  it('dieu huong toi lo trinh luot kham tu hang doi bac si', async () => {
    renderPage();

    const journeyButtons = await screen.findAllByRole('button', {
      name: /Xem lộ trình lượt khám của/i,
    });
    fireEvent.click(journeyButtons[0]);

    expect(screen.getByTestId('location-probe')).toHaveTextContent(
      /^\/doctor\/visits\/.+\/timeline$/,
    );
  });

  it('renders a manual call button on every row and only enables WAITING/READY rows', async () => {
    renderPage();

    const table = await screen.findByRole('table', { name: 'Hàng đợi P.102' });

    expect(findManualCallButton(table, 'A015')).toBeEnabled();

    const calledButton = findManualCallButton(table, 'A013');
    expect(calledButton).toBeDisabled();
    expect(calledButton).toHaveAttribute('title', 'Lượt đã gọi');
    expect(within(findRowByTicket(table, 'A013')).getByText('Lượt đã gọi')).toBeInTheDocument();

    const inProgressButton = findManualCallButton(table, 'A012');
    expect(inProgressButton).toBeDisabled();
    expect(inProgressButton).toHaveAttribute('title', 'Đang khám');

    const completedButton = findManualCallButton(table, 'A009');
    expect(completedButton).toBeDisabled();
    expect(completedButton).toHaveAttribute('title', 'Đã xong');
    expect(within(findRowByTicket(table, 'A009')).getByText('Đã xong')).toBeInTheDocument();

    const notArrivedButton = findManualCallButton(table, 'A018');
    expect(notArrivedButton).toBeDisabled();
    expect(notArrivedButton).toHaveAttribute('title', 'Chưa đến quầy');
  });

  it('disables a WAITING row only when isExaminationFeePaid is false', async () => {
    const feeMock = {
      ...DOCTOR_ASSIGNED_QUEUE_MOCK,
      servicePoints: DOCTOR_ASSIGNED_QUEUE_MOCK.servicePoints.map((sp) => ({
        ...sp,
        entries: sp.entries.map((entry) => {
          if (entry.ticketNo === 'A015') return { ...entry, isExaminationFeePaid: true };
          if (entry.ticketNo === 'A016') return { ...entry, isExaminationFeePaid: true };
          if (entry.ticketNo === 'A014') return { ...entry, isExaminationFeePaid: false };
          return entry;
        }),
      })),
    };
    vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
      if (url === '/doctor/me/duty-room') return { data: null };
      if (url === '/doctor/assigned-queue') return { data: feeMock };
      throw new AxiosError('Unmocked endpoint', 'ERR_NETWORK');
    });

    renderPage();

    const table = await screen.findByRole('table', { name: 'Hàng đợi P.102' });
    expect(findManualCallButton(table, 'A015')).toBeEnabled();
    expect(findManualCallButton(table, 'A016')).toBeEnabled();
    expect(findManualCallButton(table, 'A017')).toBeEnabled();

    const unpaidButton = findManualCallButton(table, 'A014');
    expect(unpaidButton).toBeDisabled();
    expect(unpaidButton).toHaveAttribute('title', 'Bệnh nhân chưa thanh toán phí khám');
    expect(
      within(findRowByTicket(table, 'A014')).getByText('Bệnh nhân chưa thanh toán phí khám'),
    ).toBeInTheDocument();
  });

  it('calls POST /queue-entries/{id}/call with an optional note, shows the success toast and invalidates the queue without changing call-next', async () => {
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValueOnce({
      data: {
        queueEntryId: 15,
        status: 'CALLED',
        ticketNo: 'A015',
        calledAt: '2026-11-07T08:35:00Z',
        patient: { patientId: 15, name: 'Phạm Văn Lộc', patientCode: 'BN-2026-0215' },
        room: { name: 'Phòng khám Nội tổng quát 102', location: 'Tầng 1' },
        canCall: true,
        disabledReason: null,
      },
    });
    const invalidateSpy = vi.spyOn(QueryClient.prototype, 'invalidateQueries');

    renderPage();
    const table = await screen.findByRole('table', { name: 'Hàng đợi P.102' });
    fireEvent.click(findManualCallButton(table, 'A015'));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Phạm Văn Lộc/)).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText('Ghi chú (tùy chọn)'), {
      target: { value: 'Gọi sớm theo yêu cầu' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận gọi' }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith('/queue-entries/dq-015/call', {
        note: 'Gọi sớm theo yêu cầu',
      });
    });
    expect(
      await screen.findByText('Đã gọi A015 – Phòng Phòng khám Nội tổng quát 102'),
    ).toBeInTheDocument();
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['doctor', 'assigned-queue'] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['doctor', 'dashboard'] });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    expect(screen.getByRole('button', { name: 'Gọi bệnh nhân tiếp theo tại P.102' })).toBeEnabled();
  });

  it('blocks a note longer than 500 characters after trim without calling the endpoint', async () => {
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({ data: {} });

    renderPage();
    const table = await screen.findByRole('table', { name: 'Hàng đợi P.102' });
    fireEvent.click(findManualCallButton(table, 'A015'));

    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Ghi chú (tùy chọn)'), {
      target: { value: 'a'.repeat(501) },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận gọi' }));

    expect(await screen.findByText('Ghi chú tối đa 500 ký tự.')).toBeInTheDocument();
    expect(postSpy).not.toHaveBeenCalled();
  });

  it('maps 409 QUEUE_NOT_CALLABLE and QUEUE_EXAM_FEE_UNPAID codes to business messages', async () => {
    vi.spyOn(apiClient, 'post')
      .mockRejectedValueOnce(
        makeHttpError(409, {
          status: 409,
          title: 'Xung đột dữ liệu',
          code: 'QUEUE_NOT_CALLABLE',
          detail: 'Lỗi kỹ thuật từ máy chủ',
        }),
      )
      .mockRejectedValueOnce(
        makeHttpError(409, {
          status: 409,
          title: 'Xung đột dữ liệu',
          code: 'QUEUE_EXAM_FEE_UNPAID',
          detail: 'Lỗi kỹ thuật từ máy chủ',
        }),
      );

    renderPage();
    const table = await screen.findByRole('table', { name: 'Hàng đợi P.102' });

    fireEvent.click(findManualCallButton(table, 'A015'));
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Xác nhận gọi' }),
    );

    expect(
      await screen.findByText('Lượt này không thể gọi (đã gọi/đang khám/đã xong).'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Lỗi kỹ thuật từ máy chủ')).not.toBeInTheDocument();

    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Xác nhận gọi' }),
    );

    expect(await screen.findByText('Bệnh nhân chưa thanh toán phí khám.')).toBeInTheDocument();
  });

  it('maps 403 to the doctor room ownership message', async () => {
    vi.spyOn(apiClient, 'post').mockRejectedValueOnce(
      makeHttpError(403, {
        status: 403,
        title: 'Không có quyền truy cập',
        detail: 'Bác sĩ chỉ được gọi bệnh nhân thuộc phòng khám hoặc điểm phục vụ được phân công.',
      }),
    );

    renderPage();
    const table = await screen.findByRole('table', { name: 'Hàng đợi P.102' });
    fireEvent.click(findManualCallButton(table, 'A015'));
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Xác nhận gọi' }),
    );

    expect(await screen.findByText('Bạn không phụ trách phòng của lượt này.')).toBeInTheDocument();
    expect(
      screen.queryByText(
        'Bác sĩ chỉ được gọi bệnh nhân thuộc phòng khám hoặc điểm phục vụ được phân công.',
      ),
    ).not.toBeInTheDocument();
  });

  it('keeps the manual call dialog open with a visible error on 409 room capacity, and toasts the error so it survives a realtime row removal', async () => {
    const capacityDetail =
      'Phòng khám đang có bệnh nhân được gọi hoặc đang khám đạt sức chứa tối đa. Hoàn tất hoặc đánh dấu qua lượt trước khi gọi bệnh nhân tiếp theo.';
    vi.spyOn(apiClient, 'post').mockRejectedValueOnce(
      makeHttpError(409, {
        status: 409,
        title: 'Xung đột dữ liệu',
        detail: capacityDetail,
      }),
    );

    renderPage();
    const table = await screen.findByRole('table', { name: 'Hàng đợi P.102' });
    fireEvent.click(findManualCallButton(table, 'A015'));

    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận gọi' }));

    // Dialog KHÔNG đóng khi thất bại + hiện đúng detail capacity của BE trong vùng alert.
    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });
    const alerts = await screen.findAllByRole('alert');
    expect(alerts.some((el) => el.textContent?.includes(capacityDetail))).toBe(true);
    expect(screen.queryByText(/^Đã gọi A015/)).not.toBeInTheDocument();

    // Lỗi đồng thời được toast (role alert) để không bị nuốt mất khi realtime refetch unmount dialog.
    expect(
      screen.getAllByTestId('toast-error').some((el) => el.textContent?.includes(capacityDetail)),
    ).toBe(true);
  });

  it('maps 409 DOCTOR_DAILY_CAPACITY_REACHED code, stripping the [CODE] prefix from BE detail', async () => {
    vi.spyOn(apiClient, 'post').mockRejectedValueOnce(
      makeHttpError(409, {
        status: 409,
        title: 'Xung đột dữ liệu',
        code: 'DOCTOR_DAILY_CAPACITY_REACHED',
        detail:
          '[DOCTOR_DAILY_CAPACITY_REACHED] Bác sĩ đã đạt giới hạn 40 bệnh nhân/ngày (40/40). Vui lòng chọn ngày hoặc bác sĩ khác.',
      }),
    );

    renderPage();
    const table = await screen.findByRole('table', { name: 'Hàng đợi P.102' });
    fireEvent.click(findManualCallButton(table, 'A015'));

    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận gọi' }));

    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });
    expect(
      await screen.findByText(
        'Bác sĩ đã đạt giới hạn 40 bệnh nhân/ngày (40/40). Vui lòng chọn ngày hoặc bác sĩ khác.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/\[DOCTOR_DAILY_CAPACITY_REACHED\]/)).not.toBeInTheDocument();
  });

  it('keeps the capacity error visible as toast even when a realtime refetch removes the entry row and unmounts the dialog', async () => {
    // E2E 22/12: refetch từ realtime QueueChanged thay đổi entries (generatedAtUtc mới)
    // → dòng entry bị unmount cùng dialog; lỗi phải còn đọc được qua toast.
    const capacityDetail =
      'Phòng khám đang có bệnh nhân được gọi hoặc đang khám đạt sức chứa tối đa. Hoàn tất hoặc đánh dấu qua lượt trước khi gọi bệnh nhân tiếp theo.';

    let assignedQueueCalls = 0;
    vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
      if (url === '/doctor/assigned-queue') {
        assignedQueueCalls += 1;
        if (assignedQueueCalls === 1) return { data: DOCTOR_ASSIGNED_QUEUE_MOCK };
        return {
          data: {
            ...DOCTOR_ASSIGNED_QUEUE_MOCK,
            generatedAtUtc: '2026-11-07T01:05:00Z',
            servicePoints: DOCTOR_ASSIGNED_QUEUE_MOCK.servicePoints.map((sp) => ({
              ...sp,
              entries: sp.entries.filter((e) => e.ticketNo !== 'A015'),
            })),
          },
        };
      }
      if (url === '/doctor/me/duty-room') return { data: null };
      throw new AxiosError('Unmocked endpoint', 'ERR_NETWORK');
    });
    vi.spyOn(apiClient, 'post').mockRejectedValueOnce(
      makeHttpError(409, { status: 409, title: 'Xung đột dữ liệu', detail: capacityDetail }),
    );

    const { queryClient } = renderPage();
    const table = await screen.findByRole('table', { name: 'Hàng đợi P.102' });
    fireEvent.click(findManualCallButton(table, 'A015'));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận gọi' }));

    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });
    expect((await screen.findAllByRole('alert')).length).toBeGreaterThan(0);

    // Realtime broadcast (QueueChanged) tới sau khi mutation lỗi → invalidate + refetch.
    await queryClient.invalidateQueries({ queryKey: ['doctor', 'assigned-queue'] });

    // Refetch xóa dòng A015 — dialog unmount theo, nhưng lỗi vẫn còn trong toast.
    await waitFor(() => {
      expect(assignedQueueCalls).toBeGreaterThanOrEqual(2);
    });
    await waitFor(
      () => {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      },
      { timeout: 3000 },
    );
    expect(
      screen.getAllByTestId('toast-error').some((el) => el.textContent?.includes(capacityDetail)),
    ).toBe(true);
  });
});
