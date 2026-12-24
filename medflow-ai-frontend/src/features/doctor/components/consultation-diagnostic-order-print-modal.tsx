import {
  AlertCircle,
  ClipboardList,
  Info,
  MapPin,
  Printer,
  QrCode,
  Stethoscope,
  UserRound,
  Wallet,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { useCallback } from 'react';

import { getErrorMessage } from '@/shared/lib/get-error-message';
import { buildPrintAreaStyle, printArea, usePrintHotkey } from '@/shared/lib/print-area';
import { Alert } from '@/shared/ui/alert';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Modal } from '@/shared/ui/modal';
import { Spinner } from '@/shared/ui/spinner';

import { formatVnd, paymentStatusLabel } from '@/features/payment/utils/payment-format';

import { useDiagnosticRequestSlip } from '../hooks/use-diagnostic-request-slip';

interface ConsultationDiagnosticOrderPrintModalProps {
  open: boolean;
  visitIdOrCode: string | null;
  onClose: () => void;
}

const GENDER_LABELS: Record<string, string> = {
  MALE: 'Nam',
  FEMALE: 'Nữ',
  OTHER: 'Khác',
};

const PAYMENT_TONE_BY_STATUS: Record<string, 'emerald' | 'amber' | 'rose' | 'slate'> = {
  PAID: 'emerald',
  WAIVED: 'emerald',
  PENDING: 'amber',
  UNPAID: 'amber',
  MISMATCH: 'rose',
  PAID_NOT_PERFORMED: 'slate',
  CANCELLED: 'slate',
};

function formatDateOfBirth(value?: string | null): string {
  if (!value?.trim()) return 'Chưa cập nhật';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString('vi-VN');
}

