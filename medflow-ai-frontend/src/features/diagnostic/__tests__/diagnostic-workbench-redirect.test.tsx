import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { describe, expect, it } from 'vitest';

import { DiagnosticWorkbenchRedirect } from '../pages/diagnostic-workbench-redirect';

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-probe">{location.pathname + location.search}</div>;
}

describe('DiagnosticWorkbenchRedirect', () => {
  it('redirects an old execution route to the workbench and keeps the order code', () => {
    render(
      <MemoryRouter initialEntries={['/diagnostic/execution/ORD-123']}>
        <Routes>
          <Route
            path="/diagnostic/execution/:orderIdOrCode"
            element={<DiagnosticWorkbenchRedirect />}
          />
          <Route path="/diagnostic/workbench" element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByTestId('location-probe')).toHaveTextContent(
      '/diagnostic/workbench?order=ORD-123',
    );
  });

  it('redirects old list routes to the workbench without an order', () => {
    render(
      <MemoryRouter initialEntries={['/diagnostic/results']}>
        <Routes>
          <Route path="/diagnostic/results" element={<DiagnosticWorkbenchRedirect />} />
          <Route path="/diagnostic/workbench" element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByTestId('location-probe')).toHaveTextContent('/diagnostic/workbench');
  });
});
