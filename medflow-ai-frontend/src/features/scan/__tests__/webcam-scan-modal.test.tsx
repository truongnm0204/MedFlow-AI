import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import { WebcamScanModal } from '../components/webcam-scan-modal';

const CODE = 'RS-7K2MPQ9XTB';
const RAW_URL = `https://medflow.vn/s/${CODE}`;

// jsdom không có camera: giả lập @zxing/browser để test nhánh fallback (đường chính trên Chrome Windows).
vi.mock('@zxing/browser', () => ({
  BrowserQRCodeReader: class {
    async decodeFromVideoElement(
      _video: HTMLVideoElement,
      callback: (result: { getText: () => string } | undefined) => void,
    ) {
      callback({ getText: () => `https://medflow.vn/s/${CODE}` });
      return { stop: vi.fn() };
    }
  },
}));

function makeStream(deviceId = 'cam-back') {
  const stop = vi.fn();
  const track = {
    kind: 'video',
    label: 'Camera',
    stop,
    getSettings: () => ({ deviceId }),
  };
  const stream = {
    getTracks: () => [track],
    getVideoTracks: () => [track],
  } as unknown as MediaStream;
  return { stream, stop };
}

function makeDevice(deviceId: string, label: string): MediaDeviceInfo {
  return {
    deviceId,
    groupId: 'group-1',
    kind: 'videoinput',
    label,
    toJSON: () => ({}),
  } as MediaDeviceInfo;
}

function installMediaDevices(
  options: {
    devices?: MediaDeviceInfo[];
    stream?: MediaStream;
    getUserMedia?: Mock;
  } = {},
) {
  const getUserMedia =
    options.getUserMedia ?? vi.fn(async () => options.stream ?? makeStream().stream);
  const enumerateDevices = vi.fn(async () => options.devices ?? []);
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia, enumerateDevices },
  });
  return { getUserMedia, enumerateDevices };
}

function installBarcodeDetector(rawValues: string[]) {
  const detect = vi.fn(async () => rawValues.map((rawValue) => ({ rawValue })));
  class FakeBarcodeDetector {
    detect = detect;
    constructor(_options?: unknown) {}
  }
  Object.defineProperty(window, 'BarcodeDetector', {
    configurable: true,
    value: FakeBarcodeDetector,
  });
  return detect;
}

function renderModal(
  overrides: Partial<{ open: boolean; onScan: () => void; onClose: () => void }> = {},
) {
  const onScan = vi.fn();
  const onClose = vi.fn();
  const utils = render(
    <WebcamScanModal
      open={overrides.open ?? true}
      onClose={overrides.onClose ?? onClose}
      onScan={overrides.onScan ?? onScan}
    />,
  );
  return { ...utils, onScan, onClose };
}

describe('WebcamScanModal', () => {
  beforeEach(() => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    Reflect.deleteProperty(window, 'BarcodeDetector');
    Reflect.deleteProperty(navigator, 'mediaDevices');
  });

  it('xin quyền camera và gắn stream vào video', async () => {
    const { stream } = makeStream('cam-back');
    const { getUserMedia } = installMediaDevices({ stream });

    renderModal();

    await waitFor(() =>
      expect(getUserMedia).toHaveBeenCalledWith({ video: { facingMode: 'environment' } }),
    );
    const video = screen.getByLabelText<HTMLVideoElement>('Luồng camera quét mã QR');
    await waitFor(() => expect(video.srcObject).toBe(stream));
  });

  it('từ chối quyền camera → thông báo tiếng Việt', async () => {
    installMediaDevices({
      getUserMedia: vi.fn().mockRejectedValue(new DOMException('denied', 'NotAllowedError')),
    });

    renderModal();

    expect(await screen.findByText(/Quyền truy cập camera bị từ chối/)).toBeInTheDocument();
  });

  it('không có camera → thông báo tiếng Việt', async () => {
    installMediaDevices({
      getUserMedia: vi.fn().mockRejectedValue(new DOMException('none', 'NotFoundError')),
    });

    renderModal();

    expect(await screen.findByText(/Không tìm thấy camera/)).toBeInTheDocument();
  });

  it('nhiều camera → hiện dropdown và đổi camera gọi lại getUserMedia', async () => {
    const { getUserMedia } = installMediaDevices({
      stream: makeStream('cam-back').stream,
      devices: [makeDevice('cam-back', 'Camera sau'), makeDevice('cam-front', 'Camera trước')],
    });

    renderModal();

    const select = await screen.findByLabelText('Camera');
    expect(screen.getAllByRole('option')).toHaveLength(2);

    fireEvent.change(select, { target: { value: 'cam-front' } });

    await waitFor(() =>
      expect(getUserMedia).toHaveBeenLastCalledWith({
        video: { deviceId: { exact: 'cam-front' } },
      }),
    );
  });

  it('decode QR hợp lệ → gọi onScan (mã đã trích) đúng một lần', async () => {
    installMediaDevices({ stream: makeStream().stream });
    const detect = installBarcodeDetector([RAW_URL]);
    const { onScan } = renderModal();

    await waitFor(() => expect(onScan).toHaveBeenCalledWith(CODE));
    await waitFor(() => expect(detect.mock.calls.length).toBeGreaterThan(1));
    expect(onScan).toHaveBeenCalledTimes(1);
  });

  it('decode không khớp regex → không gọi onScan, tiếp tục quét', async () => {
    installMediaDevices({ stream: makeStream().stream });
    const detect = installBarcodeDetector(['https://medflow.vn/s/khong-hop-le']);
    const { onScan } = renderModal();

    await waitFor(() => expect(detect.mock.calls.length).toBeGreaterThan(1));
    expect(onScan).not.toHaveBeenCalled();
  });

  it('không có BarcodeDetector → fallback zxing và gọi onScan', async () => {
    installMediaDevices({ stream: makeStream().stream });
    const { onScan } = renderModal();

    await waitFor(() => expect(onScan).toHaveBeenCalledWith(CODE));
  });

  it('đóng modal → dừng mọi track của stream', async () => {
    const { stream, stop } = makeStream();
    installMediaDevices({ stream });
    const { rerender, onClose, onScan } = renderModal();

    await waitFor(() =>
      expect(screen.getByLabelText<HTMLVideoElement>('Luồng camera quét mã QR').srcObject).toBe(
        stream,
      ),
    );

    rerender(<WebcamScanModal open={false} onClose={onClose} onScan={onScan} />);

    expect(stop).toHaveBeenCalled();
  });
});
