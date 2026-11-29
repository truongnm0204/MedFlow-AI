import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/shared/lib/axios';

import { checkInScheduledPatient } from '../api/reception.api';
import { CheckInModal } from '../components/checkin-modal';
import type { ScheduledCheckInAppointment } from '../types/checkin.types';

vi.mock('@/shared/lib/axios', () => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn(),
  },
}));

const mockAppointment: ScheduledCheckInAppointment = {
  id: 'ap-001',
  appointmentCode: 'APT-2026-0012',
  patientCode: 'BN-2026-0018',
  patientName: 'Đỗ Gia Huy',
  gender: 'MALE',
  birthYear: 1990,
  identityCard: '001090012345',
  phoneNumber: '0912345678',
  doctorName: 'BS. CKII Trần Khánh',
  department: 'Nội tổng quát',
  roomName: 'P.102',
  time: '09:00',
  date: '2026-11-30',
  status: 'BOOKED',
};

function fillRequiredCheckInFields() {
  fireEvent.change(screen.getByLabelText(/Lý do đến khám hôm nay/i), {
    target: { value: 'Tái khám huyết áp định kỳ' },
  });
  fireEvent.click(
    screen.getByRole('checkbox', {
      name: /Đã đối chiếu thông tin CCCD \/ VNeID trùng khớp/i,
    }),
  );
}

describe('Visit purpose on reception visit creation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders the four visit purpose options and reveals the follow-up visit link', () => {
    render(
      <CheckInModal
        isOpen={true}
        onClose={vi.fn()}
        appointment={mockAppointment}
        onSubmit={vi.fn()}
      />,
    );

    const select = screen.getByLabelText(/Mục đích lượt khám/i);
    expect(select).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Khám lần đầu' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Tái khám' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Khám sức khỏe' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Tư vấn' })).toBeInTheDocument();

    expect(screen.queryByLabelText(/Mã lượt khám cũ/i)).not.toBeInTheDocument();
    fireEvent.change(select, { target: { value: 'FOLLOW_UP' } });
    expect(screen.getByLabelText(/Mã lượt khám cũ/i)).toBeInTheDocument();
  });

  it('submits FOLLOW_UP with the prior visit id', async () => {
    const onSubmit = vi.fn().mockResolvedValue({
      visitId: '12',
      visitCode: 'VIS-TEST-0012',
      ticketNo: 'A018',
      patientName: mockAppointment.patientName,
      roomName: mockAppointment.roomName,
      doctorName: mockAppointment.doctorName,
      checkedInAt: '09:20',
      nextStepInstructions: [],
    });

    render(
      <CheckInModal
        isOpen={true}
        onClose={vi.fn()}
        appointment={mockAppointment}
        onSubmit={onSubmit}
      />,
    );

    fillRequiredCheckInFields();
    fireEvent.change(screen.getByLabelText(/Mục đích lượt khám/i), {
      target: { value: 'FOLLOW_UP' },
    });
    fireEvent.change(screen.getByLabelText(/Mã lượt khám cũ/i), {
      target: { value: '1024' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Xác nhận Check-in & Cấp STT/i }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          visitPurpose: 'FOLLOW_UP',
          followUpOfVisitId: 1024,
        }),
      );
    });
  });

  it('maps FOLLOW_UP to the check-in payload with the prior visit id', async () => {
    vi.mocked(apiClient.post).mockResolvedValue({
      data: {
        visitId: 12,
        visitCode: 'VIS-TEST-0012',
        ticketNo: 'A018',
        queueNumber: 18,
        priority: 'NORMAL',
        patientCode: mockAppointment.patientCode,
        patientName: mockAppointment.patientName,
        departmentName: mockAppointment.department,
        roomName: mockAppointment.roomName,
        doctorName: mockAppointment.doctorName,
        waitingCountBefore: 3,
        estimatedWaitMinutes: 15,
        checkedInAt: '09:20',
        nextStepInstructions: [],
        visitPurpose: 'FOLLOW_UP',
        followUpOfVisitId: 88,
      },
    });

    const result = await checkInScheduledPatient('APT-2026-0012', {
      reasonForVisit: 'Tái khám huyết áp định kỳ',
      isIdentityVerified: true,
      isInsuranceVerified: false,
      priority: 'NORMAL',
      visitPurpose: 'FOLLOW_UP',
      followUpOfVisitId: 88,
    });

    expect(apiClient.post).toHaveBeenCalledWith(
      '/reception/appointments/APT-2026-0012/check-in',
      expect.objectContaining({
        visitPurpose: 'FOLLOW_UP',
        followUpOfVisitId: 88,
      }),
    );
    expect(result.visitPurpose).toBe('FOLLOW_UP');
    expect(result.followUpOfVisitId).toBe(88);
  });

  it('omits visit purpose fields from the check-in payload when not selected', async () => {
    vi.mocked(apiClient.post).mockResolvedValue({
      data: {
        visitId: 12,
        visitCode: 'VIS-TEST-0012',
        ticketNo: 'A018',
        queueNumber: 18,
        priority: 'NORMAL',
        patientCode: mockAppointment.patientCode,
        patientName: mockAppointment.patientName,
        departmentName: mockAppointment.department,
        roomName: mockAppointment.roomName,
        doctorName: mockAppointment.doctorName,
        waitingCountBefore: 3,
        estimatedWaitMinutes: 15,
        checkedInAt: '09:20',
        nextStepInstructions: [],
      },
    });

    await checkInScheduledPatient('APT-2026-0012', {
      reasonForVisit: 'Tái khám huyết áp định kỳ',
      isIdentityVerified: true,
      isInsuranceVerified: false,
      priority: 'NORMAL',
    });

    const body = vi.mocked(apiClient.post).mock.calls[0]?.[1] as Record<string, unknown>;
    expect(body).not.toHaveProperty('visitPurpose');
    expect(body).not.toHaveProperty('followUpOfVisitId');
  });
});
