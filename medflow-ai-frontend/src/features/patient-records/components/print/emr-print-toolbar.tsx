import { ArrowLeft, FileDown, Printer } from 'lucide-react';

import type { EmrPaperSize } from './emr-print-sheet-frame';

export type EmrPrintDocFilter = 'all' | 'exam' | 'rx';

interface EmrPrintToolbarProps {
  docFilter: EmrPrintDocFilter;
  onDocFilterChange: (v: EmrPrintDocFilter) => void;
  hasPrescription: boolean;
  paper: EmrPaperSize;
  onPaperChange: (v: EmrPaperSize) => void;
  zoom: number;
  onZoomChange: (v: number) => void;
  onBack: () => void;
  onPrint: () => void;
}

const SELECT_CLASS =
  'h-9 cursor-pointer rounded-lg border border-slate-300 bg-white pl-3 pr-8 text-sm font-medium text-slate-800 focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary';

/** Thanh công cụ màn xem trước in (ẩn khi in) — mẫu SCR-PRT-01. */
export function EmrPrintToolbar(props: EmrPrintToolbarProps) {
  const zoomBy = (delta: number) =>
    props.onZoomChange(Math.min(150, Math.max(60, props.zoom + delta)));
  return (
    <header className="sticky top-0 z-50 border-b border-slate-200 bg-white shadow-sm print:hidden">
      <div className="mx-auto flex min-h-16 max-w-[1440px] flex-wrap items-center justify-between gap-x-4 gap-y-2.5 px-4 py-2.5 sm:px-6">
        <div className="flex min-w-0 items-center gap-3 sm:gap-4">
          <button
            type="button"
            onClick={props.onBack}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Quay lại Hồ sơ khám</span>
          </button>
          <div className="h-5 w-px shrink-0 bg-slate-200" />
          <h1 className="truncate text-base font-bold text-slate-900">
            Xem trước bản in Kết quả khám bệnh &amp; Đơn thuốc
          </h1>
        </div>

        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
          <select
            aria-label="Chọn tài liệu in"
            className={SELECT_CLASS}
            value={props.docFilter}
            onChange={(e) => props.onDocFilterChange(e.target.value as EmrPrintDocFilter)}
          >
            <option value="all">Tất cả (Phiếu khám + Đơn thuốc)</option>
            <option value="exam">Chỉ Phiếu khám bệnh</option>
            <option value="rx" disabled={!props.hasPrescription}>
              Chỉ Đơn thuốc{props.hasPrescription ? '' : ' (không có)'}
            </option>
          </select>
          <select
            aria-label="Chọn khổ giấy"
            className={SELECT_CLASS}
            value={props.paper}
            onChange={(e) => props.onPaperChange(e.target.value as EmrPaperSize)}
          >
            <option value="a4">Khổ A4 Đứng (210 x 297mm)</option>
            <option value="a5">Khổ A5 (148 x 210mm)</option>
          </select>
          <div className="inline-flex h-9 items-center rounded-lg border border-slate-300 bg-slate-50 px-1">
            <button
              type="button"
              title="Thu nhỏ"
              onClick={() => zoomBy(-10)}
              className="flex h-7 w-7 items-center justify-center rounded text-base font-semibold text-slate-700 hover:bg-slate-200"
            >
              -
            </button>
            <span className="w-12 select-none text-center font-mono text-xs font-semibold text-slate-800">
              {props.zoom}%
            </span>
            <button
              type="button"
              title="Phóng to"
              onClick={() => zoomBy(10)}
              className="flex h-7 w-7 items-center justify-center rounded text-base font-semibold text-slate-700 hover:bg-slate-200"
            >
              +
            </button>
          </div>
          <button
            type="button"
            onClick={props.onPrint}
            title="Chọn máy in 'Lưu dưới dạng PDF' trong hộp thoại in"
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-800 hover:bg-slate-50"
          >
            <FileDown className="h-4 w-4 text-slate-600" aria-hidden="true" />
            <span>Tải file PDF</span>
          </button>
          <button
            type="button"
            onClick={props.onPrint}
            className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-primary-dark"
          >
            <Printer className="h-4 w-4" aria-hidden="true" />
            <span>In Tài Liệu Ngay [Ctrl+P]</span>
          </button>
        </div>
      </div>
    </header>
  );
}
