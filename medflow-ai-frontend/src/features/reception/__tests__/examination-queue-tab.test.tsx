import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';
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

let getSpy: MockInstance;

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
      if (url !== '/reception/examination-queue') {
        throw new Error(`Unexpected GET ${url}`);
      }
      const params = (config as { params?: Record<string, unknown> } | undefined)?.params ?? {};
      return { data: filterResponse(params) } as never;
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

    fireEvent.change(screen.getByLabelText('Lọc theo khoa'), {
      target: { value: 'Khoa Tim mạch' },
    });

    expect(within(grid).getByText('Phòng khám Tim mạch 1')).toBeInTheDocument();
    expect(within(grid).queryByText('Phòng khám Nội 1')).not.toBeInTheDocument();
    expect(localStorage.getItem(DEPARTMENT_STORAGE_KEY)).toBe('Khoa Tim mạch');

    unmount();
    renderPage();

    await waitFor(() => {
      expect((screen.getByLabelText('Lọc theo khoa') as HTMLSelectElement).value).toBe(
        'Khoa Tim mạch',
      );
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
    fireEvent.change(screen.getByLabelText('Lọc theo khoa'), {
      target: { value: 'Khoa Tim mạch' },
    });

    expect(screen.getByLabelText('Lọc theo khoa')).toBeInTheDocument();
  });

  it('bấm thẻ phòng mở hàng đợi của phòng đó, giữ thao tác In/Thu/Phân/Chuyển và phân trang server', async () => {
    renderPage();

    await waitFor(() => {
      expect(screen.getByText('Bệnh nhân P101')).toBeInTheDocument();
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

    expect(await screen.findByText('Bệnh nhân P103')).toBeInTheDocument();
    expect(screen.queryByText('Bệnh nhân P101')).not.toBeInTheDocument();

    expect(
      screen.getByRole('button', { name: 'In phiếu khám cho Bệnh nhân P103' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Thu tiền mặt cho Bệnh nhân P103' }),
    ).toBeInTheDocument();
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
      expect(screen.getByText('Bệnh nhân P103')).toBeInTheDocument();
    });

    fireEvent.click(
      screen.getByRole('button', { name: /Mở hàng đợi phòng P\.103 — Phòng khám Tim mạch 1/i }),
    );

    await waitFor(() => {
      expect(screen.queryByText('Bệnh nhân P101')).not.toBeInTheDocument();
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

    expect(await screen.findByText('Bệnh nhân P101')).toBeInTheDocument();
  });
});
