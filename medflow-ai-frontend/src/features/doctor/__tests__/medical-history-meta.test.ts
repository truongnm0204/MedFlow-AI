import { describe, expect, it } from 'vitest';

import { getDiagnosticOrderStatusMeta } from '../utils/medical-history-meta';

describe('getDiagnosticOrderStatusMeta', () => {
  it('shows "Chờ duyệt kết quả" for a completed order whose result is PENDING_VERIFY', () => {
    expect(getDiagnosticOrderStatusMeta('COMPLETED', false, 'PENDING_VERIFY')).toEqual({
      label: 'Chờ duyệt kết quả',
      tone: 'amber',
    });
  });

  it('keeps the finalized result labels for verified and non-verified finalized results', () => {
    expect(getDiagnosticOrderStatusMeta('COMPLETED', true, 'VERIFIED')).toEqual({
      label: 'Đã có kết quả chốt',
      tone: 'emerald',
    });
    expect(getDiagnosticOrderStatusMeta('COMPLETED', false, 'FINALIZED')).toEqual({
      label: 'Đã có kết quả',
      tone: 'emerald',
    });
  });
});
