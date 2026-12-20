import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/shared/lib/axios';

import { ConsultationDiagnosisAndOrdersCard } from '../components/consultation-diagnosis-and-orders-card';
import { ConsultationDiagnosticOrderPrintModal } from '../components/consultation-diagnostic-order-print-modal';
import { resolveMockConsultationWorkspace } from '../data/consultation-workspace-mock';
import type { DiagnosticRequestSlipDto } from '../types/diagnostic-request-slip.types';

const workspace = resolveMockConsultationWorkspace('VIS-2026-0217');
const diagnosticOrders = workspace.clinicalContext.diagnosticOrders ?? [];

const DIAGNOSTIC_REQUEST_SLIP_MOCK: DiagnosticRequestSlipDto = {
  visitId: workspace.visit.visitId,
  visitCode: workspace.visit.visitCode,
  patientId: workspace.patient.patientId,
  patientCode: workspace.patient.patientCode,
  patientName: workspace.patient.fullName,
  patientDateOfBirth: '1986-08-15',
  patientGender: 'MALE',
  assignedDoctorDisplay: 'BS.CKII Nguyễn Văn Hùng',
  generatedAtUtc: '2026-11-07T02:35:00Z',
  orders: [
    {
      orderId: 501,
      orderCode: 'DIA-202611-0501',
      sequenceNo: 1,
      serviceId: 304,
      serviceCode: 'CLS-SA-205',
      serviceName: 'Siêu âm ổ bụng tổng quát',
      diagnosticGroup: 'IMAGING',
      roomCode: 'P.SA-205',
      roomName: 'Phòng Siêu âm Tổng quát 205',
      roomLocation: 'Tầng 2 - Khu B',
      amount: 220000,
      paymentStatus: 'PENDING',
      paymentStatusLabel: 'Chờ thanh toán',
      hasQr: true,
      paymentCode: 'PAY-ORDER-1',
    },
    {
      orderId: 502,
      orderCode: 'DIA-202611-0502',
      sequenceNo: 2,
      serviceId: 301,
      serviceCode: 'CLS-XN-001',
      serviceName: 'Tổng phân tích tế bào máu ngoại vi (CBC)',
      diagnosticGroup: 'LABORATORY',
      roomCode: null,
      roomName: null,
      roomLocation: null,
      amount: 120000,
      paymentStatus: 'PAID',
      paymentStatusLabel: 'Đã thanh toán',
      hasQr: false,
      paymentCode: null,
    },
  ],
  payment: {
    totalAmount: 340000,
    paidAmount: 120000,
    amountDue: 220000,
    status: 'PENDING',
    statusLabel: 'Chờ thanh toán',
    paymentCode: 'PAY-VISIT-1',
    qrPayload: '00020101021238570010A000000727',
    bankBin: '970422',
    accountNumber: '123456789',
    accountName: 'BENH VIEN MEDFLOW',
    transferContent: 'CLS VIS-2026-0217',
    expiresAtLocal: '07/12/2026 15:30',
  },
};

function renderWithQueryClient(ui: ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

describe('ConsultationDiagnosticOrderPrintModal', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders totalDiagnosticOrders in the "Tổng phiếu" cell, independent of queue entries', () => {
    const queueZeroOrderPreservedSummary = {
      ...workspace.clinicalContext.diagnosticSummary,
      totalDiagnosticOrders: 2,
      totalQueueEntries: 0,
    };

    render(
      <ConsultationDiagnosisAndOrdersCard
        diagnoses={workspace.clinicalContext.diagnoses}
        diagnosticSummary={queueZeroOrderPreservedSummary}
        prescriptionSummary={workspace.clinicalContext.prescriptionSummary}
        diagnosticOrders={diagnosticOrders}
      />,
    );

    const totalLabel = screen.getByText('Tổng phiếu');
    const cell = totalLabel.parentElement;
    expect(cell).not.toBeNull();
    expect(cell?.querySelector('.font-mono')?.textContent).toBe('2');
  });

  it('opens the print action from existing diagnostic orders', () => {
    const onPrintDiagnosticOrders = vi.fn();

    render(
      <ConsultationDiagnosisAndOrdersCard
        diagnoses={workspace.clinicalContext.diagnoses}
        diagnosticSummary={workspace.clinicalContext.diagnosticSummary}
        prescriptionSummary={workspace.clinicalContext.prescriptionSummary}
        diagnosticOrders={diagnosticOrders}
        onPrintDiagnosticOrders={onPrintDiagnosticOrders}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /In phiếu chỉ định/i }));
    expect(onPrintDiagnosticOrders).toHaveBeenCalledTimes(1);
  });

  it('loads the visit slip endpoint and renders patient, doctor, items, payment and QR', async () => {
    const getSpy = vi
      .spyOn(apiClient, 'get')
      .mockResolvedValue({ data: DIAGNOSTIC_REQUEST_SLIP_MOCK });

    renderWithQueryClient(
      <ConsultationDiagnosticOrderPrintModal
        open
        visitIdOrCode="VIS-2026-0217"
        onClose={vi.fn()}
      />,
    );

    expect(await screen.findByTestId('consultation-diagnostic-request-slip')).toBeInTheDocument();
    expect(getSpy).toHaveBeenCalledWith('/visits/VIS-2026-0217/diagnostic-request-slip');
    expect(
      screen.getAllByText(DIAGNOSTIC_REQUEST_SLIP_MOCK.patientName!).length,
    ).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('BS.CKII Nguyễn Văn Hùng')).toBeInTheDocument();
    expect(screen.getByText(/Tạo lúc:/)).toBeInTheDocument();
    expect(screen.getByText('Siêu âm ổ bụng tổng quát')).toBeInTheDocument();
    expect(screen.getAllByText('Phòng Siêu âm Tổng quát 205').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Tầng 2 - Khu B')).toBeInTheDocument();
    expect(screen.getAllByText('220.000 VNĐ').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('120.000 VNĐ').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('340.000 VNĐ')).toBeInTheDocument();
    expect(screen.getByText('Còn phải trả')).toBeInTheDocument();
    expect(screen.getAllByText('Chờ thanh toán').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Đã thanh toán').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('PAY-VISIT-1')).toBeInTheDocument();
    expect(screen.getByText('PAY-ORDER-1')).toBeInTheDocument();
    expect(screen.getByText('970422')).toBeInTheDocument();
    expect(screen.getByText('123456789')).toBeInTheDocument();
    expect(screen.getByText('BENH VIEN MEDFLOW')).toBeInTheDocument();
    expect(screen.getByText('CLS VIS-2026-0217')).toBeInTheDocument();
    expect(screen.getByText(/07\/12\/2026 15:30/)).toBeInTheDocument();
    expect(screen.getByTestId('diagnostic-request-slip-qr')).toBeInTheDocument();
    expect(screen.getByText('Hướng dẫn cho bệnh nhân')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /In phiếu/i })).toBeEnabled();
  });
});
