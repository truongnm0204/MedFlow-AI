import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { apiClient } from '@/shared/lib/axios';

import { DiagnosticResultApprovalBlock } from '../components/diagnostic-result-approval-block';
import { DiagnosticResultEntryDetailPanel } from '../components/diagnostic-result-entry-detail-panel';
import { WorkbenchVerifyList } from '../components/workbench/workbench-verify-list';
import { DIAGNOSTIC_RESULT_ENTRY_ITEMS_MOCK } from '../data/diagnostic-result-entry-mock';
import type {
  DiagnosticResultApprovalItemDto,
  DiagnosticResultApprovalStatusDto,
  DiagnosticResultEntryItemDto,
} from '../types/diagnostic.types';

const ORDER_CODE = 'DIA-202610-0051';

function buildOrder(
  overrides: Partial<DiagnosticResultEntryItemDto> = {},
): DiagnosticResultEntryItemDto {
  return {
    orderId: 51,
    orderCode: ORDER_CODE,
    enteredByStaffId: 306,
    enteredByStaffCode: 'DIAG-011',
    enteredByStaffName: 'CN. Vũ Hải Yến',
    patient: { fullName: 'Nguyễn Văn An' },
    serviceName: 'Xét nghiệm huyết học',
    ticketNo: 'C031',
    isResultFinalized: false,
    resultStatus: 'PENDING_VERIFY',
    requiresTwoPersonApproval: false,
    approvalProgress: { required: 1, done: 0, canApprove: true },
    ...overrides,
  } as unknown as DiagnosticResultEntryItemDto;
}

function verifyApproval(overrides: Partial<DiagnosticResultApprovalItemDto> = {}) {
  return {
    approvalId: 1,
    role: 'VERIFY',
    approverUserId: 900,
    approverStaffId: 450,
    approverStaffCode: 'DIAG-020',
    approverStaffName: 'CN. Trần Minh Khoa',
    approvedAt: '2026-12-03T08:30:00Z',
    note: 'Đã đối chiếu hình ảnh.',
    ...overrides,
  } satisfies DiagnosticResultApprovalItemDto;
}

function buildStatus(
  overrides: Partial<DiagnosticResultApprovalStatusDto> = {},
): DiagnosticResultApprovalStatusDto {
  return {
    resultId: 951,
    orderId: 51,
    orderCode: ORDER_CODE,
    status: 'PENDING_VERIFY',
    requiresTwoPersonApproval: false,
    isFinalized: false,
    canFinalize: true,
    requiredApprovals: 1,
    doneApprovals: 0,
    approvals: [],
    approvalProgress: { required: 1, done: 0, canApprove: true },
    ...overrides,
  };
}

function axiosError(status: number, data: Record<string, unknown>) {
  return Object.assign(new Error('Request failed'), {
    isAxiosError: true,
    response: { status, data },
  });
}

function renderWithQueryClient(ui: ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
  return queryClient;
}

