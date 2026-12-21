import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AxiosError, type InternalAxiosRequestConfig } from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/shared/lib/axios';
import { useToastStore } from '@/shared/ui/toast';

import { PharmacyReticketModal } from '../components/pharmacy-reticket-modal';
import { canRequestNewPharmacyTicket } from '../pharmacy-reticket.logic';
import type { DispenseQueueItem } from '../types/dispense-workbench.types';

function baseItem(patch: Partial<DispenseQueueItem>): DispenseQueueItem {
  return {
    id: '1',
    prescriptionId: 1,
    prescriptionCode: 'RX-001',
    patientName: 'Nguyễn Văn A',
    patientCode: 'BN-001',
    patientAge: 40,
    visitId: 42,
    visitCode: 'VIS-202611-0042',
    prescribingDoctor: null,
    departmentRoom: '',
    prescribedAt: null,
    itemCount: 2,
    payment: { status: 'PAID', total: 100000, paid: 100000, unpaid: 0 },
    queueEntryId: 900,
    queueNumber: 5,
    ticketNo: 'PHA-005',
    status: 'READY',
    reservationExpiresAt: null,
    isHoldExpired: false,
    canCollectPayment: false,
    canPrepare: true,
    canDispense: true,
    blockedReasonCode: null,
    blockedReasonMessage: null,
    steps: [],
    ...patch,
  };
}

describe('canRequestNewPharmacyTicket — gating nút lấy số thuốc mới (#1008)', () => {
  it('needsNewTicket true -> enabled bất kể field khác', () => {
    expect(canRequestNewPharmacyTicket(baseItem({ needsNewTicket: true, status: 'READY' }))).toBe(
      true,
    );
  });

  it('needsNewTicket false tường minh -> disabled (tôn trọng BE)', () => {
    expect(
      canRequestNewPharmacyTicket(baseItem({ needsNewTicket: false, queueStatus: 'DEFERRED' })),
    ).toBe(false);
  });

  it('queueStatus DEFERRED, đơn chưa phát -> enabled', () => {
    expect(canRequestNewPharmacyTicket(baseItem({ queueStatus: 'DEFERRED' }))).toBe(true);
  });

  it('isClosed true, đơn chưa phát -> enabled', () => {
    expect(canRequestNewPharmacyTicket(baseItem({ isClosed: true }))).toBe(true);
  });

  it('đơn DISPENSED -> disabled dù vé đóng', () => {
    expect(
      canRequestNewPharmacyTicket(baseItem({ status: 'DISPENSED', queueStatus: 'COMPLETED' })),
    ).toBe(false);
  });

  it('vé còn active (WAITING) -> disabled', () => {
    expect(canRequestNewPharmacyTicket(baseItem({ queueStatus: 'WAITING' }))).toBe(false);
  });

  it('payload cũ không field machine-state -> disabled, không tự suy diễn', () => {
    expect(canRequestNewPharmacyTicket(baseItem({}))).toBe(false);
  });

  it('visit COMPLETED KHÔNG bị chặn client (ADR 0061) — gating chỉ nhìn vé/đơn', () => {
    // Đơn chưa phát + vé đóng -> enabled cho dù visit đã COMPLETED (BE chịu trách nhiệm 409).
    expect(
      canRequestNewPharmacyTicket(
        baseItem({ isClosed: true, closedReason: 'DAY_CLOSE', status: 'READY' }),
      ),
    ).toBe(true);
  });
});

function renderModal(visitCode = 'VIS-202611-0042') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={client}>
      <PharmacyReticketModal
        open
        target={{ visitCode, patientName: 'Nguyễn Văn A', oldTicketNo: 'PHA-005' }}
        onClose={onClose}
      />
    </QueryClientProvider>,
  );
  return { onClose };
}

