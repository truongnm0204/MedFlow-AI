import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { DateOfBirthInput } from '../date-of-birth-input';

describe('DateOfBirthInput', () => {
  it('shows dd/MM/yyyy text input, emits ISO, and prints the confirmation line', () => {
    const onChange = vi.fn();
    render(<DateOfBirthInput label="Ngày sinh" onChange={onChange} />);

    const input = screen.getByLabelText('Ngày sinh') as HTMLInputElement;
    // text input, không phải type="date" (tránh đảo ngày/tháng theo locale)
    expect(input.type).toBe('text');

    fireEvent.change(input, { target: { value: '02042004' } });
    expect(input.value).toBe('02/04/2004');
    expect(onChange).toHaveBeenLastCalledWith('2004-04-02');
    expect(screen.getByText('Ngày 2 tháng 4 năm 2004')).toBeInTheDocument();
  });

  it('clears the ISO value when the typed date is invalid', () => {
    const onChange = vi.fn();
    render(<DateOfBirthInput label="Ngày sinh" onChange={onChange} />);

    fireEvent.change(screen.getByLabelText('Ngày sinh'), { target: { value: '31022004' } });
    expect(onChange).toHaveBeenLastCalledWith('');
    expect(screen.queryByText(/tháng.*năm/)).toBeNull();
  });

  it('prefills an existing ISO value as dd/MM/yyyy', () => {
    render(<DateOfBirthInput label="Ngày sinh" value="1985-03-12" onChange={vi.fn()} />);
    expect(screen.getByLabelText('Ngày sinh')).toHaveValue('12/03/1985');
  });

  it('shows format error on blur when typed value is invalid or incomplete', () => {
    render(<DateOfBirthInput label="Ngày sinh" onChange={vi.fn()} />);
    const input = screen.getByLabelText('Ngày sinh');
    fireEvent.change(input, { target: { value: '31022004' } });
    fireEvent.blur(input);
    expect(
      screen.getByText('Ngày sinh phải theo định dạng dd/MM/yyyy và là ngày hợp lệ'),
    ).toBeInTheDocument();
  });

  it('normalizes pasted ISO date to dd/MM/yyyy and emits ISO', () => {
    const onChange = vi.fn();
    render(<DateOfBirthInput label="Ngày sinh" onChange={onChange} />);
    const input = screen.getByLabelText('Ngày sinh') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '1990-05-20' } });
    expect(input.value).toBe('20/05/1990');
    expect(onChange).toHaveBeenLastCalledWith('1990-05-20');
  });
});
