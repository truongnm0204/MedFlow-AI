import { AlertCircle, ReceiptText, ShieldCheck } from 'lucide-react';
import { useState, type FormEvent } from 'react';

import { getErrorMessage } from '@/shared/lib/get-error-message';
import { Alert } from '@/shared/ui/alert';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Input } from '@/shared/ui/input';
import { Modal } from '@/shared/ui/modal';

import { useResolvePaymentException } from '../hooks/use-payment-exceptions';
import { resolvePaymentExceptionSchema } from '../schemas/payment-exception.schema';
import {
  REFUND_METHOD_OPTIONS,
  type PaymentExceptionDto,
  paymentExceptionStatusLabel,
  refundMethodLabel,
} from '../types/payment-exception.types';
import { formatPaidAt, formatVnd } from '@/features/payment/utils/payment-format';

interface ResolvePaymentExceptionModalProps {
  open: boolean;
  exception: PaymentExceptionDto | null;
  onClose: () => void;
  onResolved?: (updated: PaymentExceptionDto) => void;
}

type FieldErrors = Partial<Record<'method' | 'refundAmount' | 'receiptCode' | 'note', string>>;

export function ResolvePaymentExceptionModal({
  open,
  exception,
  onClose,
  onResolved,
}: ResolvePaymentExceptionModalProps) {
  const [method, setMethod] = useState('');
  const [refundAmount, setRefundAmount] = useState('');
  const [receiptCode, setReceiptCode] = useState('');
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [apiError, setApiError] = useState<string | null>(null);

  const resolveMutation = useResolvePaymentException();

  if (!exception) return null;

  const resetAndClose = () => {
    setMethod('');
    setRefundAmount('');
    setReceiptCode('');
    setNote('');
    setErrors({});
    setApiError(null);
    resolveMutation.reset();
    onClose();
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setApiError(null);

    const parsed = resolvePaymentExceptionSchema.safeParse({
      method,
      refundAmount,
      receiptCode,
      note,
    });

    if (!parsed.success) {
      const nextErrors: FieldErrors = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path[0];
        if (key === 'method' || key === 'refundAmount' || key === 'receiptCode' || key === 'note') {
          nextErrors[key] = nextErrors[key] ?? issue.message;
        }
      }
      setErrors(nextErrors);
      return;
    }

    setErrors({});
    try {
      const updated = await resolveMutation.mutateAsync({
        idOrCode: exception.exceptionCode,
        body: {
          method: parsed.data.method,
          refundAmount: parsed.data.refundAmount,
          receiptCode: parsed.data.receiptCode,
          note: parsed.data.note?.trim() ? parsed.data.note.trim() : null,
        },
      });
      onResolved?.(updated);
      setMethod('');
      setRefundAmount('');
      setReceiptCode('');
      setNote('');
      onClose();
    } catch (error) {
      setApiError(getErrorMessage(error, 'Không thể ghi nhận hoàn tiền cho ngoại lệ này.'));
    }
  };

  return (
    <Modal open={open} onClose={resetAndClose} maxWidth="max-w-xl">
      <form
        onSubmit={handleSubmit}
        className="max-h-[90vh] space-y-4 overflow-y-auto p-6"
        aria-label="Xử lý ngoại lệ thanh toán"
      >
        <div className="flex items-start justify-between gap-3 pr-8">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-amber-200 bg-amber-50 text-amber-700">
              <ReceiptText className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-base font-bold text-navy">Xử lý ngoại lệ thanh toán</h2>
              <p className="text-xs text-sub">
                Mã ngoại lệ:{' '}
                <span className="font-mono font-semibold text-ink">{exception.exceptionCode}</span>{' '}
                • Trạng thái:{' '}
                <Badge tone={exception.status === 'OPEN' ? 'amber' : 'emerald'}>
                  {paymentExceptionStatusLabel(exception.status)}
                </Badge>
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2 rounded-xl border border-border bg-canvas p-3 text-xs sm:grid-cols-2">
          <div>
            <span className="text-sub">Số tiền ngoại lệ: </span>
            <span className="font-mono font-bold text-ink">{formatVnd(exception.amount)}</span>
          </div>
          <div>
            <span className="text-sub">Lượt khám: </span>
            <span className="font-mono font-semibold text-ink">{exception.visitCode ?? '—'}</span>
          </div>
          <div className="sm:col-span-2">
            <span className="text-sub">Lý do: </span>
            <span className="text-ink">{exception.reason}</span>
          </div>
          {exception.resolutionMethod ? (
            <div className="sm:col-span-2">
              <span className="text-sub">Đã ghi nhận trước đó: </span>
              <span className="text-ink">
                {refundMethodLabel(exception.resolutionMethod)} •{' '}
                {formatVnd(exception.refundAmount)} • {exception.refundReceiptCode ?? '—'} •{' '}
                {formatPaidAt(exception.resolvedAt)}
              </span>
            </div>
          ) : null}
        </div>

        <Alert tone="info">
          <span className="font-semibold">
            Bắt buộc nhập hình thức hoàn tiền, số tiền hoàn và mã chứng từ.
          </span>{' '}
          Hệ thống chỉ ghi nhận chứng từ hoàn tiền và đóng ngoại lệ; không xóa giao dịch gốc.
        </Alert>

        {apiError ? <Alert tone="error">{apiError}</Alert> : null}

        <div>
          <label
            htmlFor="resolve-refund-method"
            className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-sub"
          >
            Hình thức hoàn tiền
          </label>
          <select
            id="resolve-refund-method"
            aria-label="Hình thức hoàn tiền"
            value={method}
            onChange={(event) => setMethod(event.target.value)}
            className="w-full rounded-lg border border-border bg-white px-3 py-2.5 text-sm text-ink focus:border-primary focus:outline-none"
          >
            <option value="">-- Chọn hình thức hoàn tiền --</option>
            {REFUND_METHOD_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          {errors.method ? <p className="mt-1 text-xs text-danger">{errors.method}</p> : null}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Input
            label="Số tiền hoàn (VNĐ)"
            type="number"
            min={1}
            step="any"
            inputMode="decimal"
            placeholder="VD: 120000"
            value={refundAmount}
            onChange={(event) => setRefundAmount(event.target.value)}
            error={errors.refundAmount}
          />
          <Input
            label="Mã chứng từ hoàn tiền"
            placeholder="VD: PT-2026-0001"
            value={receiptCode}
            onChange={(event) => setReceiptCode(event.target.value)}
            error={errors.receiptCode}
          />
        </div>

        <Input
          label="Ghi chú xử lý (tùy chọn)"
          placeholder="VD: Hoàn tiền mặt tại quầy thu ngân"
          value={note}
          onChange={(event) => setNote(event.target.value)}
          error={errors.note}
        />

        <div className="flex items-start gap-2 rounded-xl border border-sky-200 bg-sky-50/70 px-3.5 py-2.5 text-[11px] text-sky-900">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-sky-600" aria-hidden="true" />
          <span>
            Khoản hoàn tiền được ghi nhận trên ngoại lệ. Giao dịch thanh toán gốc và mã tham chiếu
            cổng thanh toán được giữ nguyên để đối soát.
          </span>
        </div>

        {resolveMutation.isError ? (
          <div role="alert" className="flex items-start gap-2 text-xs text-rose-700">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{getErrorMessage(resolveMutation.error)}</span>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-border pt-4">
          <Button type="button" variant="secondary" onClick={resetAndClose}>
            Đóng
          </Button>
          <Button type="submit" variant="primary" loading={resolveMutation.isPending}>
            Xác nhận hoàn tiền
          </Button>
        </div>
      </form>
    </Modal>
  );
}
