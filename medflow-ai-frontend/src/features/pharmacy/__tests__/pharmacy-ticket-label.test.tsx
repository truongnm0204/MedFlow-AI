import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { toQueueItem } from '../api/dispense-workbench.normalizers';
import { queueItemRawSchema } from '../api/dispense-workbench.schemas';
import { pharmacyTicketLabel, isRealPharmacyTicket } from '../dispense-workbench.logic';
import { PharmacyQueueTable } from '../components/pharmacy-queue-table';
import { toPrescriptionQueueEntry } from '../dispense-queue.mapper';

/** Raw queue item tối thiểu đúng contract BE (queueItemRawSchema). */
function buildRawQueueItem(overrides: Record<string, unknown>) {
  const raw = {
    prescriptionId: 1,
    prescriptionCode: 'RX-001',
    patientName: 'Nguyễn Văn A',
    patientCode: 'BN-001',
    age: 30,
    visitId: 1,
    visitCode: 'VIS-001',
    prescribingDoctor: 'BS. Test',
    departmentRoom: 'PK-101',
    prescribedAt: null,
    itemCount: 2,
    payment: { status: 'UNPAID', total: 150000, paid: 0, unpaid: 150000 },
    queueEntryId: 'Q-001',
    queueNumber: null,
    ticketNo: null,
    status: 'PENDING',
    reservationExpiresAt: null,
    isHoldExpired: false,
    canCollectPayment: true,
    canPrepare: false,
    canDispense: false,
    blockedReasonCode: null,
    blockedReasonMessage: null,
    steps: [],
    priority: null,
    manualPriority: null,
    queueStatus: null,
    isClosed: null,
    queueDate: null,
    isToday: null,
    closedReason: null,
    needsNewTicket: null,
    presenceStatus: null,
    ...overrides,
  };
  const parsed = queueItemRawSchema.safeParse(raw);
  if (!parsed.success) throw new Error('raw queue item không hợp lệ');
  return parsed.data;
}

describe('pharmacyTicketLabel — nhãn cột STT nhà thuốc theo trạng thái thật', () => {
  it('có ticketNo -> giữ nguyên P###', () => {
    expect(pharmacyTicketLabel('P021', 'PAID')).toBe('P021');
    expect(pharmacyTicketLabel('P021', 'UNPAID')).toBe('P021');
  });

  it('không ticketNo + PAID -> Chưa cấp số', () => {
    expect(pharmacyTicketLabel(null, 'PAID')).toBe('Chưa cấp số');
    expect(pharmacyTicketLabel('', 'PAID')).toBe('Chưa cấp số');
    expect(pharmacyTicketLabel('  ', 'paid')).toBe('Chưa cấp số');
  });

  it('không ticketNo + chưa thu tiền -> Chưa thu tiền', () => {
    expect(pharmacyTicketLabel(null, 'UNPAID')).toBe('Chưa thu tiền');
    expect(pharmacyTicketLabel(null, 'PARTIAL')).toBe('Chưa thu tiền');
    expect(pharmacyTicketLabel(null, 'UNPRICED')).toBe('Chưa thu tiền');
    expect(pharmacyTicketLabel(null, null)).toBe('Chưa thu tiền');
    expect(pharmacyTicketLabel(null, undefined)).toBe('Chưa thu tiền');
  });

  it('isRealPharmacyTicket chỉ true với số vé thật, không phải nhãn trạng thái', () => {
    expect(isRealPharmacyTicket('P021')).toBe(true);
    expect(isRealPharmacyTicket('PHA-005')).toBe(true);
    expect(isRealPharmacyTicket('Chưa cấp số')).toBe(false);
    expect(isRealPharmacyTicket('Chưa thu tiền')).toBe(false);
    expect(isRealPharmacyTicket(null)).toBe(false);
  });
});

describe('toQueueItem — cột STT resolve theo payment.status của BE', () => {
  it('ticketNo null + payment UNPAID -> Chưa thu tiền', () => {
    const item = toQueueItem(
      buildRawQueueItem({
        ticketNo: null,
        payment: { status: 'UNPAID', total: 150000, paid: 0, unpaid: 150000 },
      }),
    );
    expect(item.ticketNo).toBe('Chưa thu tiền');
  });

  it('ticketNo null + payment PAID -> Chưa cấp số', () => {
    const item = toQueueItem(
      buildRawQueueItem({
        ticketNo: null,
        payment: { status: 'PAID', total: 220000, paid: 220000, unpaid: 0 },
      }),
    );
    expect(item.ticketNo).toBe('Chưa cấp số');
  });

  it('có ticketNo -> giữ nguyên P### bất kể payment', () => {
    const item = toQueueItem(buildRawQueueItem({ ticketNo: 'P021' }));
    expect(item.ticketNo).toBe('P021');
  });
});

describe('PharmacyQueueTable — cột STT qua mapper từ queue item', () => {
  function entryFromRaw(overrides: Record<string, unknown>) {
    return toPrescriptionQueueEntry(toQueueItem(buildRawQueueItem(overrides)), 'ALL');
  }

  it('entry chưa thanh toán & không ticketNo hiện "Chưa thu tiền"', () => {
    render(
      <PharmacyQueueTable
        entries={[
          entryFromRaw({
            ticketNo: null,
            payment: { status: 'UNPAID', total: 150000, paid: 0, unpaid: 150000 },
          }),
        ]}
      />,
    );
    expect(screen.getByText('Chưa thu tiền')).toBeInTheDocument();
  });

  it('entry đã thanh toán & không ticketNo hiện "Chưa cấp số"', () => {
    render(
      <PharmacyQueueTable
        entries={[
          entryFromRaw({
            ticketNo: null,
            payment: { status: 'PAID', total: 220000, paid: 220000, unpaid: 0 },
          }),
        ]}
      />,
    );
    expect(screen.getByText('Chưa cấp số')).toBeInTheDocument();
  });

  it('entry có ticketNo P021 hiện "P021"', () => {
    render(<PharmacyQueueTable entries={[entryFromRaw({ ticketNo: 'P021' })]} />);
    expect(screen.getByText('P021')).toBeInTheDocument();
  });

  it('render đồng thời 3 trạng thái STT trong một bảng', () => {
    render(
      <PharmacyQueueTable
        entries={[
          entryFromRaw({
            prescriptionCode: 'RX-UNPAID',
            queueEntryId: 'Q-UNPAID',
            ticketNo: null,
            payment: { status: 'UNPAID', total: 150000, paid: 0, unpaid: 150000 },
          }),
          entryFromRaw({
            prescriptionCode: 'RX-PAID',
            queueEntryId: 'Q-PAID',
            ticketNo: null,
            payment: { status: 'PAID', total: 220000, paid: 220000, unpaid: 0 },
          }),
          entryFromRaw({
            prescriptionCode: 'RX-TICKET',
            queueEntryId: 'Q-TICKET',
            ticketNo: 'P021',
            payment: { status: 'PAID', total: 220000, paid: 220000, unpaid: 0 },
          }),
        ]}
      />,
    );

    expect(screen.getByText('Chưa thu tiền')).toBeInTheDocument();
    expect(screen.getByText('Chưa cấp số')).toBeInTheDocument();
    expect(screen.getByText('P021')).toBeInTheDocument();
  });
});