describe('DiagnosticResultApprovalBlock (P2-E)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      user: {
        id: 304,
        email: 'diagnostic@medflow.vn',
        fullName: 'CN. Lê Hoàng Minh',
        staffCode: 'DIAG-009',
        roles: ['DIAGNOSTIC_STAFF'],
        permissions: ['DIAGNOSTIC_RESULT_READ', 'DIAGNOSTIC_RESULT_WRITE'],
        patientCode: null,
      },
      accessToken: 'tok-diag',
      refreshToken: 'rtok-diag',
      isAuthenticated: true,
    });
  });

  it('hien thi nut Chot cho ket qua PENDING_SECOND ton, khong con "Chờ người thứ 2"', async () => {
    const status = buildStatus({
      status: 'PENDING_SECOND',
      doneApprovals: 1,
      approvals: [verifyApproval()],
    });
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: status });

    renderWithQueryClient(
      <DiagnosticResultApprovalBlock
        order={buildOrder({ resultStatus: 'PENDING_SECOND' })}
        hasResultWritePermission
      />,
    );

    expect(await screen.findByText('CN. Trần Minh Khoa')).toBeInTheDocument();
    expect(screen.getByTestId('result-approval-status')).toHaveTextContent('Chờ duyệt');
    expect(screen.queryByText(/Chờ người thứ 2/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Đã duyệt \d\/\d/)).not.toBeInTheDocument();
    expect(screen.getByTestId('result-approval-primary-button')).toBeEnabled();
  });

  it('hien thi "Đã chốt" khi ket qua da FINALIZED', async () => {
    const status = buildStatus({
      status: 'FINALIZED',
      isFinalized: true,
      doneApprovals: 2,
      approvals: [
        verifyApproval(),
        verifyApproval({ approvalId: 2, role: 'FINALIZE', approverStaffName: 'BS. Phạm An' }),
      ],
      approvalProgress: { required: 1, done: 1, canApprove: false },
    });
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: status });

    renderWithQueryClient(
      <DiagnosticResultApprovalBlock order={buildOrder()} hasResultWritePermission />,
    );

    expect(await screen.findByText('Đã chốt')).toBeInTheDocument();
    expect(screen.getByText('BS. Phạm An')).toBeInTheDocument();
    expect(screen.queryByTestId('result-approval-primary-button')).not.toBeInTheDocument();
  });

  it('nguoi nhap tu chot: goi approve voi role FINALIZE va invalidate sau thanh cong', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: buildStatus() });
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({
      data: buildStatus({ status: 'FINALIZED', isFinalized: true }),
    });
    const queryClient = renderWithQueryClient(
      <DiagnosticResultApprovalBlock
        order={buildOrder({ enteredByStaffCode: 'DIAG-009' })}
        hasResultWritePermission
      />,
    );
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    const button = await screen.findByTestId('result-approval-primary-button');
    expect(button).toHaveTextContent('Chốt kết quả');
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    fireEvent.click(screen.getByTestId('result-approval-submit'));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(`/diagnostic/results/${ORDER_CODE}/approve`, {
        role: 'FINALIZE',
        note: null,
      });
    });
    await waitFor(() => {
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['diagnostic', 'results'] });
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['diagnostic', 'worklist'] });
    });
  });

  it('disable nut khi chua co quyen ghi ket qua', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: buildStatus() });

    renderWithQueryClient(
      <DiagnosticResultApprovalBlock order={buildOrder()} hasResultWritePermission={false} />,
    );

    const button = await screen.findByTestId('result-approval-primary-button');
    expect(button).toBeDisabled();
    expect(screen.getByTestId('result-approval-disabled-reason')).toHaveTextContent(
      'chưa được cấp quyền',
    );
  });

  it.each([['ALREADY_APPROVED', 'Kết quả đã được duyệt ở bước này']])(
    'map loi %s sang thong bao tieng Viet',
    async (code, message) => {
      vi.spyOn(apiClient, 'get').mockResolvedValue({ data: buildStatus() });
      vi.spyOn(apiClient, 'post').mockRejectedValue(
        axiosError(409, { code, detail: `[${code}] backend detail` }),
      );

      renderWithQueryClient(
        <DiagnosticResultApprovalBlock order={buildOrder()} hasResultWritePermission />,
      );

      fireEvent.click(await screen.findByTestId('result-approval-primary-button'));
      fireEvent.click(screen.getByTestId('result-approval-submit'));

      expect(await screen.findByTestId('result-approval-error')).toHaveTextContent(message);
    },
  );

  it('map loi 403 sang thong bao khong co quyen', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: buildStatus() });
    vi.spyOn(apiClient, 'post').mockRejectedValue(axiosError(403, { detail: 'Forbidden' }));

    renderWithQueryClient(
      <DiagnosticResultApprovalBlock order={buildOrder()} hasResultWritePermission />,
    );

    fireEvent.click(await screen.findByTestId('result-approval-primary-button'));
    fireEvent.click(screen.getByTestId('result-approval-submit'));

    expect(await screen.findByTestId('result-approval-error')).toHaveTextContent(
      'Bạn không có quyền duyệt kết quả này',
    );
  });

  it('khong hien khoi duyet khi ket qua khong o trang thai cho duyet', () => {
    const getSpy = vi.spyOn(apiClient, 'get');

    renderWithQueryClient(
      <DiagnosticResultApprovalBlock
        order={buildOrder({ resultStatus: 'DRAFT' })}
        hasResultWritePermission
      />,
    );

    expect(screen.queryByTestId('result-approval-block')).not.toBeInTheDocument();
    expect(getSpy).not.toHaveBeenCalled();
  });

  it('panel chi tiet hien nut Duyet & tra ket qua, khong con huong dan 2 nguoi', () => {
    const baseOrder = DIAGNOSTIC_RESULT_ENTRY_ITEMS_MOCK.find(
      (item) => item.orderCode === 'DIA-202610-0046',
    );
    expect(baseOrder).toBeDefined();

    renderWithQueryClient(
      <DiagnosticResultEntryDetailPanel
        order={baseOrder!}
        clinicalContext={null}
        versions={baseOrder!.versions}
        statusHistory={[]}
        hasResultWritePermission
        isSubmitting={false}
        onEnterResult={vi.fn()}
        onUpdateResult={vi.fn()}
      />,
    );

    expect(screen.getByTestId('result-finalize-button')).toBeInTheDocument();
    expect(screen.queryByTestId('two-person-approval-hint')).not.toBeInTheDocument();
    expect(screen.queryByTestId('self-verification-blocked-notice')).not.toBeInTheDocument();
  });
});

describe('WorkbenchVerifyList (P2-E)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      user: {
        id: 304,
        email: 'diagnostic@medflow.vn',
        fullName: 'CN. Lê Hoàng Minh',
        staffCode: 'DIAG-009',
        roles: ['DIAGNOSTIC_STAFF'],
        permissions: ['DIAGNOSTIC_RESULT_READ', 'DIAGNOSTIC_RESULT_WRITE'],
        patientCode: null,
      },
      accessToken: 'tok-diag',
      refreshToken: 'rtok-diag',
      isAuthenticated: true,
    });
  });

  it('nguoi nhap duyet nhanh (Chot) qua modal, khong hien tien do 1/2', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: buildStatus() });
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({
      data: buildStatus({ status: 'PENDING_SECOND', doneApprovals: 1 }),
    });
    const order = buildOrder({ enteredByStaffCode: 'DIAG-009' });

    renderWithQueryClient(
      <WorkbenchVerifyList
        items={[order]}
        selectedOrderCode={null}
        isLoading={false}
        error={null}
        onSelect={vi.fn()}
        onRetry={vi.fn()}
      />,
    );

    expect(screen.queryByText(/Đã duyệt \d\/\d/)).not.toBeInTheDocument();
    const approveButton = screen.getByTestId(`workbench-verify-approve-${ORDER_CODE}`);
    expect(approveButton).toBeEnabled();
    fireEvent.click(approveButton);
    fireEvent.click(screen.getByTestId('result-approval-submit'));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(`/diagnostic/results/${ORDER_CODE}/approve`, {
        role: 'FINALIZE',
        note: null,
      });
    });
  });
});
