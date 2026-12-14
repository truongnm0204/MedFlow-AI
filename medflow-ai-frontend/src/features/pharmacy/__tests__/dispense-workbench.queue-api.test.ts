import type { AxiosResponse } from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/shared/lib/axios';

import { fetchDispenseQueue } from '../api/dispense-workbench.api';
import { BASE_QUEUE } from './dispense-workbench.fixtures';

describe('fetchDispenseQueue — sort mặc định theo STT', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('luôn gửi sort=ticket, kể cả khi đổi trang', async () => {
    const getSpy = vi
      .spyOn(apiClient, 'get')
      .mockResolvedValue({ data: BASE_QUEUE } as AxiosResponse);

    await fetchDispenseQueue({ tab: 'CHO_SOAN', page: 2, sort: 'ticket' });
    await fetchDispenseQueue({ tab: 'CHO_SOAN', page: 3 });

    for (const call of getSpy.mock.calls) {
      const params = call[1]?.params as Record<string, unknown> | undefined;
      expect(call[0]).toBe('/pharmacy/dispense-queue');
      expect(params?.sort).toBe('ticket');
    }
    const firstParams = getSpy.mock.calls[0]?.[1]?.params as Record<string, unknown>;
    const secondParams = getSpy.mock.calls[1]?.[1]?.params as Record<string, unknown>;
    expect(firstParams.page).toBe(2);
    expect(secondParams.page).toBe(3);
    expect(firstParams.includeDispensedHistory).toBeUndefined();
  });

  it('gửi includeDispensedHistory=true khi mở tab DA_PHAT', async () => {
    const getSpy = vi
      .spyOn(apiClient, 'get')
      .mockResolvedValue({ data: BASE_QUEUE } as AxiosResponse);

    await fetchDispenseQueue({ tab: 'DA_PHAT', page: 1 });

    const sentParams = getSpy.mock.calls[0]?.[1]?.params as Record<string, unknown> | undefined;
    expect(sentParams?.tab).toBe('DA_PHAT');
    expect(sentParams?.includeDispensedHistory).toBe(true);
  });
});
