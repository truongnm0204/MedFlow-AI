import { BellRing, BellOff, CheckCircle2, FileX2, RefreshCw } from 'lucide-react';
import { useState } from 'react';

import { useDiagnosticOrderAssignments } from '@/features/diagnostic/hooks/use-diagnostic-assignment';
import type { DiagnosticOrderAssignmentItemDto } from '@/features/diagnostic/types/diagnostic-assignment.types';
import { getErrorMessage } from '@/shared/lib/get-error-message';
import { orderStatusLabel, selectionStatusLabel } from '@/shared/lib/status-label';
import { Alert } from '@/shared/ui/alert';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Modal } from '@/shared/ui/modal';
import { toast } from '@/shared/ui/toast';

import { useReceptionDeclineDiagnosticOrder } from '../hooks/use-diagnostic-decline';
import type { DeclineDiagnosticOrderByReceptionResponse } from '../types/diagnostic-decline.types';

interface DiagnosticDeclineRecordModalProps {
  open: boolean;
  visitIdOrCode: string | null;
  patientName?: string | null;
  onClose: () => void;
  onRecorded?: (result: DeclineDiagnosticOrderByReceptionResponse) => void;
}

function isDeclinableOrder(order: DiagnosticOrderAssignmentItemDto): boolean {
  if (order.isDeclined || order.isExecuted) return false;
  if (order.selectionStatus?.toUpperCase() === 'DECLINED') return false;
  const status = order.status.toUpperCase();
  return status === 'ORDERED' || status === 'CONFIRMED';
}

