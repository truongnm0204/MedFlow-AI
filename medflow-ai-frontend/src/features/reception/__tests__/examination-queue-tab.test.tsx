import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';
import type {
  GenerateQrPaymentResponse,
  VisitChargesResponse,
} from '@/features/payment/types/payment.types';
import { apiClient } from '@/shared/lib/axios';
import { getHospitalTodayIso } from '@/shared/lib/hospital-date';

import { ExaminationQueuePage } from '../pages/examination-queue-page';
import type {
  ExaminationQueueEntryDto,
  ExaminationQueueResponseDto,
  ServicePointQueueDto,
} from '../types/examination-queue.types';

const DEPARTMENT_STORAGE_KEY = 'medflow.reception.examination-queue.department';

function buildEntry(
  id: string,
  servicePointId: string,
  roomCode: string,
  roomName: string,
  departmentName: string,
  patientName: string,
  patientCode: string,
  servingOrder = 1,
): ExaminationQueueEntryDto {
  return {
    id,
    date: getHospitalTodayIso(),
    queueNumber: servingOrder,
    ticketNo: `${roomCode}-${servingOrder}`,
    servingOrder,
    visitCode: `VIS-${id}`,
    patientName,
    patientCode,
    visitType: 'SCHEDULED',
    servicePointId,
    roomCode,
    roomName,
    departmentName,
    doctorName: `BS. ${roomCode}`,
    status: 'WAITING',
    priority: 'NORMAL',
    queueType: 'EXAMINATION',
    presenceStatus: 'PRESENT',
    arrivalClass: 'ON_TIME_OR_GRACE',
    scheduledAt: null,
    checkedInAt: '08:00',
    calledAt: null,
    startedAt: null,
    blockedReason: null,
    isExaminationFeePaid: true,
  };
}

function buildServicePoint(
  servicePointId: string,
  roomCode: string,
  roomName: string,
  departmentName: string,
  patientName: string,
  patientCode: string,
): ServicePointQueueDto {
  return {
    servicePointId,
    servicePointName: roomName,
    roomCode,
    roomName,
    departmentName,
    doctorName: `BS. ${roomCode}`,
    isActive: true,
    currentServingTicketNo: null,
    nextTicketNo: `${roomCode}-1`,
    waitingCount: 1,
    inProgressCount: 0,
    completedCount: 0,
    skippedCount: 0,
    entries: [
      buildEntry(
        `q-${servicePointId}`,
        servicePointId,
        roomCode,
        roomName,
        departmentName,
        patientName,
        patientCode,
      ),
    ],
  };
}

const DEPARTMENT_IDS: Record<string, number> = {
  'Khoa Nội tổng quát': 1,
  'Khoa Tim mạch': 2,
};

const WALK_IN_CATALOG = {
  hospitalId: 1,
  hospitalName: 'Bệnh viện MedFlow',
  departments: [
    { id: 1, code: 'NOI', name: 'Khoa Nội tổng quát', location: 'Tầng 1', services: [] },
    { id: 2, code: 'TIM', name: 'Khoa Tim mạch', location: 'Tầng 2', services: [] },
  ],
  symptomOptions: [],
};

const ALL_SERVICE_POINTS: ServicePointQueueDto[] = [
  buildServicePoint(
    'sp-1',
    'P.101',
    'Phòng khám Nội 1',
    'Khoa Nội tổng quát',
    'Bệnh nhân P101',
    'BN-P101',
  ),
  buildServicePoint(
    'sp-2',
    'P.102',
    'Phòng khám Nội 2',
    'Khoa Nội tổng quát',
    'Bệnh nhân P102',
    'BN-P102',
  ),
  buildServicePoint(
    'sp-3',
    'P.103',
    'Phòng khám Tim mạch 1',
    'Khoa Tim mạch',
    'Bệnh nhân P103',
    'BN-P103',
  ),
];

