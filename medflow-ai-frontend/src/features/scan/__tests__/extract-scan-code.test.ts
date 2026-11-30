import { describe, expect, it } from 'vitest';

import { extractScanCode } from '../utils/extract-scan-code';

const CODE = 'RS-7K2MPQ9XTB';

describe('extractScanCode', () => {
  it('trích mã từ link đầy đủ', () => {
    expect(extractScanCode(`https://medflow.vn/s/${CODE}`)).toBe(CODE);
    expect(extractScanCode(`http://localhost:5173/s/${CODE}?x=1`)).toBe(CODE);
  });

  it('nhận mã trần và chữ thường', () => {
    expect(extractScanCode(`  ${CODE}  `)).toBe(CODE);
    expect(extractScanCode('rs-7k2mpq9xtb')).toBe(CODE);
  });

  it('nhận link khi phần domain bị bộ gõ tiếng Việt làm méo', () => {
    expect(extractScanCode(`https://mẽdflòw.vn/s/${CODE}`)).toBe(CODE);
    expect(extractScanCode(`htps//mèdflow-medflow/s/${CODE}`)).toBe(CODE);
    expect(extractScanCode(`Mã phiếu: ${CODE} — quét bằng máy`)).toBe(CODE);
  });

  it('chấp nhận các prefix AP/VS/DO của bước 2', () => {
    expect(extractScanCode('AP-7K2MPQ9XTB')).toBe('AP-7K2MPQ9XTB');
    expect(extractScanCode('VS-7K2MPQ9XTB')).toBe('VS-7K2MPQ9XTB');
    expect(extractScanCode('DO-7K2MPQ9XTB')).toBe('DO-7K2MPQ9XTB');
  });

  it('trả null với chuỗi rác hoặc mã sai bảng ký tự', () => {
    expect(extractScanCode('không có mã nào ở đây')).toBeNull();
    expect(extractScanCode('RS-0O1ILWHUAX')).toBeNull();
    expect(extractScanCode(`https://medflow.vn/s/RS-TOOSHORT`)).toBeNull();
    expect(extractScanCode('')).toBeNull();
    expect(extractScanCode(null)).toBeNull();
    expect(extractScanCode(undefined)).toBeNull();
  });
});
