import { useEffect, useRef } from 'react';

/**
 * Dropdown trong vùng cuộn (`overflow-y-auto`) có thể render tràn ra ngoài
 * scrollport → option không nằm trong vùng nhìn thấy, hit-test của click thất bại.
 * Hook này cuộn phần tử dropdown vào vùng nhìn thấy (`block: 'nearest'` — chỉ cuộn
 * khung cuộn cha, không giật khi đã thấy) mỗi khi dropdown mở hoặc nội dung gợi ý
 * thay đổi (dữ liệu tải xong / options mới).
 *
 * Trả về ref gắn vào phần tử dropdown (vd `<ul>`).
 */
export function useScrollIntoViewOnOpen<T extends HTMLElement>(open: boolean, contentKey: unknown) {
  const ref = useRef<T>(null);

  useEffect(() => {
    const element = ref.current;
    if (!open || typeof element?.scrollIntoView !== 'function') return;
    element.scrollIntoView({ block: 'nearest' });
  }, [open, contentKey]);

  return ref;
}
