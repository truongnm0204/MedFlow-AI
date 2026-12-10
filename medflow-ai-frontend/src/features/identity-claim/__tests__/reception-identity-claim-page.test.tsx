import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { ReceptionSidebar } from '@/features/reception/components/reception-sidebar';
import { apiClient } from '@/shared/lib/axios';

import { ReceptionIdentityClaimPage } from '../pages/reception-identity-claim-page';
import type { StaffIdentityClaim } from '../types/identity-claim.types';

vi.mock('@/features/reception/components/reception-sidebar', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/features/reception/components/reception-sidebar')>();
  return {
    ...actual,
    ReceptionSidebar: actual.ReceptionSidebar,
  };
});

const claim: StaffIdentityClaim = {
  claimId: 15,
  requesterUserId: 200,
  requestedPatientCode: 'BN-2026-0100',
  targetPatientId: 100,
  currentPatientId: 101,
  hospitalId: 1,
  status: 'PENDING',
  createdAt: '2026-11-14T09:00:00Z',
  expiresAt: '2026-11-21T09:00:00Z',
};

function renderPage() {
  vi.spyOn(apiClient, 'get').mockResolvedValue({ data: [claim] } as never);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <ReceptionIdentityClaimPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('ReceptionIdentityClaimPage', () => {
  it('approves a pending claim', async () => {
    const user = userEvent.setup();
    renderPage();
    const post = vi
      .spyOn(apiClient, 'post')
      .mockResolvedValue({ data: { ...claim, status: 'APPROVED' } } as never);

    expect(await screen.findByText('Hồ sơ: BN-2026-0100')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Phê duyệt/i }));

    expect(post).toHaveBeenCalledWith('/reception/patient-identity-claims/15/approve');
  });

  it('rejects a claim with a reason', async () => {
    const user = userEvent.setup();
    renderPage();
    const post = vi
      .spyOn(apiClient, 'post')
      .mockResolvedValue({ data: { ...claim, status: 'REJECTED' } } as never);

    await user.click(await screen.findByRole('button', { name: /Từ chối/i }));
    await user.type(screen.getByLabelText('Lý do từ chối'), 'Giấy tờ không khớp hồ sơ');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Từ chối' }));

    expect(post).toHaveBeenCalledWith('/reception/patient-identity-claims/15/reject', {
      reason: 'Giấy tờ không khớp hồ sơ',
    });
  });

  it('hides Xác minh hồ sơ in ReceptionSidebar without PATIENT_IDENTITY_VERIFY and renders AdminPortalShell on /admin/identity-claims', async () => {
    useAuthStore.setState({
      isAuthenticated: true,
      user: {
        id: 30,
        email: 'rec@medflow.test',
        fullName: 'Lễ tân Thường',
        roles: ['RECEPTION'],
        patientCode: null,
        staffCode: 'STF-030',
      },
    });
    const { unmount } = render(
      <MemoryRouter>
        <ReceptionSidebar />
      </MemoryRouter>,
    );
    expect(screen.queryByText('Xác minh hồ sơ')).not.toBeInTheDocument();
    unmount();

    useAuthStore.setState({
      isAuthenticated: true,
      user: {
        id: 31,
        email: 'hadmin@medflow.test',
        fullName: 'Quản trị Cơ sở',
        roles: ['HOSPITAL_ADMIN'],
        patientCode: null,
        staffCode: 'STF-031',
      },
    });
    vi.spyOn(apiClient, 'get').mockResolvedValue({
      data: [{ ...claim, status: 'NEEDS_RECONCILIATION' }],
    } as never);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/admin/identity-claims']}>
          <ReceptionIdentityClaimPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByRole('link', { name: 'Xác minh hồ sơ' })).toHaveAttribute(
      'href',
      '/admin/identity-claims',
    );
    expect(await screen.findByRole('button', { name: /Từ chối/i })).toBeInTheDocument();
  });

  it('lists, verifies, and rejects pending family links in the Liên kết người thân tab (#962)', async () => {
    const user = userEvent.setup();
    const pendingLink = {
      linkId: '1:12',
      ownerPatientId: 1,
      ownerPatientCode: 'PAT-0001',
      ownerFullName: 'Nguyễn Văn An',
      memberPatientId: 12,
      memberPatientCode: 'PAT-0012',
      memberFullName: 'Bé Bình',
      memberBirthDate: '15/08/2019',
      memberGender: 'FEMALE',
      relationship: 'CHILD',
      memberCreatedByOwner: true,
      hasVerifiedIdentity: true,
      existingPatientMatched: false,
      fullNameMatched: true,
      birthDateMatched: true,
      demographicsMatched: true,
      requestedFullName: 'Bé Bình',
      submittedAt: '2026-12-10T09:00:00Z',
    };

    vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
      if (url === '/reception/patient-identity-claims/family-links') {
        return { data: [pendingLink] } as never;
      }
      return { data: [] } as never;
    });
    const post = vi.spyOn(apiClient, 'post').mockResolvedValue({ data: {} } as never);

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <ReceptionIdentityClaimPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await user.click(screen.getByRole('tab', { name: 'Liên kết người thân' }));

    expect(await screen.findByText('Bé Bình')).toBeInTheDocument();
    expect(screen.getByText('Đã có CCCD mã hóa')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Xác minh liên kết/i }));
    expect(post).toHaveBeenCalledWith(
      '/reception/patient-identity-claims/family-links/1%3A12/verify',
    );

    await user.click(screen.getByRole('button', { name: /Từ chối/i }));
    await user.type(screen.getByLabelText('Lý do từ chối'), 'Chưa xuất trình giấy khai sinh');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Từ chối' }));

    expect(post).toHaveBeenCalledWith(
      '/reception/patient-identity-claims/family-links/1%3A12/reject',
      { reason: 'Chưa xuất trình giấy khai sinh' },
    );
  });
});
