import { QrCode } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';

interface AppointmentCheckinQrProps {
  appointmentCode: string;
  caption: string;
  size?: 'md' | 'lg';
  /** `null` khi lịch đã xử lý hoặc dữ liệu cũ — hiển thị placeholder. */
  scanUrl?: string | null;
  scanCode?: string | null;
}

export function AppointmentCheckinQr({
  appointmentCode,
  caption,
  size = 'md',
  scanUrl,
  scanCode,
}: AppointmentCheckinQrProps) {
  const qrSize = size === 'lg' ? 112 : 56;
  const iconClassName = size === 'lg' ? 'h-28 w-28 text-ink' : 'h-12 w-12 text-ink';
  const codeLabel = scanCode ?? appointmentCode;

  if (scanUrl) {
    return (
      <div
        role="img"
        aria-label={`Mã QR check-in #${codeLabel}`}
        className="flex flex-col items-center justify-center rounded-xl border border-border bg-white p-2.5"
      >
        <QRCodeSVG
          value={scanUrl}
          level="M"
          marginSize={2}
          bgColor="#ffffff"
          fgColor="#000000"
          size={qrSize}
          title={`QR check-in ${codeLabel}`}
        />
        <span className="mt-1 font-mono text-[10px] font-semibold tracking-wide text-ink">
          {codeLabel}
        </span>
        <span className="text-[9px] font-semibold text-sub">{caption}</span>
      </div>
    );
  }

  return (
    <div
      role="img"
      aria-label={`Mã QR check-in minh họa #${appointmentCode}`}
      className="flex flex-col items-center justify-center rounded-xl border border-border bg-white p-2.5"
    >
      <QrCode className={iconClassName} aria-hidden="true" />
      <span className="mt-1 text-[10px] font-semibold text-sub">{caption}</span>
    </div>
  );
}
