import type { AxiosResponse } from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/shared/lib/axios';

import { submitPreparePrescription } from '../api/pharmacy.api';

describe('submitPreparePrescription — tương thích body cũ', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('vẫn gửi nguyên payload cũ khi không có checksConfirmed/gppChecks', async () => {
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({ data: {} } as AxiosResponse);
    const legacyPayload = {
      items: [
        {
          prescriptionItemId: 11,
          medicineBatchId: 101,
          batchCode: 'LO-2601',
          pickedQuantity: 10,
          overrideReason: null,
        },
      ],
      notes: null,
    };

    await submitPreparePrescription('RX-002', legacyPayload);

    expect(postSpy).toHaveBeenCalledWith('/pharmacy/prescriptions/RX-002/prepare', legacyPayload);
  });
});
