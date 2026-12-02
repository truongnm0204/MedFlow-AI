import { afterEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/shared/lib/axios';

import { checkInScheduledPatient } from '../api/reception.api';
import {
  isChildUnderSix,
  isElevatedPriority,
  PRIORITY_LABELS,
  PRIORITY_VALUES,
} from '@/shared/lib/priority';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('priority contract A2', () => {
  it('labels all 7 machine-readable priority values in Vietnamese', () => {
    expect(PRIORITY_VALUES).toEqual([
      'NORMAL',
      'ELDERLY',
      'PREGNANT',
      'CHILD_UNDER_6',
      'DISABLED_SEVERE',
      'DISABLED_VERY_SEVERE',
      'MERITORIOUS',
    ]);
    expect(PRIORITY_LABELS).toEqual({
      NORMAL: 'Bình thường',
      ELDERLY: 'Người cao tuổi',
      PREGNANT: 'Phụ nữ có thai',
      CHILD_UNDER_6: 'Trẻ em dưới 6 tuổi',
      DISABLED_SEVERE: 'Người khuyết tật nặng',
      DISABLED_VERY_SEVERE: 'Người khuyết tật đặc biệt nặng',
      MERITORIOUS: 'Người có công với cách mạng',
    });
  });

  it('treats every group except NORMAL as elevated', () => {
    for (const priority of PRIORITY_VALUES) {
      expect(isElevatedPriority(priority)).toBe(priority !== 'NORMAL');
    }
  });

  it('detects patients under 6 by birth year', () => {
    expect(isChildUnderSix(2021, 2026)).toBe(true);
    expect(isChildUnderSix(2020, 2026)).toBe(false);
    expect(isChildUnderSix(undefined, 2026)).toBe(false);
    expect(isChildUnderSix(null, 2026)).toBe(false);
  });

  it('sends the machine-readable priority and verification flag for check-in', async () => {
    vi.spyOn(apiClient, 'post').mockResolvedValueOnce({
      data: {
        visitId: 12,
        visitCode: 'VIS-TEST-0012',
        ticketNo: 'A018',
        queueNumber: 18,
        priority: 'MERITORIOUS',
        patientCode: 'BN-2024-0018',
        patientName: 'Đỗ Gia Huy',
        departmentName: 'Nội tổng quát',
        roomName: 'P.102',
        doctorName: 'BS. CKII Trần Khánh',
        waitingCountBefore: 3,
        estimatedWaitMinutes: 15,
        checkedInAt: '09:20',
        nextStepInstructions: [],
      },
    });

    const result = await checkInScheduledPatient('APT-2024-0012', {
      reasonForVisit: 'Tái khám định kỳ',
      isIdentityVerified: true,
      priority: 'MERITORIOUS',
      priorityVerificationConfirmed: true,
    });

    expect(apiClient.post).toHaveBeenCalledWith(
      '/reception/appointments/APT-2024-0012/check-in',
      expect.objectContaining({
        priority: 'MERITORIOUS',
        priorityVerificationConfirmed: true,
      }),
    );
    expect(result.priority).toBe('MERITORIOUS');

    vi.mocked(apiClient.post).mockResolvedValueOnce({
      data: {
        visitId: 13,
        visitCode: 'VIS-TEST-0013',
        ticketNo: 'A019',
        queueNumber: 19,
        priority: 'NORMAL',
        patientCode: 'BN-2024-0019',
        patientName: 'Lê Thị Hoa',
        departmentName: 'Nội tổng quát',
        roomName: 'P.102',
        doctorName: 'BS. CKII Trần Khánh',
        waitingCountBefore: 4,
        estimatedWaitMinutes: 20,
        checkedInAt: '09:25',
        nextStepInstructions: [],
      },
    });

    await checkInScheduledPatient('APT-2024-0013', {
      reasonForVisit: 'Khám sức khỏe định kỳ',
      isIdentityVerified: true,
      priority: 'NORMAL',
      priorityVerificationConfirmed: false,
    });

    expect(apiClient.post).toHaveBeenLastCalledWith(
      '/reception/appointments/APT-2024-0013/check-in',
      expect.objectContaining({
        priority: 'NORMAL',
        priorityVerificationConfirmed: false,
      }),
    );
  });
});
