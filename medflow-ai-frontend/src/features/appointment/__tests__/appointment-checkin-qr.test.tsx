import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { AppointmentCheckinQr } from '../components/appointment-checkin-qr';

describe('AppointmentCheckinQr', () => {
  it('có scanUrl → render QR thật + mã mono dưới', () => {
    const { container } = render(
      <AppointmentCheckinQr
        appointmentCode="APT-2026-0077"
        caption="Quét check-in tại Quầy"
        scanCode="AP-7K2MPQ9XTB"
        scanUrl="https://medflow.vn/s/AP-7K2MPQ9XTB"
      />,
    );

    expect(screen.getByRole('img', { name: 'Mã QR check-in #AP-7K2MPQ9XTB' })).toBeInTheDocument();
    expect(screen.getByText('AP-7K2MPQ9XTB')).toBeInTheDocument();
    expect(container.querySelector('svg title')).toHaveTextContent('QR check-in AP-7K2MPQ9XTB');
    expect(screen.queryByRole('img', { name: /minh họa/i })).not.toBeInTheDocument();
  });

  it('scanUrl null → giữ placeholder cũ', () => {
    const { container } = render(
      <AppointmentCheckinQr appointmentCode="APT-2026-0077" caption="Quét check-in tại Quầy" />,
    );

    expect(
      screen.getByRole('img', { name: /Mã QR check-in minh họa #APT-2026-0077/ }),
    ).toBeInTheDocument();
    expect(screen.getByText('Quét check-in tại Quầy')).toBeInTheDocument();
    expect(container.querySelector('svg title')).toBeNull();
  });
});
