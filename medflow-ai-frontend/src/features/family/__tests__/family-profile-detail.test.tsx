import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import type { AxiosResponse } from 'axios';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/shared/lib/axios';

import { initialMockFamilyMembers } from '../data/family-mock';
import { FamilyProfileDetailPage } from '../pages/family-profile-detail-page';

function renderDetailAtRoute(initialEntry: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/family/:memberId" element={<FamilyProfileDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('FamilyProfileDetailPage (real API)', () => {
  beforeEach(() => {
    vi.spyOn(apiClient, 'get').mockImplementation(async (url: string) => {
      const found = initialMockFamilyMembers.find((m) => url.endsWith(`/${m.id}`));
      if (!found) {
        throw new Error('Không tìm thấy hồ sơ người thân hoặc bạn không có quyền truy cập.');
      }
      return { data: found } as AxiosResponse;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('hiển thị đầy đủ thông tin định danh, sinh hiệu và liên hệ của người thân (FAM-002)', async () => {
    renderDetailAtRoute('/family/FAM-002');

    expect((await screen.findAllByText('NGUYỄN MINH KHANG')).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('#PAT-2026-9042')).toBeInTheDocument();
    expect(screen.getByText('128 cm')).toBeInTheDocument();
    expect(screen.getByText('26 kg')).toBeInTheDocument();
  });

  it('ẩn các nút chỉnh sửa khi hồ sơ người thân không có quyền canManage (FAM-004)', async () => {
    renderDetailAtRoute('/family/FAM-004');

    expect((await screen.findAllByText('LÊ THỊ MAI')).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('Chỉ đọc')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Chỉnh sửa thông tin liên hệ/i }),
    ).not.toBeInTheDocument();
  });

  it('hiển thị đầy đủ thông tin hồ sơ người thân là Vợ (FAM-003)', async () => {
    renderDetailAtRoute('/family/FAM-003');

    expect((await screen.findAllByText('NGUYỄN THỊ BÌNH')).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('nguyenthibinh.90@gmail.com')).toBeInTheDocument();
  });

  it('hiển thị trạng thái lỗi khi không tìm thấy hồ sơ người thân', async () => {
    renderDetailAtRoute('/family/FAM-999');

    expect(await screen.findByText('Không tìm thấy hồ sơ người thân')).toBeInTheDocument();
  });

  it('không fallback dữ liệu giả Nguyễn Văn An khi hồ sơ PENDING thiếu liên hệ khẩn cấp (#965)', async () => {
    const pendingWithoutEmergency = {
      ...initialMockFamilyMembers[1],
      id: 'FAM-012',
      fullName: 'HỒ SƠ PENDING',
      guardian: undefined,
      emergencyContactName: undefined,
      emergencyContactRelation: undefined,
      emergencyPhone: undefined,
      permissions: {
        canManage: false,
        canBookAppointments: false,
        canViewMedicalRecords: false,
        relationshipStatus: 'PENDING' as const,
      },
    };
    vi.spyOn(apiClient, 'get').mockResolvedValueOnce({
      data: pendingWithoutEmergency,
    } as AxiosResponse);

    renderDetailAtRoute('/family/FAM-012');

    expect((await screen.findAllByText('HỒ SƠ PENDING')).length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText('Nguyễn Văn An')).not.toBeInTheDocument();
    expect(screen.queryByText('Chủ tài khoản chính')).not.toBeInTheDocument();
    expect(screen.getAllByText('Chưa cập nhật').length).toBeGreaterThanOrEqual(2);
  });

  it('hiển thị banner "Yêu cầu bị từ chối" + lý do, ẩn đặt lịch/sửa, hiện nút gỡ cho hồ sơ REJECTED (PR970)', async () => {
    const rejectedMember = {
      ...initialMockFamilyMembers[1],
      id: 'FAM-013',
      fullName: 'TRẦN BỊ TỪ CHỐI',
      notice: undefined,
      permissions: {
        canManage: false,
        canBookAppointments: false,
        canViewMedicalRecords: false,
        relationshipStatus: 'REJECTED' as const,
        rejectionReason: 'Người thân không có mặt tại quầy để đối chiếu giấy tờ',
      },
    };
    vi.spyOn(apiClient, 'get').mockResolvedValueOnce({
      data: rejectedMember,
    } as AxiosResponse);

    renderDetailAtRoute('/family/FAM-013');

    expect((await screen.findAllByText('TRẦN BỊ TỪ CHỐI')).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole('alert')).toHaveTextContent('Yêu cầu bị từ chối');
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Người thân không có mặt tại quầy để đối chiếu giấy tờ',
    );
    expect(screen.getByRole('alert')).toHaveTextContent(/gỡ hồ sơ này, sau đó tạo lại hồ sơ mới/i);

    expect(screen.queryByRole('button', { name: /Đặt khám ngay/i })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Chỉnh sửa thông tin liên hệ/i }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Gỡ hồ sơ bị từ chối/i })).toBeInTheDocument();
  });

  it('hiện nút chỉnh sửa liên hệ cho hồ sơ PENDING do chủ tạo (birthDate còn) dù canManage=false (PR970)', async () => {
    const ownerCreatedPending = {
      ...initialMockFamilyMembers[1],
      id: 'FAM-014',
      fullName: 'NGUYỄN PENDING CHỦ TẠO',
      birthDate: '12/04/2018',
      notice: undefined,
      permissions: {
        canManage: false,
        canBookAppointments: false,
        canViewMedicalRecords: false,
        relationshipStatus: 'PENDING' as const,
      },
    };
    vi.spyOn(apiClient, 'get').mockResolvedValueOnce({
      data: ownerCreatedPending,
    } as AxiosResponse);

    renderDetailAtRoute('/family/FAM-014');

    expect((await screen.findAllByText('NGUYỄN PENDING CHỦ TẠO')).length).toBeGreaterThanOrEqual(1);
    expect(
      screen.getAllByRole('button', { name: /Chỉnh sửa thông tin liên hệ/i }).length,
    ).toBeGreaterThanOrEqual(1);
  });
});
