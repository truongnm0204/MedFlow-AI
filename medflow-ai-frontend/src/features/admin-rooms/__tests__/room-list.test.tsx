import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { apiClient } from '@/shared/lib/axios';
import { RoomListPage } from '../pages/room-list-page';

vi.mock('@/shared/lib/axios', () => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
  },
}));

const INITIAL_API_ROOMS = [
  {
    id: 1,
    roomCode: 'RM-101',
    name: 'Phòng khám Nội tiêu hóa 1',
    departmentName: null,
    location: 'Nhà A - Tầng 1',
    facility: 'MedFlow Cơ sở 1',
    roomType: 'EXAMINATION',
    capacity: 2,
    status: 'ACTIVE',
    isActive: true,
    hasActiveDependencies: false,
    assignedDoctorsCount: 0,
    activeVisitsCount: 0,
    activeSlotsCount: 0,
  },
  {
    id: 2,
    roomCode: 'RM-102',
    name: 'Phòng khám Nội tiêu hóa 2',
    departmentName: 'Khoa Nội Tiêu hóa',
    location: 'Nhà A - Tầng 1',
    facility: 'MedFlow Cơ sở 1',
    roomType: 'EXAMINATION',
    capacity: 2,
    status: 'ACTIVE',
    isActive: true,
    hasActiveDependencies: true,
    assignedDoctorsCount: 1,
    activeVisitsCount: 3,
    activeSlotsCount: 2,
  },
  {
    id: 3,
    roomCode: 'RM-103',
    name: 'Phòng khám Tim mạch 1',
    departmentName: 'Khoa Tim mạch',
    location: 'Nhà B - Tầng 2',
    facility: 'MedFlow Cơ sở 1',
    roomType: 'EXAMINATION',
    capacity: 1,
    status: 'ACTIVE',
    isActive: true,
    hasActiveDependencies: false,
  },
  {
    id: 4,
    roomCode: 'RM-104',
    name: 'Phòng Siêu âm Tim mạch',
    departmentName: 'Khoa Tim mạch',
    location: 'Nhà B - Tầng 2',
    facility: 'MedFlow Cơ sở 1',
    roomType: 'DIAGNOSTIC',
    capacity: 1,
    status: 'MAINTENANCE',
    isActive: true,
    hasActiveDependencies: false,
  },
  {
    id: 5,
    roomCode: 'RM-302',
    name: 'Phòng khám Da liễu 2',
    departmentName: 'Khoa Da liễu',
    location: 'Nhà C - Tầng 3',
    facility: 'MedFlow Cơ sở 1',
    roomType: 'EXAMINATION',
    capacity: 2,
    status: 'INACTIVE',
    isActive: false,
    hasActiveDependencies: false,
  },
];

