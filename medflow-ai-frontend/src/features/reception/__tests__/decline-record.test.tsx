import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/shared/lib/axios';

import { DiagnosticDeclineRecordModal } from '../components/diagnostic-decline-record-modal';
import type { DiagnosticOrderAssignmentSlipDto } from '@/features/diagnostic/types/diagnostic-assignment.types';
import type { DeclineDiagnosticOrderByReceptionResponse } from '../types/diagnostic-decline.types';

const VISIT_CODE = 'VIS-2026-0901';

const SLIP: DiagnosticOrderAssignmentSlipDto = {
  visitId: 901,
  visitCode: VISIT_CODE,
  patientId: 12,
  patientCode: 'BN-2026-0012',
  patientName: 'Nguyễn Thị Hồng',
  assignedDoctorDisplay: 'BS.CKII Trần Khánh',
  generatedAtUtc: '2026-11-29T08:10:00Z',
  orders: [
    {
      orderId: 1,
      orderCode: 'CLS-2026-0001',
      sequenceNo: 1,
      serviceId: 501,
      serviceCode: 'XN-MAU',
      serviceName: 'Xét nghiệm công thức máu',
      diagnosticGroup: 'LABORATORY',
      diagnosticGroupLabel: 'Xét nghiệm',
      requiresFasting: true,
      requiredForConclusion: true,
      status: 'CONFIRMED',
      statusLabel: 'Đã xác nhận',
      selectionStatus: 'ACCEPTED',
      assignedServicePointName: 'Điểm lấy mẫu 01',
      roomCode: 'P.XN-201',
      ticketNo: 'A005',
      isExecuted: false,
      isDeclined: false,
    },
    {
      orderId: 2,
      orderCode: 'CLS-2026-0002',
      sequenceNo: 2,
      serviceId: 502,
      serviceCode: 'SA-BUNG',
      serviceName: 'Siêu âm ổ bụng',
      diagnosticGroup: 'IMAGING',
      diagnosticGroupLabel: 'Chẩn đoán hình ảnh',
      requiresFasting: false,
      requiredForConclusion: false,
      status: 'IN_PROGRESS',
      statusLabel: 'Đang thực hiện',
      selectionStatus: 'ACCEPTED',
      assignedServicePointName: 'Điểm chẩn đoán hình ảnh 02',
      roomCode: 'P.IMG-202',
      ticketNo: 'B012',
      isExecuted: true,
      isDeclined: false,
    },
  ],
};

const DECLINE_RESPONSE: DeclineDiagnosticOrderByReceptionResponse = {
  visitId: 901,
  visitCode: VISIT_CODE,
  visitStatus: 'IN_PROGRESS',
  orderId: 1,
  orderCode: 'CLS-2026-0001',
  orderStatus: 'CANCELLED',
  selectionStatus: 'DECLINED',
  visitChargeId: 7001,
  chargeStatus: 'ACTIVE',
  wasAlreadyPaid: true,
  cancelledPendingQrCount: 0,
  transitionedToReturnConsultation: false,
  doctorNotified: true,
  refusalRecorded: true,
  notifiedDoctorId: 12,
};

function renderModal() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <DiagnosticDeclineRecordModal
        open
        visitIdOrCode={VISIT_CODE}
        patientName="Nguyễn Thị Hồng"
        onClose={vi.fn()}
      />
    </QueryClientProvider>,
  );
}

function mockSlipLookup() {
  return vi.spyOn(apiClient, 'get').mockImplementation(async (url: string) => {
    if (url === `/visits/${VISIT_CODE}/diagnostic-order-assignments`) {
      return { data: SLIP } as never;
    }
    throw new Error(`Unexpected GET ${url}`);
  });
}

describe('DiagnosticDeclineRecordModal (#877)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('lists only declinable orders and records the reason for reception', async () => {
    mockSlipLookup();
    const postSpy = vi
      .spyOn(apiClient, 'post')
      .mockResolvedValue({ data: DECLINE_RESPONSE } as never);

    renderModal();

    const declinableOrder = await screen.findByTestId('decline-order-CLS-2026-0001');
    expect(declinableOrder).toHaveTextContent('Xét nghiệm công thức máu');
    expect(screen.queryByTestId('decline-order-CLS-2026-0002')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('decline-order-trigger-CLS-2026-0001'));
    fireEvent.click(screen.getByTestId('decline-submit-CLS-2026-0001'));

    expect(
      await screen.findByText('Vui lòng nhập lý do bệnh nhân từ chối chỉ định cận lâm sàng.'),
    ).toBeInTheDocument();
    expect(postSpy).not.toHaveBeenCalled();

    fireEvent.change(screen.getByTestId('decline-reason-input-CLS-2026-0001'), {
      target: { value: 'Bệnh nhân không đồng ý thực hiện xét nghiệm máu' },
    });
    fireEvent.click(screen.getByTestId('decline-submit-CLS-2026-0001'));

    await waitFor(() => expect(postSpy).toHaveBeenCalledTimes(1));
    expect(postSpy).toHaveBeenCalledWith(
      `/reception/visits/${VISIT_CODE}/diagnostic-orders/CLS-2026-0001/decline`,
      { reason: 'Bệnh nhân không đồng ý thực hiện xét nghiệm máu' },
    );

    expect(await screen.findByTestId('decline-doctor-notified')).toHaveTextContent(
      'Đã thông báo bác sĩ',
    );
    expect(screen.getByTestId('decline-result')).toHaveTextContent('Đã thanh toán trước đó');
  });

  it('shows the not-notified state and never offers a cancel-order action', async () => {
    mockSlipLookup();
    vi.spyOn(apiClient, 'post').mockResolvedValue({
      data: { ...DECLINE_RESPONSE, doctorNotified: false, wasAlreadyPaid: false },
    } as never);

    renderModal();

    await screen.findByTestId('decline-order-CLS-2026-0001');
    fireEvent.click(screen.getByTestId('decline-order-trigger-CLS-2026-0001'));
    fireEvent.change(screen.getByTestId('decline-reason-input-CLS-2026-0001'), {
      target: { value: 'Bệnh nhân xin từ chối dịch vụ' },
    });
    fireEvent.click(screen.getByTestId('decline-submit-CLS-2026-0001'));

    expect(await screen.findByTestId('decline-doctor-notified')).toHaveTextContent(
      'Chưa thông báo bác sĩ',
    );
    expect(
      screen.queryByRole('button', { name: /hủy chỉ định|hủy phiếu|cancel order/i }),
    ).toBeNull();
  });
});
