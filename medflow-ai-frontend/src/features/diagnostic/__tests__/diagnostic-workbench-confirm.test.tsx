import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as diagnosticApi from '../api/diagnostic.api';
import { useDiagnosticWorkbenchCase } from '../hooks/use-diagnostic-workbench-case';
import { entry } from './workbench-test-fixtures';

vi.mock('../api/diagnostic.api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/diagnostic.api')>();
  return {
    ...actual,
    confirmDiagnosticOrder: vi.fn(),
    fetchDiagnosticResultEntryDetail: vi.fn(),
  };
});

describe('useDiagnosticWorkbenchCase — xác nhận phiếu chỉ định ORDERED (#1025)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(diagnosticApi.fetchDiagnosticResultEntryDetail).mockResolvedValue(null as never);
  });

  it('calls confirmDiagnosticOrder on primary click and refreshes workbench queries', async () => {
    vi.mocked(diagnosticApi.confirmDiagnosticOrder).mockResolvedValue({
      actionOutcome: 'CONFIRMED',
      confirmedCount: 1,
      confirmedAt: '2026-12-14T00:00:00Z',
      order: { orderCode: 'ORD-3295', status: 'CONFIRMED' },
      confirmedOrders: [],
    } as never);

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );

    const orderedEntry = entry({
      orderCode: 'ORD-3295',
      orderStatus: 'ORDERED',
      status: 'WAITING',
      servicePointId: 201,
      stateVersion: 3,
      canCall: false,
      isPaymentSettled: true,
      ineligibleReason: 'Phiếu chỉ định cận lâm sàng chưa được xác nhận.',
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
      { wrapper },
    );

    expect(result.current.primary).toEqual({
      kind: 'confirm',
      label: 'Xác nhận phiếu chỉ định',
    });
    expect(result.current.disabledReason).toBeNull();

    await act(async () => {
      result.current.handlePrimary();
    });

    await waitFor(() => {
      expect(diagnosticApi.confirmDiagnosticOrder).toHaveBeenCalledWith('ORD-3295', {
        isEligibilityVerified: true,
        servicePointId: 201,
        expectedStateVersion: 3,
      });
    });

    await waitFor(() => {
      expect(result.current.actionNotice).toBe('Đã xác nhận phiếu chỉ định ORD-3295.');
    });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['diagnostic', 'my-room-queue'] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['diagnostic', 'orders'] });
  });

  it('surfaces backend error when confirmDiagnosticOrder fails', async () => {
    vi.mocked(diagnosticApi.confirmDiagnosticOrder).mockRejectedValue(
      new Error('Phiếu chỉ định đã quá hạn hiệu lực.'),
    );

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );

    const orderedEntry = entry({
      orderCode: 'ORD-3296',
      orderStatus: 'ORDERED',
      status: 'WAITING',
      servicePointId: 201,
      canCall: false,
      isPaymentSettled: true,
    });

    const { result } = renderHook(
      () =>
        useDiagnosticWorkbenchCase({
          selectedOrderCode: 'ORD-3296',
          selectedEntry: orderedEntry,
          fallbackOrder: null,
          canWriteResult: false,
          allEntries: [orderedEntry],
          onDirtyChange: vi.fn(),
        }),
      { wrapper },
    );

    await act(async () => {
      result.current.handlePrimary();
    });

    await waitFor(() => {
      expect(result.current.actionError).toBe('Phiếu chỉ định đã quá hạn hiệu lực.');
    });
  });
});
