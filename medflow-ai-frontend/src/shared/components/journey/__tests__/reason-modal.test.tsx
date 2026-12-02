import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { ReasonModal } from '../reason-modal';

describe('ReasonModal', () => {
  it('khoá xác nhận khi lý do chưa đủ độ dài, gửi lý do đã trim khi hợp lệ', () => {
    const onConfirm = vi.fn();
    render(
      <ReasonModal
        open
        title="Huỷ lịch hẹn"
        label="Lý do huỷ"
        confirmText="Xác nhận huỷ"
        onClose={vi.fn()}
        onConfirm={onConfirm}
      />,
    );

    const confirm = screen.getByRole('button', { name: 'Xác nhận huỷ' });
    const input = screen.getByLabelText('Lý do huỷ');
    expect(confirm).toBeDisabled();

    fireEvent.change(input, { target: { value: 'abc' } });
    expect(confirm).toBeDisabled();

    fireEvent.change(input, { target: { value: '  Bận việc gia đình  ' } });
    expect(confirm).toBeEnabled();

    fireEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledWith('Bận việc gia đình');
  });

  it('hiện lỗi từ server và khoá nút khi đang xử lý', () => {
    render(
      <ReasonModal
        open
        title="Không lấy thuốc"
        label="Lý do"
        confirmText="Xác nhận"
        busy
        errorMessage="Không thể gửi lý do."
        onClose={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );

    expect(screen.getByText('Không thể gửi lý do.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Xác nhận' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Hủy' })).toBeDisabled();
  });
});
