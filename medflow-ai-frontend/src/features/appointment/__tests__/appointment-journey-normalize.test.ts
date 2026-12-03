import { describe, expect, it } from 'vitest';

import type { AppointmentJourneyDto } from '../types/appointment-journey.types';
import { normalizeAppointmentJourney } from '../utils/appointment-journey-normalize';

const BASE_JOURNEY: AppointmentJourneyDto = {
  visitCode: 'VIS-2026-1202-001',
  visitStatus: 'WAITING_CONSULTATION',
  currentStep: 'WAITING_CONSULTATION',
};

describe('normalizeAppointmentJourney — additive fields', () => {
  it('giữ nguyên payload đầy đủ gồm queuePosition, diagnostics, results, followUp', () => {
    const result = normalizeAppointmentJourney({
      ...BASE_JOURNEY,
      queuePosition: {
        ticketNo: 'A012',
        status: 'WAITING',
        roomName: 'Phòng khám Nội 102',
        roomLocation: 'Tầng 1 - Khu A',
        waitingAhead: 3,
        servicePointId: 12,
      },
      pendingDiagnostics: [
        {
          orderCode: 'DIA-801',
          serviceName: 'Xét nghiệm máu',
          requiresFasting: true,
          totalAmount: 150000,
          slipUrl: '/patient/slips/DIA-801',
          queueEntryId: 77,
          ticketNo: ' A012 ',
          queueStatus: ' WAITING ',
          waitingAhead: 3,
          servicePointId: 12,
        },
      ],
      pendingResults: [
        {
          orderCode: 'DIA-901',
          serviceName: 'X-quang ngực',
          roomName: 'Phòng X-quang',
          roomLocation: 'Tầng 1',
          expectedAt: '2026-12-03T02:00:00Z',
        },
      ],
      followUp: { date: '2026-12-10', doctorName: 'BS. An', bookingUrl: '/appointments/book' },
      medicalRecordId: 99,
    });

    expect(result.queuePosition).toEqual({
      ticketNo: 'A012',
      status: 'WAITING',
      roomName: 'Phòng khám Nội 102',
      roomLocation: 'Tầng 1 - Khu A',
      waitingAhead: 3,
      servicePointId: 12,
    });
    expect(result.pendingDiagnostics?.[0]).toMatchObject({
      requiresFasting: true,
      totalAmount: 150000,
      slipUrl: '/patient/slips/DIA-801',
      queueEntryId: 77,
      ticketNo: 'A012',
      queueStatus: 'WAITING',
      waitingAhead: 3,
      servicePointId: 12,
    });
    expect(result.pendingResults?.[0]).toMatchObject({
      roomName: 'Phòng X-quang',
      roomLocation: 'Tầng 1',
      expectedAt: '2026-12-03T02:00:00Z',
    });
    expect(result.followUp).toEqual({
      date: '2026-12-10',
      doctorName: 'BS. An',
      bookingUrl: '/appointments/book',
    });
    expect(result.medicalRecordId).toBe(99);
  });

  it('payload cũ thiếu field additive vẫn chạy và trả null', () => {
    const result = normalizeAppointmentJourney(BASE_JOURNEY);

    expect(result.queuePosition).toBeNull();
    expect(result.followUp).toBeNull();
    expect(result.medicalRecordId).toBeNull();
    expect(result.pendingDiagnostics).toBeNull();
    expect(result.pendingResults).toBeNull();
  });

  it('field sai kiểu hoặc null trả null thay vì bịa dữ liệu', () => {
    const rawPayload: unknown = {
      ...BASE_JOURNEY,
      queuePosition: {
        ticketNo: 123,
        status: 'WAITING',
        roomName: null,
        roomLocation: undefined,
        waitingAhead: '3',
        servicePointId: '12',
      },
      pendingDiagnostics: [
        {
          orderCode: 'DIA-801',
          requiresFasting: 'yes',
          totalAmount: '150000',
          slipUrl: 42,
          queueEntryId: -1,
          ticketNo: 123,
          queueStatus: 7,
          waitingAhead: -3,
          servicePointId: 1.5,
        },
        'rác',
      ],
      pendingResults: [
        { orderCode: 'DIA-901', roomName: 5, roomLocation: null, expectedAt: 123 },
        null,
      ],
      followUp: { date: '10/12/2026', doctorName: 9, bookingUrl: 7 },
      medicalRecordId: '99',
    };
    const result = normalizeAppointmentJourney(rawPayload as AppointmentJourneyDto);

    expect(result.queuePosition).toEqual({
      ticketNo: null,
      status: 'WAITING',
      roomName: null,
      roomLocation: null,
      waitingAhead: null,
      servicePointId: null,
    });
    expect(result.pendingDiagnostics).toHaveLength(1);
    expect(result.pendingDiagnostics?.[0]).toMatchObject({
      requiresFasting: null,
      totalAmount: null,
      slipUrl: null,
      queueEntryId: null,
      ticketNo: null,
      queueStatus: null,
      waitingAhead: null,
      servicePointId: null,
    });
    expect(result.pendingResults).toHaveLength(1);
    expect(result.pendingResults?.[0]).toMatchObject({
      roomName: null,
      roomLocation: null,
      expectedAt: null,
    });
    expect(result.followUp).toBeNull();
    expect(result.medicalRecordId).toBeNull();
  });

  it('queue CLS: giữ số 0, bỏ field lạ và không suy STT từ orderId', () => {
    const result = normalizeAppointmentJourney({
      ...BASE_JOURNEY,
      pendingDiagnostics: [
        {
          orderId: 999999,
          orderCode: 'DIA-810',
          serviceName: 'Điện tim',
          queueEntryId: 0,
          ticketNo: '   ',
          queueStatus: null,
          waitingAhead: 0,
          servicePointId: 0,
          unknownField: 'bỏ qua',
        },
      ],
    } as unknown as AppointmentJourneyDto);

    const diagnostic = result.pendingDiagnostics?.[0];
    expect(diagnostic).toMatchObject({
      orderId: 999999,
      queueEntryId: 0,
      ticketNo: null,
      queueStatus: null,
      waitingAhead: 0,
      servicePointId: 0,
    });
    expect(diagnostic).not.toHaveProperty('unknownField');
  });

  it('payment: đọc đúng tổng BE, stage lạ -> null và bỏ khoản phí rác', () => {
    const rawPayload = {
      ...BASE_JOURNEY,
      payment: {
        stage: 'SOME_FUTURE_STAGE',
        charges: [
          {
            chargeId: 11,
            chargeType: 'DIAGNOSTIC',
            serviceName: 'Xét nghiệm máu',
            amount: 200000,
            paidAmount: 50000,
            outstandingAmount: 150000,
            status: 'PARTIAL',
            canPayByQr: true,
          },
          { chargeId: '12', chargeType: 'DIAGNOSTIC' },
          { chargeId: 13, serviceName: 'Thiếu chargeType' },
          'rác',
        ],
        totalAmount: 200000,
        paidAmount: 50000,
        outstandingAmount: 150000,
        qrAvailable: 'yes',
        qrEndpoint: '/api/v1/visits/VIS-1/payments/qr',
        reason: 42,
      },
    } as unknown as AppointmentJourneyDto;

    const result = normalizeAppointmentJourney(rawPayload);

    expect(result.payment).toEqual({
      stage: null,
      charges: [
        {
          chargeId: 11,
          chargeType: 'DIAGNOSTIC',
          serviceName: 'Xét nghiệm máu',
          amount: 200000,
          paidAmount: 50000,
          outstandingAmount: 150000,
          status: 'PARTIAL',
          canPayByQr: true,
        },
      ],
      totalAmount: 200000,
      paidAmount: 50000,
      outstandingAmount: 150000,
      qrAvailable: false,
      qrEndpoint: '/api/v1/visits/VIS-1/payments/qr',
      reason: null,
    });
  });

  it('payment thiếu/sai kiểu -> null hoặc mảng rỗng, không crash', () => {
    const missing = normalizeAppointmentJourney(BASE_JOURNEY);
    expect(missing.payment).toBeNull();

    const garbage = normalizeAppointmentJourney({
      ...BASE_JOURNEY,
      payment: 'rác',
    } as unknown as AppointmentJourneyDto);
    expect(garbage.payment).toBeNull();

    const emptyObject = normalizeAppointmentJourney({
      ...BASE_JOURNEY,
      payment: {},
    } as unknown as AppointmentJourneyDto);
    expect(emptyObject.payment).toMatchObject({
      stage: null,
      charges: [],
      outstandingAmount: 0,
      qrAvailable: false,
    });
  });
});
