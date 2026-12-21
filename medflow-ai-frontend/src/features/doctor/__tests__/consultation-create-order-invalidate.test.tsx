import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as consultationApi from '../api/consultation-workspace.api';
import { useCreateDiagnosticOrder } from '../hooks/use-consultation-workspace';
import type {
  ConsultationWorkspaceResponseDto,
  CreateDiagnosticOrderRequest,
} from '../types/consultation-workspace.types';

vi.mock('../api/consultation-workspace.api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/consultation-workspace.api')>();
  return {
    ...actual,
    createDiagnosticOrder: vi.fn(),
  };
});

function wrapper(queryClient: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

function buildCreatedWorkspace(): ConsultationWorkspaceResponseDto {
  return {
    actionOutcome: 'DIAGNOSTIC_ORDER_CREATED',
    workspaceState: 'IN_PROGRESS',
    canEditClinical: true,
    readOnlyReason: null,
    generatedAtUtc: '2026-12-21T08:00:00Z',
    visit: {
      visitId: 212,
      visitCode: 'VIS-2026-0212',
    },
    clinicalContext: {
      diagnosticSummary: {
        totalDiagnosticOrders: 1,
        totalQueueEntries: 1,
        openQueueEntries: 1,
        completedQueueEntries: 0,
        allMandatoryResultsReady: false,
        finalResultRequired: true,
      },
      diagnosticOrders: [{ orderId: 511, orderCode: 'DIA-202611-0511' }],
    },
  } as unknown as ConsultationWorkspaceResponseDto;
}

describe('useCreateDiagnosticOrder — invalidate consultation workspace sau khi tạo phiếu CLS', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(consultationApi.createDiagnosticOrder).mockResolvedValue(buildCreatedWorkspace());
  });

  it('syncs every consultation alias and invalidates the exact workspace query key after create', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    const { result } = renderHook(() => useCreateDiagnosticOrder(), {
      wrapper: wrapper(queryClient),
    });

    const payload = {
      items: [{ serviceId: 302, serviceCode: 'CLS-XN-002' }],
    } as CreateDiagnosticOrderRequest;

    await act(async () => {
      await result.current.mutateAsync({
        idOrCode: 'vis-212',
        payload,
      });
    });

    expect(consultationApi.createDiagnosticOrder).toHaveBeenCalledWith('vis-212', payload);
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['doctor', 'consultation'],
      refetchType: 'all',
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['doctor', 'consultation', 'vis-212', 'diagnostic-orders'],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['doctor', 'consultation', 'VIS-2026-0212', 'diagnostic-orders'],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['doctor', 'consultation', 'vis-212', 'diagnostic-results'],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['doctor', 'consultation', 'VIS-2026-0212', 'diagnostic-results'],
    });

    const createdWorkspace = queryClient.getQueryData<ConsultationWorkspaceResponseDto>([
      'doctor',
      'consultation',
      'vis-212',
    ]);
    expect(createdWorkspace?.clinicalContext.diagnosticSummary.totalDiagnosticOrders).toBe(1);
    expect(queryClient.getQueryData(['doctor', 'consultation', 'VIS-2026-0212'])).toBe(
      createdWorkspace,
    );
  });
});
