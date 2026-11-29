import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { apiClient } from '@/shared/lib/axios';

import { CreateReturnScheduleModal } from '../components/create-return-schedule-modal';
import { buildActiveReturnSchedule, buildReturnScheduleTicket } from '../data/return-schedule-mock';
import type { CreateVisitReturnScheduleRequest } from '../types/return-schedule.types';

function renderModal(prefill?: { visitId?: string; diagnosticOrderId?: string }) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <CreateReturnScheduleModal open onClose={() => {}} prefill={prefill ?? null} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function fillDateTimeInput(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

function futureDateTimeLocal(hoursAhead: number): string {
  const date = new Date(Date.now() + hoursAhead * 3_600_000);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

function pastDateTimeLocal(): string {
  return futureDateTimeLocal(-2);
}

describe('CreateReturnScheduleModal (G5 #873 — lập phiếu hẹn trả kết quả)', () => {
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

    // Preview phiếu in sau khi tạo gọi GET ticket — trả mẫu tĩnh để không rò mạng.
    vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
      if (typeof url === 'string' && url.endsWith('/ticket')) {
        return { data: buildReturnScheduleTicket() };
      }
      throw new Error(`Unexpected GET ${url}`);
    });
  });

  it('chặn submit khi scheduledReturnAt ở quá khứ — hiển thị thông báo tiếng Việt và không gọi API', async () => {
    const postSpy = vi.spyOn(apiClient, 'post');
    renderModal({ visitId: '1024' });

    fillDateTimeInput('Thời gian dự kiến đủ kết quả', futureDateTimeLocal(5));
    fillDateTimeInput('Thời gian hẹn quay lại', pastDateTimeLocal());

    fireEvent.click(screen.getByRole('button', { name: /Lập phiếu hẹn/i }));

    expect(
      await screen.findByText('Thời gian hẹn quay lại phải sau thời điểm hiện tại.'),
    ).toBeInTheDocument();
    expect(postSpy).not.toHaveBeenCalled();
  });

  it('chặn submit khi expectedResultAt sau scheduledReturnAt', async () => {
    const postSpy = vi.spyOn(apiClient, 'post');
    renderModal({ visitId: '1024' });

    fillDateTimeInput('Thời gian dự kiến đủ kết quả', futureDateTimeLocal(60));
    fillDateTimeInput('Thời gian hẹn quay lại', futureDateTimeLocal(30));

    fireEvent.click(screen.getByRole('button', { name: /Lập phiếu hẹn/i }));

    expect(
      await screen.findByText(
        'Thời gian dự kiến có kết quả phải nhỏ hơn hoặc bằng thời gian hẹn quay lại.',
      ),
    ).toBeInTheDocument();
    expect(postSpy).not.toHaveBeenCalled();
  });

  it('submit hợp lệ gửi đúng payload POST /visit-return-schedules', async () => {
    const created = buildActiveReturnSchedule();
    const postSpy = vi.spyOn(apiClient, 'post').mockImplementation(async (url) => {
      if (url === '/visit-return-schedules') {
        return { data: created };
      }
      throw new Error(`Unexpected POST ${url}`);
    });

    renderModal({ visitId: '1024', diagnosticOrderId: '2048' });

    const expectedInput = futureDateTimeLocal(26);
    const returnInput = futureDateTimeLocal(50);
    fillDateTimeInput('Thời gian dự kiến đủ kết quả', expectedInput);
    fillDateTimeInput('Thời gian hẹn quay lại', returnInput);

    fireEvent.click(screen.getByRole('button', { name: /Lập phiếu hẹn/i }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/visit-return-schedules',
        expect.objectContaining({
          visitId: '1024',
          diagnosticOrderId: '2048',
          expectedResultAt: expect.any(String),
          scheduledReturnAt: expect.any(String),
        }),
      );
    });

    const payload = postSpy.mock.calls[0]?.[1] as CreateVisitReturnScheduleRequest;
    expect(payload.visitId).toBe('1024');
    expect(payload.diagnosticOrderId).toBe('2048');
    expect(new Date(payload.expectedResultAt).getTime()).toBe(new Date(expectedInput).getTime());
    expect(new Date(payload.scheduledReturnAt).getTime()).toBe(new Date(returnInput).getTime());
  });

  it('thành công: hiển thị phiếu đã tạo và đề nghị in phiếu', async () => {
    const created = buildActiveReturnSchedule();
    vi.spyOn(apiClient, 'post').mockImplementation(async (url) => {
      if (url === '/visit-return-schedules') {
        return { data: created };
      }
      throw new Error(`Unexpected POST ${url}`);
    });

    renderModal({ visitId: '1024' });

    fillDateTimeInput('Thời gian dự kiến đủ kết quả', futureDateTimeLocal(26));
    fillDateTimeInput('Thời gian hẹn quay lại', futureDateTimeLocal(50));

    fireEvent.click(screen.getByRole('button', { name: /Lập phiếu hẹn/i }));

    const successPanel = await screen.findByTestId('create-return-schedule-success');
    expect(successPanel).toBeInTheDocument();
    expect(successPanel).toHaveTextContent('VRS-202611-0001');
    expect(successPanel).toHaveTextContent('Nguyễn Thị Mai');
    expect(screen.getByRole('button', { name: /In phiếu hẹn/i })).toBeInTheDocument();
  });

  it('nút in sau khi tạo: gọi POST print audit trước rồi mới window.print', async () => {
    const created = buildActiveReturnSchedule();
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});
    const postSpy = vi.spyOn(apiClient, 'post').mockImplementation(async (url) => {
      if (url === '/visit-return-schedules') {
        return { data: created };
      }
      if (url === `/visit-return-schedules/${created.scheduleCode}/print`) {
        return { data: { scheduleCode: created.scheduleCode, copies: 1 } };
      }
      throw new Error(`Unexpected POST ${url}`);
    });

    renderModal({ visitId: '1024' });

    fillDateTimeInput('Thời gian dự kiến đủ kết quả', futureDateTimeLocal(26));
    fillDateTimeInput('Thời gian hẹn quay lại', futureDateTimeLocal(50));
    fireEvent.click(screen.getByRole('button', { name: /Lập phiếu hẹn/i }));

    await screen.findByTestId('create-return-schedule-success');
    fireEvent.click(screen.getByRole('button', { name: /In phiếu hẹn/i }));

    await waitFor(() => {
      expect(printSpy).toHaveBeenCalledTimes(1);
    });
    expect(postSpy).toHaveBeenCalledWith(
      `/visit-return-schedules/${created.scheduleCode}/print`,
      expect.objectContaining({ copies: 1 }),
    );

    const callOrder = postSpy.mock.invocationCallOrder;
    const printCallOrder = printSpy.mock.invocationCallOrder[0] ?? 0;
    const auditCallOrder = callOrder[callOrder.length - 1] ?? 0;
    expect(auditCallOrder).toBeLessThan(printCallOrder);
  });

  it('audit in thất bại → chặn window.print và hiển thị lỗi', async () => {
    const created = buildActiveReturnSchedule();
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});
    vi.spyOn(apiClient, 'post').mockImplementation(async (url) => {
      if (url === '/visit-return-schedules') {
        return { data: created };
      }
      if (url === `/visit-return-schedules/${created.scheduleCode}/print`) {
        throw new Error('audit write failed');
      }
      throw new Error(`Unexpected POST ${url}`);
    });

    renderModal({ visitId: '1024' });

    fillDateTimeInput('Thời gian dự kiến đủ kết quả', futureDateTimeLocal(26));
    fillDateTimeInput('Thời gian hẹn quay lại', futureDateTimeLocal(50));
    fireEvent.click(screen.getByRole('button', { name: /Lập phiếu hẹn/i }));

    await screen.findByTestId('create-return-schedule-success');
    fireEvent.click(screen.getByRole('button', { name: /In phiếu hẹn/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeInTheDocument();
    });
    expect(printSpy).not.toHaveBeenCalled();
  });
});
