import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { AxiosError } from 'axios';
import { Camera } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';

import { getErrorMessage } from '@/shared/lib/get-error-message';
import { Alert } from '@/shared/ui/alert';
import { Button } from '@/shared/ui/button';

import { fetchScanResolve } from '../api/scan.api';
import type { ScanResolveResponse } from '../types/scan.types';
import { extractScanCode, INVALID_SCAN_CODE_MESSAGE } from '../utils/extract-scan-code';
import { ScanCodeInput } from './scan-code-input';
import { ScanResultModal } from './scan-result-modal';
import { WebcamScanModal } from './webcam-scan-modal';

const SCAN_RESOLVE_FALLBACK = 'Không thể tra cứu mã phiếu. Vui lòng thử lại.';

function resolveScanErrorMessage(error: unknown): string {
  const message = getErrorMessage(error, SCAN_RESOLVE_FALLBACK);
  if (error instanceof AxiosError) {
    const status = error.response?.status;
    const data = error.response?.data as Record<string, unknown> | string | undefined;
    const hasProblemDetail =
      typeof data === 'string'
        ? data.length > 0
        : Boolean(data && (data.detail || data.title || data.message || data.error));
    if (!hasProblemDetail) {
      if (status === 404) return 'Không tìm thấy mã phiếu hoặc mã thuộc cơ sở khác.';
      if (status === 403) return 'Bạn không có quyền tra cứu mã phiếu này.';
      if (status === 401) return 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.';
      if (status === 400) return 'Mã phiếu không hợp lệ.';
    }
  }
  return message;
}

/**
 * Ô quét mã + modal kết quả dùng chung cho các bảng điều khiển (lễ tân, hàng đợi khám, CLS).
 * Nhận `?scan=<CODE>` từ route `/s/:code`, xử lý xong thì xoá query param.
 */
export interface ScanPanelProps {
  /** Thu gọn cho header đã nhiều nút (hàng đợi khám, CLS). */
  compact?: boolean;
}

export function ScanPanel({ compact = false }: ScanPanelProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [result, setResult] = useState<ScanResolveResponse | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [webcamOpen, setWebcamOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const consumedScanParamRef = useRef<string | null>(null);
  // useReducer: cập nhật lỗi từ URL trong effect mà không gọi trực tiếp setState của useState.
  const [urlScanError, dispatchUrlScanError] = useReducer(
    (_state: string | null, next: string | null) => next,
    null,
  );

  const handleScan = useCallback(async (code: string) => {
    setScanError(null);
    dispatchUrlScanError(null);
    try {
      const resolved = await fetchScanResolve(code);
      setResult(resolved);
      // Modal mở → rời focus khỏi ô quét để phiếu quét tiếp theo không lọt vào nền.
      inputRef.current?.blur();
    } catch (error) {
      setResult(null);
      setScanError(resolveScanErrorMessage(error));
    }
  }, []);

  const rawPendingScan = searchParams.get('scan');
  // Mã trên URL sai format: báo lỗi ngay, không gọi API (derive trong render, không setState in effect).
  const invalidUrlScanError =
    rawPendingScan && !extractScanCode(rawPendingScan) ? INVALID_SCAN_CODE_MESSAGE : null;

  useEffect(() => {
    const raw = searchParams.get('scan');
    if (!raw) return;

    // Xoá query param ngay để refresh/back không quét lại.
    const next = new URLSearchParams(searchParams);
    next.delete('scan');
    setSearchParams(next, { replace: true });

    const code = extractScanCode(raw);
    if (!code) {
      // Giữ lỗi qua lần render do setSearchParams gây ra.
      dispatchUrlScanError(INVALID_SCAN_CODE_MESSAGE);
      return;
    }
    if (consumedScanParamRef.current === code) return;
    consumedScanParamRef.current = code;
    void handleScan(code);
  }, [searchParams, setSearchParams, handleScan]);

  const handleCloseResult = () => {
    setResult(null);
    // Trả focus về ô quét để máy quét USB sẵn sàng cho phiếu tiếp theo.
    window.requestAnimationFrame(() => inputRef.current?.focus());
  };

  const visibleScanError = scanError ?? urlScanError ?? invalidUrlScanError;
  // Ẩn nút camera ở môi trường không có MediaDevices (trình duyệt cũ, chế độ bảo mật).
  const supportsWebcam =
    typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);

  return (
    <div className="relative flex items-center gap-3">
      <ScanCodeInput ref={inputRef} onScan={handleScan} compact={compact} />
      {supportsWebcam && (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          className="h-9 shrink-0 px-2.5"
          onClick={() => setWebcamOpen(true)}
          aria-label="Quét QR bằng camera"
          title="Quét QR bằng camera"
        >
          <Camera className="h-4 w-4" aria-hidden="true" />
        </Button>
      )}
      {visibleScanError && (
        <div className="absolute right-0 top-full z-20 mt-1 w-80 max-w-[90vw]" role="alert">
          <Alert tone="error">{visibleScanError}</Alert>
        </div>
      )}
      <WebcamScanModal open={webcamOpen} onClose={() => setWebcamOpen(false)} onScan={handleScan} />
      <ScanResultModal open={Boolean(result)} result={result} onClose={handleCloseResult} />
    </div>
  );
}
