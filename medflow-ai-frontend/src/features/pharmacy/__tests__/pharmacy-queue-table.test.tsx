import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { PharmacyQueueTable } from '../components/pharmacy-queue-table';
import type {
  PaymentVerificationStatus,
  PrescriptionQueueEntry,
  PrescriptionQueueStatus,
} from '../types/pharmacy.types';

function buildEntry(overrides: Partial<PrescriptionQueueEntry>): PrescriptionQueueEntry {
  return {
    id: 'rx-1',
    prescriptionCode: 'RX-TEST-1',
    ticketNo: 'P001',
    patientName: 'Bệnh nhân Test',
    patientCode: 'BN-TEST',
    patientAge: 30,
    prescribingDoctor: 'BS. Test',
    departmentRoom: 'Khoa Nội (P.101)',
    prescribedAt: '08:00',
    itemCount: 2,
    fefoSummary: 'Lô A',
    paymentStatus: 'PAID_QR',
    status: 'PENDING',
    allergyNote: '',
    items: [],
    ...overrides,
  };
}

describe('PharmacyQueueTable status meta', () => {
  it('renders unknown queue and payment statuses as raw text instead of crashing', () => {
    render(
      <PharmacyQueueTable
        entries={[
          buildEntry({
            status: 'FUTURE_STATUS' as PrescriptionQueueStatus,
            paymentStatus: 'FUTURE_PAYMENT' as PaymentVerificationStatus,
          }),
        ]}
      />,
    );

    expect(screen.getByText('FUTURE_STATUS')).toBeInTheDocument();
    expect(screen.getByText('FUTURE_PAYMENT')).toBeInTheDocument();
  });

  it('renders PAID_CASH and PAID_QR badges cleanly', () => {
    render(
      <PharmacyQueueTable
        entries={[
          buildEntry({ id: 'rx-cash', prescriptionCode: 'RX-CASH', paymentStatus: 'PAID_CASH' }),
          buildEntry({ id: 'rx-qr', prescriptionCode: 'RX-QR', paymentStatus: 'PAID_QR' }),
        ]}
      />,
    );

    expect(screen.getByText('Đã thu tiền mặt')).toBeInTheDocument();
    expect(screen.getByText('Đã thanh toán QR')).toBeInTheDocument();
  });
});
