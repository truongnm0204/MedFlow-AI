import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AxiosError, type AxiosResponse } from 'axios';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { apiClient } from '@/shared/lib/axios';

import { cancelReturnSchedule } from '../api/return-schedule.api';
import { ReturnScheduleDetailModal } from '../components/return-schedule-detail-modal';
import {
  buildActiveReturnSchedule,
  buildArrivedReturnSchedule,
  buildCancelledReturnSchedule,
  buildRescheduledReturnSchedule,
} from '../data/return-schedule-mock';
import {
  CANCEL_REASON_MIN_LENGTH,
  cancelReturnScheduleSchema,
} from '../schemas/return-schedule.schema';
import {
  CANCEL_INVALID_STATE_MESSAGE,
  getCancelReturnScheduleErrorMessage,
  type VisitReturnScheduleDto,
} from '../types/return-schedule.types';

function renderDetailModal(schedule: VisitReturnScheduleDto) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');
  const utils = render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <ReturnScheduleDetailModal open schedule={schedule} onClose={() => {}} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { ...utils, invalidateSpy };
}

function buildAxios409InvalidState(): AxiosError {
  const error = new AxiosError('Request failed with status code 409', 'ERR_BAD_REQUEST');
  error.response = {
    status: 409,
    statusText: 'Conflict',
    headers: {},
    config: {} as AxiosResponse['config'],
    data: { code: 'INVALID_STATE', detail: 'Schedule is not in a cancellable state.' },
  } as AxiosResponse;
  return error;
}

