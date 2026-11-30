import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/shared/lib/axios';

import { DiagnosticAssignmentPatientView } from '../components/diagnostic-assignment-patient-view';
import { DiagnosticAssignmentSlip } from '../components/diagnostic-assignment-slip';
import type { DiagnosticOrderAssignmentSlipDto } from '../types/diagnostic-assignment.types';

const SLIP: DiagnosticOrderAssignmentSlipDto = {
  visitId: 901,
  visitCode: 'VIS-2026-0901',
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
      assignedServicePointId: 201,
      assignedServicePointName: 'Điểm lấy mẫu 01',
      assignedServicePointActive: true,
      roomId: 21,
      roomCode: 'P.XN-201',
      roomName: 'Phòng lấy mẫu 201',
      roomLocation: 'Tầng 2 - Khu A',
      queueEntryId: 51,
      ticketNo: 'A005',
      queueNumber: 5,
      queueStatus: 'WAITING',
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
      status: 'CONFIRMED',
      statusLabel: 'Đã xác nhận',
      selectionStatus: 'ACCEPTED',
      assignedServicePointId: 202,
      assignedServicePointName: 'Điểm chẩn đoán hình ảnh 02',
      assignedServicePointActive: true,
      roomId: 22,
      roomCode: 'P.IMG-202',
      roomName: 'Phòng siêu âm 2',
      roomLocation: 'Tầng 1 - Khu B',
      ticketNo: 'B012',
      queueNumber: 12,
      queueStatus: 'WAITING',
      isExecuted: false,
      isDeclined: false,
    },
  ],
};

function renderWithClient(ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

describe('DiagnosticAssignmentSlip (#871)', () => {
  it('renders service, service point, room and sequence for every order', () => {
    render(<DiagnosticAssignmentSlip slip={SLIP} />);

    expect(screen.getByTestId('assignment-slip-patient-name')).toHaveTextContent('Nguyễn Thị Hồng');
    expect(screen.getByTestId('assignment-slip-generated-at')).toHaveTextContent('Tạo lúc:');

    const first = screen.getByTestId('assignment-slip-order-CLS-2026-0001');
    expect(first).toHaveTextContent('Xét nghiệm công thức máu');
    expect(first).toHaveTextContent('XN-MAU');
    expect(first).toHaveTextContent('Xét nghiệm');
    expect(first).toHaveTextContent('Điểm lấy mẫu 01 — P.XN-201');
    expect(first).toHaveTextContent('Tầng 2 - Khu A');
    expect(first).toHaveTextContent('#1');
    expect(first).toHaveTextContent('A005');
    expect(first).toHaveTextContent('Nhịn đói');

    const second = screen.getByTestId('assignment-slip-order-CLS-2026-0002');
    expect(second).toHaveTextContent('Siêu âm ổ bụng');
    expect(second).toHaveTextContent('Điểm chẩn đoán hình ảnh 02 — P.IMG-202');
    expect(second).toHaveTextContent('#2');
    expect(second).toHaveTextContent('B012');
  });

  it('có scanUrl → QR thật ở đầu phiếu; null → placeholder', () => {
    const { rerender } = render(
      <DiagnosticAssignmentSlip
        slip={{ ...SLIP, scanCode: 'VS-7K2MPQ9XTB', scanUrl: 'https://medflow.vn/s/VS-7K2MPQ9XTB' }}
      />,
    );

    const qr = screen.getByRole('img', { name: 'QR phiếu chỉ định VS-7K2MPQ9XTB' });
    expect(qr).toBeInTheDocument();
    expect(qr.querySelector('svg')).not.toBeNull();
    expect(screen.getByText('VS-7K2MPQ9XTB')).toBeInTheDocument();

    rerender(<DiagnosticAssignmentSlip slip={SLIP} />);
    expect(screen.queryByRole('img', { name: /QR phiếu chỉ định/ })).not.toBeInTheDocument();
  });
});

describe('DiagnosticAssignmentPatientView (#871)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('shows read-only service point and sequence fetched from the patient alias', async () => {
    const getSpy = vi.spyOn(apiClient, 'get').mockResolvedValue({ data: SLIP } as never);

    renderWithClient(<DiagnosticAssignmentPatientView visitIdOrCode={SLIP.visitCode} />);

    const first = await screen.findByTestId('patient-assignment-order-CLS-2026-0001');
    expect(first).toHaveTextContent('Điểm lấy mẫu 01 — P.XN-201');
    expect(first).toHaveTextContent('Thứ tự #1');
    expect(first).toHaveTextContent('A005');

    expect(getSpy).toHaveBeenCalledWith(
      `/patients/visits/${SLIP.visitCode}/diagnostic-order-assignments`,
    );
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