function filterResponse(params: Record<string, unknown> = {}): ExaminationQueueResponseDto {
  const keyword = String(params.keyword ?? '')
    .trim()
    .toLowerCase();
  let servicePoints = ALL_SERVICE_POINTS;

  if (params.servicePointId) {
    servicePoints = servicePoints.filter((sp) => sp.servicePointId === params.servicePointId);
  }

  if (params.departmentId) {
    servicePoints = servicePoints.filter(
      (sp) => DEPARTMENT_IDS[sp.departmentName] === Number(params.departmentId),
    );
  }

  if (keyword) {
    servicePoints = servicePoints
      .map((sp) => ({
        ...sp,
        entries: sp.entries.filter(
          (entry) =>
            entry.patientName.toLowerCase().includes(keyword) ||
            entry.patientCode.toLowerCase().includes(keyword),
        ),
      }))
      .filter((sp) => sp.entries.length > 0);
  }

  return {
    queueDate: String(params.date ?? getHospitalTodayIso()),
    facilityName: 'Bệnh viện MedFlow',
    shiftLabel: 'Ca sáng',
    generatedAtUtc: '2026-12-02T01:00:00Z',
    stats: {
      totalEntries: 45,
      waitingCount: 30,
      calledOrServingCount: 10,
      completedCount: 4,
      skippedCount: 1,
      activeServicePoints: 3,
    },
    servicePoints,
    total: 45,
    page: Number(params.page ?? 1),
    pageSize: Number(params.pageSize ?? 20),
  };
}

function buildRoomSummary(params: Record<string, unknown> = {}) {
  const points = params.departmentId
    ? ALL_SERVICE_POINTS.filter(
        (sp) => DEPARTMENT_IDS[sp.departmentName] === Number(params.departmentId),
      )
    : ALL_SERVICE_POINTS;

  return {
    queueDate: String(params.date ?? getHospitalTodayIso()),
    generatedAtUtc: '2026-12-02T01:00:00Z',
    totalRooms: points.length,
    activeRooms: points.length,
    suspendedRooms: 0,
    waitingCount: points.reduce((acc, sp) => acc + sp.waitingCount, 0),
    inProgressCount: points.reduce((acc, sp) => acc + sp.inProgressCount, 0),
    completedCount: points.reduce((acc, sp) => acc + sp.completedCount, 0),
    rooms: points.map((sp) => ({
      servicePointId: sp.servicePointId,
      roomId: null,
      roomCode: sp.roomCode,
      roomName: sp.roomName,
      departmentName: sp.departmentName,
      doctorName: sp.doctorName,
      isActive: sp.isActive,
      status: sp.isActive ? 'ACTIVE' : 'SUSPENDED',
      currentPatientName: null,
      currentTicketNo: sp.currentServingTicketNo,
      nextPatientName: sp.entries[0]?.patientName ?? null,
      nextTicketNo: sp.nextTicketNo,
      waitingCount: sp.waitingCount,
      inProgressCount: sp.inProgressCount,
      completedCount: sp.completedCount,
      skippedCount: sp.skippedCount,
    })),
  };
}

let getSpy: MockInstance;
let postSpy: MockInstance;

function buildCharges(visitCode: string): VisitChargesResponse {
  return {
    visitId: 103,
    visitCode,
    visitStatus: 'AWAITING_RESULTS',
    patientId: 15,
    payableTotal: 150000,
    hasUnpricedPayableCharges: false,
    amountDue: 150000,
    selectedAmountDue: 150000,
    currency: 'VND',
    recognizedPaidTotal: 0,
    settlementStatus: 'UNPAID',
    paymentId: null,
    paymentCode: null,
    paymentStatus: 'UNPAID',
    paymentAmount: null,
    paymentMethod: 'CASH',
    paidAt: null,
    externalReference: null,
    canPayByQr: true,
    charges: [
      {
        chargeId: 501,
        chargeSource: 'PERSISTED',
        serviceId: 9,
        serviceCode: 'XN-01',
        serviceName: 'Xét nghiệm đường huyết CLS',
        diagnosticOrderId: 900,
        unitPrice: 150000,
        paymentRequirement: 'REQUIRED',
        payable: true,
        chargeDataStatus: 'VALID',
        chargeType: 'DIAGNOSTIC',
        chargeStatus: 'ACTIVE',
        lineSettlementStatus: 'UNPAID',
        canPayByQr: true,
        requiredForConclusion: true,
        selectionStatus: 'ACCEPTED',
      },
    ],
  };
}

