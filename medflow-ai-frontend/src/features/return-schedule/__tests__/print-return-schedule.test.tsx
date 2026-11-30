import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { apiClient } from '@/shared/lib/axios';

import { ReturnSchedulePrintModal } from '../components/return-schedule-print-modal';
import { ReturnSchedulePrintSlip } from '../components/return-schedule-print-slip';
import { buildReturnScheduleTicket } from '../data/return-schedule-mock';

// QR thật được kiểm qua props truyền vào (không cần decode SVG trong jsdom).
vi.mock('qrcode.react', () => ({
  QRCodeSVG: ({
    value,
    level,
    marginSize,
  }: {
    value: string;
    level?: string;
    marginSize?: number;
  }) => (
    <svg
      data-testid="return-schedule-qr-svg"
      data-value={value}
      data-level={level}
      data-margin={marginSize}
    />
  ),
}));

function renderPrintModal(scheduleIdOrCode = 'VRS-202611-0001') {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <ReturnSchedulePrintModal open scheduleIdOrCode={scheduleIdOrCode} onClose={() => {}} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('ReturnSchedulePrintSlip + PrintModal (G5 #873 — in phiếu mẫu Baseline IX.4)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    useAuthStore.setState({
      user: {
        id: 304,
        email: 'diagnostic@medflow.vn',
        fullName: 'CN. Lê Hoàng Minh',
        staffCode: 'DIAG-009',
        roles: ['DIAGNOSTIC_STAFF'],
        patientCode: null,
      },
      accessToken: 'tok-diag',
      refreshToken: 'rtok-diag',
      isAuthenticated: true,
    });
  });

  it('slip render đúng mẫu: hai dòng thời gian riêng biệt, bảng dịch vụ và disclaimer', () => {
    const ticket = buildReturnScheduleTicket();
    const { container } = render(<ReturnSchedulePrintSlip ticket={ticket} />);

    expect(
      screen.getByText('PHIẾU HẸN TRẢ KẾT QUẢ CẬN LÂM SÀNG', { exact: false }),
    ).toBeInTheDocument();
    expect(screen.getByText('DIAGNOSTIC RESULT RETURN TICKET')).toBeInTheDocument();

    // Hai mốc thời gian phải là HAI dòng riêng biệt với nhãn khác nhau.
    expect(screen.getByText(/Thời gian dự kiến đủ kết quả:/)).toBeInTheDocument();
    expect(screen.getByText(/Thời gian hẹn quay lại:/)).toBeInTheDocument();
    const expectedLine = screen.getByTestId('print-slip-expected-result-at');
    const returnLine = screen.getByTestId('print-slip-scheduled-return-at');
    expect(expectedLine).toBeInTheDocument();
    expect(returnLine).toBeInTheDocument();
    expect(expectedLine.textContent).not.toBe(returnLine.textContent);

    // Bảng dịch vụ + địa điểm tiếp nhận.
    expect(screen.getByText('Xét nghiệm công thức máu')).toBeInTheDocument();
    expect(screen.getByText('Siêu âm ổ bụng tổng quát')).toBeInTheDocument();
    expect(screen.getByTestId('print-slip-return-location')).toHaveTextContent('Quầy Tiếp Đón');

    // Thông tin định danh + chữ ký + QR thật + disclaimer.
    expect(screen.getAllByText('VRS-202611-0001').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Nguyễn Thị Mai').length).toBeGreaterThan(0);
    expect(screen.getByTestId('return-schedule-qr')).toBeInTheDocument();
    const qrSvg = screen.getByTestId('return-schedule-qr-svg');
    expect(qrSvg.getAttribute('data-value')).toBe(ticket.scanUrl);
    expect(qrSvg).toHaveAttribute('data-level', 'M');
    expect(qrSvg).toHaveAttribute('data-margin', '4');
    expect(screen.getByText('RS-7K2MPQ9XTB')).toBeInTheDocument();
    expect(screen.queryByText('QR tra cứu minh họa')).not.toBeInTheDocument();
    expect(screen.getByText('Nhân viên lập phiếu')).toBeInTheDocument();
    expect(screen.getByTestId('print-slip-disclaimer')).toHaveTextContent(
      'Mẫu nội bộ đề xuất của MedFlow – không phải biểu mẫu chính thức của Bộ Y tế.',
    );
    expect(container.querySelector('article')).toBeInTheDocument();
  });

  it('phiếu cũ chưa có scanUrl → giữ placeholder, không vẽ QR thật', () => {
    const ticket = buildReturnScheduleTicket({ scanCode: null, scanUrl: null });
    render(<ReturnSchedulePrintSlip ticket={ticket} />);

    expect(screen.queryByTestId('return-schedule-qr')).not.toBeInTheDocument();
    expect(screen.getByText('QR tra cứu minh họa')).toBeInTheDocument();
  });

  it('in phiếu: gọi POST print audit trước rồi mới window.print', async () => {
    const ticket = buildReturnScheduleTicket();
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});

    const postSpy = vi.spyOn(apiClient, 'post').mockImplementation(async (url) => {
      if (url === '/visit-return-schedules/VRS-202611-0001/print') {
        return { data: { ...ticket, copies: 2, printedAt: new Date().toISOString() } };
      }
      throw new Error(`Unexpected POST ${url}`);
    });
    vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
      if (url === '/visit-return-schedules/VRS-202611-0001/ticket') {
        return { data: ticket };
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    renderPrintModal();

    await screen.findByText('Xét nghiệm công thức máu');
    fireEvent.change(screen.getByLabelText('Số bản in (1–5)'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: /In phiếu/i }));

    await waitFor(() => {
      expect(printSpy).toHaveBeenCalledTimes(1);
    });

    expect(postSpy).toHaveBeenCalledWith(
      '/visit-return-schedules/VRS-202611-0001/print',
      expect.objectContaining({ copies: 2 }),
    );

    const postOrder = postSpy.mock.invocationCallOrder[0] ?? 0;
    const printOrder = printSpy.mock.invocationCallOrder[0] ?? 0;
    expect(postOrder).toBeLessThan(printOrder);
  });

  it('audit in thất bại → hiển thị lỗi và KHÔNG mở window.print', async () => {
    const ticket = buildReturnScheduleTicket();
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});

    vi.spyOn(apiClient, 'post').mockImplementation(async (url) => {
      if (url === '/visit-return-schedules/VRS-202611-0001/print') {
        throw new Error('audit backend unavailable');
      }
      throw new Error(`Unexpected POST ${url}`);
    });
    vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
      if (url === '/visit-return-schedules/VRS-202611-0001/ticket') {
        return { data: ticket };
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    renderPrintModal();

    await screen.findByText('Xét nghiệm công thức máu');
    fireEvent.click(screen.getByRole('button', { name: /In phiếu/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeInTheDocument();
    });
    expect(printSpy).not.toHaveBeenCalled();
  });
});
