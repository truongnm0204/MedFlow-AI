import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { apiClient } from '@/shared/lib/axios';

import { CheckInAppointmentSummary } from '../components/checkin-appointment-summary';
import { CheckInModal } from '../components/checkin-modal';
import { CheckInFormSection } from '../components/checkin-form-section';
import { ReceptionDashboardPage } from '../pages/reception-dashboard-page';
import type { ScheduledCheckInAppointment } from '../types/checkin.types';

const mockAppointment: ScheduledCheckInAppointment = {
  id: 'ap-001',
  appointmentCode: 'APT-2024-0012',
  patientCode: 'BN-2024-0018',
  patientName: 'Đỗ Gia Huy',
  gender: 'MALE',
  birthYear: 1990,
  identityCard: '001090012345',
  phoneNumber: '0912345678',
  healthInsuranceNumber: 'DN4010123456789',
  doctorName: 'BS. CKII Trần Khánh',
  department: 'Nội tổng quát',
  roomName: 'P.102',
  time: '09:00',
  date: '2026-10-30',
  status: 'BOOKED',
};

describe('Check-in Scheduled Patient Components (Issue #71)', () => {
  describe('CheckInAppointmentSummary', () => {
    it('renders appointment key facts and patient details', () => {
      render(<CheckInAppointmentSummary appointment={mockAppointment} />);

      expect(screen.getByText('APT-2024-0012')).toBeInTheDocument();
      expect(screen.getByText('Đỗ Gia Huy')).toBeInTheDocument();
      expect(screen.getByText('BS. CKII Trần Khánh')).toBeInTheDocument();
      expect(screen.getByText('P.102')).toBeInTheDocument();
      expect(screen.getByText('DN4010123456789')).toBeInTheDocument();
    });
  });

  describe('CheckInFormSection', () => {
    it('keeps reason, priority and CCCD verification; drops vitals and BHYT gate', () => {
      const handleChange = vi.fn();
      render(
        <CheckInFormSection
          formData={{
            reasonForVisit: '',
            isIdentityVerified: false,
            priority: 'NORMAL',
          }}
          onChange={handleChange}
        />,
      );

      expect(screen.getByLabelText(/Lý do đến khám hôm nay/i)).toBeInTheDocument();
      for (const label of [
        'Bình thường',
        'Người cao tuổi',
        'Phụ nữ có thai',
        'Trẻ em dưới 6 tuổi',
        'Người khuyết tật nặng',
        'Người khuyết tật đặc biệt nặng',
        'Người có công với cách mạng',
      ]) {
        expect(screen.getByRole('button', { name: new RegExp(label, 'i') })).toBeInTheDocument();
      }
      expect(
        screen.getByRole('checkbox', {
          name: /Đã đối chiếu thông tin CCCD \/ VNeID trùng khớp/i,
        }),
      ).toBeInTheDocument();

      // Sinh hiệu không nhập ở quầy check-in và không còn cổng giám định BHYT.
      expect(screen.queryByLabelText(/Huyết áp/i)).not.toBeInTheDocument();
      expect(screen.queryByLabelText(/Nhịp tim/i)).not.toBeInTheDocument();
      expect(screen.queryByLabelText(/Thân nhiệt/i)).not.toBeInTheDocument();
      expect(
        screen.queryByRole('checkbox', {
          name: /Đã kiểm tra tính hợp lệ của thẻ BHYT trên cổng giám định/i,
        }),
      ).not.toBeInTheDocument();

      const elderlyBtn = screen.getByRole('button', { name: /Người cao tuổi/i });
      fireEvent.click(elderlyBtn);
      expect(handleChange).toHaveBeenCalledWith({ priority: 'ELDERLY' });
    });

    it('shows appointment day and time in the check-in summary', () => {
      render(<CheckInAppointmentSummary appointment={mockAppointment} />);

      expect(screen.getByText(/Giờ hẹn/)).toBeInTheDocument();
      expect(screen.getByText('09:00')).toBeInTheDocument();
      expect(screen.getByText(/Ngày hẹn 2026-10-30/)).toBeInTheDocument();
    });
  });

  describe('CheckInModal', () => {
    it('keeps submit disabled with a hint until identity verified, then shows validation errors for missing fields', async () => {
      const onSubmit = vi.fn();
      render(
        <CheckInModal
          isOpen={true}
          onClose={vi.fn()}
          appointment={mockAppointment}
          onSubmit={onSubmit}
        />,
      );

      // Chưa tick đối chiếu giấy tờ: nút bị khoá, hiện hint, bấm không tác dụng.
      const submitBtn = screen.getByRole('button', { name: /Xác nhận Check-in & Cấp STT/i });
      expect(submitBtn).toBeDisabled();
      expect(screen.getByTestId('checkin-identity-required-hint')).toHaveTextContent(
        'Cần đối chiếu giấy tờ tùy thân (CCCD/VNeID) trước khi cấp STT.',
      );
      fireEvent.click(submitBtn);
      expect(onSubmit).not.toHaveBeenCalled();

      // Tick đối chiếu xong: nút mở, hint biến mất; submit lúc này mới validate các trường còn thiếu.
      fireEvent.click(
        screen.getByRole('checkbox', {
          name: /Đã đối chiếu thông tin CCCD \/ VNeID trùng khớp/i,
        }),
      );
      expect(submitBtn).not.toBeDisabled();
      expect(screen.queryByTestId('checkin-identity-required-hint')).not.toBeInTheDocument();

      fireEvent.click(submitBtn);

      await waitFor(() => {
        expect(screen.getByText(/Lý do khám sơ bộ phải có ít nhất 3 ký tự/i)).toBeInTheDocument();
      });
      expect(onSubmit).not.toHaveBeenCalled();
    });

    it('requires verification for DISABLED_SEVERE and submits the 7-value priority code', async () => {
      const handleSubmit = vi.fn(async () => ({
        visitId: '12',
        visitCode: 'VIS-TEST-0012',
        ticketNo: 'A018',
        patientName: mockAppointment.patientName,
        patientCode: mockAppointment.patientCode,
        roomName: mockAppointment.roomName,
        departmentName: mockAppointment.department,
        doctorName: mockAppointment.doctorName,
        checkedInAt: '09:20',
        priority: 'DISABLED_SEVERE' as const,
        queueNumber: 18,
        waitingCountBefore: 3,
        estimatedWaitMinutes: 15,
        nextStepInstructions: [],
      }));

      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={queryClient}>
          <CheckInModal
            isOpen={true}
            onClose={vi.fn()}
            appointment={mockAppointment}
            onSubmit={handleSubmit}
          />
        </QueryClientProvider>,
      );

      fireEvent.click(screen.getByRole('button', { name: /Người khuyết tật nặng/i }));
      fireEvent.change(screen.getByLabelText(/Lý do đến khám hôm nay/i), {
        target: { value: 'Tái khám định kỳ cho người khuyết tật nặng' },
      });
      fireEvent.click(
        screen.getByRole('checkbox', {
          name: /Đã đối chiếu thông tin CCCD \/ VNeID trùng khớp/i,
        }),
      );
      fireEvent.click(screen.getByRole('button', { name: /Xác nhận Check-in & Cấp STT/i }));

      expect(
        await screen.findByText('Bắt buộc xác nhận giấy tờ đối tượng ưu tiên'),
      ).toBeInTheDocument();
      expect(handleSubmit).not.toHaveBeenCalled();

      fireEvent.click(
        screen.getByRole('checkbox', {
          name: /Đã đối chiếu giấy tờ xác nhận đối tượng ưu tiên/i,
        }),
      );
      fireEvent.click(screen.getByRole('button', { name: /Xác nhận Check-in & Cấp STT/i }));

      await waitFor(() => expect(handleSubmit).toHaveBeenCalledTimes(1));
      expect(handleSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          priority: 'DISABLED_SEVERE',
          priorityVerificationConfirmed: true,
        }),
      );
    });

    it('prefills CHILD_UNDER_6 for a patient under 6 and still allows choosing NORMAL', async () => {
      const childAppointment: ScheduledCheckInAppointment = {
        ...mockAppointment,
        birthYear: new Date().getFullYear() - 3,
      };

      render(
        <CheckInModal
          isOpen={true}
          onClose={vi.fn()}
          appointment={childAppointment}
          onSubmit={vi.fn()}
        />,
      );

      const childBtn = screen.getByRole('button', { name: /Trẻ em dưới 6 tuổi/i });
      await waitFor(() => expect(childBtn).toHaveClass('border-primary'));

      const normalBtn = screen.getByRole('button', { name: /Bình thường/i });
      fireEvent.click(normalBtn);
      expect(normalBtn).toHaveClass('border-primary');
    });

    it('submits successfully when form is valid and displays ticket result', async () => {
      const handleSuccess = vi.fn();
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={queryClient}>
          <CheckInModal
            isOpen={true}
            onClose={vi.fn()}
            appointment={mockAppointment}
            onSubmit={async () => ({
              visitId: '12',
              visitCode: 'VIS-TEST-0012',
              ticketNo: 'A018',
              patientName: mockAppointment.patientName,
              patientCode: mockAppointment.patientCode,
              roomName: mockAppointment.roomName,
              departmentName: mockAppointment.department,
              doctorName: mockAppointment.doctorName,
              checkedInAt: '09:20',
              priority: 'NORMAL',
              queueNumber: 18,
              waitingCountBefore: 3,
              estimatedWaitMinutes: 15,
              nextStepInstructions: [],
            })}
            onSuccess={handleSuccess}
          />
        </QueryClientProvider>,
      );

      // Fill reason
      const reasonInput = screen.getByLabelText(/Lý do đến khám hôm nay/i);
      fireEvent.change(reasonInput, {
        target: { value: 'Tái khám huyết áp và xét nghiệm định kỳ' },
      });

      // Check identity verification
      const verifyCheckbox = screen.getByRole('checkbox', {
        name: /Đã đối chiếu thông tin CCCD \/ VNeID trùng khớp/i,
      });
      fireEvent.click(verifyCheckbox);

      // Submit
      const submitBtn = screen.getByRole('button', { name: /Xác nhận Check-in & Cấp STT/i });
      fireEvent.click(submitBtn);

      await waitFor(
        () => {
          expect(screen.getByTestId('checkin-success-view')).toBeInTheDocument();
          expect(screen.getByText(/Check-in Thành Công/i)).toBeInTheDocument();
          expect(screen.getByText('A018')).toBeInTheDocument();
        },
        { timeout: 2000 },
      );

      expect(handleSuccess).toHaveBeenCalledWith(
        expect.objectContaining({
          ticketNo: 'A018',
          patientName: mockAppointment.patientName,
        }),
      );
    });
  });

  describe('CheckInModal — mốc mở check-in', () => {
    it('trước checkInOpensAt: hiện giờ mở và khoá nút xác nhận check-in', () => {
      render(
        <CheckInModal
          isOpen={true}
          onClose={vi.fn()}
          appointment={{ ...mockAppointment, checkInOpensAt: '2099-01-01T09:00:00' }}
          onSubmit={vi.fn()}
        />,
      );

      expect(screen.getByText('Check-in mở từ 09:00')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Xác nhận Check-in & Cấp STT/i })).toBeDisabled();
    });

    it('409 CHECKIN_TOO_EARLY: thông điệp có giờ mở check-in', async () => {
      const config = { headers: {} } as InternalAxiosRequestConfig;
      const response: AxiosResponse = {
        data: { detail: 'Check-in chưa mở.', code: 'CHECKIN_TOO_EARLY' },
        status: 409,
        statusText: '409',
        headers: {},
        config,
      };
      const tooEarly = new AxiosError('too early', 'ERR_BAD_REQUEST', config, {}, response);

      render(
        <CheckInModal
          isOpen={true}
          onClose={vi.fn()}
          appointment={{ ...mockAppointment, checkInOpensAt: '2020-01-01T09:00:00' }}
          onSubmit={vi.fn(async () => {
            throw tooEarly;
          })}
        />,
      );

      fireEvent.change(screen.getByLabelText(/Lý do đến khám hôm nay/i), {
        target: { value: 'Tái khám định kỳ' },
      });
      fireEvent.click(
        screen.getByRole('checkbox', {
          name: /Đã đối chiếu thông tin CCCD \/ VNeID trùng khớp/i,
        }),
      );
      fireEvent.click(screen.getByRole('button', { name: /Xác nhận Check-in & Cấp STT/i }));

      expect(
        await screen.findByText('Chưa tới giờ check-in. Vui lòng quay lại từ 09:00'),
      ).toBeInTheDocument();
    });
  });

  describe('CheckInModal — cửa sổ check-in đã đóng', () => {
    function makeWindowClosedError(): AxiosError {
      const config = { headers: {} } as InternalAxiosRequestConfig;
      const response: AxiosResponse = {
        data: {
          detail: 'Đã hết thời gian check-in cho lịch hẹn này. Cửa sổ check-in đóng lúc 10:00.',
          code: 'CHECKIN_WINDOW_CLOSED',
        },
        status: 409,
        statusText: '409',
        headers: {},
        config,
      };
      return new AxiosError('window closed', 'ERR_BAD_REQUEST', config, {}, response);
    }

    function fillValidForm() {
      fireEvent.change(screen.getByLabelText(/Lý do đến khám hôm nay/i), {
        target: { value: 'Tái khám định kỳ' },
      });
      fireEvent.click(
        screen.getByRole('checkbox', {
          name: /Đã đối chiếu thông tin CCCD \/ VNeID trùng khớp/i,
        }),
      );
    }

    it('409 CHECKIN_WINDOW_CLOSED: thông điệp có giờ đóng + cụm đổi ca/huỷ hiện', async () => {
      render(
        <CheckInModal
          isOpen={true}
          onClose={vi.fn()}
          appointment={{ ...mockAppointment, checkInClosesAt: '2026-10-30T10:00:00' }}
          onSubmit={vi.fn(async () => {
            throw makeWindowClosedError();
          })}
        />,
      );

      fillValidForm();
      fireEvent.click(screen.getByRole('button', { name: /Xác nhận Check-in & Cấp STT/i }));

      expect(
        await screen.findByText(
          'Đã hết thời gian check-in cho lịch hẹn này. Cửa sổ check-in đã đóng lúc 10:00.',
        ),
      ).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Đổi bác sĩ \/ ca khác/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Huỷ lịch hẹn/i })).toBeInTheDocument();
    });

    it('checkInWindowClosed=true: khoá nút check-in, hiện cảnh báo + cụm đổi ca/huỷ', () => {
      render(
        <CheckInModal
          isOpen={true}
          onClose={vi.fn()}
          appointment={{
            ...mockAppointment,
            checkInWindowClosed: true,
            checkInClosesAt: '2026-10-30T10:00:00',
          }}
          onSubmit={vi.fn()}
        />,
      );

      expect(screen.getByRole('button', { name: /Xác nhận Check-in & Cấp STT/i })).toBeDisabled();
      expect(screen.getByTestId('checkin-window-closed-reason')).toBeInTheDocument();
      expect(screen.getByText(/Đã hết thời gian check-in \(đóng lúc 10:00\)/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Đổi bác sĩ \/ ca khác/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Huỷ lịch hẹn/i })).toBeInTheDocument();
    });

    it('có checkInClosesAt mà chưa đóng: hiện mốc đóng, không khoá nút', () => {
      render(
        <CheckInModal
          isOpen={true}
          onClose={vi.fn()}
          appointment={{ ...mockAppointment, checkInClosesAt: '2026-10-30T10:00:00' }}
          onSubmit={vi.fn()}
        />,
      );

      expect(screen.getByText('Check-in đóng lúc 10:00')).toBeInTheDocument();
      // Nút chỉ bị khoá bởi điều kiện giấy tờ (chưa tick), không phải cửa sổ check-in.
      fireEvent.click(
        screen.getByRole('checkbox', {
          name: /Đã đối chiếu thông tin CCCD \/ VNeID trùng khớp/i,
        }),
      );
      expect(
        screen.getByRole('button', { name: /Xác nhận Check-in & Cấp STT/i }),
      ).not.toBeDisabled();
    });
  });

  describe('ReceptionDashboardPage Integration', () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('opens CheckInModal when clicking Check-in button in appointment list', async () => {
      vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
        if (url === '/reception/upcoming-appointments') {
          return {
            data: {
              generatedAt: '2026-12-02T01:00:00Z',
              from: '2026-12-02T00:00:00',
              to: '2026-12-09T00:00:00',
              days: 7,
              total: 1,
              items: [
                {
                  appointmentId: 12,
                  appointmentCode: 'APT-2024-0012',
                  patientId: 1,
                  patientCode: 'BN-TEST-01',
                  patientName: 'Đỗ Gia Huy',
                  phone: '0912345678',
                  scheduledAt: '2026-12-02T09:15:00+07:00',
                  doctorName: 'BS. CKII Trần Khánh',
                  departmentName: 'Nội tổng quát',
                  roomName: 'P.102',
                  status: 'BOOKED',
                },
              ],
            },
          } as never;
        }
        if (url === '/reception/appointments/12') {
          return {
            data: {
              appointmentId: 12,
              appointmentCode: 'APT-2024-0012',
              patientCode: 'BN-TEST-01',
              patientName: 'Đỗ Gia Huy',
              gender: 'MALE',
              birthYear: 1988,
              identityCard: '0010***345',
              phoneNumber: '0912345678',
              doctorName: 'BS. CKII Trần Khánh',
              department: 'Nội tổng quát',
              roomName: 'P.102',
              scheduledAt: '2026-12-02T09:15:00+07:00',
              timeRange: '09:15 - 09:30',
              status: 'BOOKED',
              appointmentDate: '2026-12-02',
              dateOfBirth: '1988-05-14',
              reason: 'Khám định kỳ',
            },
          } as never;
        }
        if (url === '/reception/patients/search') {
          return {
            data: {
              items: [
                {
                  id: 1,
                  patientCode: 'BN-TEST-01',
                  fullName: 'Đỗ Gia Huy',
                  gender: 'MALE',
                  dateOfBirth: '1988-05-14',
                  identityCardMasked: '0010***345',
                  phone: '0912345678',
                  address: 'Hà Nội',
                  totalPastVisits: 2,
                  todayAppointment: {
                    id: 12,
                    time: '09:15',
                    doctorName: 'BS. CKII Trần Khánh',
                    department: 'Nội tổng quát',
                    roomName: 'P.102',
                    status: 'BOOKED',
                  },
                },
              ],
              totalCount: 1,
              page: 1,
              pageSize: 50,
              counts: { all: 1, hasAppointment: 1, checkedIn: 0, noAppointment: 0 },
            },
          } as never;
        }
        return { data: {} } as never;
      });

      useAuthStore.setState({
        user: {
          id: 5,
          email: 'letan@medflow.test',
          fullName: 'Lê Tân',
          roles: ['RECEPTION'],
          patientCode: null,
        },
        accessToken: 'tok',
        refreshToken: 'rtok',
        isAuthenticated: true,
      });

      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={qc}>
          <MemoryRouter>
            <ReceptionDashboardPage />
          </MemoryRouter>
        </QueryClientProvider>,
      );

      const checkInBtn = await screen.findByRole('button', { name: 'Check-in' });
      expect(checkInBtn).toBeInTheDocument();

      fireEvent.click(checkInBtn);

      expect(await screen.findByRole('dialog', {}, { timeout: 3000 })).toBeInTheDocument();
      expect(screen.getByText(/Xác Nhận Check-in Lịch Hẹn Khám/i)).toBeInTheDocument();
    });
  });
});
