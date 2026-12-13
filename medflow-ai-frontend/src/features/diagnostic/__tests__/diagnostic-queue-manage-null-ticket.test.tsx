import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { DiagnosticQueueManageTable } from '../components/diagnostic-queue-manage-table';
import type { DiagnosticQueueEntryItemDto } from '../types/diagnostic.types';

const NULL_TICKET_ENTRY = {
  id: 'QE-00009990',
  queueEntryId: 9990,
  formattedQueueEntryId: 'QE-00009990',
  queueNumber: 0,
  ticketNo: null,
  servingOrder: 1,
  queueDate: '2026-12-13',
  queueType: 'WALK_IN',
  status: 'WAITING',
  statusLabel: 'Chờ tiếp nhận',
  presenceStatus: 'PRESENT',
  presenceStatusLabel: 'Có mặt',
  arrivalClass: 'WALK_IN',
  clinicalPriority: 'NORMAL',
  priority: 'NORMAL',
  priorityLabel: 'Bình thường',
  stateVersion: 1,
  isEligible: false,
  ineligibleReason: null,
  blockedReason: null,
  estimatedWaitMinutes: 0,
  estimatedWaitLabel: '—',
  orderCode: 'CLS-2026-9990',
  orderStatus: 'CONFIRMED',
  orderStatusLabel: 'Đã xác nhận',
  requiredForConclusion: false,
  visitId: 1,
  visitCode: 'VIS-1',
  visitStatus: 'IN_PROGRESS',
  patientId: 1,
  patientCode: 'BN-1',
  patientName: 'Bệnh nhân chưa xếp số',
  patientGender: 'MALE',
  patientGenderLabel: 'Nam',
  patientAge: 30,
  serviceId: 1,
  serviceCode: 'XN-MAU',
  serviceName: 'Xét nghiệm máu',
  category: 'LABORATORY',
  categoryLabel: 'Xét nghiệm',
  departmentId: null,
  departmentName: 'Khoa Xét nghiệm',
  specialtyId: null,
  specialtyName: 'Xét nghiệm',
  orderingDoctorName: 'BS. Lê',
  servicePointId: 201,
  formattedServicePointId: 'SP-201',
  servicePointName: 'Điểm XN 1',
  roomId: 21,
  roomCode: 'P.XN-201',
  roomName: 'Phòng XN 201',
  hasResult: false,
  isResultFinalized: false,
  resultStatus: 'NONE',
  allowedTargetStatuses: [],
  canReceive: false,
  canCall: false,
  canStart: false,
  canComplete: false,
  canSkip: false,
  canRestore: false,
  canCancel: false,
  allowedActions: [],
} satisfies DiagnosticQueueEntryItemDto;

const TICKETED_ENTRY: DiagnosticQueueEntryItemDto = {
  ...NULL_TICKET_ENTRY,
  id: 'QE-00009991',
  queueEntryId: 9991,
  formattedQueueEntryId: 'QE-00009991',
  queueNumber: 19,
  ticketNo: 'C019',
  servingOrder: 2,
  orderCode: 'CLS-2026-9991',
};

function renderTable(entries: DiagnosticQueueEntryItemDto[], selectedEntryId?: string | null) {
  return render(
    <DiagnosticQueueManageTable
      entries={entries}
      selectedEntryId={selectedEntryId}
      hasManagePermission={false}
      isMutating={false}
      onSelectEntry={vi.fn()}
      onQuickAction={vi.fn()}
    />,
  );
}

describe('DiagnosticQueueManageTable — ticketNo null', () => {
  it('renders an entry without ticket number using the fallback instead of throwing', () => {
    renderTable([NULL_TICKET_ENTRY]);

    const row = screen.getByTestId('queue-entry-row-QE-00009990');
    expect(row).toBeInTheDocument();
    expect(row).toHaveTextContent('Chưa xếp số');
    expect(row).not.toHaveTextContent('null');
  });

  it('does not throw in selection matching when ticketNo is null', () => {
    renderTable([NULL_TICKET_ENTRY, TICKETED_ENTRY], 'qe-00009990');

    expect(screen.getByTestId('queue-entry-row-QE-00009990')).toHaveClass('bg-sky-50/90');

    fireEvent.click(screen.getByTestId('queue-entry-row-QE-00009990'));
    expect(screen.getByTestId('queue-entry-row-QE-00009990')).toBeInTheDocument();
  });

  it('still matches selection by ticket number for entries that have one', () => {
    renderTable([NULL_TICKET_ENTRY, TICKETED_ENTRY], 'c019');

    expect(screen.getByTestId('queue-entry-row-QE-00009991')).toHaveClass('bg-sky-50/90');
    expect(screen.getByTestId('queue-entry-row-QE-00009990')).not.toHaveClass('bg-sky-50/90');
  });

  it('renders a readable detail action label for an entry without ticket number', () => {
    renderTable([NULL_TICKET_ENTRY]);

    expect(screen.getByRole('button', { name: /chưa xếp số/i })).toBeInTheDocument();
  });
});
