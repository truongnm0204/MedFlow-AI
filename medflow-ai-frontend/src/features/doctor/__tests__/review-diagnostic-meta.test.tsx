import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { DiagnosticResultListCard } from '../components/diagnostic-result-list-card';
import type { ConsultationDiagnosticResultItemDto } from '../types/review-diagnostic.types';
import { getResultStatusBadge } from '../utils/review-diagnostic-meta';

const BASE_RESULT = {
  orderId: 1,
  orderCode: 'DIA-202612-0001',
  serviceName: 'Công thức máu',
  serviceCode: 'LAB-CBC',
  enteredByStaffName: 'KTV. Lê Văn A',
  priority: 'NORMAL',
  requiredForConclusion: false,
  isResultReady: false,
  resultStatus: 'PENDING',
  requiresResultVerification: true,
  conclusion: null,
  roomName: null,
  servicePointName: null,
  queueStatus: null,
} as ConsultationDiagnosticResultItemDto;

function buildResult(
  overrides: Partial<ConsultationDiagnosticResultItemDto>,
): ConsultationDiagnosticResultItemDto {
  return { ...BASE_RESULT, ...overrides };
}

describe('getResultStatusBadge', () => {
  it('maps PENDING_VERIFY to "Chờ duyệt kết quả" amber even when isResultReady is true', () => {
    expect(
      getResultStatusBadge(buildResult({ resultStatus: 'PENDING_VERIFY', isResultReady: true })),
    ).toEqual({ label: 'Chờ duyệt kết quả', tone: 'amber' });
  });

  it('keeps VERIFIED as the approved result with emerald tone', () => {
    expect(
      getResultStatusBadge(buildResult({ resultStatus: 'VERIFIED', isResultReady: true })),
    ).toEqual({ label: 'ĐÃ KÝ SỐ DUYỆT', tone: 'emerald' });
  });

  it('treats a ready finalized result as "ĐÃ CÓ KẾT QUẢ" when no verification is required', () => {
    expect(
      getResultStatusBadge(
        buildResult({
          resultStatus: 'FINALIZED',
          isResultReady: true,
          requiresResultVerification: false,
        }),
      ),
    ).toEqual({ label: 'ĐÃ CÓ KẾT QUẢ', tone: 'emerald' });
  });

  it('shows "Chờ duyệt kết quả" for a ready result that still requires verification but is not VERIFIED', () => {
    expect(
      getResultStatusBadge(
        buildResult({
          resultStatus: 'FINALIZED',
          isResultReady: true,
          requiresResultVerification: true,
        }),
      ),
    ).toEqual({ label: 'Chờ duyệt kết quả', tone: 'amber' });
  });

  it('keeps the pending and cancelled labels', () => {
    expect(getResultStatusBadge(buildResult({ resultStatus: 'PENDING' }))).toEqual({
      label: 'CHỜ KẾT QUẢ',
      tone: 'amber',
    });
    expect(getResultStatusBadge(buildResult({ resultStatus: 'CANCELLED' }))).toEqual({
      label: 'ĐÃ HỦY',
      tone: 'slate',
    });
  });
});

describe('DiagnosticResultListCard', () => {
  it('renders "Chờ duyệt kết quả" with amber styling for a PENDING_VERIFY result', () => {
    render(
      <DiagnosticResultListCard
        result={buildResult({ resultStatus: 'PENDING_VERIFY', isResultReady: true })}
        index={1}
        isSelected={false}
        onSelect={vi.fn()}
      />,
    );

    const badge = screen.getByText('Chờ duyệt kết quả');
    expect(badge).toBeInTheDocument();
    expect(badge.className).toContain('bg-amber-50');
    expect(screen.queryByText('ĐÃ CÓ KẾT QUẢ')).not.toBeInTheDocument();
  });
});
