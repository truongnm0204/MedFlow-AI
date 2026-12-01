import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { Modal } from '../modal';

function getDialog() {
  return screen.getByRole('dialog');
}

/** Panel = con trực tiếp của overlay. */
function getPanel() {
  return getDialog().firstElementChild as HTMLElement;
}

/** Vùng cuộn = phần tử mang overflow-y-auto bên trong panel. */
function getScrollRegion() {
  return getPanel().querySelector<HTMLElement>('.overflow-y-auto');
}

describe('Modal viewport containment', () => {
  it('giới hạn panel theo viewport và tạo vùng cuộn cho nội dung dài', () => {
    render(
      <Modal open onClose={vi.fn()} maxWidth="max-w-2xl">
        <form className="p-6">
          <h2>Thêm hồ sơ</h2>
          <div style={{ height: 4000 }}>nội dung rất dài</div>
          <button type="submit">Thêm người thân</button>
        </form>
      </Modal>,
    );

    const panel = getPanel();
    // jsdom không đo layout: chỉ khẳng định class đảm bảo panel không vượt viewport.
    expect(panel).toHaveClass('max-h-[calc(100dvh-2rem)]');
    expect(panel).toHaveClass('flex', 'flex-col', 'overflow-hidden');
    expect(panel).toHaveClass('max-w-2xl');

    const scrollRegion = getScrollRegion();
    expect(scrollRegion).not.toBeNull();
    expect(scrollRegion).toHaveClass('min-h-0', 'flex-1', 'overflow-y-auto');

    // Toàn bộ nội dung, kể cả nút submit, nằm trong vùng cuộn nên cuộn tới được.
    expect(scrollRegion).toContainElement(screen.getByRole('button', { name: 'Thêm người thân' }));
    expect(scrollRegion).toContainElement(screen.getByText('nội dung rất dài'));
  });

  it('giữ nút đóng ngoài vùng cuộn để luôn hiển thị', () => {
    render(
      <Modal open onClose={vi.fn()}>
        <div className="p-6">
          <p>Nội dung</p>
        </div>
      </Modal>,
    );

    const closeButton = screen.getByRole('button', { name: 'Đóng' });
    expect(closeButton).toBeInTheDocument();
    expect(getScrollRegion()).not.toContainElement(closeButton);
  });

  it('không render gì khi modal đóng', () => {
    render(
      <Modal open={false} onClose={vi.fn()}>
        <p>Nội dung</p>
      </Modal>,
    );

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('đóng khi bấm nền overlay nhưng không đóng khi bấm trong panel', () => {
    const onClose = vi.fn();
    render(
      <Modal open onClose={onClose}>
        <div className="p-6">Nội dung</div>
      </Modal>,
    );

    fireEvent.click(screen.getByText('Nội dung'));
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(getDialog());
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
