import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, RotateCcw } from 'lucide-react';

import { Alert } from '@/shared/ui/alert';
import { Button } from '@/shared/ui/button';
import { Modal } from '@/shared/ui/modal';
import { Spinner } from '@/shared/ui/spinner';

import { extractScanCode } from '../utils/extract-scan-code';

const DUPLICATE_WINDOW_MS = 2_000;

const UNSUPPORTED_MESSAGE =
  'Trình duyệt không hỗ trợ truy cập camera. Hãy dùng Chrome hoặc Edge bản mới.';
const INSECURE_MESSAGE = 'Trang phải chạy trên HTTPS hoặc localhost thì mới dùng được camera.';
const GENERIC_MESSAGE = 'Không mở được camera. Vui lòng thử lại hoặc dùng máy quét USB.';

type ScanStatus = 'requesting' | 'scanning' | 'error';

interface ScanSession {
  stopped: boolean;
  stream: MediaStream | null;
  video: HTMLVideoElement | null;
  controls: { stop: () => void } | null;
  rafId: number | null;
}

function resolveCameraErrorMessage(error: unknown): string {
  // DOMException của jsdom không phải instance của Error → đọc `name` bằng guard.
  const name =
    typeof error === 'object' && error !== null && 'name' in error && typeof error.name === 'string'
      ? error.name
      : '';
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError':
      return 'Quyền truy cập camera bị từ chối. Hãy cấp quyền camera trong cài đặt trình duyệt rồi thử lại.';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return 'Không tìm thấy camera. Hãy kiểm tra kết nối webcam hoặc dùng máy quét USB.';
    case 'NotReadableError':
    case 'TrackStartError':
      return 'Camera đang được ứng dụng khác sử dụng. Hãy đóng ứng dụng đó rồi thử lại.';
    case 'OverconstrainedError':
    case 'ConstraintNotSatisfiedError':
      return 'Camera đã chọn không khả dụng. Hãy chọn camera khác.';
    default:
      return GENERIC_MESSAGE;
  }
}

export interface WebcamScanModalProps {
  open: boolean;
  onClose: () => void;
  /** Gọi một lần cho mỗi mã hợp lệ; modal tự đóng ngay sau đó. */
  onScan: (code: string) => void | Promise<void>;
}

/**
 * Modal quét QR bằng camera máy tính (webcam quầy).
 * - Có `window.BarcodeDetector` → detect trực tiếp trên video bằng requestAnimationFrame.
 * - Không có (Chrome Windows) → lazy import `@zxing/browser` (BrowserQRCodeReader) giải mã từ video.
 * - Tự dừng toàn bộ MediaStreamTrack khi đóng/unmount để tắt đèn camera.
 */
