import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AxiosError } from 'axios';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AppRouter } from '@/app/router/app-router';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { ACCESS_TOKEN_KEY } from '@/shared/lib/auth-storage';
import { apiClient } from '@/shared/lib/axios';

import {
  callNextMockDiagnosticPatient,
  cancelMockDiagnosticQueueEntry,
  markMockDiagnosticMissedTurn,
  resetDiagnosticQueueMockState,
  resolveMockDiagnosticQueueBoard,
  resolveMockDiagnosticQueueEntryDetail,
  restoreMockDiagnosticSkippedTurn,
  updateMockDiagnosticQueueStatus,
} from '../data/diagnostic-queue-mock';
import { DiagnosticQueueManagePage } from '../pages/diagnostic-queue-manage-page';
import type { GetDiagnosticQueueParams } from '../types/diagnostic.types';

vi.mock('../hooks/use-my-diagnostic-assignment', () => ({
  useMyDiagnosticAssignment: () => ({
    data: {
      isAssigned: true,
      assignments: [
        {
          assignmentId: 1,
          servicePointId: 1,
          servicePointCode: 'SP-01',
          servicePointName: 'Phòng Xét nghiệm 1',
          roomId: 1,
          roomCode: 'XN-101',
          roomName: 'Phòng XN 101',
          roomLocation: 'Tầng 2',
          effectiveFrom: '2026-04-20',
          effectiveTo: '2026-12-31',
          isActive: true,
        },
      ],
      defaultServicePointId: 1,
    },
    isPending: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  }),
}));

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-probe">{location.pathname + location.search}</div>;
}

