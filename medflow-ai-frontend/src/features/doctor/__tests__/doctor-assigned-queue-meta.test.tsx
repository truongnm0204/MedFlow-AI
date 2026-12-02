import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { PRIORITY_LABELS, PRIORITY_VALUES } from '@/shared/lib/priority';

import { AssignedQueueTable } from '../components/assigned-queue-table';
import type {
  AssignedPatientEntry,
  AssignedQueueStatus,
  VisitPriority,
} from '../types/doctor.types';
import { resolvePriorityMeta } from '../utils/doctor-assigned-queue-meta';

function buildEntry(overrides: Partial<AssignedPatientEntry>): AssignedPatientEntry {
  return {
    id: overrides.id ?? 'entry-1',
    queueNo: overrides.queueNo ?? 'B001',
    patientName: overrides.patientName ?? 'Bệnh nhân Test',
    patientCode: overrides.patientCode ?? 'BN-TEST',
    age: overrides.age ?? 30,
    gender: overrides.gender ?? 'Nam',
    chiefComplaint: overrides.chiefComplaint ?? 'Đau đầu',
    assignedAt: overrides.assignedAt ?? '08:00',
    priority: overrides.priority ?? 'NORMAL',
    queueType: overrides.queueType ?? 'EXAMINATION',
    status: overrides.status ?? 'WAITING',
    arrivalClass: overrides.arrivalClass ?? null,
    checkedInAt: overrides.checkedInAt ?? null,
  };
}

describe('doctor assigned-queue meta maps', () => {
  it.each(PRIORITY_VALUES)('resolves the %s priority to its Vietnamese label', (priority) => {
    expect(resolvePriorityMeta(priority)).toMatchObject({
      label: PRIORITY_LABELS[priority],
    });
  });

  it('falls back to the raw value and neutral tone for an unknown priority', () => {
    expect(resolvePriorityMeta('FUTURE_PRIORITY')).toEqual({
      label: 'FUTURE_PRIORITY',
      tone: 'slate',
    });
  });

  it('renders every priority value and the RESERVED_NOT_ARRIVED status without crashing', () => {
    const entries = PRIORITY_VALUES.map((priority, index) =>
      buildEntry({
        id: `entry-${priority}`,
        queueNo: `B00${index + 1}`,
        priority,
        status: 'RESERVED_NOT_ARRIVED',
      }),
    );

    render(<AssignedQueueTable entries={entries} />);

    expect(screen.getAllByText('Đã hẹn – chưa đến quầy')).toHaveLength(PRIORITY_VALUES.length);
    expect(screen.getByText('Thường quy')).toBeInTheDocument();
    for (const priority of PRIORITY_VALUES) {
      if (priority === 'NORMAL') continue;
      expect(screen.getByText(PRIORITY_LABELS[priority])).toBeInTheDocument();
    }
  });

  it('renders the Late Recovery clock subline only for LATE entries', () => {
    render(
      <AssignedQueueTable
        entries={[
          buildEntry({
            id: 'late',
            arrivalClass: 'LATE',
            checkedInAt: '2026-12-02T08:05:00',
          }),
          buildEntry({
            id: 'on-time',
            queueNo: 'B002',
            arrivalClass: 'ON_TIME_OR_GRACE',
            checkedInAt: '2026-12-02T08:10:00',
          }),
        ]}
      />,
    );

    expect(screen.getByText('Xếp theo giờ check-in 08:05')).toBeInTheDocument();
    expect(screen.getAllByText(/Xếp theo giờ check-in/)).toHaveLength(1);
  });

  it('renders no Late Recovery subline when arrivalClass is missing', () => {
    render(<AssignedQueueTable entries={[buildEntry({ checkedInAt: '2026-12-02T08:05:00' })]} />);

    expect(screen.queryByText(/Xếp theo giờ check-in/)).toBeNull();
  });

  it('renders unknown status and priority codes as raw text instead of crashing', () => {
    render(
      <AssignedQueueTable
        entries={[
          buildEntry({
            status: 'FUTURE_STATUS' as AssignedQueueStatus,
            priority: 'FUTURE_PRIORITY' as VisitPriority,
          }),
        ]}
      />,
    );

    expect(screen.getByText('FUTURE_STATUS')).toBeInTheDocument();
    expect(screen.getByText('FUTURE_PRIORITY')).toBeInTheDocument();
  });
});
