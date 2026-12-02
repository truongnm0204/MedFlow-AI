import { afterEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/shared/lib/axios';

import { checkInScheduledPatient, fetchCheckInResult } from '../api/reception.api';

const FORM = {
  reasonForVisit: 'Tái khám định kỳ',
  isIdentityVerified: true,
  priority: 'NORMAL' as const,
  priorityVerificationConfirmed: false,
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('check-in contract fix/exam-fee-gate', () => {
  it('chưa trả phí khám: ticketNo null, CHECKED_IN, cờ false và examinationFee map đủ', async () => {
    vi.spyOn(apiClient, 'post').mockResolvedValueOnce({
      data: {
        visitId: 1001,
        visitCode: 'VIS-202612-1001',
        visitStatus: 'CHECKED_IN',
        isExaminationFeePaid: false,
        examinationFee: {
          chargeId: '1001',
          amount: 200000,
          outstandingAmount: 150000,
          currency: 'vnd',
        },
        priority: 'NORMAL',
        patientCode: 'BN-000091',
        patientName: 'Trần Quốc Bảo',
        departmentName: 'Khoa Nội',
        roomName: 'Phòng 205',
        doctorName: 'BS. Nguyễn Văn Hùng',
        checkedInAt: '09:20',
        nextStepInstructions: [],
      },
    });

    const result = await checkInScheduledPatient('APT-2026-0077', FORM);

    expect(result.ticketNo).toBeNull();
    expect(result.queueNumber).toBeUndefined();
    expect(result.visitStatus).toBe('CHECKED_IN');
    expect(result.isExaminationFeePaid).toBe(false);
    expect(result.examinationFee).toEqual({
      chargeId: '1001',
      amount: 200000,
      outstandingAmount: 150000,
      currency: 'VND',
    });
  });

  it('đã trả: giữ STT + WAITING như cũ, thiếu examinationFee -> null', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValueOnce({
      data: {
        visitId: 1001,
        visitCode: 'VIS-202612-1001',
        visitStatus: 'WAITING',
        ticketNo: 'A018',
        queueNumber: 18,
        isExaminationFeePaid: true,
        priority: 'NORMAL',
        patientName: 'Trần Quốc Bảo',
        roomName: 'Phòng 205',
        doctorName: 'BS. Nguyễn Văn Hùng',
        checkedInAt: '09:20',
      },
    });

    const result = await fetchCheckInResult('APT-2026-0077');

    expect(result.ticketNo).toBe('A018');
    expect(result.queueNumber).toBe(18);
    expect(result.visitStatus).toBe('WAITING');
    expect(result.isExaminationFeePaid).toBe(true);
    expect(result.examinationFee).toBeNull();
  });

  it('response legacy thiếu field mới vẫn parse an toàn, không throw', async () => {
    vi.spyOn(apiClient, 'post').mockResolvedValueOnce({
      data: {
        visitId: 1002,
        visitCode: 'VIS-202612-1002',
        ticketNo: 'A019',
        priority: 'NORMAL',
        patientName: 'Lê Thị Hoa',
        roomName: 'Phòng 206',
        doctorName: 'BS. Lê Hoàng Nam',
        checkedInAt: '09:25',
        examinationFee: { chargeId: {}, amount: '200000', currency: 1 },
      },
    });

    const result = await checkInScheduledPatient('APT-2026-0078', FORM);

    expect(result.visitStatus).toBeNull();
    expect(result.isExaminationFeePaid).toBeNull();
    expect(result.examinationFee).toBeNull();
  });
});
