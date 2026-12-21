import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as queueApi from '../api/doctor-assigned-queue.api';
import {
  useCallNextDoctorPatient,
  useCallQueueEntryMutation,
} from '../hooks/use-doctor-assigned-queue';
import type { DoctorCallNextResponseDto } from '../types/doctor-assigned-queue.types';

vi.mock('../api/doctor-assigned-queue.api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/doctor-assigned-queue.api')>();
  return {
    ...actual,
    callNextDoctorPatient: vi.fn(),
    callQueueEntry: vi.fn(),
  };
});

function wrapper(queryClient: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

const CALL_NEXT_RESPONSE = {
  outcome: 'CALLED',
  servicePointId: 'sp-room-102',
  entries: [],
  calledEntry: null,
} as unknown as DoctorCallNextResponseDto;

describe('useCallNextDoctorPatient — invalidate hàng đợi bác sĩ sau khi gọi (Bug 2)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(queueApi.callNextDoctorPatient).mockResolvedValue(CALL_NEXT_RESPONSE);
  });

  it('invalidates the assigned queue (exact params key included), consultation and dashboard after callNext', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    const { result } = renderHook(() => useCallNextDoctorPatient(), {
      wrapper: wrapper(queryClient),
    });

    await act(async () => {
      await result.current.mutateAsync({ servicePointId: 'sp-room-102' });
    });

    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['doctor', 'assigned-queue'],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['doctor', 'assigned-queue', null],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['doctor', 'consultation'],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['doctor', 'dashboard'],
    });
  });

  it('marks the cached assigned-queue entries stale-invalidated for every cached params variant', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    // Hai biến thể key đang cache: không params (null) và có queueDate.
    queryClient.setQueryData(['doctor', 'assigned-queue', null], { servicePoints: [] });
    queryClient.setQueryData(['doctor', 'assigned-queue', { queueDate: '2026-12-21' }], {
      servicePoints: [],
    });

    const { result } = renderHook(() => useCallNextDoctorPatient(), {
      wrapper: wrapper(queryClient),
    });

    await act(async () => {
      await result.current.mutateAsync({ servicePointId: 'sp-room-102' });
    });

    expect(queryClient.getQueryState(['doctor', 'assigned-queue', null])?.isInvalidated).toBe(true);
    expect(
      queryClient.getQueryState(['doctor', 'assigned-queue', { queueDate: '2026-12-21' }])
        ?.isInvalidated,
    ).toBe(true);
  });

  it('manual call entry mutation also invalidates the assigned queue once', async () => {
    vi.mocked(queueApi.callQueueEntry).mockResolvedValue({
      message: 'ok',
    } as never);

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    const { result } = renderHook(() => useCallQueueEntryMutation(), {
      wrapper: wrapper(queryClient),
    });

    await act(async () => {
      await result.current.mutateAsync({ idOrCode: 'QE-1', note: null });
    });

    const assignedQueueCalls = invalidateSpy.mock.calls.filter((call) => {
      const firstArg = call[0];
      if (!firstArg || typeof firstArg !== 'object' || !('queryKey' in firstArg)) return false;
      const key = firstArg.queryKey;
      return Array.isArray(key) && key[0] === 'doctor' && key[1] === 'assigned-queue';
    });
    expect(assignedQueueCalls.length).toBeGreaterThanOrEqual(1);
  });
});
