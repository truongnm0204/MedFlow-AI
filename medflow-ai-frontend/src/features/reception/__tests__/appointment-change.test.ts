import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import { describe, expect, it } from 'vitest';

import type { ScheduledCheckInAppointment } from '../types/checkin.types';
import {
  applyReassignResultToCheckIn,
  isCheckInWindowClosedError,
  isReassignableCheckInConflict,
  resolveCheckInErrorMessage,
} from '../utils/appointment-change';

const appointment: ScheduledCheckInAppointment = {
  id: '77',
  appointmentId: 77,
  appointmentCode: 'APT-2026-0077',
  patientCode: 'BN-000091',
  patientName: 'Trần Quốc Bảo',
  gender: 'MALE',
  birthYear: 1986,
  identityCard: '079******123',
  phoneNumber: '0912 345 678',
  doctorName: 'BS. Trần Văn Cũ',
  department: 'Khoa Nội',
  roomName: 'Phòng 205',
  time: '09:00 - 09:30',
  date: '2026-12-02',
  status: 'BOOKED',
};

function makeAxios409(payload: Record<string, unknown>): AxiosError {
  const config = { headers: {} } as InternalAxiosRequestConfig;
  const response: AxiosResponse = {
    data: payload,
    status: 409,
    statusText: '409',
    headers: {},
    config,
  };
  return new AxiosError('conflict', 'ERR_BAD_REQUEST_409', config, {}, response);
}

describe('isCheckInWindowClosedError', () => {
  it('nhận 409 với code CHECKIN_WINDOW_CLOSED', () => {
    const error = makeAxios409({
      code: 'CHECKIN_WINDOW_CLOSED',
      detail: 'Đã hết thời gian check-in cho lịch hẹn này. Cửa sổ check-in đóng lúc 10:00.',
    });
    expect(isCheckInWindowClosedError(error)).toBe(true);
  });

  it('không nhận status khác 409 hoặc code khác', () => {
    const wrongStatus = makeAxios409({ code: 'CHECKIN_WINDOW_CLOSED' });
    Object.defineProperty(wrongStatus, 'response', {
      value: { ...wrongStatus.response, status: 400 },
    });
    expect(isCheckInWindowClosedError(wrongStatus)).toBe(false);

    expect(isCheckInWindowClosedError(makeAxios409({ code: 'CHECKIN_TOO_EARLY' }))).toBe(false);
    expect(isCheckInWindowClosedError(makeAxios409({ detail: 'hết giờ check-in' }))).toBe(false);
    expect(isCheckInWindowClosedError(new Error('boom'))).toBe(false);
  });
});

describe('resolveCheckInErrorMessage — CHECKIN_WINDOW_CLOSED', () => {
  const error = makeAxios409({
    code: 'CHECKIN_WINDOW_CLOSED',
    detail: 'Đã hết thời gian check-in cho lịch hẹn này. Cửa sổ check-in đóng lúc 10:00.',
  });

  it('có checkInClosesAt → thông điệp kèm giờ đóng HH:mm', () => {
    const message = resolveCheckInErrorMessage(error, {
      ...appointment,
      checkInClosesAt: '2026-12-02T10:00:00+07:00',
    });
    expect(message).toBe(
      'Đã hết thời gian check-in cho lịch hẹn này. Cửa sổ check-in đã đóng lúc 10:00.',
    );
  });

  it('thiếu checkInClosesAt → fallback slotEndsAt', () => {
    const message = resolveCheckInErrorMessage(error, {
      ...appointment,
      checkInClosesAt: null,
      slotEndsAt: '2026-12-02T09:30:00+07:00',
    });
    expect(message).toBe(
      'Đã hết thời gian check-in cho lịch hẹn này. Cửa sổ check-in đã đóng lúc 09:30.',
    );
  });

  it('thiếu cả hai → bỏ câu giờ', () => {
    const message = resolveCheckInErrorMessage(error, {
      ...appointment,
      checkInClosesAt: null,
      slotEndsAt: null,
    });
    expect(message).toBe('Đã hết thời gian check-in cho lịch hẹn này.');
  });
});

describe('isReassignableCheckInConflict — CHECKIN_WINDOW_CLOSED', () => {
  it('409 code CHECKIN_WINDOW_CLOSED được coi là cần đổi ca/huỷ', () => {
    const error = makeAxios409({
      code: 'CHECKIN_WINDOW_CLOSED',
      detail: 'Đã hết thời gian check-in cho lịch hẹn này.',
    });
    expect(isReassignableCheckInConflict(error)).toBe(true);
  });
});

describe('applyReassignResultToCheckIn — xoá cửa sổ check-in cũ', () => {
  it('xoá checkInClosesAt/checkInWindowClosed cùng lateAfter/slotEndsAt/checkInOpensAt', () => {
    const source: ScheduledCheckInAppointment = {
      ...appointment,
      lateAfter: '2026-12-02T09:10:00',
      slotEndsAt: '2026-12-02T09:30:00',
      checkInOpensAt: '2026-12-02T08:45:00',
      checkInClosesAt: '2026-12-02T09:30:00',
      checkInWindowClosed: true,
    };

    const updated = applyReassignResultToCheckIn(source, {
      appointmentId: 77,
      appointmentCode: 'APT-2026-0077',
      newAppointmentId: 88,
      newAppointmentCode: 'APT-2026-0088',
      startsAt: '2026-12-02T10:15:00',
      timeRange: '10:15 - 10:45',
      slot: {
        slotId: 12,
        doctorId: 5,
        doctorName: 'BS. CKII Nguyễn Văn A',
        roomCode: 'P201',
        roomName: 'Phòng 201',
        startsAt: '2026-12-02T10:15:00',
        timeRange: '10:15 - 10:45',
        startTimeLabel: '10:15',
        shift: 'MORNING',
        remainingSlots: 2,
      },
    } as never);

    expect(updated.lateAfter).toBeUndefined();
    expect(updated.slotEndsAt).toBeUndefined();
    expect(updated.checkInOpensAt).toBeUndefined();
    expect(updated.checkInClosesAt).toBeUndefined();
    expect(updated.checkInWindowClosed).toBeUndefined();
  });
});
