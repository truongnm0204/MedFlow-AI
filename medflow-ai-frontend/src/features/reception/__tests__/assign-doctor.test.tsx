import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/shared/lib/axios';

import { AssignDoctorPanel } from '../components/assign-doctor-panel';
import { DoctorWorkloadCard } from '../components/doctor-workload-card';
import { VisitRoutingPage } from '../pages/visit-routing-page';
import type { DoctorWorkloadItem, VisitPatientSummary } from '../types/assign-doctor.types';

const ASSIGN_DOCTOR_VISIT_MOCK: VisitPatientSummary = {
  visitId: 'VIS-2024-0021',
  fullName: 'Trần Minh Đức',
  gender: 'Nam',
  age: 41,
  patientCode: 'BN-2024-0021',
  cccdVerified: true,
  serviceId: 11,
  serviceName: 'Khám Chuyên khoa Tiêu Hóa',
  serviceCode: 'NV-EX-GASTRO',
  price: 250000,
};

const ASSIGN_DOCTOR_MOCK_DOCTORS: DoctorWorkloadItem[] = [
  {
    id: 'doc-001',
    fullName: 'ThS.BS Nguyễn Văn Hùng',
    department: 'Tiêu Hóa',
    roomName: 'Phòng 206',
    roomLocation: 'Tầng 2, Nhà A',
    waitingCount: 2,
    currentTicket: '007',
    estimatedWait: '~10-15 phút',
    workloadLevel: 'LOW',
  },
];

const doctorDto = (doctorId: number, fullName: string) => ({
  doctorId,
  doctorCode: `DOC-${doctorId}`,
  fullName,
  departmentName: 'Nội tổng quát',
  department: 'Nội tổng quát',
  roomName: 'Phòng 204',
  roomLocation: 'Tầng 2',
  waitingCount: 2,
  currentTicket: 'A12',
  estimatedWait: '~10-15 phút',
  workloadLevel: 'LOW',
});

const AVAILABLE_DOCTORS_DTO = {
  visitId: 1,
  visitCode: 'VIS-1',
  visitStatus: 'CHECKED_IN',
  assignedDoctorId: 7,
  assignedDoctorName: 'BS. Trần Văn Cũ',
  patient: {
    visitNumericId: 1,
    fullName: 'Trần Minh Đức',
    gender: 'MALE',
    age: 41,
    patientCode: 'BN-2024-0021',
    cccdVerified: true,
    serviceId: 11,
    serviceName: 'Khám Nội tổng quát',
    serviceCode: 'DV-01',
    price: 250000,
  },
  doctors: [doctorDto(8, 'BS.CKI Trần Quốc Tuấn')],
};

function makeAxiosError(status: number, detail: string): AxiosError {
  const config = { headers: {} } as InternalAxiosRequestConfig;
  const response: AxiosResponse = {
    data: { detail },
    status,
    statusText: String(status),
    headers: {},
    config,
  };
  return new AxiosError(detail, `ERR_BAD_REQUEST_${status}`, config, {}, response);
}

function renderRoutingPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/reception/routing?visitId=VIS-1']}>
        <VisitRoutingPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function mockDoctorsAndCharges(activePendingQrPaymentId: number | null = 88) {
  vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
    if (String(url).includes('/charges')) {
      return { data: { activePendingQrPaymentId } } as never;
    }
    return { data: AVAILABLE_DOCTORS_DTO } as never;
  });
}

const ASSIGN_RESPONSE = {
  visitId: 1,
  visitCode: 'VIS-1',
  visitStatus: 'CHECKED_IN',
  previousDoctorId: 7,
  previousDoctorName: 'BS. Trần Văn Cũ',
  assignedDoctorId: 8,
  assignedDoctorName: 'BS.CKI Trần Quốc Tuấn',
  roomName: 'Phòng 204',
  confirmedPriceAmount: 350000,
  priceSource: 'DOCTOR_SERVICE',
};