export function DiagnosticDeclineRecordModal({
  open,
  visitIdOrCode,
  patientName,
  onClose,
  onRecorded,
}: DiagnosticDeclineRecordModalProps) {
  const slipQuery = useDiagnosticOrderAssignments(visitIdOrCode, {
    scope: 'visit',
    enabled: open,
  });
  const declineMutation = useReceptionDeclineDiagnosticOrder();

  const [activeOrderCode, setActiveOrderCode] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<DeclineDiagnosticOrderByReceptionResponse | null>(
    null,
  );

  const declinableOrders = (slipQuery.data?.orders ?? []).filter(isDeclinableOrder);
  const slip = slipQuery.data;
  const resolvedPatientName = patientName?.trim() || slip?.patientName || 'Bệnh nhân';

  const handleClose = () => {
    setActiveOrderCode(null);
    setReason('');
    setValidationError(null);
    setLastResult(null);
    declineMutation.reset();
    onClose();
  };

  const handleRecord = async (order: DiagnosticOrderAssignmentItemDto) => {
    setValidationError(null);
    const trimmed = reason.trim();
    if (!trimmed) {
      setValidationError('Vui lòng nhập lý do bệnh nhân từ chối chỉ định cận lâm sàng.');
      return;
    }

    try {
      const response = await declineMutation.mutateAsync({
        visitIdOrCode: visitIdOrCode?.trim() ?? '',
        orderIdOrCode: order.orderCode,
        payload: { reason: trimmed },
      });
      setLastResult(response);
      setActiveOrderCode(null);
      setReason('');
      onRecorded?.(response);
    } catch (error) {
      const message = getErrorMessage(
        error,
        'Không thể ghi nhận từ chối chỉ định. Vui lòng thử lại.',
      );
      setValidationError(message);
      // Toast sống ngoài vòng đời modal — realtime refetch unmount không nuốt lỗi.
      toast.error(message);
    }
  };

  return (
    <Modal open={open && Boolean(visitIdOrCode)} onClose={handleClose} maxWidth="max-w-3xl">
      <div
        className="max-h-[90vh] space-y-4 overflow-y-auto p-6"
        data-testid="decline-record-modal"
      >
        <div className="border-b border-border pb-4 pr-8">
          <h2 className="text-lg font-bold text-navy">Ghi nhận bệnh nhân từ chối chỉ định CLS</h2>
          <p className="mt-0.5 text-xs text-sub">
            {resolvedPatientName}
            {slip ? ` • Lượt khám ` : ''}
            {slip && <span className="font-mono font-semibold text-ink">{slip.visitCode}</span>} —
            Tiếp đón chỉ ghi nhận từ chối và lý do, không hủy chỉ định của bác sĩ.
          </p>
        </div>

        {lastResult && (
          <Alert tone="success">
            <div className="space-y-1 text-xs" data-testid="decline-result">
              <div className="flex items-center gap-1.5 font-bold">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                <span>
                  {lastResult.refusalRecorded
                    ? `Đã ghi nhận từ chối chỉ định ${lastResult.orderCode}`
                    : `Đã xử lý từ chối chỉ định ${lastResult.orderCode}`}
                </span>
              </div>
              <div
                className="inline-flex items-center gap-1.5 font-semibold"
                data-testid="decline-doctor-notified"
              >
                {lastResult.doctorNotified ? (
                  <>
                    <BellRing className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Đã thông báo bác sĩ</span>
                  </>
                ) : (
                  <>
                    <BellOff className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Chưa thông báo bác sĩ</span>
                  </>
                )}
              </div>
              <div className="text-[11px] text-emerald-900">
                Trạng thái chỉ định: {orderStatusLabel(lastResult.orderStatus)} • Lựa chọn:{' '}
                {selectionStatusLabel(lastResult.selectionStatus)}
                {lastResult.wasAlreadyPaid ? ' • Đã thanh toán trước đó' : ''}
              </div>
            </div>
          </Alert>
        )}

        {validationError && (
          <Alert tone="error">
            <span data-testid="decline-error">{validationError}</span>
          </Alert>
        )}

        {slipQuery.isPending && (
          <div className="rounded-2xl border border-border bg-canvas p-8 text-center text-xs font-medium text-sub">
            Đang tải danh sách chỉ định cận lâm sàng...
          </div>
        )}

        {slipQuery.isError && (
          <Alert tone="error">
            {getErrorMessage(
              slipQuery.error,
              'Không thể tải phiếu chỉ định cận lâm sàng của lượt khám.',
            )}
          </Alert>
        )}

        {slipQuery.data && (
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-sub">
              {declinableOrders.length} chỉ định có thể ghi nhận từ chối
            </span>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              loading={slipQuery.isFetching}
              onClick={() => void slipQuery.refetch()}
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Làm mới</span>
            </Button>
          </div>
        )}

        {slipQuery.data && declinableOrders.length === 0 && (
          <div className="rounded-xl border border-border bg-canvas p-4 text-center text-xs text-sub">
            Không còn chỉ định cận lâm sàng nào có thể ghi nhận từ chối cho lượt khám này.
          </div>
        )}

        <div className="space-y-2.5">
          {declinableOrders.map((order) => {
            const isActive = activeOrderCode === order.orderCode;
            return (
              <div
                key={order.orderId}
                className="rounded-xl border border-border bg-white p-3.5 text-xs"
                data-testid={`decline-order-${order.orderCode}`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-bold text-ink">{order.serviceName}</span>
                      <span className="font-mono text-[10px] text-sub">{order.serviceCode}</span>
                      {order.requiresFasting && <Badge tone="amber">Nhịn đói</Badge>}
                      {order.requiredForConclusion && <Badge tone="sky">Bắt buộc kết luận</Badge>}
                    </div>
                    <div className="mt-1 text-[11px] text-sub">
                      Thứ tự #{order.sequenceNo} • Điểm thực hiện:{' '}
                      <span className="font-semibold text-ink">
                        {order.assignedServicePointName ?? 'Chưa phân điểm'}
                      </span>
                      {order.roomCode ? ` — ${order.roomCode}` : ''} • {order.statusLabel}
                    </div>
                  </div>

                  {!isActive && (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      data-testid={`decline-order-trigger-${order.orderCode}`}
                      onClick={() => {
                        setActiveOrderCode(order.orderCode);
                        setReason('');
                        setValidationError(null);
                      }}
                    >
                      <FileX2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Ghi nhận từ chối</span>
                    </Button>
                  )}
                </div>

                {isActive && (
                  <div className="mt-3 space-y-2 rounded-xl border border-rose-200 bg-rose-50/60 p-3">
                    <label
                      htmlFor={`decline-reason-${order.orderCode}`}
                      className="block text-[11px] font-semibold text-navy"
                    >
                      Lý do bệnh nhân từ chối <span className="text-rose-600">*</span>
                    </label>
                    <textarea
                      id={`decline-reason-${order.orderCode}`}
                      aria-label={`Lý do từ chối ${order.serviceName}`}
                      data-testid={`decline-reason-input-${order.orderCode}`}
                      rows={2}
                      value={reason}
                      disabled={declineMutation.isPending}
                      onChange={(event) => setReason(event.target.value)}
                      placeholder="VD: Bệnh nhân không đồng ý thực hiện dịch vụ, xin về..."
                      className="w-full rounded-lg border border-border bg-white p-2 text-xs text-ink placeholder:text-sub focus:border-primary focus:outline-none disabled:opacity-60"
                    />
                    <div className="flex items-center justify-end gap-2">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          setActiveOrderCode(null);
                          setReason('');
                          setValidationError(null);
                        }}
                      >
                        Bỏ nhập
                      </Button>
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        data-testid={`decline-submit-${order.orderCode}`}
                        loading={declineMutation.isPending}
                        onClick={() => void handleRecord(order)}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Ghi nhận từ chối</span>
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="flex justify-end border-t border-border pt-4">
          <Button type="button" variant="secondary" onClick={handleClose}>
            Đóng
          </Button>
        </div>
      </div>
    </Modal>
  );
}
