import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/shared/lib/axios';

import { VisitJourneyDetailPage } from '../pages/visit-journey-detail-page';

vi.mock('@/shared/components/layout/app-header', () => ({
  AppHeader: () => <div data-testid="app-header" />,
}));
vi.mock('@/shared/components/layout/patient-footer', () => ({
  PatientFooter: () => <div data-testid="patient-footer" />,
}));

const TIMELINE_PAYLOAD = {
  visitCode: 'VIS-2026-1202-001',
  visitStatus: 'CLS_IN_PROGRESS',
  stages: [
    {
      code: 'CHECK_IN',
      label: 'Tiếp nhận',
      state: 'DONE',
      startedAt: '2026-12-02T08:00:00+07:00',
      completedAt: '2026-12-02T08:10:00+07:00',
      location: 'Quầy tiếp đón - Tầng 1',
    },
    {
      code: 'CLS_IN_PROGRESS',
      label: 'Đang làm cận lâm sàng',
      state: 'CURRENT',
      startedAt: '2026-12-02T08:20:00+07:00',
      note: 'Xuất trình phiếu chỉ định tại phòng siêu âm.',
      location: 'Khu Cận lâm sàng',
      diagnostics: [
        {
          orderCode: 'DIA-501',
          serviceName: 'Siêu âm ổ bụng',
          roomName: 'Phòng Siêu âm 205',
          roomLocation: 'Tầng 2 - Nhà B',
          orderStatus: 'IN_PROGRESS',
          paymentStatus: 'PAID',
        },
        {
          orderCode: 'DIA-502',
          serviceName: 'Xét nghiệm công thức máu',
          orderStatus: 'COMPLETED',
          hasResult: true,
          paymentStatus: 'UNPAID',
        },
      ],
    },
    {
      code: 'RETURN_CONSULTATION',
      label: 'Quay lại phòng khám',
      state: 'UPCOMING',
      location: 'Phòng khám Nội tổng quát 102',
    },
    {
      code: 'PHARMACY',
      label: 'Nhận thuốc tại nhà thuốc',
      state: 'SKIPPED',
    },
  ],
};

function renderPage(path = '/patient/visits/VIS-2026-1202-001/timeline') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route
            path="/patient/visits/:visitIdOrCode/timeline"
            element={<VisitJourneyDetailPage />}
          />
          <Route path="/patient/visits" element={<div>Danh sách lượt khám</div>} />
          <Route path="/" element={<div>Trang chủ</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('VisitJourneyDetailPage (UI-first)', () => {
  it('renders every stepper state, highlights current stage, and expands CLS children', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: TIMELINE_PAYLOAD });

    renderPage();

    expect(await screen.findByText('Tiến trình lượt khám')).toBeInTheDocument();
    const stepper = screen.getByTestId('visit-timeline-stepper');
    expect(stepper).toHaveAttribute('data-layout', 'clusters');
    expect(screen.getByTestId('visit-timeline-bar')).toBeInTheDocument();
    expect(screen.getByTestId('visit-timeline-mobile-list')).toBeInTheDocument();

    expect(screen.getByTestId('visit-timeline-bar-stage-CHECK_IN')).toHaveAttribute(
      'data-state',
      'DONE',
    );
    expect(screen.getByTestId('visit-timeline-bar-stage-CLS_IN_PROGRESS')).toHaveAttribute(
      'data-state',
      'CURRENT',
    );
    expect(screen.getByTestId('visit-timeline-bar-stage-CLS_IN_PROGRESS')).toHaveAttribute(
      'aria-current',
      'step',
    );
    expect(screen.getByTestId('visit-timeline-bar-stage-RETURN_CONSULTATION')).toHaveAttribute(
      'data-state',
      'UPCOMING',
    );
    expect(screen.queryByTestId('visit-timeline-bar-stage-PHARMACY')).toBeNull();
    expect(screen.getByTestId('visit-timeline-skipped-chip')).toHaveTextContent('Bỏ qua 1 bước');

    expect(screen.getByTestId('visit-timeline-summary')).toHaveTextContent('Đang làm cận lâm sàng');
    expect(screen.getByTestId('visit-timeline-next-action')).toHaveTextContent(
      'Quay lại phòng khám',
    );
    expect(screen.getByTestId('visit-timeline-next-action')).toHaveTextContent(
      'Phòng khám Nội tổng quát 102',
    );

    expect(screen.getByTestId('visit-timeline-diagnostics')).toBeInTheDocument();
    const diagnostics = screen.getAllByTestId('visit-timeline-diagnostic');
    expect(diagnostics).toHaveLength(2);
    expect(diagnostics[0]).toHaveTextContent('Siêu âm ổ bụng');
    expect(diagnostics[0]).toHaveTextContent('Đã thanh toán');
    expect(diagnostics[0]).toHaveTextContent('Đang làm');
    expect(diagnostics[1]).toHaveTextContent('Xét nghiệm công thức máu');
    expect(diagnostics[1]).toHaveTextContent('Chưa thanh toán');
    expect(diagnostics[1]).toHaveTextContent('Có kết quả');

    expect(screen.getByTestId('visit-timeline-polling')).toBeInTheDocument();
  });

  it('shows an honest empty state when BE returns no stages', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({
      data: { visitCode: 'VIS-EMPTY', visitStatus: null, stages: [] },
    });

    renderPage('/patient/visits/VIS-EMPTY/timeline');

    expect(await screen.findByTestId('visit-timeline-empty')).toBeInTheDocument();
    expect(screen.getByText('Chưa có dữ liệu lộ trình cho lượt khám này')).toBeInTheDocument();
    expect(screen.queryByTestId('visit-timeline-stepper')).toBeNull();
  });

  it('shows a real error state and retry when the endpoint fails', async () => {
    vi.spyOn(apiClient, 'get').mockRejectedValue(new Error('Máy chủ timeline không phản hồi'));

    renderPage();

    expect(await screen.findByTestId('visit-timeline-error')).toBeInTheDocument();
    expect(screen.getByText(/Không thể tải lộ trình lượt khám/)).toBeInTheDocument();
    expect(screen.getByText(/Máy chủ timeline không phản hồi/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Thử lại/i })).toBeInTheDocument();
    expect(screen.queryByTestId('visit-timeline-stepper')).toBeNull();
  });

  it('stops advertising polling when the journey is terminal', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({
      data: {
        visitCode: 'VIS-DONE',
        visitStatus: 'COMPLETED',
        stages: [
          {
            code: 'CHECK_IN',
            label: 'Tiếp nhận',
            state: 'DONE',
            completedAt: '2026-12-02T08:10:00+07:00',
          },
          { code: 'PHARMACY', label: 'Nhận thuốc tại nhà thuốc', state: 'DONE' },
        ],
      },
    });

    renderPage('/patient/visits/VIS-DONE/timeline');

    expect(await screen.findByText('Lượt khám đã hoàn tất')).toBeInTheDocument();
    expect(screen.queryByTestId('visit-timeline-polling')).toBeNull();
    expect(screen.getByText('Không còn bước nào cần thực hiện.')).toBeInTheDocument();
  });
});