export function WebcamScanModal({ open, onClose, onScan }: WebcamScanModalProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const sessionRef = useRef<ScanSession | null>(null);
  const lastScanRef = useRef<{ code: string; at: number } | null>(null);
  const onScanRef = useRef(onScan);
  const onCloseRef = useRef(onClose);
  const [status, setStatus] = useState<ScanStatus>('requesting');
  const [error, setError] = useState<string | null>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState('');

  useEffect(() => {
    onScanRef.current = onScan;
  }, [onScan]);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  const emitScan = useCallback((raw: string) => {
    const code = extractScanCode(raw);
    if (!code) return;

    const now = Date.now();
    const last = lastScanRef.current;
    if (last && last.code === code && now - last.at < DUPLICATE_WINDOW_MS) return;
    lastScanRef.current = { code, at: now };

    void onScanRef.current(code);
    onCloseRef.current();
  }, []);

  const teardown = useCallback(() => {
    const session = sessionRef.current;
    if (!session) return;
    sessionRef.current = null;
    session.stopped = true;

    session.controls?.stop();
    if (session.rafId !== null) cancelAnimationFrame(session.rafId);
    if (session.video) {
      session.video.srcObject = null;
    }
    session.stream?.getTracks().forEach((track) => track.stop());
  }, []);

  const startDetection = useCallback(
    async (session: ScanSession, video: HTMLVideoElement) => {
      const NativeDetector = window.BarcodeDetector;
      if (NativeDetector) {
        try {
          const detector = new NativeDetector({ formats: ['qr_code'] });
          let detecting = false;
          const tick = () => {
            if (session.stopped) return;
            if (!detecting) {
              detecting = true;
              void detector
                .detect(video)
                .then((results) => {
                  const raw = results[0]?.rawValue;
                  if (raw) emitScan(raw);
                })
                .catch(() => {
                  // Frame chưa sẵn sàng hoặc video chưa có dữ liệu — bỏ qua frame này.
                })
                .finally(() => {
                  detecting = false;
                });
            }
            if (!session.stopped) session.rafId = requestAnimationFrame(tick);
          };
          session.rafId = requestAnimationFrame(tick);
          return;
        } catch {
          // Constructor/format không dùng được → rơi xuống zxing.
        }
      }

      // Dynamic import is deliberate: zxing (~300KB) must not load for users who never open the webcam.
      const { BrowserQRCodeReader } = await import('@zxing/browser');
      if (session.stopped) return;

      const reader = new BrowserQRCodeReader();
      const controls = await reader.decodeFromVideoElement(video, (result) => {
        if (result) emitScan(result.getText());
      });
      if (session.stopped) {
        controls.stop();
        return;
      }
      session.controls = controls;
    },
    [emitScan],
  );

  const startCamera = useCallback(
    async (deviceId?: string) => {
      teardown();
      lastScanRef.current = null;
      setStatus('requesting');
      setError(null);

      const mediaDevices = navigator.mediaDevices;
      if (!mediaDevices?.getUserMedia) {
        setStatus('error');
        setError(window.isSecureContext === false ? INSECURE_MESSAGE : UNSUPPORTED_MESSAGE);
        return;
      }

      const session: ScanSession = {
        stopped: false,
        stream: null,
        video: null,
        controls: null,
        rafId: null,
      };
      sessionRef.current = session;

      try {
        const stream = await mediaDevices.getUserMedia(
          deviceId
            ? { video: { deviceId: { exact: deviceId } } }
            : { video: { facingMode: 'environment' } },
        );
        if (session.stopped) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        session.stream = stream;

        const video = videoRef.current;
        if (!video) {
          teardown();
          setStatus('error');
          setError(GENERIC_MESSAGE);
          return;
        }
        session.video = video;
        video.srcObject = stream;
        try {
          await video.play();
        } catch {
          // muted + playsInline thường tự phát; lỗi play không chặn decode.
        }
        if (session.stopped) return;

        const allDevices = (await mediaDevices.enumerateDevices?.()) ?? [];
        if (session.stopped) return;
        const videoInputs = allDevices.filter((device) => device.kind === 'videoinput');
        setDevices(videoInputs);
        setSelectedDeviceId(
          deviceId ||
            stream.getVideoTracks()[0]?.getSettings?.().deviceId ||
            videoInputs[0]?.deviceId ||
            '',
        );

        setStatus('scanning');
        await startDetection(session, video);
      } catch (caught) {
        if (session.stopped) return;
        teardown();
        setStatus('error');
        setError(resolveCameraErrorMessage(caught));
      }
    },
    [startDetection, teardown],
  );

  useEffect(() => {
    if (!open) return;
    // Mở camera là side effect hệ thống ngoài React; reset trạng thái bên trong startCamera là chủ đích.
    // oxlint-disable-next-line react/set-state-in-effect
    void startCamera();
    return () => teardown();
  }, [open, startCamera, teardown]);

  const handleDeviceChange = (nextDeviceId: string) => {
    setSelectedDeviceId(nextDeviceId);
    void startCamera(nextDeviceId);
  };

  const handleRetry = () => {
    void startCamera(selectedDeviceId || undefined);
  };

  return (
    <Modal open={open} onClose={onClose} maxWidth="max-w-2xl">
      <div className="p-6">
        <div className="flex items-start gap-3 pr-8">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <Camera className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-base font-semibold text-ink">Quét QR bằng camera</h2>
            <p className="mt-1 text-xs leading-relaxed text-sub">
              Đưa mã QR trên phiếu vào giữa khung hình. Camera tự tắt khi đóng hộp thoại.
            </p>
          </div>
        </div>

        <div className="relative mt-4 overflow-hidden rounded-xl bg-navy">
          <div className="aspect-video w-full">
            <video
              ref={videoRef}
              className="h-full w-full object-cover"
              muted
              playsInline
              autoPlay
              aria-label="Luồng camera quét mã QR"
            />
          </div>

          {status === 'scanning' && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="relative h-44 w-44 max-h-[70%] max-w-[70%] rounded-lg border-2 border-primary">
                <span className="absolute -left-[3px] -top-[3px] h-5 w-5 rounded-tl-lg border-l-4 border-t-4 border-primary" />
                <span className="absolute -right-[3px] -top-[3px] h-5 w-5 rounded-tr-lg border-r-4 border-t-4 border-primary" />
                <span className="absolute -bottom-[3px] -left-[3px] h-5 w-5 rounded-bl-lg border-b-4 border-l-4 border-primary" />
                <span className="absolute -bottom-[3px] -right-[3px] h-5 w-5 rounded-br-lg border-b-4 border-r-4 border-primary" />
              </div>
            </div>
          )}

          {status === 'requesting' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-navy/70 text-white">
              <Spinner className="h-6 w-6" />
              <p className="text-xs font-medium">Đang mở camera...</p>
            </div>
          )}
        </div>

        {status === 'error' && (
          <div className="mt-3 space-y-2">
            <Alert tone="error">{error ?? GENERIC_MESSAGE}</Alert>
            <Button type="button" variant="secondary" size="sm" onClick={handleRetry}>
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Thử lại
            </Button>
          </div>
        )}

        {status !== 'error' && devices.length > 1 && (
          <label className="mt-3 block text-xs font-medium text-sub">
            Camera
            <select
              value={selectedDeviceId}
              onChange={(event) => handleDeviceChange(event.target.value)}
              className="mt-1 h-9 w-full rounded-lg border border-border bg-white px-2.5 text-xs text-ink focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
            >
              {devices.map((device, index) => (
                <option key={device.deviceId || index} value={device.deviceId}>
                  {device.label || `Camera ${index + 1}`}
                </option>
              ))}
            </select>
          </label>
        )}

        <div className="mt-4 flex items-center justify-end">
          <Button type="button" variant="secondary" size="sm" onClick={onClose}>
            Đóng
          </Button>
        </div>
      </div>
    </Modal>
  );
}
