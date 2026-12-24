import { useEffect } from 'react';

export interface PrintAreaPaperOptions {
  /** Khổ giấy cho `@page` — mặc định 'A4'; 'auto' để trình duyệt tự theo máy in. */
  paper?: 'A4' | 'A5' | 'auto';
  /** Lề trang in theo mm — mặc định 10mm. */
  marginMm?: number;
}

export interface PrintAreaOptions {
  /** document.title tạm thời khi in — quyết định tên file khi người dùng lưu PDF. */
  documentTitle?: string;
}

/**
 * Sinh chuỗi CSS in ấn chuẩn dùng chung cho mọi phiếu MedFlow:
 * khi in chỉ hiển thị đúng vùng `#${areaId}`, ẩn toàn bộ menu/nút/chat/sidebar còn lại.
 *
 * Idiom `visibility` (thay vì `display:none` trên body children) vì layout trang dùng
 * flex lồng nhiều cấp — `display:none` không thể chọn đúng tổ tiên của vùng in trong
 * mọi cấu trúc (page full-screen vs modal), còn `visibility` hoạt động độc lập cây DOM.
 *
 * Bao gồm cả reset cho phiếu nằm trong modal (`[role="dialog"]`): gỡ overflow/max-height/
 * fixed positioning để phiếu không bị cắt khi in nhiều trang.
 *
 * Render bằng `<style>{buildPrintAreaStyle(id, opts)}</style>` trong cùng cây render
 * với vùng in (React escape `<style>` ra document head).
 */
export function buildPrintAreaStyle(areaId: string, opts?: PrintAreaPaperOptions): string {
  const paper = opts?.paper ?? 'A4';
  const marginMm = opts?.marginMm ?? 10;
  const pageSize = paper === 'auto' ? 'auto' : `${paper} portrait`;
  return `@page { size: ${pageSize}; margin: ${marginMm}mm; }
@media print {
  html, body { background: #ffffff !important; }
  body * { visibility: hidden !important; }
  #${areaId}, #${areaId} * { visibility: visible !important; }
  [role="dialog"], [role="dialog"] * {
    overflow: visible !important;
    max-height: none !important;
  }
  [role="dialog"]:has(#${areaId}) {
    position: static !important;
    inset: auto !important;
    transform: none !important;
    width: 100% !important;
    max-width: none !important;
    height: auto !important;
    margin: 0 !important;
    padding: 0 !important;
    border: none !important;
    border-radius: 0 !important;
    box-shadow: none !important;
    background: #ffffff !important;
    display: block !important;
  }
  /* Nút X đóng modal không thuộc phiếu in. */
  [role="dialog"]:has(#${areaId}) button[aria-label="Đóng"] { display: none !important; }
  #${areaId} {
    position: absolute !important;
    left: 0 !important;
    top: 0 !important;
    width: 100% !important;
    max-width: none !important;
    max-height: none !important;
    margin: 0 !important;
    padding: 0 !important;
    overflow: visible !important;
    box-shadow: none !important;
    background: #ffffff !important;
  }
}`;
}

/**
 * In đúng vùng phiếu: đặt tạm `document.title` theo mã phiếu (tên file khi lưu PDF),
 * gọi `window.print()` rồi khôi phục title cũ.
 *
 * `window.print()` chặn đồng bộ cho tới khi hộp thoại in đóng trên desktop browser,
 * nên khôi phục ngay sau lệnh gọi là an toàn.
 *
 * Nếu caller cần ghi audit trước khi in (payment-receipt / return-schedule POST /print)
 * thì caller tự `await` mutation audit rồi mới gọi `printArea` — giữ nguyên thứ tự
 * audit trước, in sau.
 */
export function printArea(areaId: string, opts?: PrintAreaOptions): void {
  void areaId; // vùng in được chọn bởi CSS từ buildPrintAreaStyle; giữ trong chữ ký để caller ghép đúng cặp id
  const previousTitle = document.title;
  if (opts?.documentTitle) {
    document.title = opts.documentTitle;
  }
  window.print();
  document.title = previousTitle;
}

/**
 * Bắt Ctrl+P / Cmd+P (và tùy chọn F4 — quầy tiếp đón quen phím tắt F4) để in cùng một
 * hàm `onPrint` thay vì hộp thoại in mặc định của trình duyệt.
 * Chỉ gắn listener khi `enabled` (mặc định true) — truyền `enabled=false` khi chưa có
 * dữ liệu phiếu để không chặn hành vi mặc định vô ích.
 */
export function usePrintHotkey(
  onPrint: () => void,
  opts?: { enabled?: boolean; includeF4?: boolean },
): void {
  const enabled = opts?.enabled ?? true;
  const includeF4 = opts?.includeF4 ?? false;

  useEffect(() => {
    if (!enabled) return undefined;
    const onKey = (event: KeyboardEvent) => {
      const isCtrlP = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'p';
      const isF4 = includeF4 && event.key === 'F4';
      if (isCtrlP || isF4) {
        event.preventDefault();
        onPrint();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [enabled, includeF4, onPrint]);
}
