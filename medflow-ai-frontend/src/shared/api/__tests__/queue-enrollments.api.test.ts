import { afterEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/shared/lib/axios';

import { enrollVisitQueueApi } from '../queue-enrollments.api';

function mockPost(data: Record<string, unknown>) {
  return vi.spyOn(apiClient, 'post').mockResolvedValue({ data });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('enrollVisitQueueApi — đọc response defensive', () => {
  it('servicePointId string numeric ("12") parse thành number 12 — contract BE xác nhận', async () => {
    mockPost({
      queueEntryId: 555,
      ticketNo: 'PHA-021',
      queueNumber: 21,
      queueDate: '2026-12-13',
      servicePointId: '12',
      roomCode: 'P.101',
      roomName: 'Buồng khám Nội 101',
      status: 'WAITING',
      idempotentReplay: false,
    });

    const res = await enrollVisitQueueApi('VIS-1', { target: 'PHARMACY' });

    expect(res.servicePointId).toBe(12);
  });

  it('servicePointId number vẫn giữ nguyên (payload hỗn hợp không vỡ)', async () => {
    mockPost({ servicePointId: 301, status: 'WAITING' });

    const res = await enrollVisitQueueApi('VIS-1', { target: 'EXAMINATION' });

    expect(res.servicePointId).toBe(301);
  });

  it('servicePointId chuỗi không parse được -> null, không bịa điểm phục vụ', async () => {
    mockPost({ servicePointId: 'quay-so-1', status: 'WAITING' });

    const res = await enrollVisitQueueApi('VIS-1', { target: 'PHARMACY' });

    expect(res.servicePointId).toBeNull();
  });

  it('servicePointId null/thiếu/rỗng -> null', async () => {
    mockPost({ servicePointId: null, status: 'WAITING' });
    expect((await enrollVisitQueueApi('VIS-1', { target: 'PHARMACY' })).servicePointId).toBeNull();

    mockPost({ status: 'WAITING' });
    expect((await enrollVisitQueueApi('VIS-1', { target: 'PHARMACY' })).servicePointId).toBeNull();

    mockPost({ servicePointId: '  ', status: 'WAITING' });
    expect((await enrollVisitQueueApi('VIS-1', { target: 'PHARMACY' })).servicePointId).toBeNull();
  });

  it('các field số khác (queueEntryId/queueNumber) vẫn chỉ nhận number', async () => {
    mockPost({
      queueEntryId: '555',
      queueNumber: '21',
      ticketNo: 'PHA-021',
      status: 'WAITING',
    });

    const res = await enrollVisitQueueApi('VIS-1', { target: 'PHARMACY' });

    // numberOrNull giữ nguyên cho field khác — chuỗi không được parse.
    expect(res.queueEntryId).toBeNull();
    expect(res.queueNumber).toBeNull();
    expect(res.ticketNo).toBe('PHA-021');
    expect(res.status).toBe('WAITING');
  });

  it('idempotentReplay chỉ true khi đúng boolean true', async () => {
    mockPost({ status: 'WAITING', idempotentReplay: true });
    expect((await enrollVisitQueueApi('VIS-1', { target: 'PHARMACY' })).idempotentReplay).toBe(
      true,
    );

    mockPost({ status: 'WAITING', idempotentReplay: 'true' });
    expect((await enrollVisitQueueApi('VIS-1', { target: 'PHARMACY' })).idempotentReplay).toBe(
      false,
    );
  });
});
