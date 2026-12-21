import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as diagnosticApi from '../api/diagnostic.api';
import {
  useConfirmDiagnosticOrder,
  useDiagnosticOrderReviewDetail,
} from '../hooks/use-diagnostic-order-review';
import { useDiagnosticResultEntryDetail } from '../hooks/use-diagnostic-result-entry';
import { useDiagnosticWorkbenchCase } from '../hooks/use-diagnostic-workbench-case';
import { entry } from './workbench-test-fixtures';

vi.mock('../api/diagnostic.api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/diagnostic.api')>();
  return {
    ...actual,
    confirmDiagnosticOrder: vi.fn(),
    fetchDiagnosticResultEntryDetail: vi.fn(),
    fetchDiagnosticOrderReviewDetail: vi.fn(),
  };
});

function wrapper(queryClient: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

describe('useConfirmDiagnosticOrder — invalidate chi tiết phiếu đang mở (CLS stale detail)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(diagnosticApi.fetchDiagnosticResultEntryDetail).mockResolvedValue(null as never);
    vi.mocked(diagnosticApi.fetchDiagnosticOrderReviewDetail).mockResolvedValue(null as never);
  });

  it('invalidates the exact review detail key, queue keys and worklist after confirm success', async () => {
    vi.mocked(diagnosticApi.confirmDiagnosticOrder).mockResolvedValue({
      actionOutcome: 'CONFIRMED',
      confirmedCount: 1,
      confirmedAt: '2026-12-21T00:00:00Z',
      order: { orderCode: 'ORD-7777', status: 'CONFIRMED' },
      confirmedOrders: [],
    } as never);

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    const { result } = renderHook(() => useConfirmDiagnosticOrder(), {
      wrapper: wrapper(queryClient),
    });

    await act(async () => {
      await result.current.mutateAsync({ idOrCode: 'ORD-7777', payload: undefined });
    });

    // Chi tiết phiếu theo đúng key idOrCode người dùng xác nhận.
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['diagnostic', 'orders', 'review', 'detail', 'ORD-7777'],
    });
    // Hàng đợi CLS + danh sách xác nhận chỉ định + bàn phòng tôi.
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['diagnostic', 'orders', 'review'] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['diagnostic', 'queue'] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['diagnostic', 'my-room-queue'] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['diagnostic', 'worklist'] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['diagnostic', 'results'] });
  });

  it('invalidates review detail key under the BE orderCode when request used a different id alias', async () => {
    vi.mocked(diagnosticApi.confirmDiagnosticOrder).mockResolvedValue({
      actionOutcome: 'CONFIRMED',
      confirmedCount: 1,
      confirmedAt: '2026-12-21T00:00:00Z',
      order: { orderCode: 'CLS-2026-0041', status: 'CONFIRMED' },
      confirmedOrders: [],
    } as never);

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    const { result } = renderHook(() => useConfirmDiagnosticOrder(), {
      wrapper: wrapper(queryClient),
    });

    await act(async () => {
      await result.current.mutateAsync({ idOrCode: '1041', payload: undefined });
    });

    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['diagnostic', 'orders', 'review', 'detail', '1041'],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['diagnostic', 'orders', 'review', 'detail', 'CLS-2026-0041'],
    });
  });

  it('marks the open order detail queries stale-invalidated so the panel refetches instead of showing ORDERED', async () => {
    vi.mocked(diagnosticApi.confirmDiagnosticOrder).mockResolvedValue({
      actionOutcome: 'CONFIRMED',
      confirmedCount: 1,
      confirmedAt: '2026-12-21T00:00:00Z',
      order: { orderCode: 'ORD-8888', status: 'CONFIRMED' },
      confirmedOrders: [],
    } as never);

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });

    const { result: detailResult } = renderHook(
      () => ({
        review: useDiagnosticOrderReviewDetail('ORD-8888'),
        workbenchEntry: useDiagnosticResultEntryDetail('ORD-8888'),
      }),
      { wrapper: wrapper(queryClient) },
    );

    await waitFor(() => {
      expect(detailResult.current.review.isSuccess).toBe(true);
    });

    const { result } = renderHook(() => useConfirmDiagnosticOrder(), {
      wrapper: wrapper(queryClient),
    });

    await act(async () => {
      await result.current.mutateAsync({ idOrCode: 'ORD-8888', payload: undefined });
    });

    // Cả chi tiết ở trang review lẫn chi tiết ở bàn làm việc đều phải refetch ít nhất một
    // lần nữa sau lần tải đầu (tổng >= 2 lần gọi).
    expect(
      vi.mocked(diagnosticApi.fetchDiagnosticOrderReviewDetail).mock.calls.length,
    ).toBeGreaterThanOrEqual(2);
    expect(
      vi.mocked(diagnosticApi.fetchDiagnosticResultEntryDetail).mock.calls.length,
    ).toBeGreaterThanOrEqual(2);
  });

  it('workbench refresh after confirm invalidates the open result-entry detail key', async () => {
    vi.mocked(diagnosticApi.confirmDiagnosticOrder).mockResolvedValue({
      actionOutcome: 'CONFIRMED',
      confirmedCount: 1,
      confirmedAt: '2026-12-21T00:00:00Z',
      order: { orderCode: 'ORD-3295', status: 'CONFIRMED' },
      confirmedOrders: [],
    } as never);

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    const orderedEntry = entry({
      orderCode: 'ORD-3295',
      orderStatus: 'ORDERED',
      status: 'WAITING',
      servicePointId: 201,
      stateVersion: 3,
      canCall: false,
      isPaymentSettled: true,
    });

    const { result } = renderHook(
      () =>
        useDiagnosticWorkbenchCase({
          selectedOrderCode: 'ORD-3295',
          selectedEntry: orderedEntry,
          fallbackOrder: null,
          canWriteResult: false,
          allEntries: [orderedEntry],
          onDirtyChange: vi.fn(),
        }),
      { wrapper: wrapper(queryClient) },
    );

    await act(async () => {
      result.current.handlePrimary();
    });

    await waitFor(() => {
      expect(result.current.actionNotice).toBe('Đã xác nhận phiếu chỉ định ORD-3295.');
    });

    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['diagnostic', 'results', 'entry', 'detail', 'ORD-3295'],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['diagnostic', 'my-room-queue'] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['diagnostic', 'queue'] });
  });
});
