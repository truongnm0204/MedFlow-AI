import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { apiClient } from '@/shared/lib/axios';

import { DiagnosticStaffAssignmentPage } from '../pages/diagnostic-staff-assignment-page';

vi.mock('@/shared/lib/axios', () => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
}));

interface AssignmentRow {
  assignmentId: number;
  staffId: number;
  staffCode: string;
  staffName: string;
  servicePointId: number;
  servicePointCode: string;
  servicePointName: string;
  roomCode: string | null;
  roomName: string | null;
  effectiveFrom: string;
  effectiveTo: string;
  reason: string | null;
  isActive: boolean;
}

const STAFF_DTO = {
  staffId: 101,
  code: 'STF-101',
  fullName: 'Lê Kỹ Thuật',
  email: 'ktv101@medflow.test',
  roleCode: 'DIAGNOSTIC_STAFF',
  role: 'Kỹ thuật viên',
  department: 'Khoa Xét nghiệm',
  status: 'ACTIVE',
};

const SERVICE_DTO = {
  id: 1,
  serviceCode: 'DIA-CBC',
  name: 'Công thức máu',
  servicePoints: [
    {
      servicePointId: 11,
      name: 'Bàn lấy máu 1',
      roomId: 1,
      roomCode: 'XN-101',
      roomName: 'Phòng XN 101',
      isActive: true,
    },
  ],
};

function makeAssignment(overrides: Partial<AssignmentRow> = {}): AssignmentRow {
  return {
    assignmentId: 1,
    staffId: 101,
    staffCode: 'STF-101',
    staffName: 'Lê Kỹ Thuật',
    servicePointId: 11,
    servicePointCode: 'SP-11',
    servicePointName: 'Bàn lấy máu 1',
    roomCode: 'XN-101',
    roomName: 'Phòng XN 101',
    effectiveFrom: '2026-12-01T08:00',
    effectiveTo: '2026-12-31T17:00',
    reason: 'Ca sáng',
    isActive: true,
    ...overrides,
  };
}

function createApiHarness() {
  let assignments: AssignmentRow[] = [makeAssignment()];

  const getMock = vi.mocked(apiClient.get);
  const postMock = vi.mocked(apiClient.post);
  const putMock = vi.mocked(apiClient.put);
  const deleteMock = vi.mocked(apiClient.delete);

  getMock.mockImplementation(async (url) => {
    if (url === '/admin/diagnostic-staff-assignments') {
      return { data: { items: assignments, total: assignments.length } };
    }
    if (url === '/admin/diagnostic-services') {
      return {
        data: {
          hospitalId: 1,
          hospitalCode: 'HOS-001',
          hospitalName: 'Bệnh viện MedFlow',
          data: [SERVICE_DTO],
          total: 1,
          page: 1,
          pageSize: 100,
          totalPages: 1,
          metrics: {},
        },
      };
    }
    if (url === '/admin/staff') {
      return {
        data: {
          data: [STAFF_DTO],
          metrics: { total: 1, active: 1, locked: 0, disabled: 0 },
          totalPages: 1,
        },
      };
    }
    throw new Error(`Unmocked GET ${String(url)}`);
  });

  postMock.mockImplementation(async (_url, body) => {
    const payload = body as {
      staffId: number;
      servicePointId: number;
      effectiveFrom: string;
      effectiveTo: string;
      reason: string | null;
    };
    const created = makeAssignment({
      assignmentId: 2,
      staffId: payload.staffId,
      servicePointId: payload.servicePointId,
      effectiveFrom: payload.effectiveFrom,
      effectiveTo: payload.effectiveTo,
      reason: payload.reason,
    });
    assignments = [...assignments, created];
    return { data: created };
  });

  putMock.mockImplementation(async (url, body) => {
    const id = Number(String(url).split('/').pop());
    const payload = body as { effectiveTo: string | null; reason: string | null };
    assignments = assignments.map((item) =>
      item.assignmentId === id
        ? { ...item, effectiveTo: payload.effectiveTo ?? item.effectiveTo, reason: payload.reason }
        : item,
    );
    return { data: assignments.find((item) => item.assignmentId === id) };
  });

  deleteMock.mockImplementation(async (url) => {
    const id = Number(String(url).split('/').pop());
    assignments = assignments.filter((item) => item.assignmentId !== id);
    return { data: undefined };
  });

  return { getMock, postMock, putMock, deleteMock };
}

