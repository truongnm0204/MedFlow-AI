import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { ScanCodeInput } from '../components/scan-code-input';
import { INVALID_SCAN_CODE_MESSAGE } from '../utils/extract-scan-code';

const CODE = 'RS-7K2MPQ9XTB';

describe('ScanCodeInput', () => {
  it('autofocus và F2 đưa focus về ô quét', () => {
    render(<ScanCodeInput onScan={vi.fn()} />);
    const input = screen.getByLabelText('Quét mã');
    expect(input).toHaveFocus();

    input.blur();
    expect(input).not.toHaveFocus();
    fireEvent.keyDown(window, { key: 'F2' });
    expect(input).toHaveFocus();
  });

  it('Enter hai lần liên tiếp chỉ gọi API một lần (double-submit)', async () => {
    let resolveScan: () => void = () => {};
    const onScan = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveScan = resolve;
        }),
    );
    render(<ScanCodeInput onScan={onScan} />);

    const input = screen.getByLabelText('Quét mã');
    fireEvent.change(input, { target: { value: `https://medflow.vn/s/${CODE}` } });
    const form = input.closest('form');
    expect(form).not.toBeNull();

    fireEvent.submit(form!);
    fireEvent.submit(form!);
    fireEvent.submit(form!);

    expect(onScan).toHaveBeenCalledTimes(1);
    expect(onScan).toHaveBeenCalledWith(CODE);
    expect(input).toHaveAttribute('readonly');

    resolveScan();
    await waitFor(() => expect(input).toHaveValue(''));
    expect(input).not.toHaveAttribute('readonly');
  });

  it('bỏ qua cùng một mã trong 2 giây', async () => {
    const onScan = vi.fn().mockResolvedValue(undefined);
    render(<ScanCodeInput onScan={onScan} />);

    const input = screen.getByLabelText('Quét mã');
    fireEvent.change(input, { target: { value: CODE } });
    fireEvent.submit(input.closest('form')!);
    await waitFor(() => expect(onScan).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(input).toHaveValue(''));

    fireEvent.change(input, { target: { value: CODE } });
    fireEvent.submit(input.closest('form')!);
    await waitFor(() => expect(input).toHaveValue(''));

    expect(onScan).toHaveBeenCalledTimes(1);
  });

  it('mã không khớp regex → báo lỗi và KHÔNG gọi API', () => {
    const onScan = vi.fn();
    render(<ScanCodeInput onScan={onScan} />);

    const input = screen.getByLabelText('Quét mã');
    fireEvent.change(input, { target: { value: 'https://medflow.vn/s/khong-hop-le' } });
    fireEvent.submit(input.closest('form')!);

    expect(screen.getByRole('alert')).toHaveTextContent(INVALID_SCAN_CODE_MESSAGE);
    expect(onScan).not.toHaveBeenCalled();
  });
});
