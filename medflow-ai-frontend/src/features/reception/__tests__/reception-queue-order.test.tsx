import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { QueuePreviewTable } from '../components/queue-preview-table';
import type { QueueEntry, QueueStatus } from '../types/reception.types';
import { formatScheduledClock } from '../utils/queue-datetime';

function buildQueueEntry(
  id: string,
  ticketNo: string,
  status: QueueStatus,
  checkedInAt: string,
): QueueEntry {
  return {
    id,
    ticketNo,
    patientName: `Bệnh nhân ${ticketNo}`,
    patientCode: `BN-${ticketNo}`,
    visitType: 'SCHEDULED',
    room: 'P.101',
    status,
    checkedInAt,
    priority: 'NORMAL',
  };
}

describe('Hàng đợi hiện tại — dữ liệu server', () => {
  it('giữ nguyên thứ tự trang server trả; không tự lọc active hay sắp lại theo check-in', () => {
    const entries: QueueEntry[] = [
      buildQueueEntry('late', 'T-LATE', 'WAITING', '09:10'),
      buildQueueEntry('early', 'T-EARLY', 'CALLED', '08:05'),
      buildQueueEntry('done', 'T-DONE', 'DONE', '07:00'),
      buildQueueEntry('mid', 'T-MID', 'IN_PROGRESS', '08:45'),
    ];

    render(
      <QueuePreviewTable
        entries={entries}
        queueDate="2026-12-02"
        totalItems={entries.length}
        currentPage={1}
        pageSize={10}
        onPageChange={() => undefined}
      />,
    );

    expect(screen.getByText('Phòng')).toBeInTheDocument();

    const bodyRows = screen.getAllByRole('row').slice(1);
    expect(bodyRows.map((row) => within(row).getAllByRole('cell')[0]?.textContent)).toEqual([
      'T-LATE',
      'T-EARLY',
      'T-DONE',
      'T-MID',
    ]);
  });
});

describe('Lịch hẹn sắp tới — định dạng giờ', () => {
  it('đọc giờ hẹn từ scheduledAt ISO thay vì sắp xếp tại client', () => {
    expect(formatScheduledClock('2026-12-02T10:30:00+07:00')).toBe('10:30');
    expect(formatScheduledClock(null)).toBe('');
  });
});
