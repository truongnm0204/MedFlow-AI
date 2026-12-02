import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/shared/lib/axios';

import { AppointmentPharmacyNotCollected } from '../components/appointment-pharmacy-not-collected';

const PRESCRIPTION_LIST = {
  items: [
    {
      id: 11,
      prescriptionCode: 'RX-100',
      visitId: 5,
      visitCode: 'VIS-001',
      status: 'READY',
      issuedAt: '2026-12-02T08:00:00Z',
      prescribingDoctorName: 'BS. Test',
      hospitalName: 'MedFlow',
      itemCount: 2,
    },
  ],
  page: 1,
  pageSize: 50,
  totalCount: 1,
};

function mockPrescriptionList(error?: AxiosError) {
  return vi.spyOn(apiClient, 'get').mockImplementation((async (url: string) => {
    if (String(url) === '/patients/me/prescriptions') {
      if (error) throw error;
      return { data: PRESCRIPTION_LIST } as AxiosResponse;
    }
    throw new Error(`Unexpected GET ${String(url)}`);
  }) as typeof apiClient.get);
}

function makeConflictError(code: string): AxiosError {
  const config = { headers: {} } as InternalAxiosRequestConfig;
  const response: AxiosResponse = {
    data: { code },
    status: 409,
    statusText: 'Conflict',
    headers: {},
    config,
  };
  return new AxiosError(code, 'ERR_BAD_RESPONSE', config, {}, response);
}

function renderAction() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <AppointmentPharmacyNotCollected visitCode="VIS-001" />
    </QueryClientProvider>,
  );
}

describe('AppointmentPharmacyNotCollected — cổng bệnh nhân', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('validation lý do bắt buộc 5-500 ký tự và gọi đúng endpoint bệnh nhân', async () => {
    mockPrescriptionList();
    const postSpy = vi
      .spyOn(apiClient, 'post')
      .mockResolvedValue({ data: { status: 'NOT_COLLECTED' } } as AxiosResponse);

    renderAction();

    const trigger = screen.getByRole('button', { name: 'Không lấy thuốc tại viện' });
    await waitFor(() => expect(trigger).toBeEnabled());
    fireEvent.click(trigger);

    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận không lấy thuốc' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Vui lòng nhập lý do không lấy thuốc (tối thiểu 5 ký tự).',
    );

    fireEvent.change(screen.getByLabelText(/Lý do không lấy thuốc/), {
      target: { value: 'abc' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận không lấy thuốc' }));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Vui lòng nhập lý do không lấy thuốc (tối thiểu 5 ký tự).',
    );
    expect(postSpy).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/Lý do không lấy thuốc/), {
      target: { value: 'Bệnh nhân không đến lấy thuốc' },
    });
    fireEvent.change(screen.getByLabelText(/Ghi chú/), {
      target: { value: 'Đã gọi lại 2 lần' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận không lấy thuốc' }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith('/patients/me/prescriptions/RX-100/not-collected', {
        reason: 'Bệnh nhân không đến lấy thuốc',
        note: 'Đã gọi lại 2 lần',
      });
    });
  });

  it('map 409 PRESCRIPTION_NOT_COLLECTABLE sang message tiếng Việt', async () => {
    mockPrescriptionList();
    vi.spyOn(apiClient, 'post').mockRejectedValue(
      makeConflictError('PRESCRIPTION_NOT_COLLECTABLE'),
    );

    renderAction();

    const trigger = screen.getByRole('button', { name: 'Không lấy thuốc tại viện' });
    await waitFor(() => expect(trigger).toBeEnabled());
    fireEvent.click(trigger);
    fireEvent.change(screen.getByLabelText(/Lý do không lấy thuốc/), {
      target: { value: 'Bệnh nhân không đến lấy thuốc' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận không lấy thuốc' }));

    expect(
      await screen.findByText(
        'Đơn thuốc đã được phát hoặc đã đóng, không thể đánh dấu không lấy thuốc.',
      ),
    ).toBeInTheDocument();
  });

  it('không crash khi không tìm thấy đơn thuốc của lượt khám', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({
      data: { items: [], page: 1, pageSize: 50, totalCount: 0 },
    } as AxiosResponse);

    renderAction();

    expect(screen.getByRole('button', { name: 'Không lấy thuốc tại viện' })).toBeDisabled();
    expect(screen.queryByTestId('not-collected-modal')).toBeNull();
  });
});