function renderPage() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/admin/diagnostic-staff-assignments']}>
        <DiagnosticStaffAssignmentPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('DiagnosticStaffAssignmentPage (PROVISIONAL admin contract)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    useAuthStore.setState({
      user: {
        id: 1,
        email: 'admin@medflow.test',
        fullName: 'Quản trị cơ sở',
        roles: ['HOSPITAL_ADMIN'],
        patientCode: null,
      },
      accessToken: 'tok',
      refreshToken: 'rtok',
      isAuthenticated: true,
    });
  });

  it('tải danh sách, hiện bảng và tổng số phân công (không phân trang client)', async () => {
    const { getMock } = createApiHarness();

    renderPage();

    expect(await screen.findByText('STF-101')).toBeInTheDocument();
    expect(screen.getByText('SP-11')).toBeInTheDocument();
    expect(screen.getByText(/Tổng cộng:/).textContent).toContain('1');
    expect(getMock).toHaveBeenCalledWith('/admin/diagnostic-staff-assignments', { params: {} });
  });

  it('tạo phân công: chặn effectiveFrom > effectiveTo rồi POST đúng body và làm mới list', async () => {
    const { postMock } = createApiHarness();

    renderPage();
    await screen.findByText('STF-101');

    fireEvent.click(screen.getByRole('button', { name: /Gán nhân viên/ }));
    await screen.findByRole('heading', { name: 'Gán nhân viên CLS vào phòng/dịch vụ' });

    fireEvent.change(screen.getByLabelText('Nhân viên CLS'), { target: { value: '101' } });
    fireEvent.change(screen.getByLabelText('Điểm dịch vụ / phòng CLS'), {
      target: { value: '11' },
    });
    fireEvent.change(screen.getByLabelText('Hiệu lực từ'), {
      target: { value: '2026-12-05T08:00' },
    });
    fireEvent.change(screen.getByLabelText('Hiệu lực đến'), {
      target: { value: '2026-12-01T17:00' },
    });
    fireEvent.change(screen.getByLabelText('Lý do (tùy chọn)'), {
      target: { value: 'Ca sáng' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Lưu phân công' }));

    expect(
      await screen.findByText('Thời điểm kết thúc phải sau hoặc bằng thời điểm bắt đầu.'),
    ).toBeInTheDocument();
    expect(postMock).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Hiệu lực đến'), {
      target: { value: '2026-12-31T17:00' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu phân công' }));

    await waitFor(() => {
      expect(postMock).toHaveBeenCalledWith('/admin/diagnostic-staff-assignments', {
        staffId: 101,
        servicePointId: 11,
        effectiveFrom: '2026-12-05T08:00',
        effectiveTo: '2026-12-31T17:00',
        reason: 'Ca sáng',
      });
    });
    await waitFor(() => {
      expect(
        screen.queryByRole('heading', { name: 'Gán nhân viên CLS vào phòng/dịch vụ' }),
      ).toBeNull();
    });
  });

  it('cập nhật phân công: PUT effectiveTo/reason và làm mới list', async () => {
    const { putMock } = createApiHarness();

    renderPage();
    await screen.findByText('STF-101');

    fireEvent.click(screen.getByRole('button', { name: /Sửa phân công/ }));
    await screen.findByRole('heading', { name: 'Cập nhật phân công' });

    fireEvent.change(screen.getByLabelText('Hiệu lực đến'), {
      target: { value: '2027-01-31T17:00' },
    });
    fireEvent.change(screen.getByLabelText('Lý do (tùy chọn)'), {
      target: { value: 'Gia hạn phân công' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));

    await waitFor(() => {
      expect(putMock).toHaveBeenCalledWith('/admin/diagnostic-staff-assignments/1', {
        effectiveTo: '2027-01-31T17:00',
        reason: 'Gia hạn phân công',
      });
    });
    expect(await screen.findByText('Gia hạn phân công')).toBeInTheDocument();
  });

  it('bỏ gán: confirm rồi DELETE và làm mới list', async () => {
    const { deleteMock } = createApiHarness();

    renderPage();
    await screen.findByText('STF-101');

    fireEvent.click(screen.getByRole('button', { name: /^Bỏ gán / }));
    await screen.findByRole('heading', { name: 'Bỏ gán phân công?' });
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận bỏ gán' }));

    await waitFor(() => {
      expect(deleteMock).toHaveBeenCalledWith('/admin/diagnostic-staff-assignments/1');
    });
    expect(
      await screen.findByText('Chưa có phân công phòng CLS phù hợp với bộ lọc.'),
    ).toBeInTheDocument();
  });
});
