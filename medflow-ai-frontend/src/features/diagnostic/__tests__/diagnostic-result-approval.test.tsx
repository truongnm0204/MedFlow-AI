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
    requiresTwoPersonApproval: true,
    approvalProgress: { required: 2, done: 0, canApprove: true },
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
    requiresTwoPersonApproval: true,
    isFinalized: false,
    canFinalize: false,
    requiredApprovals: 2,
    doneApprovals: 0,
    approvals: [],
    approvalProgress: { required: 2, done: 0, canApprove: true },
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

  it('hien thi tien do, danh sach nguoi duyet va trang thai PENDING_SECOND', async () => {
    const status = buildStatus({
      status: 'PENDING_SECOND',
      doneApprovals: 1,
      approvals: [verifyApproval()],
      approvalProgress: { required: 2, done: 1, canApprove: true },
      canFinalize: true,
    });
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: status });

    renderWithQueryClient(
      <DiagnosticResultApprovalBlock order={buildOrder()} hasResultWritePermission />,
    );

    expect(await screen.findByText('Đã duyệt 1/2')).toBeInTheDocument();
    expect(screen.getByTestId('result-approval-status')).toHaveTextContent('Chờ người thứ 2');
    expect(await screen.findByText('CN. Trần Minh Khoa')).toBeInTheDocument();
    expect(screen.getByText('Kiểm tra')).toBeInTheDocument();
    expect(screen.getByText('Đã đối chiếu hình ảnh.')).toBeInTheDocument();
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
      approvalProgress: { required: 2, done: 2, canApprove: false },
    });
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: status });

    renderWithQueryClient(
      <DiagnosticResultApprovalBlock order={buildOrder()} hasResultWritePermission />,
    );

    expect(await screen.findByText('Đã chốt')).toBeInTheDocument();
    expect(screen.getByText('BS. Phạm An')).toBeInTheDocument();
    expect(screen.queryByTestId('result-approval-primary-button')).not.toBeInTheDocument();
  });

  it('goi approve voi role VERIFY khi canApprove=true va invalidate sau thanh cong', async () => {
    const status = buildStatus();
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: status });
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({
      data: buildStatus({ status: 'PENDING_SECOND', doneApprovals: 1 }),
    });
    const queryClient = renderWithQueryClient(
      <DiagnosticResultApprovalBlock order={buildOrder()} hasResultWritePermission />,
    );
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    fireEvent.click(await screen.findByTestId('result-approval-primary-button'));
    fireEvent.change(screen.getByLabelText('Ghi chú duyệt kết quả'), {
      target: { value: 'Đã kiểm tra đối chiếu.' },
    });
    fireEvent.click(screen.getByTestId('result-approval-submit'));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(`/diagnostic/results/${ORDER_CODE}/approve`, {
        role: 'VERIFY',
        note: 'Đã kiểm tra đối chiếu.',
      });
    });
    await waitFor(() => {
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ['diagnostic', 'results'],
      });
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ['diagnostic', 'worklist'],
      });
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ['diagnostic', 'results', 'entry', 'approvals', ORDER_CODE],
      });
    });
  });

  it('doi sang role FINALIZE khi da co VERIFY cua nguoi khac', async () => {
    const status = buildStatus({
      status: 'PENDING_SECOND',
      doneApprovals: 1,
      canFinalize: true,
      approvals: [verifyApproval()],
      approvalProgress: { required: 2, done: 1, canApprove: true },
    });
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: status });
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({
      data: buildStatus({ status: 'FINALIZED', isFinalized: true }),
    });

    renderWithQueryClient(
      <DiagnosticResultApprovalBlock order={buildOrder()} hasResultWritePermission />,
    );

    const button = await screen.findByTestId('result-approval-primary-button');
    await waitFor(() => expect(button).toHaveTextContent('Chốt kết quả'));
    fireEvent.click(button);
    fireEvent.click(screen.getByTestId('result-approval-submit'));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(`/diagnostic/results/${ORDER_CODE}/approve`, {
        role: 'FINALIZE',
        note: null,
      });
    });
  });

  it('disable nut va neu ly do khi canApprove=false', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({
      data: buildStatus({
        approvalProgress: { required: 2, done: 0, canApprove: false },
      }),
    });

    renderWithQueryClient(
      <DiagnosticResultApprovalBlock order={buildOrder()} hasResultWritePermission />,
    );

    const button = await screen.findByTestId('result-approval-primary-button');
    await waitFor(() => expect(button).toBeDisabled());
    expect(screen.getByTestId('result-approval-disabled-reason')).toHaveTextContent(
      'Bạn không có quyền duyệt kết quả này',
    );
  });

  it('disable nut va bao tu duyet khi nguoi dung la nguoi nhap ket qua', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({
      data: buildStatus({
        approvalProgress: { required: 2, done: 0, canApprove: false },
      }),
    });

    renderWithQueryClient(
      <DiagnosticResultApprovalBlock
        order={buildOrder({ enteredByStaffCode: 'DIAG-009' })}
        hasResultWritePermission
      />,
    );

    const button = await screen.findByTestId('result-approval-primary-button');
    expect(button).toBeDisabled();
    expect(screen.getByTestId('result-approval-disabled-reason')).toHaveTextContent(
      'Bạn không thể tự duyệt kết quả mình nhập',
    );
  });

  it.each([
    ['SELF_APPROVAL', 'Bạn không thể tự duyệt kết quả mình nhập'],
    ['ALREADY_APPROVED', 'Kết quả đã được duyệt ở bước này'],
  ])('map loi %s sang thong bao tieng Viet', async (code, message) => {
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
  });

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

  it('khong hien khoi duyet voi dich vu 1 nguoi', () => {
    const getSpy = vi.spyOn(apiClient, 'get');

    renderWithQueryClient(
      <DiagnosticResultApprovalBlock
        order={buildOrder({
          requiresTwoPersonApproval: false,
          approvalProgress: { required: 1, done: 0, canApprove: false },
        })}
        hasResultWritePermission
      />,
    );

    expect(screen.queryByTestId('result-approval-block')).not.toBeInTheDocument();
    expect(getSpy).not.toHaveBeenCalled();
  });

  it('an nut chot ket qua legacy va hien huong dan khi dich vu bat buoc duyet 2 nguoi', async () => {
    const baseOrder = DIAGNOSTIC_RESULT_ENTRY_ITEMS_MOCK.find(
      (item) => item.orderCode === 'DIA-202610-0046',
    );
    expect(baseOrder).toBeDefined();
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: buildStatus() });

    renderWithQueryClient(
      <DiagnosticResultEntryDetailPanel
        order={{
          ...baseOrder!,
          requiresTwoPersonApproval: true,
          approvalProgress: { required: 2, done: 0, canApprove: true },
        }}
        clinicalContext={null}
        versions={baseOrder!.versions}
        statusHistory={[]}
        hasResultWritePermission
        isSubmitting={false}
        onEnterResult={vi.fn()}
        onUpdateResult={vi.fn()}
      />,
    );

    expect(await screen.findByTestId('result-approval-block')).toBeInTheDocument();
    expect(screen.queryByTestId('result-finalize-button')).not.toBeInTheDocument();
    expect(screen.getByTestId('two-person-approval-hint')).toHaveTextContent(
      'Dịch vụ bắt buộc duyệt 2 người — dùng nút Duyệt/Chốt',
    );
  });

  it('giu nguyen nut chot ket qua legacy voi dich vu 1 nguoi', () => {
    const baseOrder = DIAGNOSTIC_RESULT_ENTRY_ITEMS_MOCK.find(
      (item) => item.orderCode === 'DIA-202610-0046',
    );
    expect(baseOrder).toBeDefined();
    const getSpy = vi.spyOn(apiClient, 'get');

    renderWithQueryClient(
      <DiagnosticResultEntryDetailPanel
        order={{ ...baseOrder!, requiresTwoPersonApproval: false }}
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
    expect(screen.queryByTestId('result-approval-block')).not.toBeInTheDocument();
    expect(getSpy).not.toHaveBeenCalled();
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

  it('hien thi tien do duyet va cho phep duyet nhanh qua modal', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: buildStatus() });
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({
      data: buildStatus({ status: 'PENDING_SECOND', doneApprovals: 1 }),
    });
    const order = buildOrder();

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

    expect(screen.getByText('Đã duyệt 0/2')).toBeInTheDocument();
    const approveButton = screen.getByTestId(`workbench-verify-approve-${ORDER_CODE}`);
    expect(approveButton).toBeEnabled();
    fireEvent.click(approveButton);
    fireEvent.click(screen.getByTestId('result-approval-submit'));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(`/diagnostic/results/${ORDER_CODE}/approve`, {
        role: 'VERIFY',
        note: null,
      });
    });
  });
});
