import type { AxiosResponse } from 'axios';
import { vi } from 'vitest';

import { apiClient } from '@/shared/lib/axios';

import { BASE_QUEUE, PAYABLE_CHARGES, RECEIPT, makeContext } from './dispense-workbench.fixtures';

interface MockOptions {
  queue?: unknown;
  queueError?: boolean;
  contextByCode?: Record<string, unknown>;
  charges?: unknown;
}

/** Mock axios theo 2 endpoint contract + mutation phát/thu tiền. */
export function mockWorkbenchApi(options: MockOptions = {}) {
  const getSpy = vi.spyOn(apiClient, 'get').mockImplementation((async (url: string) => {
    const value = String(url);
    if (value === '/pharmacy/dispense-queue') {
      if (options.queueError) throw new Error('Lỗi tải hàng đợi');
      return { data: options.queue ?? BASE_QUEUE } as AxiosResponse;
    }
    if (value.includes('/charges')) {
      return { data: options.charges ?? PAYABLE_CHARGES } as AxiosResponse;
    }
    if (value.startsWith('/pharmacy/dispense-context/')) {
      const code = decodeURIComponent(value.split('/').at(-1) ?? '');
      return { data: options.contextByCode?.[code] ?? makeContext(code) } as AxiosResponse;
    }
    throw new Error(`Unexpected GET ${value}`);
  }) as typeof apiClient.get);

  const postSpy = vi.spyOn(apiClient, 'post').mockImplementation((async (url: string) => {
    const value = String(url);
    if (value.includes('/payments/cash')) {
      return { data: { paymentCode: 'PT-001', amount: 150000 } } as AxiosResponse;
    }
    if (value.endsWith('/dispense')) return { data: RECEIPT } as AxiosResponse;
    throw new Error(`Unexpected POST ${value}`);
  }) as typeof apiClient.post);

  return { getSpy, postSpy };
}
