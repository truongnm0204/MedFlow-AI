import { ArrowLeft, CheckCircle2, Printer, ShieldCheck } from 'lucide-react';

import { Alert } from '@/shared/ui/alert';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Card, CardContent, CardHeader } from '@/shared/ui/card';

import { DispensingReceiptCard } from '../components/dispensing-receipt-card';
import type { DispensingResultDetail } from '../types/dispensing-result.types';
import type { PreparePrescriptionContext } from '../types/prepare-medicine.types';

interface StepConfirmDispenseProps {
  context: PreparePrescriptionContext;
  receipt: DispensingResultDetail | null;
  canDispense: boolean;
  disabledReason: string | null;
  isSubmitting: boolean;
  errorMessage: string | null;
  onBack: () => void;
  onConfirm: () => void;
  onPrint: () => void;
  onNextOrder: () => void;
}

/** Bước 4 — xác nhận phát TOÀN BỘ đơn (không phát từng phần), in phiếu, chuyển đơn kế. */
export function StepConfirmDispense({
  context,
  receipt,
  canDispense,
  disabledReason,
  isSubmitting,
  errorMessage,
  onBack,
  onConfirm,
  onPrint,
  onNextOrder,
}: StepConfirmDispenseProps) {
  if (receipt) {
    return (
      <div className="space-y-4">
        <Alert tone="success">
          <span className="flex items-center gap-1.5 font-bold">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            Đã cấp phát đủ toàn bộ đơn {receipt.rxCode}. Hệ thống đã chuyển đơn sang "Đã phát".
          </span>
        </Alert>
        <div id="dispense-receipt-print">
          <DispensingReceiptCard detail={receipt} />
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 rounded-2xl border border-border bg-white px-4 py-3">
          <Button type="button" variant="secondary" onClick={onPrint}>
            <Printer className="h-4 w-4" aria-hidden="true" />
            In phiếu cấp phát
          </Button>
          <Button type="button" onClick={onNextOrder}>
            Đơn kế tiếp
          </Button>
        </div>
      </div>
    );
  }

  const blocked = !canDispense || Boolean(disabledReason);

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-wrap items-center justify-between gap-2 py-3.5">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-600" aria-hidden="true" />
            <h2 className="text-sm font-bold text-navy">4. Xác nhận phát thuốc</h2>
          </div>
          <Badge tone={blocked ? 'amber' : 'emerald'}>
            {blocked ? 'Chưa đủ điều kiện' : 'Sẵn sàng phát'}
          </Badge>
        </CardHeader>
        <CardContent className="space-y-3 text-xs">
          <div className="rounded-xl border border-border bg-canvas p-3.5">
            <p className="font-bold text-navy">{context.patientName}</p>
            <p className="font-mono text-[11px] text-sub">
              {context.patientCode} • Đơn {context.rxCode} • Lượt khám {context.visitCode}
            </p>
            <p className="mt-1 text-[11px] font-semibold text-emerald-700">
              Tất cả {context.items.length} khoản thuốc được phát đủ 100% — không phát từng phần.
            </p>
          </div>

          <Alert tone={blocked ? 'warning' : 'info'}>
            {blocked
              ? `Chưa thể xác nhận phát: ${disabledReason || 'đơn chưa đủ điều kiện cấp phát'}.`
              : 'Kiểm tra lần cuối số lượng, lô và người nhận trước khi xác nhận. Sau khi xác nhận, tồn kho bị trừ và đơn không thể hoàn tác.'}
          </Alert>

          {errorMessage && <Alert tone="error">{errorMessage}</Alert>}

          <ul className="divide-y divide-border rounded-xl border border-border">
            {context.items.map((item) => (
              <li key={item.id} className="flex items-center justify-between gap-2 px-3 py-2.5">
                <span className="font-semibold text-ink">
                  0{item.orderIndex}. {item.drugName}
                </span>
                <span className="font-mono text-[11px] text-sub">
                  Lô {item.selectedBatchCode || '—'} • {item.pickedQty}/{item.prescribedQty}{' '}
                  {item.unit}
                </span>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border bg-white px-4 py-3">
        <Button type="button" variant="secondary" onClick={onBack}>
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Quay lại tư vấn
        </Button>
        <Button
          type="button"
          onClick={onConfirm}
          disabled={blocked || isSubmitting}
          loading={isSubmitting}
        >
          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
          Xác nhận phát thuốc
        </Button>
      </div>
    </div>
  );
}
