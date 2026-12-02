import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { PatientDrawer } from '../patient-drawer';

describe('PatientDrawer', () => {
  it('đóng bằng phím Esc', () => {
    const onClose = vi.fn();
    render(
      <PatientDrawer open onClose={onClose} title="Hồ sơ bệnh nhân">
        <p>Nội dung hồ sơ</p>
      </PatientDrawer>,
    );

    expect(screen.getByRole('dialog')).toHaveAttribute('aria-modal', 'true');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('đóng khi bấm overlay nhưng không đóng khi bấm trong panel', () => {
    const onClose = vi.fn();
    render(
      <PatientDrawer open onClose={onClose} title="Lộ trình">
        <p>Nội dung lộ trình</p>
      </PatientDrawer>,
    );

    fireEvent.click(screen.getByText('Nội dung lộ trình'));
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('patient-drawer-overlay'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('không render gì khi đóng', () => {
    render(
      <PatientDrawer open={false} onClose={vi.fn()} title="Hồ sơ">
        <p>Nội dung</p>
      </PatientDrawer>,
    );

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
