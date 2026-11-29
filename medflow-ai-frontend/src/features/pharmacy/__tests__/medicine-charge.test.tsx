import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { AxiosResponse } from 'axios';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { apiClient } from '@/shared/lib/axios';
import type * as SharedAxios from '@/shared/lib/axios';

import { MedicineChargePanel } from '../components/medicine-charge-panel';
import { DispenseConfirmPage } from '../pages/dispense-confirm-page';

vi.mock('@/shared/lib/axios', async (importOriginal) => {
  const actual = await importOriginal<typeof SharedAxios>();
  return {
    ...actual,
    apiClient: {
      get: vi.fn(),
      post: vi.fn(),
    },
  };
});

const VISIT_CODE = 'VIS-2026-0501';
const RX_CODE = 'RX-2026-0415-0088';

const MEDICINE_CHARGES = {
  visitId: 501,
  visitCode: VISIT_CODE,
  visitStatus: 'IN_PROGRESS',
  patientId: 108,
  charges: [
    {
      chargeId: 201,
      chargeSource: 'PERSISTED',
      serviceId: null,
      serviceCode: 'MED-011',
      serviceName: null,
      diagnosticOrderId: null,
      unitPrice: 42000,
      paymentRequirement: 'REQUIRED',
      payable: true,
      chargeDataStatus: 'VALID',
      chargeType: 'MEDICINE',
      chargeStatus: 'ACTIVE',
      lineSettlementStatus: 'UNPAID',
      paymentStatus: 'UNPAID',
      prescriptionId: 88,
      prescriptionItemId: 101,
      medicineId: 11,
      medicineCode: 'MED-011',
      medicineName: 'Bismuth subsalicylate 300mg',
      quantity: 28,
      medicineUnitPrice: 1500,
    },
    {
      chargeId: 202,
      chargeSource: 'PERSISTED',
      serviceId: null,
      serviceCode: 'MED-012',
      serviceName: null,
      diagnosticOrderId: null,
      unitPrice: 28000,
      paymentRequirement: 'REQUIRED',
      payable: true,
      chargeDataStatus: 'VALID',
      chargeType: 'MEDICINE',
      chargeStatus: 'ACTIVE',
      lineSettlementStatus: 'UNPAID',
      paymentStatus: 'UNPAID',
      prescriptionId: 88,
      prescriptionItemId: 102,
      medicineId: 12,
      medicineCode: 'MED-012',
      medicineName: 'Esomeprazole 40mg',
      quantity: 14,
      medicineUnitPrice: 2000,
    },
    {
      chargeId: 203,
      chargeSource: 'PERSISTED',
      serviceId: null,
      serviceCode: 'MED-013',
      serviceName: null,
      diagnosticOrderId: null,
      unitPrice: 10000,
      paymentRequirement: 'REQUIRED',
      payable: true,
      chargeDataStatus: 'VALID',
      chargeType: 'MEDICINE',
      chargeStatus: 'ACTIVE',
      lineSettlementStatus: 'PAID',
      paymentStatus: 'PAID',
      prescriptionId: 88,
      prescriptionItemId: 103,
      medicineId: 13,
      medicineCode: 'MED-013',
      medicineName: 'Metronidazole 500mg',
      quantity: 10,
      medicineUnitPrice: 1000,
    },
  ],
  payableTotal: 70000,
  hasUnpricedPayableCharges: false,
  amountDue: 70000,
  currency: 'VND',
  recognizedPaidTotal: 10000,
  settlementStatus: 'UNPAID',
  paymentId: null,
  paymentCode: null,
  paymentStatus: 'UNPAID',
  paymentAmount: null,
  paymentMethod: null,
  paidAt: null,
  externalReference: null,
  canPayByQr: true,
};

const CASH_RESPONSE = {
  visitId: 501,
  visitCode: VISIT_CODE,
  paymentId: 900,
  paymentCode: 'CASH-20261129-0001',
  amount: 70000,
  currency: 'VND',
  status: 'PAID',
  paymentMethod: 'CASH',
  collectedByStaffId: 6,
  collectedByStaffName: 'DS. Trần Thu Hương',
  idempotencyKey: 'key',
  paidAt: '2026-11-29T09:10:00Z',
  isIdempotentReplay: false,
  allocations: [],
};

