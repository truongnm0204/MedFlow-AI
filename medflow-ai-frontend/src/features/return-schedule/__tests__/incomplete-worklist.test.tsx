import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { apiClient } from '@/shared/lib/axios';

import { IncompleteVisitBanner } from '../components/incomplete-visit-banner';
import {
  buildActiveReturnSchedule,
  buildIncompleteReturnSchedule,
  buildNoShowDueReturnSchedule,
} from '../data/return-schedule-mock';
import { ReturnScheduleWorklistPage } from '../pages/return-schedule-worklist-page';
import type { VisitReturnScheduleDto } from '../types/return-schedule.types';

function renderWorklistPage() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/diagnostic/return-schedules']}>
        <Routes>
          <Route path="/diagnostic/return-schedules" element={<ReturnScheduleWorklistPage />} />
          <Route path="/diagnostic" element={<div>Diagnostic Dashboard</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function mockList(items: VisitReturnScheduleDto[]) {
  vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
    if (url === '/visit-return-schedules') {
      return { data: { items, total: items.length } };
    }
    if (typeof url === 'string' && url.startsWith('/visit-return-schedules/')) {
      const code = decodeURIComponent(url.split('/')[2] ?? '');
      const matched = items.find((item) => item.scheduleCode === code);
      if (matched) return { data: matched };
    }
    throw new Error(`Unexpected GET ${url}`);
  });
}

describe('IncompleteVisitBanner + ReturnScheduleWorklistPage (G5 #874)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    useAuthStore.setState({
      user: {
        id: 304,
        email: 'diagnostic@medflow.vn',
        fullName: 'CN. Lê Hoàng Minh',
        staffCode: 'DIAG-009',
        roles: ['DIAGNOSTIC_STAFF'],
        patientCode: null,
      },
      accessToken: 'tok-diag',
      refreshToken: 'rtok-diag',
      isAuthenticated: true,
    });
  });

  it('banner Incomplete Visit giải thích lý do và KHÔNG có hành động hoàn tất hồ sơ', () => {
    const schedule = buildIncompleteReturnSchedule();
    render(<IncompleteVisitBanner schedule={schedule} />);

    expect(screen.getByTestId('incomplete-visit-banner')).toBeInTheDocument();
    expect(screen.getByText('Lượt khám không hoàn tất')).toBeInTheDocument();
    expect(screen.getByText(/đã không quay lại trong vòng 7 ngày/i)).toBeInTheDocument();

    expect(
      screen.queryByRole('button', { name: /hoàn tất hồ sơ|complete chart|force/i }),
    ).not.toBeInTheDocument();
  });

  it('worklist render danh sách: mã phiếu, bệnh nhân, hai mốc thời gian và nhãn trạng thái', async () => {
    const active = buildActiveReturnSchedule();
    const incomplete = buildIncompleteReturnSchedule();
    mockList([active, incomplete]);

    renderWorklistPage();

    expect(await screen.findByText('Phiếu hẹn trả kết quả cận lâm sàng')).toBeInTheDocument();

    // Mã phiếu + bệnh nhân hiển thị trong bảng.
    expect(
      await screen.findByTestId(`return-schedule-row-${active.scheduleCode}`),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId(`return-schedule-row-${incomplete.scheduleCode}`),
    ).toBeInTheDocument();
    expect(screen.getByText('Nguyễn Thị Mai')).toBeInTheDocument();
    expect(screen.getAllByText('Đã lập phiếu hẹn').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Lượt khám chưa hoàn tất').length).toBeGreaterThan(0);
  });

  it('worklist gắn badge Incomplete Visit khi isIncompleteDue=true dù status còn SCHEDULED', async () => {
    const dueActive = buildNoShowDueReturnSchedule();
    mockList([dueActive]);

    renderWorklistPage();

    await screen.findByTestId(`return-schedule-row-${dueActive.scheduleCode}`);
    expect(screen.getAllByTestId('incomplete-badge').length).toBeGreaterThan(0);
  });

  it('click dòng mở chi tiết; phiếu Incomplete hiển thị banner và không có nút hoàn tất hồ sơ', async () => {
    const incomplete = buildIncompleteReturnSchedule();
    mockList([incomplete]);

    renderWorklistPage();

    fireEvent.click(await screen.findByTestId(`return-schedule-row-${incomplete.scheduleCode}`));

    await waitFor(() => {
      expect(screen.getByTestId('incomplete-visit-banner')).toBeInTheDocument();
    });
    expect(
      screen.queryByRole('button', { name: /hoàn tất hồ sơ|complete chart|force/i }),
    ).not.toBeInTheDocument();
  });

  it('KHÔNG render bất kỳ nút "hoàn tất hồ sơ"/force-complete nào trong toàn bộ worklist', async () => {
    const incomplete = buildIncompleteReturnSchedule();
    mockList([incomplete]);

    renderWorklistPage();

    await screen.findByTestId(`return-schedule-row-${incomplete.scheduleCode}`);
    expect(
      screen.queryByRole('button', {
        name: /hoàn tất hồ sơ|hoàn tất hồ sơ bệnh án|complete chart/i,
      }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/hoàn tất hồ sơ/i)).not.toBeInTheDocument();
  });

  it('bộ lọc theo trạng thái gửi đúng query param status tới API', async () => {
    const getSpy = vi.spyOn(apiClient, 'get').mockResolvedValue({
      data: { items: [], total: 0 },
    });

    renderWorklistPage();
    await screen.findByText('Không có phiếu hẹn trả kết quả nào phù hợp bộ lọc hiện tại.');

    fireEvent.change(screen.getByLabelText('Lọc trạng thái phiếu hẹn'), {
      target: { value: 'INCOMPLETE' },
    });

    await waitFor(() => {
      const statusCalls = getSpy.mock.calls.filter(
        ([url, config]) =>
          url === '/visit-return-schedules' &&
          (config as { params?: { status?: string } } | undefined)?.params?.status === 'INCOMPLETE',
      );
      expect(statusCalls.length).toBeGreaterThan(0);
    });
  });
});
