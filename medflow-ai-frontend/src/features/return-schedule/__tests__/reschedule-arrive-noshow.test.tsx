import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { apiClient } from '@/shared/lib/axios';

import { ReturnScheduleDetailModal } from '../components/return-schedule-detail-modal';
import {
  buildActiveReturnSchedule,
  buildArrivedReturnSchedule,
  buildIncompleteReturnSchedule,
} from '../data/return-schedule-mock';
import type { VisitReturnScheduleDto } from '../types/return-schedule.types';

function renderDetailModal(schedule: VisitReturnScheduleDto) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <ReturnScheduleDetailModal open schedule={schedule} onClose={() => {}} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function futureDateTimeLocal(hoursAhead: number): string {
  const date = new Date(Date.now() + hoursAhead * 3_600_000);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

function pastDateTimeLocal(): string {
  return futureDateTimeLocal(-3);
}

describe('ReturnScheduleDetailModal (G5 #873 — đổi lịch / ghi nhận đến / không đến)', () => {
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

  it('đổi lịch: chặn khi thời gian hẹn mới ở quá khứ — không gọi API', async () => {
    const patchSpy = vi.spyOn(apiClient, 'patch');
    renderDetailModal(buildActiveReturnSchedule());

    fireEvent.click(screen.getByRole('button', { name: /Đổi lịch/i }));
    fireEvent.change(screen.getByLabelText(/Thời gian hẹn quay lại mới/), {
      target: { value: pastDateTimeLocal() },
    });
    fireEvent.click(screen.getByRole('button', { name: /Xác nhận đổi lịch/i }));

    expect(
      await screen.findByText('Thời gian hẹn quay lại phải sau thời điểm hiện tại.'),
    ).toBeInTheDocument();
    expect(patchSpy).not.toHaveBeenCalled();
  });

  it('đổi lịch: chặn khi expectedResultAt mới sau scheduledReturnAt mới', async () => {
    const patchSpy = vi.spyOn(apiClient, 'patch');
    renderDetailModal(buildActiveReturnSchedule());

    fireEvent.click(screen.getByRole('button', { name: /Đổi lịch/i }));
    fireEvent.change(screen.getByLabelText(/Thời gian hẹn quay lại mới/), {
      target: { value: futureDateTimeLocal(30) },
    });
    fireEvent.change(screen.getByLabelText(/Thời gian dự kiến đủ kết quả mới/), {
      target: { value: futureDateTimeLocal(60) },
    });
    fireEvent.click(screen.getByRole('button', { name: /Xác nhận đổi lịch/i }));

    expect(
      await screen.findByText(
        'Thời gian dự kiến có kết quả phải nhỏ hơn hoặc bằng thời gian hẹn quay lại.',
      ),
    ).toBeInTheDocument();
    expect(patchSpy).not.toHaveBeenCalled();
  });

  it('đổi lịch hợp lệ: gửi PATCH đúng endpoint + payload ISO', async () => {
    const schedule = buildActiveReturnSchedule();
    const updated = {
      ...schedule,
      status: 'RESCHEDULED',
      statusLabel: 'Đã đổi lịch hẹn',
      rescheduleCount: 1,
    };
    const patchSpy = vi.spyOn(apiClient, 'patch').mockImplementation(async (url) => {
      if (url === `/visit-return-schedules/${schedule.scheduleCode}/reschedule`) {
        return { data: updated };
      }
      throw new Error(`Unexpected PATCH ${url}`);
    });
    vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
      if (url === '/visit-return-schedules') {
        return { data: { items: [updated], total: 1 } };
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    renderDetailModal(schedule);

    fireEvent.click(screen.getByRole('button', { name: /Đổi lịch/i }));
    const newReturnAt = futureDateTimeLocal(72);
    fireEvent.change(screen.getByLabelText(/Thời gian hẹn quay lại mới/), {
      target: { value: newReturnAt },
    });
    fireEvent.click(screen.getByRole('button', { name: /Xác nhận đổi lịch/i }));

    await waitFor(() => {
      expect(patchSpy).toHaveBeenCalledWith(
        `/visit-return-schedules/${schedule.scheduleCode}/reschedule`,
        expect.objectContaining({
          scheduledReturnAt: new Date(newReturnAt).toISOString(),
        }),
      );
    });

    const payload = patchSpy.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(payload.scheduledReturnAt).toBe(new Date(newReturnAt).toISOString());
    // expectedResultAt được prefill từ phiếu hiện tại nên vẫn gửi kèm, và phải <= hẹn mới.
    expect(new Date(payload.expectedResultAt as string).getTime()).toBeLessThanOrEqual(
      new Date(newReturnAt).getTime(),
    );
  });

  it('ghi nhận đến: POST arrive với note tùy chọn', async () => {
    const schedule = buildActiveReturnSchedule();
    const postSpy = vi.spyOn(apiClient, 'post').mockImplementation(async (url) => {
      if (url === `/visit-return-schedules/${schedule.scheduleCode}/arrive`) {
        return { data: { ...schedule, status: 'ARRIVED' } };
      }
      throw new Error(`Unexpected POST ${url}`);
    });
    vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
      if (url === '/visit-return-schedules') {
        return { data: { items: [], total: 0 } };
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    renderDetailModal(schedule);

    fireEvent.click(screen.getByRole('button', { name: /Ghi nhận đến/i }));
    fireEvent.change(screen.getByLabelText(/Ghi chú/), {
      target: { value: 'BN đến nhận kết quả tại quầy' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Xác nhận đã đến/i }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        `/visit-return-schedules/${schedule.scheduleCode}/arrive`,
        { note: 'BN đến nhận kết quả tại quầy' },
      );
    });
  });

  it('không đến: POST no-show với reason tùy chọn', async () => {
    const schedule = buildActiveReturnSchedule();
    const postSpy = vi.spyOn(apiClient, 'post').mockImplementation(async (url) => {
      if (url === `/visit-return-schedules/${schedule.scheduleCode}/no-show`) {
        return { data: { ...schedule, status: 'NO_SHOW' } };
      }
      throw new Error(`Unexpected POST ${url}`);
    });
    vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
      if (url === '/visit-return-schedules') {
        return { data: { items: [], total: 0 } };
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    renderDetailModal(schedule);

    fireEvent.click(screen.getByRole('button', { name: /Không đến/i }));
    fireEvent.change(screen.getByLabelText(/Lý do/), {
      target: { value: 'Liên hệ không được' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Xác nhận không đến/i }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        `/visit-return-schedules/${schedule.scheduleCode}/no-show`,
        { reason: 'Liên hệ không được' },
      );
    });
  });

  it('phiếu ARRIVED: các nút đổi lịch / ghi nhận đến / không đến đều bị vô hiệu hóa', () => {
    renderDetailModal(buildArrivedReturnSchedule());

    expect(screen.getByRole('button', { name: /Đổi lịch/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Ghi nhận đến/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Không đến/i })).toBeDisabled();
  });

  it('phiếu INCOMPLETE: các thao tác vô hiệu hóa — và KHÔNG có nút hoàn tất hồ sơ nào trong DOM', () => {
    renderDetailModal(buildIncompleteReturnSchedule());

    expect(screen.getByTestId('incomplete-visit-banner')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Đổi lịch/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Ghi nhận đến/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Không đến/i })).toBeDisabled();

    expect(
      screen.queryByRole('button', { name: /hoàn tất hồ sơ|hoàn tất|complete/i }),
    ).not.toBeInTheDocument();
  });
});
