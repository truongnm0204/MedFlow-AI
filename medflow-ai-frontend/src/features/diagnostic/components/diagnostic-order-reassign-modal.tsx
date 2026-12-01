import { ArrowRightLeft, CheckCircle2, MoveRight } from 'lucide-react';
import { useMemo, useState } from 'react';

import { getErrorMessage } from '@/shared/lib/get-error-message';
import { queueStatusLabel } from '@/shared/lib/status-label';
import { Alert } from '@/shared/ui/alert';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Modal } from '@/shared/ui/modal';

import { useReassignDiagnosticOrder } from '../hooks/use-diagnostic-order-review';
import { reassignDiagnosticOrderSchema } from '../schemas/diagnostic-order-review.schema';
import type {
  DiagnosticOrderReviewItemDto,
  DiagnosticServicePointOptionDto,
  ReassignDiagnosticOrderResponseDto,
} from '../types/diagnostic.types';

interface DiagnosticOrderReassignModalProps {
  open: boolean;
  order: DiagnosticOrderReviewItemDto | null;
  availableServicePoints: DiagnosticServicePointOptionDto[];
  onClose: () => void;
  onReassigned?: (result: ReassignDiagnosticOrderResponseDto) => void;
}

export function DiagnosticOrderReassignModal({
  open,
  order,
  availableServicePoints,
  onClose,
  onReassigned,
}: DiagnosticOrderReassignModalProps) {
  const reassignMutation = useReassignDiagnosticOrder();
  const [selectedServicePointId, setSelectedServicePointId] = useState<number | ''>('');
  const [reason, setReason] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [result, setResult] = useState<ReassignDiagnosticOrderResponseDto | null>(null);

  const compatibleServicePoints = useMemo(() => {
    if (!order) return [];
    const matched = availableServicePoints.filter(
      (sp) => sp.isActive && sp.isRoomActive && (!sp.serviceId || sp.serviceId === order.serviceId),
    );
    return matched.length > 0
      ? matched
      : availableServicePoints.filter((sp) => sp.isActive && sp.isRoomActive);
  }, [availableServicePoints, order]);

  const chosenServicePoint = compatibleServicePoints.find(
    (sp) => sp.servicePointId === Number(selectedServicePointId),
  );

  const handleClose = () => {
    setSelectedServicePointId('');
    setReason('');
    setValidationError(null);
    setResult(null);
    reassignMutation.reset();
    onClose();
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!order) return;
    setValidationError(null);

    const parsed = reassignDiagnosticOrderSchema.safeParse({
      targetServicePointId: selectedServicePointId === '' ? 0 : Number(selectedServicePointId),
      targetRoomId: chosenServicePoint?.roomId ?? null,
      reason,
    });

    if (!parsed.success) {
      setValidationError(parsed.error.issues[0]?.message ?? 'Dữ liệu điều phối lại không hợp lệ.');
      return;
    }

    try {
      const response = await reassignMutation.mutateAsync({
        idOrCode: order.orderCode,
        payload: {
          targetServicePointId: parsed.data.targetServicePointId,
          targetRoomId: parsed.data.targetRoomId ?? null,
          reason: parsed.data.reason,
        },
      });
      setResult(response);
      onReassigned?.(response);
    } catch (error) {
      setValidationError(
        getErrorMessage(error, 'Không thể điều phối lại phiếu chỉ định. Vui lòng thử lại.'),
      );
    }
  };

  return (
    <Modal open={open && Boolean(order)} onClose={handleClose} maxWidth="max-w-xl">
      <form
        onSubmit={(event) => void handleSubmit(event)}
        className="max-h-[90vh] space-y-4 overflow-y-auto p-6"
        data-testid="reassign-modal"
      >
        <div className="border-b border-border pb-4 pr-8">
          <h2 className="text-lg font-bold text-navy">Điều phối lại phiếu chỉ định cận lâm sàng</h2>
          <p className="mt-0.5 text-xs text-sub">
            {order?.orderCode} • {order?.serviceName} • Lượt khám{' '}
            <span className="font-mono font-semibold text-ink">{order?.visitCode}</span>
          </p>
        </div>

        {order && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-canvas px-3.5 py-2.5 text-[11px] text-sub">
            <span className="font-semibold text-navy">Điểm thực hiện hiện tại:</span>
            <span>
              {order.servicePointName ?? 'Chưa gán điểm phục vụ'}
              {order.roomCode ? ` — ${order.roomCode}` : ''}
            </span>
            {order.queueNumber != null && (
              <Badge tone="sky">STT hiện tại: {order.queueNumber}</Badge>
            )}
          </div>
        )}

        {validationError && (
          <Alert tone="error">
            <span data-testid="reassign-error">{validationError}</span>
          </Alert>
        )}

        {result && (
          <Alert tone="success">
            <div className="space-y-1 text-xs" data-testid="reassign-result">
              <div className="flex items-center gap-1.5 font-bold">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                <span>Đã điều phối lại phiếu chỉ định {result.orderCode}</span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span>{result.previousServicePointName ?? 'Điểm cũ'}</span>
                <MoveRight className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="font-semibold text-emerald-900">
                  {result.assignedServicePointName ?? 'Điểm mới'}
                </span>
              </div>
              <div>
                Phòng: <span className="font-mono font-semibold">{result.roomCode ?? '--'}</span>{' '}
                {result.roomName ? `(${result.roomName})` : ''} • Thứ tự mới:{' '}
                <span className="font-mono font-bold">{result.sequenceNo ?? 'Đang cập nhật'}</span>
                {result.queueStatus
                  ? ` • Trạng thái hàng đợi: ${queueStatusLabel(result.queueStatus)}`
                  : ''}
              </div>
            </div>
          </Alert>
        )}

        <div>
          <label
            htmlFor="reassign-service-point"
            className="block text-[11px] font-semibold text-navy"
          >
            Điểm phục vụ đích <span className="text-rose-600">*</span>
          </label>
          <select
            id="reassign-service-point"
            aria-label="Điểm phục vụ đích"
            data-testid="reassign-service-point-select"
            value={selectedServicePointId}
            disabled={reassignMutation.isPending}
            onChange={(event) =>
              setSelectedServicePointId(event.target.value ? Number(event.target.value) : '')
            }
            className="mt-1 h-9 w-full rounded-lg border border-border bg-white px-2.5 text-xs text-ink focus:border-primary focus:outline-none disabled:opacity-60"
          >
            <option value="">-- Chọn điểm phục vụ --</option>
            {compatibleServicePoints.map((sp) => (
              <option key={sp.servicePointId} value={sp.servicePointId}>
                {sp.roomCode ? `${sp.roomCode} — ` : ''}
                {sp.name}
              </option>
            ))}
          </select>
        </div>

        {chosenServicePoint && (
          <div className="rounded-lg border border-sky-100 bg-sky-50/70 px-3 py-2 text-[11px] text-sky-900">
            Phòng thực hiện:{' '}
            <span className="font-mono font-semibold">{chosenServicePoint.roomCode ?? '--'}</span>{' '}
            {chosenServicePoint.roomName ? `(${chosenServicePoint.roomName})` : ''}
            {chosenServicePoint.roomLocation ? ` • ${chosenServicePoint.roomLocation}` : ''}
          </div>
        )}

        <div>
          <label htmlFor="reassign-reason" className="block text-[11px] font-semibold text-navy">
            Lý do điều phối lại <span className="text-rose-600">*</span>
          </label>
          <textarea
            id="reassign-reason"
            aria-label="Lý do điều phối lại"
            data-testid="reassign-reason-input"
            rows={3}
            value={reason}
            disabled={reassignMutation.isPending}
            onChange={(event) => setReason(event.target.value)}
            placeholder="VD: Phòng thực hiện hiện tại quá tải, chuyển sang điểm phục vụ còn trống..."
            className="mt-1 w-full rounded-lg border border-border bg-white p-2 text-xs text-ink placeholder:text-sub focus:border-primary focus:outline-none disabled:opacity-60"
          />
          {reason.trim().length === 0 && validationError && (
            <p
              className="mt-1 text-[11px] font-semibold text-rose-600"
              data-testid="reassign-reason-error"
            >
              Lý do điều phối lại là bắt buộc.
            </p>
          )}
          <p className="mt-1 text-[10px] text-sub">Tối đa 500 ký tự.</p>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-4">
          <Button type="button" variant="secondary" onClick={handleClose}>
            Đóng
          </Button>
          <Button
            type="submit"
            variant="primary"
            loading={reassignMutation.isPending}
            disabled={reassignMutation.isPending}
            data-testid="reassign-submit"
          >
            <ArrowRightLeft className="h-4 w-4" aria-hidden="true" />
            <span>Xác nhận điều phối lại</span>
          </Button>
        </div>
      </form>
    </Modal>
  );
}