function renderPage(initialEntry = '/diagnostic/queue') {
  const qc = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <DiagnosticQueueManagePage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('DiagnosticQueueManagePage (UC41 — Manage Diagnostic Queue)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    resetDiagnosticQueueMockState();

    vi.spyOn(apiClient, 'get').mockImplementation(async (url, config) => {
      if (url === '/diagnostic/queue') {
        return {
          data: resolveMockDiagnosticQueueBoard(
            config?.params as GetDiagnosticQueueParams | undefined,
          ),
        };
      }
      const match = String(url).match(/^\/diagnostic\/queue\/([^/]+)$/);
      if (match) {
        return {
          data: resolveMockDiagnosticQueueEntryDetail(decodeURIComponent(match[1])),
        };
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    useAuthStore.setState({
      user: {
        id: 304,
        email: 'diagnostic@medflow.vn',
        fullName: 'CN. Lê Hoàng Minh',
        staffCode: 'DIAG-009',
        roles: ['DIAGNOSTIC_STAFF'],
        permissions: [
          'DIAGNOSTIC_RESULT_READ',
          'DIAGNOSTIC_RESULT_WRITE',
          'DIAGNOSTIC_ORDER',
          'QUEUE_VIEW',
          'QUEUE_MANAGE',
        ],
        patientCode: null,
      },
      accessToken: 'tok-diag',
      refreshToken: 'rtok-diag',
      isAuthenticated: true,
    });
  });

  it('render header UC41, 4 KPI stat cards, 3 service point buckets, bang hang doi va chi tiet boi canh lam sang + lich su chuyen trang thai', async () => {
    renderPage();

    expect(
      await screen.findByText('Quản lý & Điều phối Hàng đợi Cận lâm sàng'),
    ).toBeInTheDocument();
    expect(screen.queryByText('UC41')).not.toBeInTheDocument();

    // First READY entry (QE-00009041 / C018) is auto-selected
    expect(await screen.findByTestId('queue-entry-row-QE-00009041')).toBeInTheDocument();

    // 4 Stat cards
    expect(screen.getByTestId('diagnostic-queue-stat-cards')).toBeInTheDocument();
    expect(screen.getByTestId('queue-stat-card-waiting-ready')).toHaveTextContent('2');
    expect(screen.getByTestId('queue-stat-card-called-in-progress')).toHaveTextContent('2');
    expect(screen.getByTestId('queue-stat-card-urgent-stat')).toHaveTextContent('3');
    expect(screen.getByTestId('queue-stat-card-completed-skipped')).toHaveTextContent('1');

    // 3 Service point buckets
    expect(screen.getByTestId('service-point-bucket-SP-201')).toBeInTheDocument();
    expect(screen.getByTestId('service-point-bucket-SP-204')).toBeInTheDocument();
    expect(screen.getByTestId('service-point-bucket-SP-205')).toBeInTheDocument();

    // Detail panel clinical context, allergy warning & status history
    expect(await screen.findByTestId('patient-allergy-warning')).toHaveTextContent(
      'Dị ứng thuốc cản quang chứa I-ốt mức độ nhẹ',
    );
    expect(await screen.findByTestId('queue-entry-clinical-context')).toHaveTextContent('E11.65');
    expect(await screen.findByTestId('queue-status-history-list')).toHaveTextContent(
      'Chờ tiếp nhận → Sẵn sàng gọi (v2)',
    );
  });

  it('loc hang doi theo nhom CLS, trang thai, muc uu tien, diem phuc vu, tu khoa va dat lai bo loc', async () => {
    renderPage();

    await screen.findByTestId('queue-entry-row-QE-00009041');

    // Filter by category IMAGING -> QE-00009043 & QE-00009046
    fireEvent.change(screen.getByLabelText('Lọc nhóm cận lâm sàng'), {
      target: { value: 'IMAGING' },
    });

    await waitFor(() => {
      expect(screen.getByTestId('queue-entry-row-QE-00009043')).toBeInTheDocument();
      expect(screen.queryByTestId('queue-entry-row-QE-00009041')).not.toBeInTheDocument();
    });

    // Reset filters
    fireEvent.click(screen.getByTestId('reset-queue-filters-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('queue-entry-row-QE-00009041')).toBeInTheDocument();
    });

    // Keyword search that yields empty state
    fireEvent.change(screen.getByLabelText('Tìm kiếm lượt xếp hàng cận lâm sàng'), {
      target: { value: 'KHONG-TON-TAI-99999' },
    });

    expect(await screen.findByTestId('diagnostic-queue-empty-state')).toBeInTheDocument();
  });

  it('goi benh nhan tiep theo (Call Next) tai diem phuc vu SP-201 va xu ly xung dot khi phong dang ban (SP-204)', async () => {
    localStorage.setItem(ACCESS_TOKEN_KEY, 'tok-diag');

    vi.spyOn(apiClient, 'get').mockImplementation(async (url, config) => {
      if (url === '/diagnostic/queue') {
        return {
          data: resolveMockDiagnosticQueueBoard(
            config?.params as GetDiagnosticQueueParams | undefined,
          ),
        };
      }
      const match = url.match(/^\/diagnostic\/queue\/([^/]+)$/);
      if (match) {
        return {
          data: resolveMockDiagnosticQueueEntryDetail(decodeURIComponent(match[1])),
        };
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    const postSpy = vi.spyOn(apiClient, 'post').mockImplementation(async (url, body) => {
      const match = url.match(/^\/diagnostic\/queue\/service-points\/([^/]+)\/call-next$/);
      if (match) {
        const spId = decodeURIComponent(match[1]);
        return {
          data: callNextMockDiagnosticPatient(spId, body as Record<string, unknown>),
        };
      }
      throw new Error(`Unexpected POST ${url}`);
    });

    renderPage();

    await screen.findByTestId('queue-entry-row-QE-00009041');

    // Call Next on SP-201 -> calls C018 (Phạm Thu Dung, STAT)
    fireEvent.click(screen.getByTestId('call-next-btn-SP-201'));

    const banner = await screen.findByTestId('call-next-result-banner');
    expect(banner).toHaveTextContent('Phạm Thu Dung');
    expect(banner).toHaveTextContent('C018');
    expect(postSpy).toHaveBeenCalledWith(
      '/diagnostic/queue/service-points/SP-201/call-next',
      expect.objectContaining({ servicePointId: 'SP-201' }),
    );

    // Calling Next on SP-204 (which already has C020 CALLED) throws conflict error
    fireEvent.click(screen.getByTestId('call-next-btn-SP-204'));
    expect(await screen.findByTestId('queue-action-error-banner')).toHaveTextContent(
      'Điểm phục vụ cận lâm sàng đang có bệnh nhân được gọi hoặc đang thực hiện kỹ thuật',
    );
  });

  it('thuc hien chuyen trang thai nhanh (READY -> CALLED -> IN_PROGRESS -> COMPLETED) kem expectedStateVersion', async () => {
    localStorage.setItem(ACCESS_TOKEN_KEY, 'tok-diag');

    vi.spyOn(apiClient, 'get').mockImplementation(async (url, config) => {
      if (url === '/diagnostic/queue') {
        return {
          data: resolveMockDiagnosticQueueBoard(
            config?.params as GetDiagnosticQueueParams | undefined,
          ),
        };
      }
      const match = url.match(/^\/diagnostic\/queue\/([^/]+)$/);
      if (match) {
        return {
          data: resolveMockDiagnosticQueueEntryDetail(decodeURIComponent(match[1])),
        };
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    const postSpy = vi.spyOn(apiClient, 'post').mockImplementation(async (url, body) => {
      const callMatch = url.match(/^\/diagnostic\/queue\/([^/]+)\/call$/);
      if (callMatch) {
        const id = decodeURIComponent(callMatch[1]);
        return {
          data: updateMockDiagnosticQueueStatus(id, {
            ...(body as Record<string, unknown>),
            targetStatus: 'CALLED',
          }),
        };
      }
      const startMatch = url.match(/^\/diagnostic\/queue\/([^/]+)\/start$/);
      if (startMatch) {
        const id = decodeURIComponent(startMatch[1]);
        return {
          data: updateMockDiagnosticQueueStatus(id, {
            ...(body as Record<string, unknown>),
            targetStatus: 'IN_PROGRESS',
          }),
        };
      }
      const completeMatch = url.match(/^\/diagnostic\/queue\/([^/]+)\/complete$/);
      if (completeMatch) {
        const id = decodeURIComponent(completeMatch[1]);
        return {
          data: updateMockDiagnosticQueueStatus(id, {
            ...(body as Record<string, unknown>),
            targetStatus: 'COMPLETED',
          }),
        };
      }
      throw new Error(`Unexpected POST ${url}`);
    });

    renderPage();

    await screen.findByTestId('queue-entry-row-QE-00009041');

    // Step 1: READY -> CALLED (v2 -> v3)
    fireEvent.click(screen.getByTestId('detail-btn-call-entry'));

    const successBanner = await screen.findByTestId('queue-action-success-banner');
    expect(successBanner).toHaveTextContent('Sẵn sàng → Đã gọi vào phòng');
    expect(successBanner).not.toHaveTextContent(/\bv\d+\b/);
    expect(postSpy).toHaveBeenCalledWith(
      '/diagnostic/queue/QE-00009041/call',
      expect.objectContaining({ expectedStateVersion: 2 }),
    );

    // Step 2: CALLED -> IN_PROGRESS (v3 -> v4)
    await waitFor(() => {
      expect(screen.getByTestId('detail-btn-start-execution')).not.toBeDisabled();
    });
    fireEvent.click(screen.getByTestId('detail-btn-start-execution'));

    await waitFor(() => {
      expect(screen.getByTestId('queue-action-success-banner')).toHaveTextContent(
        'Đã gọi vào phòng → Đang thực hiện',
      );
    });

    // Step 3: IN_PROGRESS -> COMPLETED (v4 -> v5)
    await waitFor(() => {
      expect(screen.getByTestId('detail-btn-complete-execution')).not.toBeDisabled();
    });
    fireEvent.click(screen.getByTestId('detail-btn-complete-execution'));

    await waitFor(() => {
      expect(screen.getByTestId('queue-action-success-banner')).toHaveTextContent(
        'Đang thực hiện → Hoàn tất',
      );
    });
  });

  it('kiem tra client validation va thuc thi Danh dau qua luot (SKIPPED), Khoi phuc luot (READY) va Huy luot (CANCELLED)', async () => {
    localStorage.setItem(ACCESS_TOKEN_KEY, 'tok-diag');

    vi.spyOn(apiClient, 'get').mockImplementation(async (url, config) => {
      if (url === '/diagnostic/queue') {
        return {
          data: resolveMockDiagnosticQueueBoard(
            config?.params as GetDiagnosticQueueParams | undefined,
          ),
        };
      }
      const match = url.match(/^\/diagnostic\/queue\/([^/]+)$/);
      if (match) {
        return {
          data: resolveMockDiagnosticQueueEntryDetail(decodeURIComponent(match[1])),
        };
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    vi.spyOn(apiClient, 'post').mockImplementation(async (url, body) => {
      const missedMatch = url.match(/^\/diagnostic\/queue\/([^/]+)\/missed-turn$/);
      if (missedMatch) {
        return {
          data: markMockDiagnosticMissedTurn(
            decodeURIComponent(missedMatch[1]),
            body as Record<string, unknown>,
          ),
        };
      }
      const restoreMatch = url.match(/^\/diagnostic\/queue\/([^/]+)\/restore-turn$/);
      if (restoreMatch) {
        return {
          data: restoreMockDiagnosticSkippedTurn(
            decodeURIComponent(restoreMatch[1]),
            body as Record<string, unknown>,
          ),
        };
      }
      const cancelMatch = url.match(/^\/diagnostic\/queue\/([^/]+)\/cancel$/);
      if (cancelMatch) {
        return {
          data: cancelMockDiagnosticQueueEntry(
            decodeURIComponent(cancelMatch[1]),
            body as Record<string, unknown>,
          ),
        };
      }
      throw new Error(`Unexpected POST ${url}`);
    });

    renderPage();

    await screen.findByTestId('queue-entry-row-QE-00009041');

    // Open Missed Turn tab -> submit with empty reason -> validation error
    fireEvent.click(screen.getByTestId('tab-action-missed-turn'));
    fireEvent.click(screen.getByTestId('submit-missed-turn-btn'));

    expect(await screen.findByTestId('queue-action-validation-error')).toHaveTextContent(
      'Lý do đánh dấu bệnh nhân qua lượt cận lâm sàng phải từ 5 đến 500 ký tự.',
    );

    // Fill valid reason and submit Missed Turn (READY -> SKIPPED)
    fireEvent.change(screen.getByLabelText(/Lý do đánh dấu qua lượt \/ vắng mặt/i), {
      target: { value: 'Bệnh nhân vắng mặt khi gọi loa 3 lần tại phòng xét nghiệm.' },
    });
    fireEvent.click(screen.getByTestId('submit-missed-turn-btn'));

    expect(await screen.findByTestId('queue-action-success-banner')).toHaveTextContent(
      'Sẵn sàng → Qua lượt',
    );

    // Switch to Restore Turn tab -> restore SKIPPED -> READY
    fireEvent.click(screen.getByTestId('tab-action-restore-turn'));
    fireEvent.click(screen.getByTestId('submit-restore-turn-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('queue-action-success-banner')).toHaveTextContent(
        'Qua lượt → Sẵn sàng',
      );
    });

    // Switch to Cancel tab -> submit with short reason (<5 chars) -> validation error
    fireEvent.click(screen.getByTestId('tab-action-cancel'));
    fireEvent.change(screen.getByLabelText(/Lý do hủy lượt xếp hàng cận lâm sàng/i), {
      target: { value: 'abc' },
    });
    fireEvent.click(screen.getByTestId('submit-cancel-entry-btn'));

    expect(await screen.findByTestId('queue-action-validation-error')).toHaveTextContent(
      'Lý do hủy lượt xếp hàng cận lâm sàng phải từ 5 đến 500 ký tự.',
    );

    // Fill valid reason and cancel entry
    fireEvent.change(screen.getByLabelText(/Lý do hủy lượt xếp hàng cận lâm sàng/i), {
      target: { value: 'Bác sĩ khám lâm sàng thay đổi chỉ định và yêu cầu hủy lượt.' },
    });
    fireEvent.click(screen.getByTestId('submit-cancel-entry-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('queue-action-success-banner')).toHaveTextContent(
        'Sẵn sàng → Đã hủy',
      );
    });
  });

  it('an thao tac dieu phoi khi nhan vien khong co quyen QUEUE_MANAGE / DIAGNOSTIC_RESULT_WRITE va hien thi loi API 409/500', async () => {
    localStorage.setItem(ACCESS_TOKEN_KEY, 'tok-diag');

    useAuthStore.setState({
      user: {
        id: 309,
        email: 'viewer@medflow.vn',
        fullName: 'KTV. Chỉ Xem',
        staffCode: 'DIAG-099',
        roles: ['DIAGNOSTIC_STAFF'],
        permissions: ['QUEUE_VIEW'],
        patientCode: null,
      },
      accessToken: 'tok-diag',
      refreshToken: 'rtok-diag',
      isAuthenticated: true,
    });

    renderPage();

    await screen.findByTestId('queue-entry-row-QE-00009041');

    // Read-only notice displayed & Call Next button hidden
    expect(screen.getByTestId('queue-readonly-permission-notice')).toBeInTheDocument();
    expect(screen.queryByTestId('call-next-btn-SP-201')).not.toBeInTheDocument();
    expect(screen.queryByTestId('row-action-call-QE-00009041')).not.toBeInTheDocument();
  });

  it('hien thi banner loi API khi GET /diagnostic/queue tra ve 500 va cho phep thu lai', async () => {
    localStorage.setItem(ACCESS_TOKEN_KEY, 'tok-diag');

    let pageBoardAttempts = 0;
    vi.spyOn(apiClient, 'get').mockImplementation(async (url, config) => {
      if (url === '/diagnostic/queue') {
        const params = config?.params as GetDiagnosticQueueParams | undefined;
        if (!params?.servicePointId) {
          pageBoardAttempts += 1;
          if (pageBoardAttempts === 1) {
            throw new AxiosError(
              'Internal Server Error',
              '500',
              undefined,
              {},
              {
                status: 500,
                statusText: 'Internal Server Error',
                headers: {},
                config: {} as never,
                data: { detail: 'Lỗi kết nối dịch vụ hàng đợi cận lâm sàng.' },
              },
            );
          }
        }
        return { data: resolveMockDiagnosticQueueBoard(params) };
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    renderPage();

    expect(await screen.findByTestId('queue-board-error-banner')).toHaveTextContent(
      'Lỗi kết nối dịch vụ hàng đợi cận lâm sàng.',
    );
  });

  it('bao ve route /diagnostic/queue bang RequireAuth va RequireDiagnostic', async () => {
    useAuthStore.setState({
      user: null,
      accessToken: null,
      refreshToken: null,
      isAuthenticated: false,
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { unmount } = render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/diagnostic/queue']}>
          <AppRouter />
          <LocationProbe />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('location-probe')).toHaveTextContent(
        '/login?returnUrl=%2Fdiagnostic%2Fqueue',
      );
    });
    unmount();

    // Unauthorized role (DOCTOR) redirected to /doctor
    useAuthStore.setState({
      user: {
        id: 201,
        email: 'doctor@medflow.vn',
        fullName: 'BS. Trần Khánh',
        roles: ['DOCTOR'],
        patientCode: null,
      },
      accessToken: 'tok-doc',
      refreshToken: 'rtok-doc',
      isAuthenticated: true,
    });

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/diagnostic/queue']}>
          <AppRouter />
          <LocationProbe />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('location-probe')).toHaveTextContent('/doctor');
    });
  });

  it('hien thi canh bao UNPAID_DIAGNOSTIC_FEE khi phieu chi dinh chua thanh toan phi CLS (BUG-P6-02)', async () => {
    localStorage.setItem(ACCESS_TOKEN_KEY, 'tok-diag');

    vi.spyOn(apiClient, 'get').mockImplementation(async (url, config) => {
      if (url === '/diagnostic/queue') {
        const board = resolveMockDiagnosticQueueBoard(
          config?.params as GetDiagnosticQueueParams | undefined,
        );
        return {
          data: {
            ...board,
            entries: board.entries.map((entry) =>
              entry.formattedQueueEntryId === 'QE-00009041'
                ? {
                    ...entry,
                    isPaymentSettled: false,
                    paymentStatus: 'UNPAID',
                    blockedReason: 'UNPAID_DIAGNOSTIC_FEE',
                    isEligibleForExecution: false,
                    ineligibleReason:
                      'Chưa hoàn tất thanh toán phí dịch vụ cận lâm sàng (UNPAID_DIAGNOSTIC_FEE).',
                    allowedTargetStatuses: ['CANCELLED'],
                  }
                : entry,
            ),
          },
        };
      }
      const match = url.match(/^\/diagnostic\/queue\/([^/]+)$/);
      if (match) {
        const detail = resolveMockDiagnosticQueueEntryDetail(decodeURIComponent(match[1]));
        return {
          data: {
            ...detail,
            entry: {
              ...detail.entry,
              isPaymentSettled: false,
              paymentStatus: 'UNPAID',
              blockedReason: 'UNPAID_DIAGNOSTIC_FEE',
              isEligibleForExecution: false,
              ineligibleReason:
                'Chưa hoàn tất thanh toán phí dịch vụ cận lâm sàng (UNPAID_DIAGNOSTIC_FEE).',
              allowedTargetStatuses: ['CANCELLED'],
            },
          },
        };
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    renderPage();
    fireEvent.click(await screen.findByTestId('queue-entry-row-QE-00009041'));

    expect(await screen.findByTestId('queue-entry-unpaid-fee-banner')).toHaveTextContent(
      'Chưa hoàn tất thanh toán phí cận lâm sàng',
    );
    expect(screen.getByTestId('detail-btn-call-entry')).toBeDisabled();
  });

  it('reset tab/form panel chi tiết khi đổi bệnh nhân, ẩn [CODE] trên lockedReason, map DEFERRED và thu gọn khi > 6 phòng (#1055)', async () => {
    localStorage.setItem(ACCESS_TOKEN_KEY, 'tok-diag');

    vi.spyOn(apiClient, 'get').mockImplementation(async (url, config) => {
      if (url === '/diagnostic/queue') {
        const board = resolveMockDiagnosticQueueBoard(
          config?.params as GetDiagnosticQueueParams | undefined,
        );
        const extraBuckets = Array.from({ length: 8 }, (_, idx) => ({
          ...board.servicePoints[0],
          servicePointId: 300 + idx,
          formattedServicePointId: `sp-${300 + idx}`,
          servicePointName: `Hàng đợi dịch vụ ${idx + 1}`,
          roomCode: `RM-${300 + idx}`,
          currentServingEntry:
            idx === 0
              ? {
                  ...(board.servicePoints[0].currentServingEntry ?? board.entries[0]),
                  ticketNo: null,
                }
              : null,
          nextWaitingEntry: null,
          waitingCount: 0,
          readyCount: 0,
          calledCount: 0,
          inProgressCount: 0,
          skippedCount: 0,
        }));
        return {
          data: {
            ...board,
            servicePoints: [...board.servicePoints, ...extraBuckets],
            entries: board.entries.map((entry, idx) =>
              idx === 0
                ? {
                    ...entry,
                    status: 'DEFERRED',
                    statusLabel: 'DEFERRED',
                    ineligibleReason:
                      '[DIAGNOSTIC_ORDER_EXPIRED_DOCTOR_APPROVAL_REQUIRED] Phiếu chỉ định cận lâm sàng đã quá thời hạn hiệu lực.',
                  }
                : entry,
            ),
          },
        };
      }
      const match = String(url).match(/^\/diagnostic\/queue\/([^/]+)$/);
      if (match) {
        return {
          data: resolveMockDiagnosticQueueEntryDetail(decodeURIComponent(match[1])),
        };
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    renderPage();

    // 1. Toolbar collapses > 6 buckets cleanly & renders Chưa xếp số fallback on bucket card with null ticketNo
    expect(await screen.findByTestId('diagnostic-service-points-toolbar')).toBeInTheDocument();
    expect(screen.getByTestId('service-point-bucket-sp-300')).toHaveTextContent('Chưa xếp số');

    // 2. DEFERRED badge translated & [CODE] prefix stripped
    expect(screen.getAllByText('Tạm hoãn qua ngày').length).toBeGreaterThan(0);
    expect(
      screen.queryByText(/\[DIAGNOSTIC_ORDER_EXPIRED_DOCTOR_APPROVAL_REQUIRED\]/),
    ).not.toBeInTheDocument();

    // 3. Switch patient resets cancel tab/input/checkbox state
    const firstRow = await screen.findByTestId('queue-entry-row-QE-00009041');
    const secondRow = await screen.findByTestId('queue-entry-row-QE-00009042');
    fireEvent.click(firstRow);

    const cancelTab = await screen.findByTestId('tab-action-cancel');
    fireEvent.click(cancelTab);
    const reasonInput = screen.getByLabelText(/Lý do hủy lượt xếp hàng cận lâm sàng/i);
    fireEvent.change(reasonInput, { target: { value: 'Bệnh nhân hoãn khám' } });
    expect(reasonInput).toHaveValue('Bệnh nhân hoãn khám');

    fireEvent.click(secondRow);
    // Detail panel resets back to Quick action tab & cleared form
    expect(screen.queryByDisplayValue('Bệnh nhân hoãn khám')).not.toBeInTheDocument();
  });
});
