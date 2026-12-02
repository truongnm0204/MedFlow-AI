import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/shared/lib/axios';

import {
  markPrescriptionNotCollected,
  NotCollectedError,
  notCollectedErrorMessage,
} from '../api/not-collected.api';

function makeAxiosError(status: number, code: string): AxiosError {
  const config = { headers: {} } as InternalAxiosRequestConfig;
  const response: AxiosResponse = {
    data: { code },
    status,
    statusText: String(status),
    headers: {},
    config,
  };
  return new AxiosError(code, `ERR_BAD_REQUEST_${status}`, config, {}, response);
}

describe('not-collected API — endpoint theo vai + map mã lỗi', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('dược gọi POST /pharmacy/prescriptions/{code}/not-collected với reason trim + note null', async () => {
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({
      data: {
        prescriptionId: 2,
        prescriptionCode: 'RX-002',
        status: 'NOT_COLLECTED',
        queueEntryStatus: 'SKIPPED',
        visitStatus: 'COMPLETED',
        closedAt: '2026-12-02T10:00:00Z',
      },
    } as AxiosResponse);

    await markPrescriptionNotCollected('pharmacy', ' RX-002 ', {
      reason: '  Bệnh nhân xin không lấy thuốc  ',
      note: '   ',
    });

    expect(postSpy).toHaveBeenCalledWith('/pharmacy/prescriptions/RX-002/not-collected', {
      reason: 'Bệnh nhân xin không lấy thuốc',
      note: null,
    });
  });

  it('bệnh nhân gọi POST /patients/me/prescriptions/{code}/not-collected', async () => {
    const postSpy = vi
      .spyOn(apiClient, 'post')
      .mockResolvedValue({ data: { status: 'NOT_COLLECTED' } } as AxiosResponse);

    await markPrescriptionNotCollected('patient', 'RX-100', {
      reason: 'Không đến lấy thuốc',
      note: 'Đã gọi lại 2 lần',
    });

    expect(postSpy).toHaveBeenCalledWith('/patients/me/prescriptions/RX-100/not-collected', {
      reason: 'Không đến lấy thuốc',
      note: 'Đã gọi lại 2 lần',
    });
  });

  it('400 REASON_REQUIRED map sang message tiếng Việt', async () => {
    vi.spyOn(apiClient, 'post').mockRejectedValue(makeAxiosError(400, 'REASON_REQUIRED'));

    const error = await markPrescriptionNotCollected('patient', 'RX-100', { reason: 'abc' }).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(NotCollectedError);
    expect(notCollectedErrorMessage(error)).toBe(
      'Vui lòng nhập lý do không lấy thuốc (tối thiểu 5 ký tự).',
    );
  });

  it('409 PRESCRIPTION_NOT_COLLECTABLE map sang message tiếng Việt', async () => {
    vi.spyOn(apiClient, 'post').mockRejectedValue(
      makeAxiosError(409, 'PRESCRIPTION_NOT_COLLECTABLE'),
    );

    const error = await markPrescriptionNotCollected('pharmacy', 'RX-002', {
      reason: 'Bệnh nhân không lấy thuốc',
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(NotCollectedError);
    expect(notCollectedErrorMessage(error)).toBe(
      'Đơn thuốc đã được phát hoặc đã đóng, không thể đánh dấu không lấy thuốc.',
    );
  });
});
