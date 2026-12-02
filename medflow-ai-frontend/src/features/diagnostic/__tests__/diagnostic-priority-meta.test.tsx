import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { PRIORITY_LABELS, PRIORITY_VALUES } from '@/shared/lib/priority';

import { DiagnosticPatientReceiveTable } from '../components/diagnostic-patient-receive-table';
import type { DiagnosticPatientReceiveItemDto } from '../types/diagnostic.types';

function buildItem(
  overrides: Partial<DiagnosticPatientReceiveItemDto>,
): DiagnosticPatientReceiveItemDto {
  return {
    orderId: 1,
    orderCode: 'CLS-TEST-1',
    visitId: 1,
    visitCode: 'VIS-TEST-1',
    visitStatus: 'IN_PROGRESS',
    patient: {
      patientId: 1,
      patientCode: 'BN-TEST',
      fullName: 'Bệnh nhân Test',
      gender: 'Nam',
      age: 30,
      dob: '1996-01-01',
      phone: null,
      allergies: null,
    },
    orderingDoctorName: 'BS. Test',
    serviceId: 1,
    serviceCode: 'XN-01',
    serviceName: 'Xét nghiệm máu',
    category: 'LABORATORY',
    departmentName: 'Khoa Xét nghiệm',
    specialtyName: 'Huyết học',
    unitPrice: 100000,
    requiresResultVerification: false,
    priority: 'NORMAL',
    status: 'CONFIRMED',
    requiredForConclusion: false,
    instruction: null,
    orderedAt: '08:00',
    isAdditionalOrder: false,
    orderSequenceNo: 1,
    canReceive: true,
    stateVersion: 1,
    ...overrides,
  } as DiagnosticPatientReceiveItemDto;
}

function renderItem(item: DiagnosticPatientReceiveItemDto) {
  return render(
    <DiagnosticPatientReceiveTable
      items={[item]}
      selectedBatchIds={[]}
      onSelectOrder={() => undefined}
      onToggleBatchOrder={() => undefined}
      onToggleAllEligible={() => undefined}
    />,
  );
}

describe('DiagnosticPatientReceiveTable clinical priority meta', () => {
  it.each(PRIORITY_VALUES)(
    'renders the %s clinical priority label without crashing',
    (priority) => {
      renderItem(buildItem({ effectiveClinicalPriority: priority }));

      expect(screen.getByText(PRIORITY_LABELS[priority])).toBeInTheDocument();
    },
  );

  it('falls back to the raw clinical priority code when the value is unknown', () => {
    renderItem(buildItem({ effectiveClinicalPriority: 'FUTURE_PRIORITY' }));

    expect(screen.getByText('FUTURE_PRIORITY')).toBeInTheDocument();
  });
});
