import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AxiosError } from 'axios';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { ACCESS_TOKEN_KEY } from '@/shared/lib/auth-storage';
import { apiClient } from '@/shared/lib/axios';

import { CONSULTATION_WORKSPACE_RETURN_IN_PROGRESS_MOCK } from '../data/consultation-workspace-mock';
import { ICD10_CATALOG_MOCK } from '../data/diagnosis-conclusion-mock';
import { DOCTOR_ASSIGNED_QUEUE_MOCK } from '../data/doctor-assigned-queue-mock';
import { DoctorWorkbenchPage } from '../pages/doctor-workbench-page';

const TIMELINE_CONCLUSION_MOCK = {
  visitCode: 'VIS-202612-2227',
  visitStatus: 'RETURN_CONSULTATION',
  stages: [
    { code: 'CHECKED_IN', label: 'Check-in', state: 'DONE' },
    { code: 'CLS_IN_PROGRESS', label: 'CLS', state: 'DONE' },
    { code: 'CONCLUSION_PRESCRIBE', label: 'Kết luận', state: 'CURRENT' },
  ],
  isTerminal: false,
};

function authenticateAsDoctor() {
  localStorage.setItem(ACCESS_TOKEN_KEY, 'jwt-doctor');
  useAuthStore.setState({
    user: {
      id: 12,
      email: 'doctor01@medflow.test',
      fullName: 'BS. CKII Nguyễn Văn Hùng',
      roles: ['DOCTOR'],
      patientCode: null,
    },
    accessToken: 'jwt-doctor',
    refreshToken: 'rtok-doctor',
    isAuthenticated: true,
  });
}

describe('DoctorWorkbenchPage — conclusion step cache sync (#1067)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    authenticateAsDoctor();
  });

  it('immediately updates diagnosis status, step CTA, and expectedRevisionNo after Xác nhận chẩn đoán & kết luận with ?visit=vis-xxxx', async () => {
    let confirmCount = 0;
    const beforeConfirm = structuredClone(CONSULTATION_WORKSPACE_RETURN_IN_PROGRESS_MOCK);
    beforeConfirm.workspaceState = 'IN_PROGRESS';
    beforeConfirm.canEditClinical = true;
    beforeConfirm.visit = {
      ...beforeConfirm.visit,
      visitId: 2227,
      visitCode: 'VIS-202612-2227',
      status: 'IN_PROGRESS',
      statusLabel: 'Đang kết luận chẩn đoán',
    };
    beforeConfirm.clinicalContext = {
      ...beforeConfirm.clinicalContext,
      currentRevisionNo: 2,
      diagnoses: [],
      clinicalConclusion: null,
    };

    const afterFirstConfirm = structuredClone(beforeConfirm);
    afterFirstConfirm.clinicalContext = {
      ...beforeConfirm.clinicalContext,
      currentRevisionNo: 3,
      clinicalConclusion: 'Theo dõi và điều trị theo phác đồ chuyên khoa.',
      diagnoses: [
        {
          id: 501,
          icd10CodeId: 1,
          code: 'K29.5',
          name: 'Viêm dạ dày mạn tính, không đặc hiệu',
          isPrimary: true,
          clinicalDiagnosis: 'Theo dõi và điều trị theo phác đồ chuyên khoa.',
          status: 'CONFIRMED',
          confirmedAt: '2026-12-15T09:10:00',
          recordedAt: '2026-12-15T09:10:00',
        },
      ],
    };

    const afterSecondConfirm = structuredClone(afterFirstConfirm);
    afterSecondConfirm.clinicalContext = {
      ...afterFirstConfirm.clinicalContext,
      currentRevisionNo: 4,
      clinicalConclusion: 'Cập nhật kết luận lần 2 sau khi đối chiếu thêm kết quả.',
    };

    vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
      const raw = String(url);
      if (raw === '/doctor/assigned-queue') {
        const snapshot = structuredClone(DOCTOR_ASSIGNED_QUEUE_MOCK);
        const firstEntry = snapshot.servicePoints[0]?.entries[0];
        if (snapshot.servicePoints[0] && firstEntry) {
          snapshot.servicePoints[0].entries = [
            {
              ...firstEntry,
              visitCode: 'VIS-202612-2227',
              queueType: 'RETURN_CONSULTATION',
              status: 'IN_PROGRESS',
              queueGroup: 'IN_PROGRESS',
            },
          ];
        }
        return { data: snapshot };
      }
      if (raw.startsWith('/doctor/icd10-codes')) {
        return { data: ICD10_CATALOG_MOCK };
      }
      if (raw.startsWith('/doctor/visits/') && raw.endsWith('/timeline')) {
        return { data: TIMELINE_CONCLUSION_MOCK };
      }
      if (
        raw === '/doctor/consultation/vis-2227' ||
        raw === '/doctor/consultation/VIS-202612-2227'
      ) {
        if (confirmCount === 0) return { data: beforeConfirm };
        return { data: confirmCount === 1 ? afterFirstConfirm : afterSecondConfirm };
      }
      throw new AxiosError('Unmocked GET', 'ERR_NETWORK');
    });

    const postSpy = vi.spyOn(apiClient, 'post').mockImplementation(async (url) => {
      if (url === '/doctor/consultation/VIS-202612-2227/diagnosis') {
        confirmCount += 1;
        return { data: confirmCount === 1 ? afterFirstConfirm : afterSecondConfirm };
      }
      throw new AxiosError('Unmocked POST', 'ERR_NETWORK');
    });

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/doctor/workbench?visit=vis-2227&step=conclusion']}>
          <Routes>
            <Route path="/doctor/workbench" element={<DoctorWorkbenchPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(
      await screen.findByRole('button', { name: /Xác nhận chẩn đoán & kết luận/i }),
    ).toBeInTheDocument();

    const icdSearch = screen.getByLabelText(/Chọn bệnh chính \(ICD-10\)/i);
    fireEvent.focus(icdSearch);
    fireEvent.change(icdSearch, { target: { value: 'K29.5' } });
    fireEvent.click(await screen.findByRole('option', { name: /K29\.5/ }));

    const conclusionBox = screen.getByLabelText(/Kết luận lâm sàng/i);
    fireEvent.change(conclusionBox, {
      target: { value: 'Theo dõi và điều trị theo phác đồ chuyên khoa.' },
    });

    fireEvent.click(screen.getByRole('button', { name: /Xác nhận chẩn đoán & kết luận/i }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenNthCalledWith(
        1,
        '/doctor/consultation/VIS-202612-2227/diagnosis',
        expect.objectContaining({
          expectedRevisionNo: 2,
          isConfirmed: true,
        }),
      );
    });

    expect(await screen.findByText('Đã xác nhận chẩn đoán')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /Hoàn tất lượt khám/i })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Ký & hoàn tất' })).toBeInTheDocument();

    // Lần xác nhận/lưu kế tiếp phải gửi expectedRevisionNo: 3 (không bị revision_no mismatch)
    fireEvent.change(conclusionBox, {
      target: { value: 'Cập nhật kết luận lần 2 sau khi đối chiếu thêm kết quả.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Xác nhận chẩn đoán & kết luận/i }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenNthCalledWith(
        2,
        '/doctor/consultation/VIS-202612-2227/diagnosis',
        expect.objectContaining({
          expectedRevisionNo: 3,
          isConfirmed: true,
        }),
      );
    });
  });
});
