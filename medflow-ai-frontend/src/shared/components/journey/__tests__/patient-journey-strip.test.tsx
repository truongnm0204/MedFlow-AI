import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/shared/lib/axios';

import { PatientJourneyStrip } from '../patient-journey-strip';

function renderStrip() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <PatientJourneyStrip visitIdOrCode="VIS-1" audience="patient" />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('PatientJourneyStrip', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('render đúng DONE/CURRENT/UPCOMING/SKIPPED và chỉ có 1 CURRENT', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({
      data: {
        visitCode: 'VIS-1',
        stages: [
          { code: 'CHECK_IN', label: 'Tiếp nhận', state: 'DONE' },
          { code: 'WAITING_EXAM', label: 'Chờ khám', state: 'CURRENT' },
          { code: 'EXAM_1', label: 'Khám lần 1', state: 'UPCOMING' },
          { code: 'CLS_EXECUTION', label: 'Thực hiện cận lâm sàng', state: 'SKIPPED' },
        ],
      },
    } as never);

    renderStrip();

    expect(await screen.findByTestId('patient-journey-strip')).toBeInTheDocument();
    expect(screen.getByTestId('journey-stage-CHECK_IN')).toHaveAttribute('data-state', 'DONE');
    expect(screen.getByTestId('journey-stage-WAITING_EXAM')).toHaveAttribute(
      'data-state',
      'CURRENT',
    );
    expect(screen.getByTestId('journey-stage-EXAM_1')).toHaveAttribute('data-state', 'UPCOMING');
    expect(screen.getByTestId('journey-stage-CLS_EXECUTION')).toHaveAttribute(
      'data-state',
      'SKIPPED',
    );
    expect(document.querySelectorAll('[data-state="CURRENT"]')).toHaveLength(1);
    expect(screen.getByText('Thực hiện cận lâm sàng')).toHaveClass('line-through');
    expect(apiClient.get).toHaveBeenCalledWith('/patients/me/visits/VIS-1/timeline');
  });

  it('không render gì khi không có mã lượt', () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <PatientJourneyStrip visitIdOrCode={null} audience="doctor" />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.queryByTestId('patient-journey-strip')).not.toBeInTheDocument();
    expect(screen.queryByTestId('patient-journey-strip-skeleton')).not.toBeInTheDocument();
  });
});