const SAMPLE_DISPENSE_CONTEXT = {
  prescriptionId: 88,
  rxCode: RX_CODE,
  ticketNo: 'PHA-012',
  visitCode: VISIT_CODE,
  issuedAt: '29/11/2026 08:30',
  doctorName: 'TS.BS Nguyễn Minh Đức',
  totalPaidFormatted: 'Chưa cập nhật',
  paymentMethodLabel: 'CHƯA THANH TOÁN',
  paymentStatus: 'UNPAID',
  regimenBadge: 'Phác đồ ngoại trú 14 ngày',
  receiver: {
    fullName: 'NGUYỄN VĂN AN',
    patientCode: 'PAT-2024-0108',
    identityCard: '001088******',
    phone: '0912345678',
    receiverName: 'NGUYỄN VĂN AN',
    relationship: 'Bản thân',
    isIdentityVerified: false,
  },
  medications: [
    {
      id: 'item-101',
      orderIndex: 1,
      prescriptionItemId: 101,
      medicineId: 11,
      drugName: 'Bismuth subsalicylate 300mg',
      qtyLabel: '28 Viên',
      prescribedQuantity: 28,
      dispensedQuantity: 28,
      unit: 'Viên',
      batchCode: 'LO-2405',
      batchId: 1001,
      expiryDate: '30/12/2028',
      dosageInstruction: 'Uống 2 viên/lần trước ăn',
      warningNote: 'Có thể làm sẫm màu lưỡi tạm thời',
    },
  ],
  checks: [{ id: 'chk-1', label: 'Đã đối chiếu tên thuốc và hàm lượng', checked: false }],
  canDispense: false,
  disabledReason:
    'Chặn xuất kho: [MEDICINE_PAYMENT_REQUIRED] Chưa thanh toán tiền thuốc. Vui lòng thu tiền thuốc tại quầy thuốc trước khi bàn giao.',
  dispenseStatus: 'PENDING',
};

function createTestQueryClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

function renderPanel() {
  return render(
    <QueryClientProvider client={createTestQueryClient()}>
      <MedicineChargePanel visitIdOrCode={VISIT_CODE} rxCode={RX_CODE} />
    </QueryClientProvider>,
  );
}

function renderDispensePage() {
  useAuthStore.setState({
    user: {
      id: 6,
      email: 'duocsi@medflow.test',
      fullName: 'DS. Trần Thu Hương',
      roles: ['PHARMACY_STAFF'],
      patientCode: null,
    },
    accessToken: 'tok',
    refreshToken: 'rtok',
    isAuthenticated: true,
  });

  return render(
    <QueryClientProvider client={createTestQueryClient()}>
      <MemoryRouter initialEntries={[`/pharmacy/prescriptions/${RX_CODE}/dispense`]}>
        <Routes>
          <Route
            path="/pharmacy/prescriptions/:prescriptionCode/dispense"
            element={<DispenseConfirmPage />}
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Pharmacy medicine charge collection (#866/#867)', () => {
  beforeEach(() => {
    vi.mocked(apiClient.get).mockReset();
    vi.mocked(apiClient.post).mockReset();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('renders MEDICINE lines + total and collects cash with all payable charge ids and a UUID key', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({
      data: MEDICINE_CHARGES,
    } as AxiosResponse);
    const postMock = vi.mocked(apiClient.post).mockResolvedValue({
      data: CASH_RESPONSE,
    } as AxiosResponse);

    renderPanel();

    expect(await screen.findByText('Bismuth subsalicylate 300mg')).toBeInTheDocument();
    expect(screen.getByText('Esomeprazole 40mg')).toBeInTheDocument();
    // Dòng đã thanh toán không còn trong danh sách phải thu.
    expect(screen.queryByText('Metronidazole 500mg')).not.toBeInTheDocument();
    expect(screen.getByText('70.000 VNĐ')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Thu tiền mặt/i }));
    expect(await screen.findByText(/Xác nhận đã nhận đủ tiền mặt/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Xác nhận thu tiền/i }));

    await waitFor(() => expect(postMock).toHaveBeenCalledTimes(1));
    const [url, body] = postMock.mock.calls[0] as [string, Record<string, unknown>];
    expect(url).toBe(`/pharmacy/visits/${VISIT_CODE}/payments/cash`);
    expect(body.visitChargeIds).toEqual([201, 202]);
    expect(body.idempotencyKey).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );

    expect(await screen.findByText(/CASH-20261129-0001/i)).toBeInTheDocument();
  });

  it('surfaces the backend 409 CHARGE_ALREADY_PAID message on cash collection', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({
      data: MEDICINE_CHARGES,
    } as AxiosResponse);
    vi.mocked(apiClient.post).mockRejectedValue(
      Object.assign(new Error('Conflict'), {
        isAxiosError: true,
        response: { status: 409, data: { detail: 'Khoản thu đã được thanh toán.' } },
      }),
    );

    renderPanel();
    expect(await screen.findByText('Bismuth subsalicylate 300mg')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Thu tiền mặt/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Xác nhận thu tiền/i }));

    expect(await screen.findByText('Khoản thu đã được thanh toán.')).toBeInTheDocument();
  });

  it('dispense-confirm blocks unpaid medicine with MEDICINE_PAYMENT_REQUIRED alert + charge panel', async () => {
    vi.mocked(apiClient.get).mockImplementation((url: string) => {
      if (url.includes('/charges')) {
        return Promise.resolve({ data: MEDICINE_CHARGES } as AxiosResponse);
      }
      return Promise.resolve({ data: SAMPLE_DISPENSE_CONTEXT } as AxiosResponse);
    });

    renderDispensePage();

    expect(await screen.findByText(/\[MEDICINE_PAYMENT_REQUIRED\]/)).toBeInTheDocument();
    expect(await screen.findByText('Tiền thuốc cần thu tại quầy')).toBeInTheDocument();
    expect(await screen.findByText('Bismuth subsalicylate 300mg')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Thu tiền mặt/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Tạo mã QR/i })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Xác nhận Hoàn tất Bàn giao & Trừ tồn kho/i }),
    ).toBeDisabled();
  });
});