describe('Assign Doctor (Issue #77)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('DoctorWorkloadCard renders workload info and handles select', () => {
    const onSelect = vi.fn();
    render(
      <DoctorWorkloadCard
        doctor={ASSIGN_DOCTOR_MOCK_DOCTORS[0]}
        selected={false}
        onSelect={onSelect}
      />,
    );
    expect(screen.getByText('ThS.BS Nguyễn Văn Hùng')).toBeInTheDocument();
    expect(screen.getByText(/Tải thấp \(Đang chờ 2\)/)).toBeInTheDocument();
    expect(screen.getByText(/~10-15 phút/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio'));
    expect(onSelect).toHaveBeenCalledWith('doc-001');
  });

  it('AssignDoctorPanel disables confirm until a doctor is selected', () => {
    const onConfirm = vi.fn();
    render(
      <AssignDoctorPanel
        patient={ASSIGN_DOCTOR_VISIT_MOCK}
        doctors={ASSIGN_DOCTOR_MOCK_DOCTORS}
        selectedDoctorId={null}
        onSelectDoctor={vi.fn()}
        onConfirm={onConfirm}
        changeSource="HOSPITAL"
        onChangeSource={vi.fn()}
        reason=""
        onReasonChange={vi.fn()}
        patientPriceConfirmed={false}
        onPatientPriceConfirmedChange={vi.fn()}
        hasPendingQr={false}
      />,
    );
    expect(screen.getByText('Trần Minh Đức')).toBeInTheDocument();
    expect(screen.getByText(/BN-2024-0021/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Xác nhận phân bổ bác sĩ' })).toBeDisabled();
  });

  it('đổi bác sĩ gửi changeSource HOSPITAL và hiện chênh lệch + cảnh báo QR đang chờ', async () => {
    mockDoctorsAndCharges(88);
    const put = vi.spyOn(apiClient, 'put').mockResolvedValue({ data: ASSIGN_RESPONSE } as never);

    renderRoutingPage();

    expect(await screen.findByText(/Lượt khám đang có QR chờ thanh toán/)).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('radio', { name: /Trần Quốc Tuấn/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận đổi bác sĩ' }));

    await waitFor(() => expect(put).toHaveBeenCalledTimes(1));
    expect(put.mock.calls[0]?.[0]).toBe('/reception/visits/VIS-1/doctor');
    expect(put.mock.calls[0]?.[1]).toEqual({
      doctorId: 8,
      changeSource: 'HOSPITAL',
      reason: null,
    });

    expect(await screen.findByText(/Đã đổi BS\.CKI Trần Quốc Tuấn/)).toBeInTheDocument();
    expect(screen.getByText(/chênh \+100\.000 đ/)).toBeInTheDocument();
    expect(
      screen.getByText(/Mọi QR thanh toán đang chờ của lượt khám đã bị huỷ/),
    ).toBeInTheDocument();
  });

  it('PATIENT phải xác nhận giá mới trước khi gửi, sau đó gửi changeSource PATIENT', async () => {
    mockDoctorsAndCharges(null);
    const put = vi.spyOn(apiClient, 'put').mockResolvedValue({
      data: { ...ASSIGN_RESPONSE, confirmedPriceAmount: 350000 },
    } as never);

    renderRoutingPage();

    fireEvent.click(await screen.findByRole('radio', { name: /Trần Quốc Tuấn/ }));
    fireEvent.click(screen.getByRole('radio', { name: /Bệnh nhân yêu cầu/ }));

    const confirmButton = screen.getByRole('button', { name: 'Xác nhận đổi bác sĩ' });
    expect(confirmButton).toBeDisabled();
    fireEvent.click(screen.getByLabelText('Xác nhận giá khám mới với bệnh nhân'));
    expect(confirmButton).toBeEnabled();
    fireEvent.click(confirmButton);

    await waitFor(() => expect(put).toHaveBeenCalledTimes(1));
    expect(put.mock.calls[0]?.[1]).toMatchObject({ changeSource: 'PATIENT' });
  });

  it('hiện message 409 khi giao dịch đã thanh toán không thể đổi giá', async () => {
    mockDoctorsAndCharges(null);
    vi.spyOn(apiClient, 'put').mockRejectedValue(
      makeAxiosError(
        409,
        'Giao dịch đã thanh toán thành công không được sửa trực tiếp và hệ thống chưa hỗ trợ hoàn tiền.',
      ),
    );

    renderRoutingPage();

    fireEvent.click(await screen.findByRole('radio', { name: /Trần Quốc Tuấn/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận đổi bác sĩ' }));

    expect(await screen.findByText(/chưa hỗ trợ hoàn tiền/)).toBeInTheDocument();
  });

  it('hiện message 400 khi giá bác sĩ nằm ngoài khung', async () => {
    mockDoctorsAndCharges(null);
    vi.spyOn(apiClient, 'put').mockRejectedValue(
      makeAxiosError(400, 'Giá khám của bác sĩ phải nằm trong khung giá của dịch vụ.'),
    );

    renderRoutingPage();

    fireEvent.click(await screen.findByRole('radio', { name: /Trần Quốc Tuấn/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận đổi bác sĩ' }));

    expect(await screen.findByText(/phải nằm trong khung giá của dịch vụ/)).toBeInTheDocument();
  });
});
