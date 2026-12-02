import { MapPin, Ticket } from 'lucide-react';

import { getErrorMessage } from '@/shared/lib/get-error-message';
import { Alert } from '@/shared/ui/alert';
import { Badge } from '@/shared/ui/badge';
import { Card, CardContent, CardHeader } from '@/shared/ui/card';

import { useDiagnosticOrderAssignments } from '../hooks/use-diagnostic-assignment';
import { diagnosticOrderTicketLabel } from '../lib/diagnostic-order-ticket';
import type { DiagnosticOrderAssignmentItemDto } from '../types/diagnostic-assignment.types';

interface DiagnosticAssignmentPatientViewProps {
  visitIdOrCode: string;
}

function assignmentPointLabel(order: DiagnosticOrderAssignmentItemDto): string {
  if (!order.assignedServicePointName) return 'Chưa phân điểm thực hiện';
  const room = order.roomCode ?? order.roomName;
  return room ? `${order.assignedServicePointName} — ${room}` : order.assignedServicePointName;
}

/**
 * Khối tra cứu chỉ đọc cho bệnh nhân: điểm thực hiện + thứ tự từng chỉ định CLS.
 * Dữ liệu lấy qua TanStack Query nên tự cập nhật sau khi nhân viên điều phối lại.
 */
export function DiagnosticAssignmentPatientView({
  visitIdOrCode,
}: DiagnosticAssignmentPatientViewProps) {
  const slipQuery = useDiagnosticOrderAssignments(visitIdOrCode, {
    scope: 'patient',
    enabled: Boolean(visitIdOrCode.trim()),
  });

  const slip = slipQuery.data;
  const orders = slip?.orders ?? [];

  return (
    <Card data-testid="patient-diagnostic-assignment-view">
      <CardHeader className="border-b border-border pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-sm font-bold text-navy">Điểm thực hiện & thứ tự cận lâm sàng</div>
            <div className="text-[11px] text-sub">
              Thông tin được cập nhật tự động khi nhân viên điều phối lại chỉ định.
            </div>
          </div>
          {slip && orders.length > 0 && <Badge tone="sky">{orders.length} chỉ định</Badge>}
        </div>
      </CardHeader>
      <CardContent className="space-y-2 pt-3">
        {slipQuery.isPending && (
          <div className="rounded-xl border border-border bg-canvas p-4 text-center text-xs text-sub">
            Đang tải điểm thực hiện cận lâm sàng...
          </div>
        )}

        {slipQuery.isError && (
          <Alert tone="error">
            {getErrorMessage(
              slipQuery.error,
              'Không thể tải điểm thực hiện cận lâm sàng cho lượt khám này.',
            )}
          </Alert>
        )}

        {slip && orders.length === 0 && (
          <div className="rounded-xl border border-border bg-canvas p-4 text-center text-xs text-sub">
            Lượt khám chưa có chỉ định cận lâm sàng.
          </div>
        )}

        {orders.map((order) => (
          <div
            key={order.orderId}
            className="rounded-xl border border-border bg-white p-3 text-xs"
            data-testid={`patient-assignment-order-${order.orderCode}`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-bold text-ink">{order.serviceName}</span>
                <span className="font-mono text-[10px] text-sub">{order.serviceCode}</span>
                {order.requiresFasting && <Badge tone="amber">Nhịn đói</Badge>}
                {order.isDeclined && <Badge tone="rose">Đã từ chối</Badge>}
              </div>
              <span className="font-mono text-[11px] font-semibold text-sub">
                Thứ tự #{order.sequenceNo}
              </span>
            </div>

            <div className="mt-2 grid grid-cols-1 gap-1.5 text-[11px] sm:grid-cols-2">
              <div className="inline-flex items-start gap-1.5">
                <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                <span>
                  <span className="text-sub">Điểm thực hiện: </span>
                  <span className="font-semibold text-ink">{assignmentPointLabel(order)}</span>
                  {order.roomLocation && (
                    <span className="block text-[10px] text-sub">{order.roomLocation}</span>
                  )}
                </span>
              </div>
              <div className="inline-flex items-start gap-1.5">
                <Ticket className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                <span>
                  <span className="text-sub">Số thứ tự: </span>
                  <span className="font-mono font-semibold text-ink">
                    {diagnosticOrderTicketLabel(order.ticketNo, order.queueNumber)}
                  </span>
                  <span className="ml-2 text-sub">{order.statusLabel}</span>
                </span>
              </div>
            </div>

            {order.isDeclined && order.declineReason && (
              <div className="mt-1.5 text-[10px] italic text-rose-700">
                Lý do từ chối: {order.declineReason}
              </div>
            )}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
