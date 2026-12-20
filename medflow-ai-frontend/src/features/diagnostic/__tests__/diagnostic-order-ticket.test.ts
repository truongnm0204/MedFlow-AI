import { describe, expect, it } from 'vitest';

import { diagnosticOrderTicketLabel } from '../lib/diagnostic-order-ticket';

describe('diagnosticOrderTicketLabel', () => {
  it('ticketNo null trả "Chưa cấp số" — không fallback số trần', () => {
    expect(diagnosticOrderTicketLabel(null)).toBe('Chưa cấp số');
    expect(diagnosticOrderTicketLabel(undefined)).toBe('Chưa cấp số');
    expect(diagnosticOrderTicketLabel('')).toBe('Chưa cấp số');
    expect(diagnosticOrderTicketLabel('   ')).toBe('Chưa cấp số');
  });

  it('ticketNo C005 trả nguyên "C005"', () => {
    expect(diagnosticOrderTicketLabel('C005')).toBe('C005');
    expect(diagnosticOrderTicketLabel('  C005  ')).toBe('C005');
  });
});
