import { ChevronLeft, ChevronRight } from 'lucide-react';

import { Button } from './button';

export interface PaginationProps {
  totalItems: number;
  currentPage: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (pageSize: number) => void;
  itemLabel?: string;
  pageSizeOptions?: number[];
  className?: string;
}

/**
 * Điều khiển phân trang dùng chung cho bảng/danh sách.
 * Server pagination truyền `totalItems` = tổng bản ghi từ API; client pagination
 * truyền `totalItems` = độ dài mảng đang render.
 */
export function Pagination({
  totalItems,
  currentPage,
  pageSize,
  onPageChange,
  onPageSizeChange,
  itemLabel = 'mục',
  pageSizeOptions = [10, 20, 50],
  className = '',
}: PaginationProps) {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(Math.max(currentPage, 1), totalPages);
  const startItem = totalItems > 0 ? (safePage - 1) * pageSize + 1 : 0;
  const endItem = Math.min(safePage * pageSize, totalItems);
  const sizeOptions = pageSizeOptions.includes(pageSize)
    ? pageSizeOptions
    : [...pageSizeOptions, pageSize].sort((a, b) => a - b);

  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-4 border-t border-border bg-white px-6 py-3.5 text-xs text-sub ${className}`}
    >
      <div className="flex flex-wrap items-center gap-4">
        <span>
          Hiển thị <b>{startItem}</b> - <b>{endItem}</b> trong tổng số <b>{totalItems}</b>{' '}
          {itemLabel}
        </span>

        {onPageSizeChange ? (
          <div className="flex items-center gap-2">
            <span>Số dòng:</span>
            <select
              value={pageSize}
              onChange={(event) => onPageSizeChange(Number(event.target.value))}
              className="rounded border border-border bg-white px-2 py-1 text-xs text-ink shadow-xs outline-none focus:border-primary"
              aria-label="Số dòng trên mỗi trang"
            >
              {sizeOptions.map((size) => (
                <option key={size} value={size}>
                  {size} dòng / trang
                </option>
              ))}
            </select>
          </div>
        ) : null}
      </div>

      <div className="flex items-center gap-1.5">
        <Button
          variant="secondary"
          size="sm"
          disabled={safePage <= 1}
          onClick={() => onPageChange(safePage - 1)}
          className="gap-1 px-2.5"
          aria-label="Trang trước"
        >
          <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Trước</span>
        </Button>

        <div className="flex items-center gap-1">
          {Array.from({ length: totalPages }, (_, index) => {
            const pageNumber = index + 1;
            const isActive = safePage === pageNumber;
            return (
              <button
                key={pageNumber}
                type="button"
                onClick={() => onPageChange(pageNumber)}
                className={`h-8 min-w-8 rounded border text-xs font-medium transition-colors ${
                  isActive
                    ? 'border-primary bg-primary text-white shadow-xs'
                    : 'border-border bg-white text-slate-700 hover:bg-slate-50'
                }`}
                aria-current={isActive ? 'page' : undefined}
                aria-label={`Trang ${pageNumber}`}
              >
                {pageNumber}
              </button>
            );
          })}
        </div>

        <Button
          variant="secondary"
          size="sm"
          disabled={safePage >= totalPages}
          onClick={() => onPageChange(safePage + 1)}
          className="gap-1 px-2.5"
          aria-label="Trang tiếp"
        >
          <span>Tiếp</span>
          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}
