import { ClipboardList, MapPin, QrCode, Stethoscope, UserRound } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';

import { queueStatusLabel } from '@/shared/lib/status-label';
import { Badge } from '@/shared/ui/badge';
import { HoldBadges } from '@/shared/ui/hold-badges';

import { diagnosticOrderTicketLabel } from '../lib/diagnostic-order-ticket';
import type {
  DiagnosticOrderAssignmentItemDto,
  DiagnosticOrderAssignmentSlipDto,
} from '../types/diagnostic-assignment.types';

interface DiagnosticAssignmentSlipProps {
  slip: DiagnosticOrderAssignmentSlipDto;
  /** id vùng in (print-area) — gắn lên thẻ article để CSS `@media print` chỉ hiện phiếu này. */
  printAreaId?: string;
}

function formatDateTime(iso?: string | null): string {
  if (!iso) return 'Chưa ghi nhận';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

function assignmentPointLabel(order: DiagnosticOrderAssignmentItemDto): string {
  if (!order.assignedServicePointName) {
    return 'Chưa phân điểm thực hiện';
  }
  const room = order.roomCode ?? order.roomName;
  return room ? `${order.assignedServicePointName} — ${room}` : order.assignedServicePointName;
}

export function DiagnosticAssignmentSlip({ slip, printAreaId }: DiagnosticAssignmentSlipProps) {
  return (
    <article
      aria-label="Phiếu chỉ định cận lâm sàng"
      data-testid="diagnostic-assignment-slip"
      id={printAreaId}
      className="rounded-2xl border border-border bg-white p-5 shadow-sm print:border-0 print:shadow-none"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
        <div className="flex items-start gap-3">
          <div
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary text-white"
            aria-hidden="true"
          >
            <ClipboardList className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-sm font-extrabold uppercase tracking-wide text-navy">
              Phiếu chỉ định cận lâm sàng
            </h2>
            <p className="text-[11px] text-sub">
              Mã lượt khám:{' '}
              <span className="font-mono font-semibold text-ink">{slip.visitCode}</span>
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Badge tone="sky">{slip.orders.length} chỉ định</Badge>
          {slip.scanUrl ? (
            <div
              role="img"
              aria-label={`QR phiếu chỉ định ${slip.scanCode ?? slip.visitCode}`}
              className="flex flex-col items-center rounded-lg border border-border bg-white p-1.5"
              data-testid="diagnostic-assignment-qr"
            >
              <QRCodeSVG
                value={slip.scanUrl}
                level="M"
                marginSize={2}
                bgColor="#ffffff"
                fgColor="#000000"
                size={64}
                title="QR phiếu chỉ định"
              />
              {slip.scanCode && (
                <span className="mt-0.5 font-mono text-[9px] font-semibold tracking-wide text-ink">
                  {slip.scanCode}
                </span>
              )}
            </div>
          ) : (
            <QrCode className="h-12 w-12 text-ink" aria-hidden="true" />
          )}
        </div>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-3 rounded-xl border border-border bg-canvas p-3.5 text-[11px] sm:grid-cols-2">
        <div className="flex items-start gap-2">
          <UserRound className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          <div>
            <p className="text-sub">Bệnh nhân</p>
            <p className="font-bold text-ink" data-testid="assignment-slip-patient-name">
              {slip.patientName}
            </p>
            <p className="font-mono text-sub">{slip.patientCode}</p>
          </div>
        </div>
        <div className="flex items-start gap-2">
          <Stethoscope className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          <div>
            <p className="text-sub">Bác sĩ chỉ định</p>
            <p className="font-semibold text-ink">{slip.assignedDoctorDisplay}</p>
            <p className="text-sub" data-testid="assignment-slip-generated-at">
              Tạo lúc: {formatDateTime(slip.generatedAtUtc)}
            </p>
          </div>
        </div>
      </div>

      <div className="mt-4 overflow-x-auto">
        <table className="w-full text-left text-[11px]">
          <thead>
            <tr className="border-b border-border text-[10px] font-bold uppercase tracking-wider text-sub">
              <th className="py-2 pr-2">Thứ tự</th>
              <th className="py-2 pr-2">Dịch vụ</th>
              <th className="py-2 pr-2">Nhóm</th>
              <th className="py-2 pr-2">Điểm thực hiện</th>
              <th className="py-2 pr-2">Trạng thái</th>
            </tr>
          </thead>
          <tbody>
            {slip.orders.map((order) => (
              <tr
                key={order.orderId}
                className="border-b border-border/70 align-top last:border-0"
                data-testid={`assignment-slip-order-${order.orderCode}`}
              >
                <td className="py-2.5 pr-2">
                  <div className="font-mono text-sm font-bold text-navy">#{order.sequenceNo}</div>
                  <div className="font-mono text-[10px] text-sub">
                    {diagnosticOrderTicketLabel(order.ticketNo)}
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1">
                    <HoldBadges
                      compact
                      estimatedCallAt={order.estimatedCallAt}
                      holdExpiresAt={order.holdExpiresAt}
                    />
                  </div>
                </td>
                <td className="py-2.5 pr-2">
                  <div className="font-semibold text-ink">{order.serviceName}</div>
                  <div className="font-mono text-[10px] text-sub">{order.serviceCode}</div>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {order.requiresFasting && <Badge tone="amber">Nhịn đói</Badge>}
                    {order.requiredForConclusion && <Badge tone="sky">Bắt buộc kết luận</Badge>}
                    {order.isDeclined && <Badge tone="rose">Từ chối</Badge>}
                  </div>
                </td>
                <td className="py-2.5 pr-2 text-sub">{order.diagnosticGroupLabel}</td>
                <td className="py-2.5 pr-2">
                  <div className="inline-flex items-start gap-1 font-semibold text-ink">
                    <MapPin className="mt-0.5 h-3 w-3 shrink-0 text-primary" aria-hidden="true" />
                    <span>{assignmentPointLabel(order)}</span>
                  </div>
                  {order.roomLocation && (
                    <div className="text-[10px] text-sub">{order.roomLocation}</div>
                  )}
                </td>
                <td className="py-2.5 pr-2">
                  <span className="font-medium text-ink">{order.statusLabel}</span>
                  {order.queueStatus && (
                    <div className="text-[10px] text-sub">
                      {queueStatusLabel(order.queueStatus)}
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="mt-4 border-t border-border pt-3 text-[10px] italic text-sub">
        Phiếu chỉ định phản ánh điểm thực hiện và thứ tự mới nhất sau khi điều phối. Vui lòng đưa
        phiếu này cho nhân viên tại điểm thực hiện cận lâm sàng.
      </p>
    </article>
  );
}