describe('RoomListPage (SCR-ADM-ROOM-01 real API)', () => {
  let roomsDb: typeof INITIAL_API_ROOMS;

  beforeEach(() => {
    vi.clearAllMocks();
    roomsDb = JSON.parse(JSON.stringify(INITIAL_API_ROOMS));

    vi.mocked(apiClient.get).mockImplementation(async (url) => {
      if (String(url).includes('/admin/rooms')) {
        const active = roomsDb.filter((r) => r.status === 'ACTIVE').length;
        const inactive = roomsDb.length - active;
        const departments = new Set(roomsDb.map((r) => r.departmentName).filter(Boolean)).size;
        return {
          data: {
            data: roomsDb,
            metrics: {
              total: roomsDb.length,
              active,
              inactive,
              departments,
            },
          },
        };
      }
      return { data: [] };
    });

    vi.mocked(apiClient.post).mockImplementation(async (url) => {
      const match = String(url).match(/\/admin\/rooms\/(\d+)\/(deactivate|reactivate)/);
      if (match) {
        const id = Number(match[1]);
        const action = match[2];
        const idx = roomsDb.findIndex((r) => r.id === id);
        if (idx >= 0) {
          roomsDb[idx] = {
            ...roomsDb[idx],
            status: action === 'deactivate' ? 'INACTIVE' : 'ACTIVE',
            isActive: action !== 'deactivate',
          };
        }
        return { data: roomsDb[idx] };
      }
      return { data: {} };
    });

    vi.mocked(apiClient.put).mockImplementation(async (url, body) => {
      const id = Number(String(url).split('/').pop());
      const payload = body as { status: string; isActive: boolean };
      const idx = roomsDb.findIndex((r) => r.id === id);
      if (idx >= 0) {
        roomsDb[idx] = {
          ...roomsDb[idx],
          status: payload.status,
          isActive: payload.isActive,
        };
      }
      return { data: roomsDb[idx] };
    });
  });

  function renderRoomPage() {
    useAuthStore.setState({
      user: {
        id: 1,
        email: 'admin@medflow.test',
        fullName: 'Quản trị viên',
        roles: ['HOSPITAL_ADMIN'],
        patientCode: null,
      },
      accessToken: 'tok',
      refreshToken: 'rtok',
      isAuthenticated: true,
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <RoomListPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  }

  it('fetches GET /admin/rooms and renders header, metrics, and table rows', async () => {
    renderRoomPage();

    expect(await screen.findByText('RM-101')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Danh mục Buồng khám & Kỹ thuật' }),
    ).toBeInTheDocument();
    expect(screen.getByText('5 Phòng')).toBeInTheDocument();
    expect(screen.getByText('3 Phòng')).toBeInTheDocument();
    expect(screen.getByText('02 Phòng')).toBeInTheDocument();
    expect(screen.getByText('3 Khoa phòng')).toBeInTheDocument();
  });

  it('filters rooms by search query, department, and status', async () => {
    renderRoomPage();
    expect(await screen.findByText('RM-101')).toBeInTheDocument();

    const searchInput = screen.getByPlaceholderText(/Tìm theo mã phòng hoặc tên phòng/i);
    fireEvent.change(searchInput, { target: { value: 'Tim mạch' } });
    expect(screen.getByText('RM-103')).toBeInTheDocument();
    expect(screen.queryByText('RM-101')).not.toBeInTheDocument();

    fireEvent.change(searchInput, { target: { value: '' } });
    const statusSelect = screen.getByLabelText(/Lọc theo trạng thái/i);
    fireEvent.change(statusSelect, { target: { value: 'MAINTENANCE' } });
    expect(screen.getByText('RM-104')).toBeInTheDocument();
    expect(screen.queryByText('RM-101')).not.toBeInTheDocument();
  });

  it('calls POST /admin/rooms/:id/deactivate and /reactivate without sending fallback department and keeps modal open on error', async () => {
    renderRoomPage();
    expect(await screen.findByText('RM-101')).toBeInTheDocument();

    // Blocked room RM-102
    fireEvent.click(
      screen.getByRole('button', {
        name: /Ngừng hoạt động buồng khám Phòng khám Nội tiêu hóa 2/i,
      }),
    );
    expect(
      screen.getByText(/Không thể ngừng hoạt động khi còn.*bác sĩ đang trực/i),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ngừng hoạt động' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /Hủy|Giữ/i }));

    // Unblocked room RM-101 with null departmentName ('Chưa phân khoa' fallback in UI)
    fireEvent.click(
      screen.getByRole('button', {
        name: /Ngừng hoạt động buồng khám Phòng khám Nội tiêu hóa 1/i,
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Ngừng hoạt động' }));

    await waitFor(() => {
      expect(apiClient.post).toHaveBeenCalledWith(
        '/admin/rooms/1/deactivate',
        expect.objectContaining({ confirmUnderstood: false }),
      );
    });
    expect(apiClient.put).not.toHaveBeenCalled();
    expect(
      await screen.findByText(/Đã chuyển trạng thái buồng khám.*sang Ngừng hoạt động/i),
    ).toBeInTheDocument();

    // Reactivate RM-302
    fireEvent.click(
      screen.getByRole('button', {
        name: /Kích hoạt lại buồng khám Phòng khám Da liễu 2/i,
      }),
    );
    await waitFor(() => {
      expect(apiClient.post).toHaveBeenCalledWith(
        '/admin/rooms/5/reactivate',
        expect.objectContaining({ reason: null }),
      );
    });

    // Deactivation error keeps modal open and shows error inside modal
    vi.mocked(apiClient.post).mockRejectedValueOnce(new Error('Buồng khám còn ca khám đang mở.'));
    fireEvent.click(
      screen.getByRole('button', {
        name: /Ngừng hoạt động buồng khám Phòng khám Tim mạch 1/i,
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Ngừng hoạt động' }));
    expect(
      await screen.findByRole('heading', { name: /Ngừng hoạt động buồng khám/i }),
    ).toBeInTheDocument();
    const alerts = await screen.findAllByRole('alert');
    expect(alerts.some((el) => el.textContent?.includes('Buồng khám còn ca khám đang mở.'))).toBe(
      true,
    );
  });
});
