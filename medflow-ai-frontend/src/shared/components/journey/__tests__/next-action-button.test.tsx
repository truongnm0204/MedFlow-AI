import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

import { NextActionButton } from '../next-action-button';

describe('NextActionButton', () => {
  it('nút khoá hiện lý do ngay dưới và không gọi onClick', () => {
    const onClick = vi.fn();
    render(
      <NextActionButton
        label="Bắt đầu khám"
        disabled
        disabledReason="Chưa thanh toán phí khám"
        onClick={onClick}
      />,
    );

    const button = screen.getByRole('button', { name: 'Bắt đầu khám' });
    expect(button).toBeDisabled();
    expect(screen.getByTestId('next-action-disabled-reason')).toHaveTextContent(
      'Chưa thanh toán phí khám',
    );

    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('ẩn dòng lý do khi disabledReason là null và cho bấm khi không khoá', () => {
    const onClick = vi.fn();
    render(<NextActionButton label="Gọi lượt" disabledReason={null} onClick={onClick} />);

    expect(screen.queryByTestId('next-action-disabled-reason')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Gọi lượt' }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('render link khi có href', () => {
    render(
      <MemoryRouter>
        <NextActionButton label="Quét mã QR" href="/s/SCAN-1" />
      </MemoryRouter>,
    );

    expect(screen.getByRole('link', { name: 'Quét mã QR' })).toHaveAttribute('href', '/s/SCAN-1');
  });
});
