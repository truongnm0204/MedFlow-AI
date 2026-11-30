import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/shared/lib/axios';

import { JourneySlip } from '../components/journey-slip';
import type { JourneySlipDto } from '../types/journey-slip.types';

function buildSlip(overrides: Partial<JourneySlipDto> = {}): JourneySlipDto {
  return {
    visitId: 901,
    visitCode: 'VIS-202612-0901',
    presenceState: 'PRESENT',
    currentAssignedDoctorDisplay: null,
    currentExaminationRoomDisplay: null,
    tickets: [],
    servingDate: '01/12/2026',
    generatedAtUtc: '2026-12-01T01:00:00Z',
    internalLookupQr: 'MEDFLOW-VISIT:VIS-202612-0901',
    ...overrides,
  };
}

function renderSlip() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <JourneySlip visitIdOrCode="VIS-202612-0901" />
    </QueryClientProvider>,
  );
}

describe('JourneySlip QR', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('có scanUrl → QR thật thay chữ MEDFLOW-VISIT giả', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({
      data: buildSlip({
        scanCode: 'VS-7K2MPQ9XTB',
        scanUrl: 'https://medflow.vn/s/VS-7K2MPQ9XTB',
      }),
    });

    renderSlip();

    const qr = await screen.findByTestId('journey-slip-qr');
    expect(qr).toHaveAttribute('aria-label', 'QR phiếu hành trình');
    expect(qr.querySelector('svg')).not.toBeNull();
    expect(screen.getByText('VS-7K2MPQ9XTB')).toBeInTheDocument();
    expect(screen.queryByText('MEDFLOW-VISIT:VIS-202612-0901')).not.toBeInTheDocument();
  });

  it('scanUrl null → fallback mã nội bộ', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: buildSlip() });

    renderSlip();

    const fallback = await screen.findByTestId('journey-slip-qr');
    expect(fallback).toHaveTextContent('MEDFLOW-VISIT:VIS-202612-0901');
    expect(fallback.querySelector('svg')).toBeNull();
  });
});
