import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/shared/lib/axios';

import { DiagnosticAssignmentPatientView } from '../components/diagnostic-assignment-patient-view';
import { DiagnosticAssignmentSlip } from '../components/diagnostic-assignment-slip';
import { DiagnosticExecutionTable } from '../components/diagnostic-execution-table';
import {
  resetDiagnosticExecutionMockState,
  resolveMockDiagnosticExecutions,
} from '../data/diagnostic-execution-mock';
import type { DiagnosticOrderAssignmentSlipDto } from '../types/diagnostic-assignment.types';

const SLIP: DiagnosticOrderAssignmentSlipDto = {
  visitId: 901,
  visitCode: 'VIS-2026-1202-001',
  patientId: 12,
  patientCode: 'BN-2026-0012',
  patientName: 'Nguyễn Thị Hồng',
  assignedDoctorDisplay: 'BS.CKII Trần Khánh',
  generatedAtUtc: '2026-12-02T08:10:00Z',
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
      requiresFasting: false,
      requiredForConclusion: false,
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
      queueEntryId: null,
      ticketNo: null,
      queueNumber: null,
      queueStatus: null,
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

beforeEach(() => {
  vi.restoreAllMocks();
  resetDiagnosticExecutionMockState();
});

describe('Ticket CLS null — hiển thị "Chưa cấp số" thay vì số trần/dấu gạch', () => {
  it('phiếu chỉ định: ticketNo và queueNumber null hiển thị "Chưa cấp số", không mượn sequenceNo', () => {
    render(<DiagnosticAssignmentSlip slip={SLIP} />);

    const row = screen.getByTestId('assignment-slip-order-CLS-2026-0001');
    expect(row).toHaveTextContent('Chưa cấp số');
    expect(row).not.toHaveTextContent('--');
    // sequenceNo vẫn là cột riêng.
    expect(row).toHaveTextContent('#1');
  });

  it('view bệnh nhân: ticketNo và queueNumber null hiển thị "Chưa cấp số"', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: SLIP } as never);

    renderWithClient(<DiagnosticAssignmentPatientView visitIdOrCode={SLIP.visitCode} />);

    const row = await screen.findByTestId('patient-assignment-order-CLS-2026-0001');
    expect(row).toHaveTextContent('Chưa cấp số');
    expect(row).not.toHaveTextContent('--');
  });

  it('bảng thực hiện: ticketNo và queueNumber null hiển thị "Chưa cấp số"', () => {
    const target = {
      ...resolveMockDiagnosticExecutions().items[0],
      ticketNo: null,
      queueNumber: null,
    };

    render(
      <DiagnosticExecutionTable
        items={[target]}
        selectedOrderCode={null}
        selectedIds={[]}
        isBusy={false}
        onSelectOrder={vi.fn()}
        onToggleOrder={vi.fn()}
        onToggleAllEligible={vi.fn()}
        onQuickAction={vi.fn()}
      />,
    );

    const row = screen.getByTestId(`execution-order-row-${target.orderCode}`);
    expect(within(row).getByText('Chưa cấp số')).toBeInTheDocument();
    expect(row).not.toHaveTextContent('--');
  });
});