function conflictError(code: string): AxiosError {
  const config = { headers: {} } as InternalAxiosRequestConfig;
  const error = new AxiosError('conflict', 'ERR_BAD_REQUEST', config);
  error.response = {
    status: 409,
    statusText: 'Conflict',
    data: { code, detail: code },
    headers: {},
    config,
  };
  return error;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('PharmacyReticketModal — lấy số thuốc mới (#1008)', () => {
  it('xác nhận gọi POST /visits/{id}/queue-enrollments target PHARMACY kèm idempotencyKey', async () => {
    const user = userEvent.setup();
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({
      data: {
        queueEntryId: 777,
        ticketNo: 'PHA-021',
        queueNumber: 21,
        queueDate: '2026-12-13',
        servicePointId: 301,
        status: 'WAITING',
        idempotentReplay: false,
      },
    });
    const { onClose } = renderModal();

    await user.click(screen.getByRole('button', { name: /Xác nhận lấy số mới/i }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/visits/VIS-202611-0042/queue-enrollments',
        expect.objectContaining({
          target: 'PHARMACY',
          idempotencyKey: expect.any(String),
        }),
      );
    });
    await waitFor(() => {
      expect(onClose).toHaveBeenCalled();
    });
  });

  it('bấm xác nhận 2 lần dùng cùng idempotencyKey (không sinh 2 vé)', async () => {
    const user = userEvent.setup();
    const postSpy = vi
      .spyOn(apiClient, 'post')
      .mockRejectedValue(conflictError('ACTIVE_QUEUE_EXISTS'));
    renderModal();

    const button = screen.getByRole('button', { name: /Xác nhận lấy số mới/i });
    await user.click(button);
    // Chờ mutation kết thúc (lỗi hiển thị) rồi mới bấm lần 2 — kiểm chứng cùng idempotencyKey.
    await screen.findByText(/đã có vé hàng đợi còn hiệu lực/i);
    await user.click(button);
    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledTimes(2);
    });
    const firstPayload: unknown = postSpy.mock.calls[0]?.[1];
    const secondPayload: unknown = postSpy.mock.calls[1]?.[1];
    const firstKey =
      firstPayload && typeof firstPayload === 'object' && 'idempotencyKey' in firstPayload
        ? firstPayload.idempotencyKey
        : undefined;
    const secondKey =
      secondPayload && typeof secondPayload === 'object' && 'idempotencyKey' in secondPayload
        ? secondPayload.idempotencyKey
        : undefined;
    expect(firstKey).toBeTruthy();
    expect(firstKey).toBe(secondKey);
  });

  it('map lỗi 409 ACTIVE_QUEUE_EXISTS sang tiếng Việt', async () => {
    const user = userEvent.setup();
    vi.spyOn(apiClient, 'post').mockRejectedValue(conflictError('ACTIVE_QUEUE_EXISTS'));
    renderModal();

    await user.click(screen.getByRole('button', { name: /Xác nhận lấy số mới/i }));

    expect(await screen.findByText(/đã có vé hàng đợi còn hiệu lực/i)).toBeInTheDocument();
  });

  it('map lỗi 409 NO_ACTIVE_PHARMACY_SERVICE_POINT sang tiếng Việt', async () => {
    const user = userEvent.setup();
    vi.spyOn(apiClient, 'post').mockRejectedValue(
      conflictError('NO_ACTIVE_PHARMACY_SERVICE_POINT'),
    );
    renderModal();

    await user.click(screen.getByRole('button', { name: /Xác nhận lấy số mới/i }));

    expect(
      await screen.findByText(/Chưa có quầy nhà thuốc nào đang hoạt động/i),
    ).toBeInTheDocument();
  });

  it('toast ưu tiên ticketNo canonical, không fallback số trần (STT canonical #1111/#1112)', async () => {
    const user = userEvent.setup();
    vi.spyOn(apiClient, 'post').mockResolvedValue({
      data: {
        queueEntryId: 777,
        ticketNo: 'P021',
        queueNumber: 21,
        queueDate: '2026-12-21',
        servicePointId: 301,
        status: 'WAITING',
        idempotentReplay: false,
      },
    });
    renderModal();

    await user.click(screen.getByRole('button', { name: /Xác nhận lấy số mới/i }));

    await waitFor(() => {
      const toasts = useToastStore.getState().toasts;
      expect(toasts.some((t) => t.message.includes('STT P021'))).toBe(true);
    });
    useToastStore.getState().clear();
  });

  it('ticketNo null nhưng có queueNumber -> "Chưa cấp số", KHÔNG hiện số trần', async () => {
    const user = userEvent.setup();
    vi.spyOn(apiClient, 'post').mockResolvedValue({
      data: {
        queueEntryId: 778,
        ticketNo: null,
        queueNumber: 22,
        queueDate: '2026-12-21',
        servicePointId: 301,
        status: 'WAITING',
        idempotentReplay: false,
      },
    });
    renderModal();

    await user.click(screen.getByRole('button', { name: /Xác nhận lấy số mới/i }));

    await waitFor(() => {
      const toasts = useToastStore.getState().toasts;
      expect(toasts.some((t) => t.message.includes('Chưa cấp số'))).toBe(true);
      expect(toasts.some((t) => /STT 22\b/.test(t.message))).toBe(false);
    });
    useToastStore.getState().clear();
  });
});