function buildQrResponse(visitCode: string): GenerateQrPaymentResponse {
  return {
    visitId: 103,
    visitCode,
    paymentId: 77,
    paymentCode: 'QR-CLS-1',
    amount: 150000,
    currency: 'VND',
    status: 'PENDING',
    qrPayload: '00020101021238570010A0000007270127000697043601140011000012345',
    bankBin: '970436',
    accountNumber: '0011000012345',
    accountName: 'BENH VIEN MEDFLOW',
    transferContent: 'CLS VIS',
    issueKind: 'CREATED',
  };
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <ExaminationQueuePage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('ExaminationQueuePage — tab Hàng đợi khám theo khoa/phòng', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();

    getSpy = vi.spyOn(apiClient, 'get').mockImplementation(async (url, config) => {
      const params = (config as { params?: Record<string, unknown> } | undefined)?.params ?? {};
      if (url === '/reception/examination-queue') {
        return { data: filterResponse(params) } as never;
      }
      if (url === '/reception/room-summary') {
        return { data: buildRoomSummary(params) } as never;
      }
      if (url === '/reception/walk-in/catalog') {
        return { data: WALK_IN_CATALOG } as never;
      }
      const chargesMatch = String(url).match(/^\/reception\/visits\/([^/]+)\/charges$/);
      if (chargesMatch) {
        return { data: buildCharges(decodeURIComponent(chargesMatch[1]!)) } as never;
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    postSpy = vi.spyOn(apiClient, 'post').mockImplementation(async (url) => {
      const qrMatch = String(url).match(/^\/reception\/visits\/([^/]+)\/payments\/qr$/);
      if (qrMatch) {
        return { data: buildQrResponse(decodeURIComponent(qrMatch[1]!)) } as never;
      }
      throw new Error(`Unexpected POST ${url}`);
    });

    useAuthStore.setState({
      user: {
        id: 5,
        email: 'letan@medflow.test',
        fullName: 'Lê Tân Tiếp Đón',
        roles: ['RECEPTION'],
        patientCode: null,
      },
      accessToken: 'tok-reception',
      refreshToken: 'rtok-reception',
      isAuthenticated: true,
    });
  });

  it('lọc lưới phòng theo khoa và ghi nhớ lựa chọn qua localStorage', async () => {
    const { unmount } = renderPage();

    const grid = await screen.findByLabelText('Lưới phòng khám theo khoa');
    expect(within(grid).getByText('Phòng khám Nội 1')).toBeInTheDocument();
    expect(within(grid).getByText('Phòng khám Tim mạch 1')).toBeInTheDocument();
    await screen.findByRole('option', { name: 'Khoa Tim mạch' });

    fireEvent.change(screen.getByLabelText('Lọc theo khoa'), {
      target: { value: '2' },
    });

    await waitFor(() => {
      expect(within(grid).getByText('Phòng khám Tim mạch 1')).toBeInTheDocument();
      expect(within(grid).queryByText('Phòng khám Nội 1')).not.toBeInTheDocument();
    });
    expect(localStorage.getItem(DEPARTMENT_STORAGE_KEY)).toBe('2');
    expect(getSpy).toHaveBeenCalledWith('/reception/examination-queue', {
      params: {
        date: getHospitalTodayIso(),
        page: 1,
        pageSize: 20,
        departmentId: 2,
      },
    });
    expect(getSpy).toHaveBeenCalledWith('/reception/room-summary', {
      params: { date: getHospitalTodayIso(), departmentId: 2 },
    });

    unmount();
    renderPage();

    await waitFor(() => {
      expect((screen.getByLabelText('Lọc theo khoa') as HTMLSelectElement).value).toBe('2');
    });
  });

  it('không văng khi localStorage bị chặn hoặc đầy', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage full');
    });

    renderPage();

    await screen.findByLabelText('Lưới phòng khám theo khoa');
    await screen.findByRole('option', { name: 'Khoa Tim mạch' });
    fireEvent.change(screen.getByLabelText('Lọc theo khoa'), {
      target: { value: '2' },
    });

    expect(screen.getByLabelText('Lọc theo khoa')).toBeInTheDocument();
  });

  it('bấm thẻ phòng mở hàng đợi của phòng đó, giữ thao tác In/Thu/Phân/Chuyển và phân trang server', async () => {
    renderPage();

    await waitFor(() => {
      expect(screen.getAllByText('Bệnh nhân P101').length).toBeGreaterThan(0);
    });

    fireEvent.click(
      screen.getByRole('button', { name: /Mở hàng đợi phòng P\.103 — Phòng khám Tim mạch 1/i }),
    );

    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledWith('/reception/examination-queue', {
        params: {
          date: getHospitalTodayIso(),
          page: 1,
          pageSize: 20,
          servicePointId: 'sp-3',
        },
      });
    });

    expect((await screen.findAllByText('Bệnh nhân P103')).length).toBeGreaterThan(0);
    expect(
      screen.queryByRole('button', { name: 'In phiếu khám cho Bệnh nhân P101' }),
    ).not.toBeInTheDocument();

    expect(
      screen.getByRole('button', { name: 'In phiếu khám cho Bệnh nhân P103' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Thu tiền cho Bệnh nhân P103' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Phân buồng khám cho Bệnh nhân P103' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Chuyển phòng khám cho Bệnh nhân P103' }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Trang 2' }));

    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledWith('/reception/examination-queue', {
        params: {
          date: getHospitalTodayIso(),
          page: 2,
          pageSize: 20,
          servicePointId: 'sp-3',
        },
      });
    });
  });

  it('tìm tên/mã bệnh nhân trên toàn bộ phòng dù đang chọn một phòng', async () => {
    renderPage();

    await waitFor(() => {
      expect(screen.getAllByText('Bệnh nhân P103').length).toBeGreaterThan(0);
    });

    fireEvent.click(
      screen.getByRole('button', { name: /Mở hàng đợi phòng P\.103 — Phòng khám Tim mạch 1/i }),
    );

    await waitFor(() => {
      expect(
        screen.queryByRole('button', { name: 'In phiếu khám cho Bệnh nhân P101' }),
      ).not.toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText('Tìm kiếm trong hàng đợi khám'), {
      target: { value: 'Bệnh nhân P101' },
    });

    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledWith('/reception/examination-queue', {
        params: {
          date: getHospitalTodayIso(),
          page: 1,
          pageSize: 20,
          keyword: 'Bệnh nhân P101',
        },
      });
    });

    expect(
      await screen.findByRole('button', { name: 'In phiếu khám cho Bệnh nhân P101' }),
    ).toBeInTheDocument();

    // Có từ khoá: ẩn lưới phòng, kết quả nằm ngay dưới ô tìm và kèm phòng.
    expect(screen.queryByLabelText('Lưới phòng khám theo khoa')).not.toBeInTheDocument();
    const searchResults = screen.getByLabelText('Kết quả tìm kiếm hàng đợi khám');
    expect(within(searchResults).getByText('P.101')).toBeInTheDocument();
    expect(within(searchResults).getByText('Bệnh nhân P101')).toBeInTheDocument();
  });

  it('chỉ hiện phòng có hoạt động và cho phép hiện/ẩn phòng trống', async () => {
    const originalImpl = getSpy.getMockImplementation()!;
    const idleRoom = {
      servicePointId: 'sp-idle',
      roomId: null,
      roomCode: 'P.199',
      roomName: 'Phòng khám trống',
      departmentName: 'Khoa Nội tổng quát',
      doctorName: 'BS. Trống',
      isActive: true,
      status: 'ACTIVE',
      currentPatientName: null,
      currentTicketNo: null,
      nextPatientName: null,
      nextTicketNo: null,
      waitingCount: 0,
      inProgressCount: 0,
      completedCount: 0,
      skippedCount: 0,
    };
    getSpy.mockImplementation(async (url, config) => {
      if (url === '/reception/room-summary') {
        const base = buildRoomSummary(
          (config as { params?: Record<string, unknown> } | undefined)?.params ?? {},
        );
        return {
          data: {
            ...base,
            totalRooms: base.rooms.length + 1,
            rooms: [...base.rooms, idleRoom],
          },
        } as never;
      }
      return originalImpl(url, config);
    });

    renderPage();

    const grid = await screen.findByLabelText('Lưới phòng khám theo khoa');
    expect(within(grid).queryByText('Phòng khám trống')).not.toBeInTheDocument();
    expect(within(grid).getByText('Phòng khám Nội 1')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Hiện cả phòng trống \(1\)/i }));

    const idleCard = await screen.findByRole('button', {
      name: /Mở hàng đợi phòng P\.199 — Phòng khám trống/i,
    });
    expect(within(idleCard).queryByText('Chưa gọi')).not.toBeInTheDocument();
    expect(within(idleCard).getByText('Không có hoạt động')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Ẩn phòng trống' }));
    await waitFor(() => {
      expect(
        screen.queryByRole('button', {
          name: /Mở hàng đợi phòng P\.199 — Phòng khám trống/i,
        }),
      ).not.toBeInTheDocument();
    });
  });

  it('entry COMPLETED vẫn hiện Thu tiền, mở modal khoản CLS và tạo VietQR', async () => {
    const targetEntry = ALL_SERVICE_POINTS[2]!.entries[0]!;
    const originalStatus = targetEntry.status;
    targetEntry.status = 'COMPLETED';

    try {
      renderPage();

      const cashButton = await screen.findByRole('button', {
        name: 'Thu tiền cho Bệnh nhân P103',
      });
      expect(cashButton).toBeEnabled();
      fireEvent.click(cashButton);

      expect(await screen.findByText('Xét nghiệm đường huyết CLS')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /Tạo QR VietQR \(1\)/i }));

      expect(
        await screen.findByRole('img', { name: /Mã QR thanh toán QR-CLS-1/i }),
      ).toBeInTheDocument();
      expect(postSpy).toHaveBeenCalledWith(
        `/reception/visits/${targetEntry.visitCode}/payments/qr`,
        expect.objectContaining({
          visitChargeIds: [501],
          idempotencyKey: expect.any(String),
        }),
      );
    } finally {
      targetEntry.status = originalStatus;
    }
  });

  it('render bước lượt khám khi backend trả currentStep và khoản chưa thanh toán', async () => {
    const entry = ALL_SERVICE_POINTS[0]!.entries[0]!;
    entry.currentStep = 'CLS_PAYMENT_PENDING';
    entry.visitStatus = 'AWAITING_RESULTS';
    entry.unpaidCount = 2;
    entry.unpaidAmount = 270000;

    try {
      renderPage();

      expect(await screen.findByText(/Chờ thanh toán CLS/)).toBeInTheDocument();
      expect(screen.getByText('Chưa TT: 2 khoản • 270.000 đ')).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Thu tiền cho Bệnh nhân P101' }),
      ).toBeInTheDocument();
    } finally {
      delete entry.currentStep;
      delete entry.visitStatus;
      delete entry.unpaidCount;
      delete entry.unpaidAmount;
    }
  });

  it('isExaminationFeePaid=false -> badge "Chưa thanh toán phí khám" và khoá chuyển Chờ khám', async () => {
    const entry = ALL_SERVICE_POINTS[0]!.entries[0]!;
    entry.isExaminationFeePaid = false;

    try {
      renderPage();

      expect(await screen.findByText('Chưa thanh toán phí khám')).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Cập nhật trạng thái hàng đợi cho Bệnh nhân P101' }),
      ).toBeDisabled();
      expect(
        screen.getByRole('button', { name: /Xử lý đến sớm hoặc Safe Backfill cho Bệnh nhân P101/ }),
      ).toBeDisabled();
    } finally {
      delete entry.isExaminationFeePaid;
    }
  });

  it('isExaminationFeePaid=true -> không chặn chuyển Chờ khám', async () => {
    const entry = ALL_SERVICE_POINTS[0]!.entries[0]!;
    entry.isExaminationFeePaid = true;

    try {
      renderPage();

      await screen.findAllByText('Bệnh nhân P101');
      expect(
        screen.getByRole('button', { name: 'Cập nhật trạng thái hàng đợi cho Bệnh nhân P101' }),
      ).toBeEnabled();
      expect(screen.queryByText('Chưa thanh toán phí khám')).toBeNull();
    } finally {
      delete entry.isExaminationFeePaid;
    }
  });

  it('isExaminationFeePaid=null -> chặn kèm lý do "Chưa có dữ liệu phí khám"', async () => {
    const entry = ALL_SERVICE_POINTS[0]!.entries[0]!;
    entry.isExaminationFeePaid = null;

    try {
      renderPage();

      await screen.findAllByText('Bệnh nhân P101');
      expect(screen.getByText('Chưa có dữ liệu phí khám')).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Cập nhật trạng thái hàng đợi cho Bệnh nhân P101' }),
      ).toBeDisabled();
    } finally {
      entry.isExaminationFeePaid = true;
    }
  });

  it('ẩn Thu tiền khi backend báo không còn khoản chưa thanh toán', async () => {
    const entry = ALL_SERVICE_POINTS[0]!.entries[0]!;
    entry.unpaidCount = 0;
    entry.unpaidAmount = 0;

    try {
      renderPage();

      await screen.findAllByText('Bệnh nhân P101');
      expect(
        screen.queryByRole('button', { name: 'Thu tiền cho Bệnh nhân P101' }),
      ).not.toBeInTheDocument();
    } finally {
      delete entry.unpaidCount;
      delete entry.unpaidAmount;
    }
  });
});