describe('huỷ phiếu hẹn (#1007)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    useAuthStore.setState({
      user: {
        id: 201,
        email: 'reception@medflow.vn',
        fullName: 'TN. Nguyễn Thu Trang',
        staffCode: 'RCP-001',
        roles: ['RECEPTION'],
        patientCode: null,
      },
      accessToken: 'tok-rcp',
      refreshToken: 'rtok-rcp',
      isAuthenticated: true,
    });
  });

  describe('gating nút huỷ theo status', () => {
    it('phiếu SCHEDULED: nút Huỷ phiếu hẹn được enable', () => {
      renderDetailModal(buildActiveReturnSchedule());
      expect(screen.getByRole('button', { name: /Huỷ phiếu hẹn/i })).toBeEnabled();
    });

    it('phiếu RESCHEDULED: nút Huỷ phiếu hẹn được enable', () => {
      renderDetailModal(buildRescheduledReturnSchedule());
      expect(screen.getByRole('button', { name: /Huỷ phiếu hẹn/i })).toBeEnabled();
    });

    it('phiếu ARRIVED: nút Huỷ phiếu hẹn bị vô hiệu hóa', () => {
      renderDetailModal(buildArrivedReturnSchedule());
      expect(screen.getByRole('button', { name: /Huỷ phiếu hẹn/i })).toBeDisabled();
    });

    it('phiếu CANCELLED: nút Huỷ phiếu hẹn bị vô hiệu hóa, detail hiển thị audit huỷ', () => {
      renderDetailModal(buildCancelledReturnSchedule());
      expect(screen.getByRole('button', { name: /Huỷ phiếu hẹn/i })).toBeDisabled();
      expect(screen.getByText(/Lý do huỷ phiếu/i)).toBeInTheDocument();
      expect(
        screen.getByText(/Bệnh nhân đã nhận kết quả trực tiếp, không cần quay lại\./),
      ).toBeInTheDocument();
    });
  });

  describe('schema lý do bắt buộc', () => {
    it('lý do rỗng -> invalid', () => {
      expect(cancelReturnScheduleSchema.safeParse({ reason: '' }).success).toBe(false);
      expect(cancelReturnScheduleSchema.safeParse({ reason: '   ' }).success).toBe(false);
    });

    it('lý do ngắn hơn min length -> invalid', () => {
      const tooShort = 'a'.repeat(CANCEL_REASON_MIN_LENGTH - 1);
      expect(cancelReturnScheduleSchema.safeParse({ reason: tooShort }).success).toBe(false);
    });

    it('lý do đủ dài -> valid, note tùy chọn', () => {
      expect(
        cancelReturnScheduleSchema.safeParse({ reason: 'Bệnh nhân xin huỷ hẹn' }).success,
      ).toBe(true);
      expect(
        cancelReturnScheduleSchema.safeParse({
          reason: 'Bệnh nhân xin huỷ hẹn',
          note: 'Đã xác nhận qua điện thoại',
        }).success,
      ).toBe(true);
    });

    it('submit form với lý do rỗng: không gọi API, hiện lỗi trong form', async () => {
      const schedule = buildActiveReturnSchedule();
      const postSpy = vi.spyOn(apiClient, 'post').mockRejectedValue(new Error('should not call'));

      renderDetailModal(schedule);
      fireEvent.click(screen.getByRole('button', { name: /Huỷ phiếu hẹn/i }));
      fireEvent.click(screen.getByRole('button', { name: /Xác nhận huỷ phiếu/i }));

      await waitFor(() => {
        expect(screen.getByText(/Vui lòng nhập lý do huỷ phiếu hẹn/i)).toBeInTheDocument();
      });
      expect(postSpy).not.toHaveBeenCalled();
    });
  });

  describe('map lỗi INVALID_STATE', () => {
    it('409 + code INVALID_STATE -> thông điệp tiếng Việt', () => {
      expect(getCancelReturnScheduleErrorMessage(buildAxios409InvalidState())).toBe(
        CANCEL_INVALID_STATE_MESSAGE,
      );
    });

    it('lỗi khác (không phải 409 INVALID_STATE) -> null để fallback getErrorMessage', () => {
      const error500 = new AxiosError('server error', 'ERR_BAD_RESPONSE');
      error500.response = {
        status: 500,
        data: { detail: 'boom' },
      } as AxiosResponse;
      expect(getCancelReturnScheduleErrorMessage(error500)).toBeNull();
      expect(getCancelReturnScheduleErrorMessage(new Error('random'))).toBeNull();
    });

    it('API trả 409 INVALID_STATE: UI hiện "Phiếu không ở trạng thái cho phép huỷ"', async () => {
      const schedule = buildActiveReturnSchedule();
      vi.spyOn(apiClient, 'post').mockRejectedValue(buildAxios409InvalidState());

      renderDetailModal(schedule);
      fireEvent.click(screen.getByRole('button', { name: /Huỷ phiếu hẹn/i }));
      fireEvent.change(screen.getByLabelText(/Lý do huỷ/), {
        target: { value: 'Bệnh nhân xin huỷ hẹn' },
      });
      fireEvent.click(screen.getByRole('button', { name: /Xác nhận huỷ phiếu/i }));

      await waitFor(() => {
        expect(screen.getByText('Phiếu không ở trạng thái cho phép huỷ.')).toBeInTheDocument();
      });
    });
  });

  describe('huỷ thành công', () => {
    it('POST đúng endpoint với reason + note, hiện thông báo thành công và invalidate queries', async () => {
      const schedule = buildActiveReturnSchedule();
      const cancelled = {
        ...schedule,
        status: 'CANCELLED',
        statusLabel: 'Đã hủy',
        cancelledAt: new Date().toISOString(),
        cancelReason: 'Bệnh nhân xin huỷ hẹn',
      };
      const postSpy = vi.spyOn(apiClient, 'post').mockImplementation(async (url) => {
        if (url === `/visit-return-schedules/${schedule.scheduleCode}/cancel`) {
          return { data: cancelled };
        }
        throw new Error(`Unexpected POST ${url}`);
      });

      const { invalidateSpy } = renderDetailModal(schedule);
      fireEvent.click(screen.getByRole('button', { name: /Huỷ phiếu hẹn/i }));
      fireEvent.change(screen.getByLabelText(/Lý do huỷ/), {
        target: { value: 'Bệnh nhân xin huỷ hẹn' },
      });
      fireEvent.change(screen.getByLabelText(/Ghi chú nội bộ/), {
        target: { value: 'Đã xác nhận qua điện thoại' },
      });
      fireEvent.click(screen.getByRole('button', { name: /Xác nhận huỷ phiếu/i }));

      await waitFor(() => {
        expect(postSpy).toHaveBeenCalledWith(
          `/visit-return-schedules/${schedule.scheduleCode}/cancel`,
          { reason: 'Bệnh nhân xin huỷ hẹn', note: 'Đã xác nhận qua điện thoại' },
        );
      });

      await waitFor(() => {
        expect(screen.getByText(/Đã huỷ phiếu hẹn/)).toBeInTheDocument();
      });

      // Invalidate sau huỷ: root ['return-schedule'] bị invalidate (+ journey keys liên quan).
      await waitFor(() => {
        expect(invalidateSpy).toHaveBeenCalledWith(
          expect.objectContaining({ queryKey: ['return-schedule'] }),
        );
      });
      expect(invalidateSpy).toHaveBeenCalledWith(
        expect.objectContaining({ queryKey: ['visits', 'timeline'] }),
      );
    });

    it('huỷ không kèm note khi note rỗng', async () => {
      const schedule = buildActiveReturnSchedule();
      const postSpy = vi.spyOn(apiClient, 'post').mockImplementation(async (url) => {
        if (url === `/visit-return-schedules/${schedule.scheduleCode}/cancel`) {
          return { data: { ...schedule, status: 'CANCELLED' } };
        }
        throw new Error(`Unexpected POST ${url}`);
      });

      renderDetailModal(schedule);
      fireEvent.click(screen.getByRole('button', { name: /Huỷ phiếu hẹn/i }));
      fireEvent.change(screen.getByLabelText(/Lý do huỷ/), {
        target: { value: 'Bệnh nhân xin huỷ hẹn' },
      });
      fireEvent.click(screen.getByRole('button', { name: /Xác nhận huỷ phiếu/i }));

      await waitFor(() => {
        expect(postSpy).toHaveBeenCalledWith(
          `/visit-return-schedules/${schedule.scheduleCode}/cancel`,
          { reason: 'Bệnh nhân xin huỷ hẹn' },
        );
      });
    });
  });

  describe('API wrapper cancelReturnSchedule', () => {
    it('map response CANCELLED với cancelledAt/cancelReason phòng thủ', async () => {
      vi.spyOn(apiClient, 'post').mockResolvedValue({
        data: {
          id: 506,
          scheduleCode: 'VRS-202611-0006',
          hospitalId: 1,
          visitId: 1024,
          expectedResultAt: new Date().toISOString(),
          scheduledReturnAt: new Date().toISOString(),
          status: 'CANCELLED',
          statusLabel: 'Đã hủy',
          rescheduleCount: 0,
          createdAt: new Date().toISOString(),
          version: 2,
          incompleteDeadline: new Date().toISOString(),
          isIncompleteDue: false,
          cancelledAt: '2026-12-12T08:30:00.000Z',
          cancelReason: 'Bệnh nhân đã nhận kết quả',
        },
      });

      const result = await cancelReturnSchedule('VRS-202611-0006', {
        reason: 'Bệnh nhân đã nhận kết quả',
      });

      expect(result.status).toBe('CANCELLED');
      expect(result.cancelledAt).toBe('2026-12-12T08:30:00.000Z');
      expect(result.cancelReason).toBe('Bệnh nhân đã nhận kết quả');
    });

    it('backend thiếu field huỷ -> đọc defensive null', async () => {
      vi.spyOn(apiClient, 'post').mockResolvedValue({
        data: {
          id: 506,
          scheduleCode: 'VRS-202611-0006',
          hospitalId: 1,
          visitId: 1024,
          expectedResultAt: new Date().toISOString(),
          scheduledReturnAt: new Date().toISOString(),
          status: 'CANCELLED',
          statusLabel: 'Đã hủy',
          rescheduleCount: 0,
          createdAt: new Date().toISOString(),
          version: 2,
          incompleteDeadline: new Date().toISOString(),
          isIncompleteDue: false,
        },
      });

      const result = await cancelReturnSchedule('VRS-202611-0006', {
        reason: 'Bệnh nhân đã nhận kết quả',
      });

      expect(result.cancelledAt).toBeNull();
      expect(result.cancelReason).toBeNull();
    });
  });
});
