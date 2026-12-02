import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { apiClient } from '@/shared/lib/axios';
import { getHospitalTodayIso } from '@/shared/lib/hospital-date';

import { QueuePreviewTable } from '../components/queue-preview-table';
import { ExaminationQueuePage } from '../pages/examination-queue-page';
import { PatientSearchPage } from '../pages/patient-search-page';
import type {
  ExaminationQueueEntryDto,
  ExaminationQueueResponseDto,
} from '../types/examination-queue.types';
import type { QueueEntry } from '../types/reception.types';

const patientItem = {
  id: 1,
  patientCode: 'BN-2024-0018',
  fullName: 'Nguyễn Văn An',
  gender: 'MALE',
  dateOfBirth: '1988-05-14',
  identityCardMasked: '0010***345',
  phone: '0912345678',
  address: 'Hà Nội',
  totalPastVisits: 6,
  todayAppointment: null,
};

const queueEntries: QueueEntry[] = Array.from({ length: 12 }, (_, index) => ({
  id: `q-${index + 1}`,
  ticketNo: `A${String(index + 1).padStart(3, '0')}`,
  patientName: `Bệnh nhân ${index + 1}`,
  patientCode: `BN-2024-${String(index + 1).padStart(4, '0')}`,
  visitType: 'SCHEDULED',
  room: 'P.101',
  status: 'WAITING',
  checkedInAt: '08:00',
  priority: 'NORMAL',
}));

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Reception pagination', () => {
  it('patient search requests the selected server page and disables controls at boundaries', async () => {
    const user = userEvent.setup();
    const getSpy = vi.spyOn(apiClient, 'get').mockImplementation(async (url, config) => {
      if (url !== '/reception/patients/search') {
        throw new Error(`Unexpected GET ${url}`);
      }
      const params = (config as { params?: Record<string, unknown> } | undefined)?.params ?? {};
      const page = Number(params.page ?? 1);
      return {
        data: {
          items: [patientItem],
          totalCount: 25,
          page,
          pageSize: Number(params.pageSize ?? 20),
          counts: { all: 25, hasAppointment: 0, checkedIn: 0, noAppointment: 25 },
        },
      } as never;
    });

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <PatientSearchPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await screen.findByText('BN-2024-0018');
    expect(screen.getByRole('button', { name: 'Trang trước' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Trang tiếp' })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: 'Trang 2' }));

    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledWith(
        '/reception/patients/search',
        expect.objectContaining({
          params: expect.objectContaining({ page: 2, pageSize: 20 }),
        }),
      );
    });
    expect(screen.getByRole('button', { name: 'Trang tiếp' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Trang trước' })).toBeEnabled();
  });

  it('queue preview shows Late Recovery order note for late entries', () => {
    render(
      <QueuePreviewTable
        entries={[
          {
            ...queueEntries[0],
            arrivalClass: 'LATE',
            isLate: true,
            lateMinutes: 12,
            checkedInAt: '09:12',
          },
        ]}
        queueDate="2026-12-02"
        totalItems={1}
        currentPage={1}
        pageSize={10}
        onPageChange={() => undefined}
      />,
    );

    expect(screen.getByText('Đến muộn')).toBeInTheDocument();
    expect(screen.getByText('Xếp theo giờ check-in 09:12')).toBeInTheDocument();
  });

  it('queue preview renders the server page and delegates page changes', async () => {
    const user = userEvent.setup();
    const onPageChange = vi.fn();
    render(
      <QueuePreviewTable
        entries={queueEntries.slice(0, 10)}
        queueDate="2026-12-02"
        totalItems={25}
        currentPage={1}
        pageSize={10}
        onPageChange={onPageChange}
      />,
    );

    expect(screen.getByText('A001')).toBeInTheDocument();
    expect(screen.getByText('A010')).toBeInTheDocument();
    expect(screen.queryByText('A011')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Trang trước' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Trang 3' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Trang tiếp' }));

    expect(onPageChange).toHaveBeenCalledWith(2);
    // Component không tự cắt trang: vẫn render đúng entries server đã trả.
    expect(screen.getByText('A010')).toBeInTheDocument();
    expect(screen.queryByText('A011')).not.toBeInTheDocument();
  });

  it('examination queue sends date/page/pageSize, resets page on filter changes and renders the server page', async () => {
    const user = userEvent.setup();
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

    const buildEntry = (ticketNo: string, servingOrder: number): ExaminationQueueEntryDto => ({
      id: `q-${ticketNo}`,
      date: '2026-11-09',
      queueNumber: servingOrder,
      ticketNo,
      servingOrder,
      visitCode: `VIS-${ticketNo}`,
      patientName: `Bệnh nhân ${ticketNo}`,
      patientCode: `BN-${ticketNo}`,
      visitType: 'SCHEDULED',
      servicePointId: 'sp-1',
      roomCode: 'P.101',
      roomName: 'Phòng khám 1',
      departmentName: 'Khoa Nội',
      doctorName: 'BS. Test',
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
    });

    const getSpy = vi.spyOn(apiClient, 'get').mockImplementation(async (url, config) => {
      if (url === '/reception/room-summary') {
        return {
          data: {
            queueDate: getHospitalTodayIso(),
            generatedAtUtc: '2026-11-09T01:00:00Z',
            totalRooms: 0,
            activeRooms: 0,
            suspendedRooms: 0,
            waitingCount: 0,
            inProgressCount: 0,
            completedCount: 0,
            rooms: [],
          },
        } as never;
      }
      if (url === '/reception/walk-in/catalog') {
        return { data: { departments: [], symptomOptions: [] } } as never;
      }
      if (url !== '/reception/examination-queue') {
        throw new Error(`Unexpected GET ${url}`);
      }
      const params = (config as { params?: Record<string, unknown> } | undefined)?.params ?? {};
      const page = Number(params.page ?? 1);
      const pageSize = Number(params.pageSize ?? 20);
      const firstOrder = (page - 1) * pageSize + 1;
      return {
        data: {
          queueDate: String(params.date ?? getHospitalTodayIso()),
          facilityName: 'Bệnh viện MedFlow',
          shiftLabel: 'Ca sáng',
          generatedAtUtc: `2026-11-09T01:0${page}:00Z`,
          stats: {
            totalEntries: 45,
            waitingCount: 7,
            calledOrServingCount: 3,
            completedCount: 2,
            skippedCount: 1,
            activeServicePoints: 1,
          },
          servicePoints: [
            {
              servicePointId: 'sp-1',
              servicePointName: 'Điểm khám 1',
              roomCode: 'P.101',
              roomName: 'Phòng khám 1',
              departmentName: 'Khoa Nội',
              doctorName: 'BS. Test',
              isActive: true,
              currentServingTicketNo: null,
              nextTicketNo: null,
              waitingCount: 7,
              inProgressCount: 3,
              completedCount: 2,
              skippedCount: 1,
              entries: [
                buildEntry(`A${String(firstOrder).padStart(3, '0')}`, firstOrder),
                buildEntry(`A${String(firstOrder + 1).padStart(3, '0')}`, firstOrder + 1),
              ],
            },
          ],
          total: 45,
          page,
          pageSize,
        } satisfies ExaminationQueueResponseDto,
      } as never;
    });

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <ExaminationQueuePage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect((await screen.findAllByText('A001')).length).toBeGreaterThan(0);
    expect(getSpy).toHaveBeenCalledWith('/reception/examination-queue', {
      params: { date: getHospitalTodayIso(), page: 1, pageSize: 20 },
    });
    // Stats lấy nguyên từ response server (toàn tập đã lọc), không đếm lại entries của trang.
    expect(screen.getByText('Đang chờ gọi khám').parentElement).toHaveTextContent('7');
    // Cột ngày đọc trực tiếp entry.date.
    expect(screen.getAllByText('09/11/2026')).toHaveLength(2);
    // Tổng trang tính từ total/pageSize server.
    expect(screen.getByRole('button', { name: 'Trang 3' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Trang 2' }));

    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledWith('/reception/examination-queue', {
        params: { date: getHospitalTodayIso(), page: 2, pageSize: 20 },
      });
    });
    expect((await screen.findAllByText('A021')).length).toBeGreaterThan(0);
    expect(screen.queryAllByText('A001')).toHaveLength(0);

    fireEvent.change(screen.getByLabelText('Ngày hàng đợi'), {
      target: { value: '2026-11-01' },
    });

    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledWith('/reception/examination-queue', {
        params: { date: '2026-11-01', page: 1, pageSize: 20 },
      });
    });
    expect((await screen.findAllByText('A001')).length).toBeGreaterThan(0);

    await user.click(screen.getByRole('button', { name: 'Trang 2' }));
    expect((await screen.findAllByText('A021')).length).toBeGreaterThan(0);

    fireEvent.change(screen.getByLabelText('Lọc theo độ ưu tiên'), {
      target: { value: 'ELDERLY' },
    });

    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledWith('/reception/examination-queue', {
        params: { date: '2026-11-01', page: 1, pageSize: 20, priority: 'ELDERLY' },
      });
    });

    fireEvent.change(screen.getByLabelText('Số dòng trên mỗi trang'), {
      target: { value: '50' },
    });

    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledWith('/reception/examination-queue', {
        params: { date: '2026-11-01', page: 1, pageSize: 50, priority: 'ELDERLY' },
      });
    });
  });
});
