import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/shared/lib/axios';

import { checkInScheduledPatient } from '../api/reception.api';
import { CheckInModal } from '../components/checkin-modal';
import { CheckInResultContent } from '../components/checkin-result-modal';
import type { CheckInSuccessResult, ScheduledCheckInAppointment } from '../types/checkin.types';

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

  it('renders the four visit purpose options and never an editable follow-up visit id', () => {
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

    // Backend auto-links FOLLOW_UP to the patient's latest completed visit; the
    // form never lets staff type a prior visit id.
    fireEvent.change(select, { target: { value: 'FOLLOW_UP' } });
    expect(screen.queryByLabelText(/Mã lượt khám cũ/i)).not.toBeInTheDocument();
  });

  it('submits FOLLOW_UP with only visitPurpose (no followUpOfVisitId field)', async () => {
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

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <CheckInModal
          isOpen={true}
          onClose={vi.fn()}
          appointment={mockAppointment}
          onSubmit={onSubmit}
        />
      </QueryClientProvider>,
    );

    fillRequiredCheckInFields();
    fireEvent.change(screen.getByLabelText(/Mục đích lượt khám/i), {
      target: { value: 'FOLLOW_UP' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Xác nhận Check-in & Cấp STT/i }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ visitPurpose: 'FOLLOW_UP' }));
    });
    const submitted = onSubmit.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(submitted).not.toHaveProperty('followUpOfVisitId');
  });

  it('maps FOLLOW_UP to the payload with only visitPurpose and preserves the response link', async () => {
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
      priority: 'NORMAL',
      visitPurpose: 'FOLLOW_UP',
    });

    const body = vi.mocked(apiClient.post).mock.calls[0]?.[1] as Record<string, unknown>;
    expect(body).toMatchObject({ visitPurpose: 'FOLLOW_UP' });
    expect(body).not.toHaveProperty('followUpOfVisitId');
    // Response still carries the auto-linked prior visit.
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
      priority: 'NORMAL',
    });

    const body = vi.mocked(apiClient.post).mock.calls[0]?.[1] as Record<string, unknown>;
    expect(body).not.toHaveProperty('visitPurpose');
    expect(body).not.toHaveProperty('followUpOfVisitId');
    expect(body).not.toHaveProperty('isInsuranceVerified');
    expect(body).not.toHaveProperty('bloodPressure');
    expect(body).not.toHaveProperty('heartRate');
    expect(body).not.toHaveProperty('temperature');
  });

  it('shows the auto-linked prior visit on the check-in result', () => {
    const result: CheckInSuccessResult = {
      visitId: '12',
      visitCode: 'VIS-TEST-0012',
      ticketNo: 'A018',
      patientName: mockAppointment.patientName,
      roomName: mockAppointment.roomName,
      doctorName: mockAppointment.doctorName,
      checkedInAt: '09:20',
      visitPurpose: 'FOLLOW_UP',
      followUpOfVisitId: 88,
    };

    render(<CheckInResultContent result={result} onClose={vi.fn()} />);
    expect(screen.getByText(/Tái khám theo lượt khám trước/i)).toBeInTheDocument();
    expect(screen.getByText(/#88/)).toBeInTheDocument();
  });
});
