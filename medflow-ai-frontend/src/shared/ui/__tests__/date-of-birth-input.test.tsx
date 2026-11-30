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
});
