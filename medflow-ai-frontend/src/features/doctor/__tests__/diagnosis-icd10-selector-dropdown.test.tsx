import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/shared/lib/axios';

import { DiagnosisIcd10Selector } from '../components/diagnosis-icd10-selector';
import { ICD10_CATALOG_MOCK } from '../data/diagnosis-conclusion-mock';

function renderSelector() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <DiagnosisIcd10Selector
        id="icd10-test"
        label="Chọn bệnh chính (ICD-10)"
        onSelect={() => {}}
      />
    </QueryClientProvider>,
  );
}

describe('DiagnosisIcd10Selector — dropdown scrollIntoView + z-index', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('cuộn <ul> vào vùng nhìn thấy khi mở/có gợi ý; z-index đã nâng', async () => {
    vi.spyOn(apiClient, 'get').mockImplementation((url: unknown) => {
      if (String(url).startsWith('/doctor/icd10-codes')) {
        return Promise.resolve({ data: ICD10_CATALOG_MOCK });
      }
      return Promise.reject(new Error('Unmocked GET'));
    });
    const scrollSpy = vi.spyOn(Element.prototype, 'scrollIntoView');

    renderSelector();
    const input = screen.getByLabelText(/Chọn bệnh chính \(ICD-10\)/i);
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'K29.5' } });

    await screen.findByRole('option', { name: /K29\.5/ });
    await waitFor(() => expect(scrollSpy).toHaveBeenCalled());

    const listbox = screen.getByRole('listbox');
    expect(scrollSpy.mock.calls.at(-1)?.[0]).toMatchObject({ block: 'nearest' });
    expect(scrollSpy.mock.instances.at(-1)).toBe(listbox);
    expect(listbox.className).toContain('z-50');
    expect(listbox.className).not.toContain('z-20');
  });
});