function formatGeneratedAt(value?: string | null): string {
  if (!value?.trim()) return 'Chưa ghi nhận';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

const DIAGNOSTIC_ORDER_PRINT_AREA_ID = 'diagnostic-order-print-area';

export function ConsultationDiagnosticOrderPrintModal({
  open,
  visitIdOrCode,
  onClose,
}: ConsultationDiagnosticOrderPrintModalProps) {
  const slipQuery = useDiagnosticRequestSlip(visitIdOrCode, open);
  const slip = slipQuery.data;

  const handlePrint = useCallback(() => {
    printArea(DIAGNOSTIC_ORDER_PRINT_AREA_ID, {
      documentTitle: `Phieu-chi-dinh-CLS-${slip?.visitCode ?? visitIdOrCode ?? 'phieu'}`,
    });
  }, [slip?.visitCode, visitIdOrCode]);
  usePrintHotkey(handlePrint, { enabled: open && Boolean(slip) });

  const locationNames = slip
    ? Array.from(
        new Set(
          slip.orders
            .map(
              (order) =>
                order.roomName?.trim() ||
                order.roomLocation?.trim() ||
                order.roomCode?.trim() ||
                null,
            )
            .filter((value): value is string => Boolean(value)),
        ),
      )
    : [];

  return (
    <Modal open={open} onClose={onClose} maxWidth="max-w-4xl">
      <div className="max-h-[90vh] overflow-y-auto p-6 print:max-h-none print:overflow-visible">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4 pr-8 print:hidden">
          <div>
            <h2 className="text-lg font-bold text-navy">In phiếu chỉ định cận lâm sàng</h2>
            <p className="mt-0.5 text-xs text-sub">
              Lượt khám{' '}
              <span className="font-mono font-semibold">{slip?.visitCode ?? visitIdOrCode}</span>
              {slip?.patientName ? (
                <>
                  {' '}
                  • Bệnh nhân <strong className="text-ink">{slip.patientName}</strong>
                </>
              ) : null}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button type="button" variant="secondary" onClick={onClose}>
              Đóng
            </Button>
            <Button
              type="button"
              variant="primary"
              disabled={!slip || slipQuery.isPending}
              onClick={handlePrint}
            >
              <Printer className="h-4 w-4" aria-hidden="true" />
              <span>In phiếu</span>
            </Button>
          </div>
        </div>

        {slipQuery.isPending ? (
          <div className="mt-4 flex items-center justify-center gap-2 rounded-2xl border border-border bg-canvas p-8 text-xs font-medium text-sub">
            <Spinner className="h-4 w-4 text-primary" />
            <span>Đang tải phiếu chỉ định cận lâm sàng...</span>
          </div>
        ) : null}

        {slipQuery.isError ? (
          <div className="mt-4">
            <Alert tone="error">
              <div className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  {getErrorMessage(
                    slipQuery.error,
                    'Không thể tải phiếu chỉ định cận lâm sàng của lượt khám.',
                  )}
                </span>
              </div>
            </Alert>
          </div>
        ) : null}

        {slip ? (
          <article
            aria-label="Phiếu chỉ định cận lâm sàng"
            data-testid="consultation-diagnostic-request-slip"
            id={DIAGNOSTIC_ORDER_PRINT_AREA_ID}
            className="mt-4 rounded-2xl border border-border bg-white p-5 shadow-sm print:border-0 print:shadow-none"
          >
            <style>
              {buildPrintAreaStyle(DIAGNOSTIC_ORDER_PRINT_AREA_ID, { paper: 'A4', marginMm: 10 })}
            </style>
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
              <div className="flex items-start gap-3">
                <div
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary text-white"
                  aria-hidden="true"
                >
                  <ClipboardList className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <h3 className="text-sm font-extrabold uppercase tracking-wide text-navy">
                    Phiếu chỉ định cận lâm sàng
                  </h3>
                  <p className="text-[11px] text-sub">
                    Mã lượt khám:{' '}
                    <span className="font-mono font-semibold text-ink">{slip.visitCode}</span>
                  </p>
                  <p className="text-[11px] text-sub">
                    Tạo lúc: {formatGeneratedAt(slip.generatedAtUtc)}
                  </p>
                </div>
              </div>
              <Badge tone="sky">{slip.orders.length} chỉ định</Badge>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-3 rounded-xl border border-border bg-canvas p-3.5 text-[11px] sm:grid-cols-2">
              <div className="flex items-start gap-2">
                <UserRound className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                <div>
                  <p className="text-sub">Bệnh nhân</p>
                  <p className="font-bold text-ink">{slip.patientName ?? 'Chưa cập nhật'}</p>
                  <p className="font-mono text-sub">{slip.patientCode ?? 'Chưa cập nhật'}</p>
                  <p className="text-sub">
                    {slip.patientGender
                      ? (GENDER_LABELS[slip.patientGender.trim().toUpperCase()] ??
                        slip.patientGender)
                      : 'Chưa cập nhật giới tính'}
                    {' • Ngày sinh: '}
                    {formatDateOfBirth(slip.patientDateOfBirth)}
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-2">
                <Stethoscope className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                <div>
                  <p className="text-sub">Bác sĩ chỉ định</p>
                  <p className="font-semibold text-ink">
                    {slip.assignedDoctorDisplay ?? 'Chưa cập nhật'}
                  </p>
                </div>
              </div>
            </div>

            {slip.orders.length === 0 ? (
              <div className="mt-4 rounded-xl border border-border bg-canvas px-4 py-6 text-center text-xs text-sub">
                Lượt khám chưa có chỉ định cận lâm sàng nào để in.
              </div>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left text-[11px]">
                  <thead>
                    <tr className="border-b border-border text-[10px] font-bold uppercase tracking-wider text-sub">
                      <th className="py-2 pr-2">Dịch vụ</th>
                      <th className="py-2 pr-2">Phòng thực hiện</th>
                      <th className="py-2 pr-2 text-right">Số tiền</th>
                      <th className="py-2 pr-2">Thanh toán</th>
                    </tr>
                  </thead>
                  <tbody>
                    {slip.orders.map((order) => (
                      <tr
                        key={order.orderId}
                        className="border-b border-border/70 align-top last:border-0"
                      >
                        <td className="py-2.5 pr-2">
                          <div className="font-semibold text-ink">{order.serviceName}</div>
                          <div className="font-mono text-[10px] text-sub">{order.serviceCode}</div>
                          {order.hasQr ? (
                            <span className="mt-1 inline-flex items-center gap-1 rounded-md border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700">
                              <QrCode className="h-3 w-3" aria-hidden="true" />
                              Hỗ trợ VietQR
                            </span>
                          ) : null}
                        </td>
                        <td className="py-2.5 pr-2">
                          {order.roomName ? (
                            <div className="inline-flex items-start gap-1 font-semibold text-ink">
                              <MapPin
                                className="mt-0.5 h-3 w-3 shrink-0 text-primary"
                                aria-hidden="true"
                              />
                              <span>{order.roomName}</span>
                            </div>
                          ) : order.roomLocation ? (
                            <div className="inline-flex items-start gap-1 font-semibold text-ink">
                              <MapPin
                                className="mt-0.5 h-3 w-3 shrink-0 text-primary"
                                aria-hidden="true"
                              />
                              <span>{order.roomLocation}</span>
                            </div>
                          ) : null}
                          {order.roomLocation && order.roomName ? (
                            <div className="text-[10px] text-sub">{order.roomLocation}</div>
                          ) : null}
                          {order.roomCode ? (
                            <div className="font-mono text-[10px] text-sub">{order.roomCode}</div>
                          ) : null}
                          {!order.roomName && !order.roomLocation && !order.roomCode ? (
                            <span className="text-sub">Chưa phân phòng</span>
                          ) : null}
                        </td>
                        <td className="py-2.5 pr-2 text-right font-mono font-semibold text-ink">
                          {formatVnd(order.amount)}
                        </td>
                        <td className="py-2.5 pr-2">
                          <Badge
                            tone={
                              PAYMENT_TONE_BY_STATUS[
                                order.paymentStatus?.trim().toUpperCase() ?? ''
                              ] ?? 'slate'
                            }
                          >
                            {order.paymentStatusLabel || paymentStatusLabel(order.paymentStatus)}
                          </Badge>
                          {order.paymentCode ? (
                            <div className="mt-1 font-mono text-[10px] text-sub">
                              {order.paymentCode}
                            </div>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="mt-4 grid grid-cols-1 gap-3 rounded-xl border border-border bg-canvas p-3.5 text-[11px] sm:grid-cols-2">
              <div className="flex items-start gap-2">
                <Wallet className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                <div className="w-full">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sub">Tổng tiền chỉ định</span>
                    <span className="font-mono text-sm font-extrabold text-ink">
                      {formatVnd(slip.payment.totalAmount)}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between gap-2">
                    <span className="text-sub">Đã thanh toán</span>
                    <span className="font-mono font-semibold text-emerald-700">
                      {formatVnd(slip.payment.paidAmount)}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between gap-2">
                    <span className="text-sub">Còn phải trả</span>
                    <span className="font-mono font-extrabold text-amber-700">
                      {formatVnd(slip.payment.amountDue)}
                    </span>
                  </div>
                  <p className="mt-1.5 flex flex-wrap items-center gap-2">
                    <Badge
                      tone={
                        PAYMENT_TONE_BY_STATUS[slip.payment.status?.trim().toUpperCase() ?? ''] ??
                        'slate'
                      }
                    >
                      {slip.payment.statusLabel || paymentStatusLabel(slip.payment.status)}
                    </Badge>
                    {slip.payment.paymentCode ? (
                      <span className="font-mono text-[10px] text-sub">
                        {slip.payment.paymentCode}
                      </span>
                    ) : null}
                  </p>
                  {slip.payment.expiresAtLocal ? (
                    <p className="mt-1 text-[10px] text-sub">
                      Hiệu lực QR: {slip.payment.expiresAtLocal}
                    </p>
                  ) : null}
                </div>
              </div>
              <div className="flex items-start gap-2">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                <div>
                  <p className="font-bold text-ink">Hướng dẫn cho bệnh nhân</p>
                  <p className="mt-0.5 text-sub">
                    Thanh toán tại quầy thu ngân hoặc quét VietQR trên phiếu (nếu có) trước khi đến
                    phòng thực hiện. Xuất trình phiếu này và làm theo thứ tự được điều phối.
                  </p>
                  {locationNames.length > 0 ? (
                    <p className="mt-1 flex items-start gap-1 font-semibold text-ink">
                      <MapPin className="mt-0.5 h-3 w-3 shrink-0 text-primary" aria-hidden="true" />
                      <span>{locationNames.join(' • ')}</span>
                    </p>
                  ) : null}
                </div>
              </div>
            </div>

            {slip.payment.qrPayload ? (
              <div className="mt-4 flex flex-wrap items-start gap-4 rounded-xl border border-sky-200 bg-sky-50/60 p-3.5">
                <div
                  data-testid="diagnostic-request-slip-qr"
                  className="flex flex-col items-center rounded-lg border border-border bg-white p-2"
                >
                  <QRCodeSVG
                    value={slip.payment.qrPayload}
                    level="M"
                    marginSize={2}
                    bgColor="#ffffff"
                    fgColor="#000000"
                    size={112}
                    title="QR thanh toán chỉ định cận lâm sàng"
                  />
                  <span className="mt-1 text-[10px] font-semibold text-ink">
                    Quét mã để thanh toán
                  </span>
                </div>
                <div className="min-w-0 flex-1 text-[11px] text-sub">
                  <p className="font-bold text-ink">Thông tin chuyển khoản</p>
                  <dl className="mt-1 grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-2">
                    {slip.payment.bankBin ? (
                      <div>
                        <dt className="text-sub">Ngân hàng (BIN)</dt>
                        <dd className="font-mono font-semibold text-ink">{slip.payment.bankBin}</dd>
                      </div>
                    ) : null}
                    {slip.payment.accountNumber ? (
                      <div>
                        <dt className="text-sub">Số tài khoản</dt>
                        <dd className="font-mono font-semibold text-ink">
                          {slip.payment.accountNumber}
                        </dd>
                      </div>
                    ) : null}
                    {slip.payment.accountName ? (
                      <div>
                        <dt className="text-sub">Chủ tài khoản</dt>
                        <dd className="font-semibold text-ink">{slip.payment.accountName}</dd>
                      </div>
                    ) : null}
                    {slip.payment.transferContent ? (
                      <div>
                        <dt className="text-sub">Nội dung chuyển khoản</dt>
                        <dd className="font-mono font-semibold text-ink">
                          {slip.payment.transferContent}
                        </dd>
                      </div>
                    ) : null}
                  </dl>
                  <p className="mt-1.5">
                    Mở ứng dụng ngân hàng, quét mã và kiểm tra đúng số tiền trước khi xác nhận.
                    Trạng thái thanh toán được cập nhật tự động.
                  </p>
                </div>
              </div>
            ) : null}

            <p className="mt-4 border-t border-border pt-3 text-[10px] italic text-sub">
              Phiếu chỉ định được lấy từ hệ thống theo lượt khám. Vui lòng đưa phiếu này cho nhân
              viên tại phòng thực hiện cận lâm sàng.
            </p>
          </article>
        ) : null}
      </div>
    </Modal>
  );
}
