import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { AddFamilyMemberModal } from '../components/add-family-member-modal';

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

describe('AddFamilyMemberModal — DEMO-12 viewport overflow', () => {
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
});
