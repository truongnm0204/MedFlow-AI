import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { ReceptionSidebar } from '@/features/reception/components/reception-sidebar';
import { apiClient } from '@/shared/lib/axios';

import { ReceptionIdentityClaimPage } from '../pages/reception-identity-claim-page';
import type { StaffIdentityClaim, StaffPendingFamilyLink } from '../types/identity-claim.types';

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

const pendingFamilyLink: StaffPendingFamilyLink = {
  linkId: '1:3',
  ownerPatientId: 1,
  ownerPatientCode: 'PAT-0001',
  ownerFullName: 'Nguyễn Văn An',
  memberPatientId: 3,
  memberPatientCode: 'PAT-0003',
  memberFullName: 'Ngọc Đức',
  memberDateOfBirth: '2003-10-14',
  memberGender: 'MALE',
  relationship: 'CHILD',
  verificationStatus: 'PENDING',
  memberCreatedByOwner: false,
  existingPatientMatched: true,
  fullNameMatched: true,
  birthDateMatched: false,
  demographicsMatched: false,
  requestedFullName: 'Ngọc Đức',
  requestedAt: '2026-12-09T10:00:00Z',
};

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

  it('switches to Liên kết người thân tab and approves a pending family link', async () => {
    const user = userEvent.setup();
    vi.spyOn(apiClient, 'get').mockImplementation((url: string) => {
      if (url === '/reception/patient-identity-claims/family-links') {
        return Promise.resolve({ data: [pendingFamilyLink] } as never);
      }
      return Promise.resolve({ data: [claim] } as never);
    });
    const post = vi.spyOn(apiClient, 'post').mockResolvedValue({
      data: {
        ownerPatientId: 1,
        memberPatientId: 3,
        verificationStatus: 'VERIFIED',
        verificationMethod: 'STAFF',
        verifiedByStaffId: 10,
        verifiedAt: '2026-12-09T14:15:00',
      },
    } as never);

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <ReceptionIdentityClaimPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const familyTab = screen.getByRole('tab', { name: /Liên kết người thân/i });
    await waitFor(() => expect(familyTab).toHaveTextContent('1'));
    await user.click(familyTab);
    expect(await screen.findByText('Ngọc Đức')).toBeInTheDocument();
    expect(screen.getByText('PAT-0003')).toBeInTheDocument();
    expect(screen.getByText('Khớp họ tên')).toBeInTheDocument();
    expect(screen.getByText('Chưa khớp ngày sinh')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Phê duyệt/i }));

    expect(post).toHaveBeenCalledWith(
      '/reception/patient-identity-claims/family-links/1:3/verify',
      {},
    );
  });

  it('rejects a pending family link with reason from Liên kết người thân tab', async () => {
    const user = userEvent.setup();
    vi.spyOn(apiClient, 'get').mockImplementation((url: string) => {
      if (url === '/reception/patient-identity-claims/family-links') {
        return Promise.resolve({ data: [pendingFamilyLink] } as never);
      }
      return Promise.resolve({ data: [claim] } as never);
    });
    const post = vi.spyOn(apiClient, 'post').mockResolvedValue({
      data: {
        ownerPatientId: 1,
        memberPatientId: 3,
        verificationStatus: 'REJECTED',
        rejectedByStaffId: 10,
        rejectedAt: '2026-12-09T14:20:00',
        reason: 'Chưa xuất trình giấy khai sinh',
      },
    } as never);

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <ReceptionIdentityClaimPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await user.click(screen.getByRole('tab', { name: /Liên kết người thân/i }));
    await user.click(await screen.findByRole('button', { name: /Từ chối/i }));
    await user.type(screen.getByLabelText('Lý do từ chối'), 'Chưa xuất trình giấy khai sinh');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Từ chối' }));

    expect(post).toHaveBeenCalledWith(
      '/reception/patient-identity-claims/family-links/1:3/reject',
      { reason: 'Chưa xuất trình giấy khai sinh' },
    );
  });
});
