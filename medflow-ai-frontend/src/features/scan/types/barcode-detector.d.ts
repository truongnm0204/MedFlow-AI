// BarcodeDetector (Shape Detection API) chưa có trong lib.dom của TypeScript.
// Khai báo tối thiểu đúng phần WebcamScanModal dùng: constructor({ formats }) + detect(video).
export {};

declare global {
  interface DetectedBarcode {
    rawValue: string;
    format?: string;
    boundingBox?: DOMRectReadOnly;
  }

  interface BarcodeDetectorOptions {
    formats?: string[];
  }

  interface BarcodeDetectorLike {
    detect(source: CanvasImageSource): Promise<DetectedBarcode[]>;
  }

  interface BarcodeDetectorConstructor {
    new (options?: BarcodeDetectorOptions): BarcodeDetectorLike;
    getSupportedFormats?: () => Promise<string[]>;
  }

  interface Window {
    /** Có trên Chromium một số nền tảng; Chrome Windows thường KHÔNG có → fallback zxing. */
    BarcodeDetector?: BarcodeDetectorConstructor;
  }
}
