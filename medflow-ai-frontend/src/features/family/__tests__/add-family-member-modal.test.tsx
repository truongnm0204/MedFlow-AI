import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/shared/lib/axios';
import { AddFamilyMemberModal } from '../components/add-family-member-modal';
import { initialMockFamilyMembers } from '../data/family-mock';

function renderModal() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <AddFamilyMemberModal open onClose={vi.fn()} onAddMember={vi.fn()} />
    </QueryClientProvider>,
  );
}

function StatefulModalHarness({ onAddMember = vi.fn() }: { onAddMember?: () => void }) {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Mở lại modal
      </button>
      <AddFamilyMemberModal open={open} onClose={() => setOpen(false)} onAddMember={onAddMember} />
    </>
  );
}

describe('AddFamilyMemberModal — DEMO-12 viewport overflow & reset (#950)', () => {
  // jsdom không đo layout: khẳng định cấu trúc class đảm bảo panel không vượt viewport
  // và toàn bộ form (kể cả nút submit) nằm trong vùng cuộn.
  it('đặt form và nút submit bên trong vùng cuộn của panel giới hạn viewport', () => {
    renderModal();

    const dialog = screen.getByRole('dialog');
    const panel = dialog.firstElementChild as HTMLElement;
    expect(panel).toHaveClass('max-h-[calc(100dvh-2rem)]');

    const scrollRegion = panel.querySelector<HTMLElement>('.overflow-y-auto');
    expect(scrollRegion).not.toBeNull();
    expect(scrollRegion).toHaveClass('min-h-0', 'flex-1');

    expect(scrollRegion).toContainElement(screen.getByText('Thêm Hồ sơ Người thân'));
    expect(scrollRegion).toContainElement(screen.getByRole('button', { name: 'Thêm người thân' }));
  });

  it('reset toàn bộ dữ liệu nhập và thông báo lỗi khi đóng modal rồi mở lại', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <StatefulModalHarness />
      </QueryClientProvider>,
    );

    const nameInput = screen.getByPlaceholderText('VD: Nguyễn Văn B') as HTMLInputElement;
    const cccdInput = screen.getByPlaceholderText('VD: 001218... (nếu có)') as HTMLInputElement;
    fireEvent.change(nameInput, { target: { value: 'Nguyễn Văn Tạm' } });
    fireEvent.change(cccdInput, { target: { value: '001201889999' } });
    fireEvent.click(screen.getByRole('button', { name: 'Thêm người thân' }));

    expect(await screen.findByRole('alert')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Hủy bỏ' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Mở lại modal' }));
    expect((screen.getByPlaceholderText('VD: Nguyễn Văn B') as HTMLInputElement).value).toBe('');
    expect((screen.getByPlaceholderText('VD: 001218... (nếu có)') as HTMLInputElement).value).toBe(
      '',
    );
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('reset toàn bộ form sau khi tạo người thân thành công và mở lại modal', async () => {
    const postSpy = vi
      .spyOn(apiClient, 'post')
      .mockResolvedValue({ data: initialMockFamilyMembers[1] });
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <StatefulModalHarness />
      </QueryClientProvider>,
    );

    fireEvent.change(screen.getByPlaceholderText('VD: Nguyễn Văn B'), {
      target: { value: 'Trần Văn Mới' },
    });
    fireEvent.change(screen.getByPlaceholderText('15/08/2018'), {
      target: { value: '15/05/2018' },
    });
    fireEvent.change(screen.getByPlaceholderText('VD: 001218... (nếu có)'), {
      target: { value: '001201887766' },
    });
    fireEvent.change(screen.getByPlaceholderText(/Số nhà, đường/i), {
      target: { value: 'Số 10 Nguyễn Trãi, Hà Nội' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Thêm người thân' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Mở lại modal' }));
    expect((screen.getByPlaceholderText('VD: Nguyễn Văn B') as HTMLInputElement).value).toBe('');
    expect((screen.getByPlaceholderText('15/08/2018') as HTMLInputElement).value).toBe('');
    expect((screen.getByPlaceholderText('VD: 001218... (nếu có)') as HTMLInputElement).value).toBe(
      '',
    );
    expect((screen.getByPlaceholderText(/Số nhà, đường/i) as HTMLInputElement).value).toBe('');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    postSpy.mockRestore();
  });

  it('không gửi emergencyContactRelation mặc định khi bỏ trống thông tin liên hệ khẩn cấp', async () => {
    const postSpy = vi
      .spyOn(apiClient, 'post')
      .mockResolvedValue({ data: initialMockFamilyMembers[1] });

    renderModal();

    fireEvent.change(screen.getByPlaceholderText('VD: Nguyễn Văn B'), {
      target: { value: 'Nguyễn Văn Test' },
    });
    fireEvent.change(screen.getByPlaceholderText('15/08/2018'), {
      target: { value: '14/10/2003' },
    });
    fireEvent.change(screen.getByPlaceholderText(/Số nhà, đường/i), {
      target: { value: 'Mỹ Đình, Hà Nội' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Thêm người thân' }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledTimes(1);
    });

    const payload = postSpy.mock.calls[0][1] as Record<string, unknown>;
    expect(payload.emergencyContactName).toBeUndefined();
    expect(payload.emergencyContactRelation).toBeUndefined();
    expect(payload.emergencyPhone).toBeUndefined();
    postSpy.mockRestore();
  });
});
