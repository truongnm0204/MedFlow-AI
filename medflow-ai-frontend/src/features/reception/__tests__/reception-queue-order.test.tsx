import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { QueuePreviewTable } from '../components/queue-preview-table';
import type { QueueEntry, QueueStatus } from '../types/reception.types';
import {
  filterActiveQueueEntries,
  sortByScheduledAt,
  sortQueueEntriesByCheckedInAt,
} from '../utils/queue-ordering';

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

describe('Hàng đợi hiện tại — A1', () => {
  it('chỉ giữ lượt đang xử lý, sắp theo giờ check-in tăng dần và còn cột Phòng', () => {
    const entries: QueueEntry[] = [
      buildQueueEntry('done', 'T-DONE', 'DONE', '07:00'),
      buildQueueEntry('late', 'T-LATE', 'WAITING', '09:10'),
      buildQueueEntry('early', 'T-EARLY', 'CALLED', '08:05'),
      buildQueueEntry('mid', 'T-MID', 'IN_PROGRESS', '08:45'),
      buildQueueEntry('skipped', 'T-SKIP', 'SKIPPED', '08:20'),
      buildQueueEntry('reserved', 'T-RES', 'RESERVED_NOT_ARRIVED', '08:30'),
      buildQueueEntry('no-time', 'T-NOTIME', 'WAITING', ''),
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
    expect(screen.queryByText('T-DONE')).not.toBeInTheDocument();
    expect(screen.queryByText('T-SKIP')).not.toBeInTheDocument();

    const bodyRows = screen.getAllByRole('row').slice(1);
    expect(bodyRows.map((row) => within(row).getAllByRole('cell')[0]?.textContent)).toEqual([
      'T-EARLY',
      'T-RES',
      'T-MID',
      'T-LATE',
      'T-NOTIME',
    ]);
  });

  it('bỏ lượt đã xong khỏi danh sách đang xử lý và giữ nguyên thứ tự với mốc thời gian thiếu', () => {
    const entries: QueueEntry[] = [
      buildQueueEntry('a', 'A', 'WAITING', ''),
      buildQueueEntry('b', 'B', 'IN_PROGRESS', '08:00'),
      buildQueueEntry('c', 'C', 'DONE', '07:00'),
    ];

    expect(filterActiveQueueEntries(entries).map((entry) => entry.id)).toEqual(['a', 'b']);
    expect(sortQueueEntriesByCheckedInAt(entries).map((entry) => entry.id)).toEqual([
      'c',
      'b',
      'a',
    ]);
  });
});

describe('Lịch hẹn sắp tới — A2', () => {
  it('sắp theo giờ hẹn tăng dần, kể cả khi chỉ có time fallback', () => {
    const appointments = [
      { id: 'late', scheduledAt: '2026-12-02T10:30:00+07:00', time: '10:30' },
      { id: 'morning', scheduledAt: '2026-12-02T08:00:00+07:00', time: '08:00' },
      { id: 'time-only', scheduledAt: null, time: '09:15' },
      { id: 'missing', scheduledAt: null, time: '' },
    ];

    expect(sortByScheduledAt(appointments).map((appointment) => appointment.id)).toEqual([
      'morning',
      'time-only',
      'late',
      'missing',
    ]);
  });
});
