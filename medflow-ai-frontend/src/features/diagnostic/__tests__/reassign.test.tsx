import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/shared/lib/axios';

import { DiagnosticOrderReassignModal } from '../components/diagnostic-order-reassign-modal';
import { DiagnosticOrderReviewDetailPanel } from '../components/diagnostic-order-review-detail-panel';
import {
  DIAGNOSTIC_ORDER_REVIEW_ITEMS_MOCK,
  DIAGNOSTIC_SERVICE_POINTS_MOCK,
} from '../data/diagnostic-order-review-mock';
import type { ReassignDiagnosticOrderResponseDto } from '../types/diagnostic.types';

const BASE_ORDER = DIAGNOSTIC_ORDER_REVIEW_ITEMS_MOCK[0];
const TARGET_SERVICE_POINT = DIAGNOSTIC_SERVICE_POINTS_MOCK[0];

function renderWithClient(ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

function buildReassignResponse(overrides?: Partial<ReassignDiagnosticOrderResponseDto>) {
  return {
    orderId: BASE_ORDER.orderId,
    orderCode: BASE_ORDER.orderCode,
    visitId: BASE_ORDER.visitId,
    visitCode: BASE_ORDER.visitCode,
    previousServicePointId: BASE_ORDER.servicePointId ?? null,
    previousServicePointName: BASE_ORDER.servicePointName ?? null,
    assignedServicePointId: TARGET_SERVICE_POINT?.servicePointId ?? 999,
    assignedServicePointName: 'Điểm chẩn đoán hình ảnh 02',
    roomId: TARGET_SERVICE_POINT?.roomId ?? 99,
    roomCode: 'P.IMG-202',
    roomName: 'Phòng siêu âm 2',
    reason: 'Điều phối lại để giảm tải điểm hiện tại',
    queueEntryId: 501,
    queueEntryMoved: true,
    queueStatus: 'WAITING',
    sequenceNo: 7,
    routingHistoryId: 88,
    changedAtUtc: '2026-11-29T08:15:00Z',
    ...overrides,
  } satisfies ReassignDiagnosticOrderResponseDto;
}

describe('DiagnosticOrderReassignModal (#870)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('blocks submit and does not call the API when the reason is empty', async () => {
    const postSpy = vi.spyOn(apiClient, 'post');
    const onClose = vi.fn();

    renderWithClient(
      <DiagnosticOrderReassignModal
        open
        order={BASE_ORDER}
        availableServicePoints={DIAGNOSTIC_SERVICE_POINTS_MOCK}
        onClose={onClose}
      />,
    );

    fireEvent.change(screen.getByTestId('reassign-service-point-select'), {
      target: { value: String(TARGET_SERVICE_POINT?.servicePointId ?? 0) },
    });
    fireEvent.click(screen.getByTestId('reassign-submit'));

    expect(await screen.findByText('Lý do điều phối lại là bắt buộc.')).toBeInTheDocument();
    expect(postSpy).not.toHaveBeenCalled();
  });

  it('posts the correct payload and displays the new service point and sequence', async () => {
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({
      data: buildReassignResponse(),
    } as never);

    renderWithClient(
      <DiagnosticOrderReassignModal
        open
        order={BASE_ORDER}
        availableServicePoints={DIAGNOSTIC_SERVICE_POINTS_MOCK}
        onClose={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByTestId('reassign-service-point-select'), {
      target: { value: String(TARGET_SERVICE_POINT?.servicePointId ?? 0) },
    });
    fireEvent.change(screen.getByTestId('reassign-reason-input'), {
      target: { value: 'Điều phối lại để giảm tải điểm hiện tại' },
    });
    fireEvent.click(screen.getByTestId('reassign-submit'));

    await waitFor(() => expect(postSpy).toHaveBeenCalledTimes(1));
    expect(postSpy).toHaveBeenCalledWith(
      `/reception/diagnostic-orders/${BASE_ORDER.orderCode}/reassign`,
      {
        targetServicePointId: TARGET_SERVICE_POINT?.servicePointId,
        targetRoomId: TARGET_SERVICE_POINT?.roomId ?? null,
        reason: 'Điều phối lại để giảm tải điểm hiện tại',
      },
    );

    const result = await screen.findByTestId('reassign-result');
    expect(result).toHaveTextContent('Điểm chẩn đoán hình ảnh 02');
    expect(result).toHaveTextContent('P.IMG-202');
    expect(result).toHaveTextContent('Thứ tự mới:');
    expect(result).toHaveTextContent('7');
  });
});

describe('DiagnosticOrderReviewDetailPanel reassign action (#870)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('disables the reassign action while the order is being performed', () => {
    renderWithClient(
      <DiagnosticOrderReviewDetailPanel
        order={{ ...BASE_ORDER, status: 'IN_PROGRESS' }}
        availableServicePoints={DIAGNOSTIC_SERVICE_POINTS_MOCK}
        hasConfirmPermission
        isSubmitting={false}
        onConfirmOrder={vi.fn()}
      />,
    );

    const trigger = screen.getByTestId('reassign-order-trigger');
    expect(trigger).toBeDisabled();
    expect(screen.getByText('Phiếu đang thực hiện — không thể điều phối lại.')).toBeInTheDocument();
  });

  it('enables the reassign action for a confirmed order not yet performed', () => {
    renderWithClient(
      <DiagnosticOrderReviewDetailPanel
        order={{ ...BASE_ORDER, status: 'CONFIRMED' }}
        availableServicePoints={DIAGNOSTIC_SERVICE_POINTS_MOCK}
        hasConfirmPermission
        isSubmitting={false}
        onConfirmOrder={vi.fn()}
      />,
    );

    expect(screen.getByTestId('reassign-order-trigger')).toBeEnabled();
  });
});
