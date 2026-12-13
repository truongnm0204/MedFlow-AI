import { describe, expect, it } from 'vitest';

import { isQueueTicketClosed, isQueueTicketLive } from '../queue-ticket';

function todayIso(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

describe('isQueueTicketClosed', () => {
  it('isClosed boolean là nguồn đúng khi BE đã trả', () => {
    expect(isQueueTicketClosed({ isClosed: true, queueStatus: 'WAITING' })).toBe(true);
    expect(isQueueTicketClosed({ isClosed: false, queueStatus: 'DEFERRED' })).toBe(false);
  });

  it('fallback queueStatus DEFERRED/CANCELLED/COMPLETED khi isClosed thiếu', () => {
    expect(isQueueTicketClosed({ queueStatus: 'DEFERRED' })).toBe(true);
    expect(isQueueTicketClosed({ queueStatus: 'CANCELLED' })).toBe(true);
    expect(isQueueTicketClosed({ queueStatus: 'COMPLETED' })).toBe(true);
    expect(isQueueTicketClosed({ queueStatus: 'WAITING' })).toBe(false);
    expect(isQueueTicketClosed({ queueStatus: 'CALLED' })).toBe(false);
    expect(isQueueTicketClosed({ queueStatus: 'IN_PROGRESS' })).toBe(false);
  });

  it('fallback field status khi payload dùng status thay queueStatus', () => {
    expect(isQueueTicketClosed({ status: 'DEFERRED' })).toBe(true);
    expect(isQueueTicketClosed({ status: 'waiting' })).toBe(false);
  });

  it('presenceStatus LEFT/DEFERRED coi như vé đóng', () => {
    expect(isQueueTicketClosed({ presenceStatus: 'LEFT' })).toBe(true);
    expect(isQueueTicketClosed({ presenceStatus: 'DEFERRED' })).toBe(true);
    expect(isQueueTicketClosed({ presenceStatus: 'PRESENT' })).toBe(false);
  });

  it('payload rỗng/không field -> không đóng (giữ hành vi hiện tại)', () => {
    expect(isQueueTicketClosed({})).toBe(false);
    expect(isQueueTicketClosed({ queueStatus: null, presenceStatus: null })).toBe(false);
  });
});

describe('isQueueTicketLive', () => {
  it('vé mở của hôm nay -> live', () => {
    expect(isQueueTicketLive({ isClosed: false, isToday: true })).toBe(true);
    expect(isQueueTicketLive({ queueStatus: 'WAITING', queueDate: todayIso() })).toBe(true);
    expect(isQueueTicketLive({ queueStatus: 'WAITING' })).toBe(true);
  });

  it('vé đóng -> không live dù hôm nay', () => {
    expect(isQueueTicketLive({ isClosed: true, isToday: true })).toBe(false);
    expect(isQueueTicketLive({ queueStatus: 'DEFERRED', isToday: true })).toBe(false);
    expect(isQueueTicketLive({ queueStatus: 'COMPLETED', queueDate: todayIso() })).toBe(false);
  });

  it('vé mở nhưng không phải hôm nay -> không live', () => {
    expect(isQueueTicketLive({ isClosed: false, isToday: false })).toBe(false);
    expect(isQueueTicketLive({ queueStatus: 'WAITING', queueDate: '2026-01-01' })).toBe(false);
  });

  it('isToday boolean ưu tiên hơn queueDate', () => {
    expect(
      isQueueTicketLive({ isToday: true, queueDate: '2026-01-01', queueStatus: 'WAITING' }),
    ).toBe(true);
  });
});
