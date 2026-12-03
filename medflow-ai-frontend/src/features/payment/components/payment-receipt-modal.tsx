import { AlertCircle, Printer } from 'lucide-react';
import { useState } from 'react';

import { getErrorMessage } from '@/shared/lib/get-error-message';
import { Alert } from '@/shared/ui/alert';
import { Button } from '@/shared/ui/button';
import { Modal } from '@/shared/ui/modal';
import { Spinner } from '@/shared/ui/spinner';

import { usePaymentReceipt, usePrintPaymentReceipt } from '../hooks/use-payment-receipt';
import { PaymentReceiptCard } from './payment-receipt-card';

interface PaymentReceiptModalProps {
  open: boolean;
  visitCode: string | null;
  paymentIdOrCode: string | null;
  onClose: () => void;
}

const PRINT_STYLE = `@media print {
  @page { size: auto; margin: 12mm; }
  body * { visibility: hidden !important; }
  [role="dialog"], [role="dialog"] * { overflow: visible !important; max-height: none !important; }
  #payment-receipt-print-area, #payment-receipt-print-area * { visibility: visible !important; }
  #payment-receipt-print-area { position: fixed !important; inset: 0 auto auto 0 !important; width: 100% !important; background: #ffffff !important; }
}`;

export function PaymentReceiptModal({
  open,
  visitCode,
  paymentIdOrCode,
  onClose,
}: PaymentReceiptModalProps) {
  const [printError, setPrintError] = useState<string | null>(null);
  const receiptQuery = usePaymentReceipt(visitCode, paymentIdOrCode, open);
  const printMutation = usePrintPaymentReceipt();

  const receipt = printMutation.data ?? receiptQuery.data;

  const handlePrint = async () => {
    setPrintError(null);
    if (!visitCode || !paymentIdOrCode) {
      setPrintError('Thiếu mã lượt khám hoặc mã thanh toán để in biên nhận.');
      return;
    }

    try {
      await printMutation.mutateAsync({ visitCode, paymentIdOrCode });
      window.print();
    } catch (error) {
      setPrintError(getErrorMessage(error, 'Không thể ghi nhận lệnh in biên nhận.'));
    }
  };

  return (
    <Modal open={open} onClose={onClose} maxWidth="max-w-3xl">
      <div className="p-6 print:p-0" aria-label="Xem và in biên nhận thanh toán">
        <style>{PRINT_STYLE}</style>
        <div className="flex items-start justify-between gap-4 border-b border-border pb-4 pr-8 print:hidden">
          <div>
            <h2 className="text-lg font-bold text-navy">Biên nhận thanh toán</h2>
            <p className="mt-0.5 text-xs text-sub">
              Xem và in biên nhận từ sổ thanh toán bất biến. Thao tác in được ghi nhận nhật ký kiểm
              toán.
            </p>
          </div>
        </div>

        {receiptQuery.isPending ? (
          <div
            role="status"
            className="mt-4 flex flex-col items-center justify-center gap-3 rounded-2xl border border-border bg-canvas py-12 text-xs text-sub"
          >
            <Spinner className="h-6 w-6 text-primary" />
            <span className="font-medium">Đang tải biên nhận thanh toán...</span>
          </div>
        ) : receiptQuery.isError ? (
          <div className="mt-4">
            <Alert tone="error">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span>{getErrorMessage(receiptQuery.error)}</span>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => void receiptQuery.refetch()}
                >
                  Thử lại
                </Button>
              </div>
            </Alert>
          </div>
        ) : receipt ? (
          <div className="mt-4">
            <PaymentReceiptCard receipt={receipt} />
          </div>
        ) : null}

        {printError ? (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{printError}</span>
          </div>
        ) : null}

        <div className="mt-5 flex flex-wrap items-center justify-end gap-3 border-t border-border pt-4 print:hidden">
          <Button type="button" variant="secondary" onClick={onClose}>
            Đóng
          </Button>
          <Button
            type="button"
            variant="primary"
            loading={printMutation.isPending}
            disabled={!receipt || printMutation.isPending}
            onClick={() => void handlePrint()}
          >
            <Printer className="h-4 w-4" aria-hidden="true" />
            <span>In biên nhận</span>
          </Button>
        </div>
      </div>
    </Modal>
  );
}
