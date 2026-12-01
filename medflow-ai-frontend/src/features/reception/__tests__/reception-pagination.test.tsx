import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/shared/lib/axios';

import { QueuePreviewTable } from '../components/queue-preview-table';
import { PatientSearchPage } from '../pages/patient-search-page';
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

  it('queue preview paginates client-side and keeps page boundaries correct', async () => {
    const user = userEvent.setup();
    render(<QueuePreviewTable entries={queueEntries} pageSize={10} />);

    expect(screen.getByText('A001')).toBeInTheDocument();
    expect(screen.getByText('A010')).toBeInTheDocument();
    expect(screen.queryByText('A011')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Trang trước' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Trang tiếp' }));

    expect(screen.getByText('A011')).toBeInTheDocument();
    expect(screen.getByText('A012')).toBeInTheDocument();
    expect(screen.queryByText('A001')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Trang tiếp' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Trang trước' })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: 'Trang trước' }));
    expect(screen.getByText('A001')).toBeInTheDocument();
    expect(screen.queryByText('A011')).not.toBeInTheDocument();
  });
});
