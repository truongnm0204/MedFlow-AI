/**
 * Kích thước trang mặc định khi gom toàn bộ catalog.
 * Backend giới hạn PageSize tối đa 100 ở hầu hết endpoint admin, nên dùng 100.
 */
export const FETCH_ALL_PAGE_SIZE = 100;

/** Chặn vòng lặp vô hạn: tối đa 20 trang tương đương 2.000 bản ghi. */
export const FETCH_ALL_MAX_PAGES = 20;

export interface FetchAllPageResult<T> {
  items: T[];
  /** Bỏ trống khi endpoint không trả `totalPages`; helper sẽ dừng theo `items.length`. */
  totalPages?: number;
}

export interface FetchAllPagesOptions {
  pageSize?: number;
  maxPages?: number;
}

/**
 * Gom toàn bộ các trang của một endpoint danh sách có phân trang.
 *
 * Dừng khi:
 * - trang trả ít hơn `pageSize` bản ghi (trang cuối), hoặc
 * - đã tới `totalPages` do backend báo, hoặc
 * - đạt `maxPages` để tránh vòng lặp vô hạn.
 *
 * `fetchPage` nhận `page` (bắt đầu từ 1) và `pageSize`, trả `{ items, totalPages? }`.
 */
export async function fetchAllPages<T>(
  fetchPage: (page: number, pageSize: number) => Promise<FetchAllPageResult<T>>,
  options: FetchAllPagesOptions = {},
): Promise<T[]> {
  const pageSize = options.pageSize ?? FETCH_ALL_PAGE_SIZE;
  const maxPages = options.maxPages ?? FETCH_ALL_MAX_PAGES;
  const result: T[] = [];

  for (let page = 1; page <= maxPages; page += 1) {
    const { items, totalPages } = await fetchPage(page, pageSize);
    result.push(...items);

    if (items.length < pageSize) {
      break;
    }
    if (typeof totalPages === 'number' && page >= totalPages) {
      break;
    }
  }

  return result;
}
