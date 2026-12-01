import { describe, expect, it, vi } from 'vitest';

import { fetchAllPages } from '../fetch-all-pages';

describe('fetchAllPages', () => {
  it('gom nhiều trang và dừng khi trang trả ít hơn pageSize', async () => {
    const fetchPage = vi
      .fn()
      .mockResolvedValueOnce({ items: [1, 2, 3] })
      .mockResolvedValueOnce({ items: [4, 5] });

    const result = await fetchAllPages<number>(fetchPage, { pageSize: 3 });

    expect(result).toEqual([1, 2, 3, 4, 5]);
    expect(fetchPage).toHaveBeenNthCalledWith(1, 1, 3);
    expect(fetchPage).toHaveBeenNthCalledWith(2, 2, 3);
    expect(fetchPage).toHaveBeenCalledTimes(2);
  });

  it('dừng khi đạt totalPages dù trang đầy đủ pageSize', async () => {
    const fetchPage = vi
      .fn()
      .mockResolvedValueOnce({ items: ['a', 'b'], totalPages: 2 })
      .mockResolvedValueOnce({ items: ['c', 'd'], totalPages: 2 });

    const result = await fetchAllPages<string>(fetchPage, { pageSize: 2 });

    expect(result).toEqual(['a', 'b', 'c', 'd']);
    expect(fetchPage).toHaveBeenCalledTimes(2);
  });

  it('dừng ở trang rỗng khi backend không trả totalPages', async () => {
    const fetchPage = vi
      .fn()
      .mockResolvedValueOnce({ items: [1, 2] })
      .mockResolvedValueOnce({ items: [3, 4] })
      .mockResolvedValueOnce({ items: [] });

    const result = await fetchAllPages<number>(fetchPage, { pageSize: 2 });

    expect(result).toEqual([1, 2, 3, 4]);
    expect(fetchPage).toHaveBeenCalledTimes(3);
  });

  it('cap số trang an toàn khi backend luôn trả trang đầy đủ', async () => {
    const fetchPage = vi.fn().mockResolvedValue({ items: [1, 2] });

    const result = await fetchAllPages<number>(fetchPage, { pageSize: 2, maxPages: 3 });

    expect(result).toHaveLength(6);
    expect(fetchPage).toHaveBeenCalledTimes(3);
  });
});
