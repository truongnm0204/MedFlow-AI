import { CreditCard, Pill, QrCode, RefreshCw } from 'lucide-react';
import { useState } from 'react';

import { Alert } from '@/shared/ui/alert';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Card, CardContent, CardFooter, CardHeader } from '@/shared/ui/card';

import type { VisitChargeLine } from '@/features/payment/types/payment.types';
import { formatVnd } from '@/features/payment/utils/payment-format';

import { usePharmacyVisitCharges } from '../hooks/use-pharmacy-charges';
import { MedicineChargeCashModal } from './medicine-charge-cash-modal';
import { MedicineChargeQrModal } from './medicine-charge-qr-modal';

interface MedicineChargePanelProps {
  /** Mã lượt khám (visitCode) của đơn thuốc — dùng cho endpoint charges. */
  visitIdOrCode: string;
  /** Mã đơn thuốc — dùng để làm mới ngữ cảnh bàn giao sau khi thu tiền. */
  rxCode?: string;
  /** Gọi khi kiểm tra lại xác nhận đã hết khoản phải thu (để bước 1 mở khoá bước 2). */
  onPaymentChecked?: () => void;
}

function isPayableMedicineLine(line: VisitChargeLine): boolean {
  if (line.chargeId == null) return false;
  if (line.payable === false) return false;
  if ((line.unitPrice ?? 0) <= 0) return false;

  const settlement = (line.lineSettlementStatus ?? '').toUpperCase();
  if (['PAID', 'WAIVED', 'CANCELLED', 'PAID_NOT_PERFORMED'].includes(settlement)) {
    return false;
  }
  if ((line.paymentStatus ?? '').toUpperCase() === 'PAID') return false;

  const chargeStatus = (line.chargeStatus ?? '').toUpperCase();
  if (chargeStatus === 'CANCELLED' || chargeStatus === 'PAID_NOT_PERFORMED') return false;

  return true;
}

function lineTotal(line: VisitChargeLine): number {
  if (line.unitPrice != null) return line.unitPrice;
  const unit = line.medicineUnitPrice ?? 0;
  const qty = line.quantity ?? 0;
  return unit * qty;
}

function lineName(line: VisitChargeLine): string {
  return line.medicineName?.trim() || line.serviceName?.trim() || `Thuốc #${line.chargeId}`;
}

export function MedicineChargePanel({
  visitIdOrCode,
  rxCode,
  onPaymentChecked,
}: MedicineChargePanelProps) {
  const chargesQuery = usePharmacyVisitCharges(visitIdOrCode, rxCode);
  const [collectMode, setCollectMode] = useState<'cash' | 'qr' | null>(null);

  const data = chargesQuery.data;
  const medicineLines = (data?.charges ?? []).filter((line) => line.chargeType === 'MEDICINE');
  const payableLines = medicineLines.filter(isPayableMedicineLine);
  const payableChargeIds = payableLines
    .map((line) => line.chargeId)
    .filter((id): id is number => id != null);
  const totalDue = payableLines.reduce((sum, line) => sum + lineTotal(line), 0);
  const canCollect = payableChargeIds.length > 0;

  const handleCheckPayment = async (): Promise<boolean> => {
    const result = await chargesQuery.refetch();
    const stillPayable = (result.data?.charges ?? [])
      .filter((line) => line.chargeType === 'MEDICINE')
      .filter(isPayableMedicineLine);
    if (stillPayable.length === 0) {
      setCollectMode(null);
      onPaymentChecked?.();
    }
    return stillPayable.length === 0;
  };

  return (
    <>
      <Card>
        <CardHeader className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-1.5 text-sm font-bold text-ink">
              <Pill className="h-4 w-4 text-primary" aria-hidden="true" />
              <span>Tiền thuốc cần thu tại quầy</span>
            </h2>
            <p className="mt-0.5 text-xs text-sub">
              Thu đủ tiền thuốc trước khi bàn giao. Đơn thuốc chưa thanh toán sẽ bị chặn xuất kho.
            </p>
          </div>
          {canCollect ? (
            <Badge tone="amber">CHƯA THANH TOÁN</Badge>
          ) : (
            <Badge tone="emerald">ĐÃ THANH TOÁN</Badge>
          )}
        </CardHeader>

        <CardContent className="space-y-3">
          {chargesQuery.isPending ? (
            <p role="status" className="py-4 text-center text-xs text-sub">
              Đang tải danh sách tiền thuốc...
            </p>
          ) : chargesQuery.isError ? (
            <div role="alert" className="space-y-3">
              <Alert tone="error">
                {chargesQuery.error instanceof Error
                  ? chargesQuery.error.message
                  : 'Không thể tải danh sách tiền thuốc.'}
              </Alert>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="gap-1.5"
                onClick={() => void chargesQuery.refetch()}
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Thử lại</span>
              </Button>
            </div>
          ) : !canCollect ? (
            <Alert tone="success">Đã thanh toán đủ</Alert>
          ) : (
            <ul className="divide-y divide-border">
              {payableLines.map((line) => (
                <li
                  key={`${line.chargeId}-${line.prescriptionItemId ?? ''}`}
                  className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-ink">{lineName(line)}</p>
                    <p className="mt-0.5 text-xs text-sub">
                      {line.medicineCode ? (
                        <span className="font-mono">{line.medicineCode}</span>
                      ) : null}
                      {line.medicineCode ? ' • ' : null}
                      SL: {line.quantity ?? '—'}
                      {line.medicineUnitPrice != null ? (
                        <> • Đơn giá: {formatVnd(line.medicineUnitPrice)}</>
                      ) : null}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-[11px] uppercase tracking-wide text-sub">Thành tiền</p>
                    <p className="text-sm font-bold text-ink">{formatVnd(lineTotal(line))}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>

        {canCollect ? (
          <CardFooter className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-[11px] uppercase tracking-wide text-sub">
                Tổng tiền thuốc cần thu
              </p>
              <p className="text-lg font-extrabold text-primary">{formatVnd(totalDue)}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="primary"
                size="sm"
                className="gap-1.5"
                onClick={() => setCollectMode('cash')}
              >
                <CreditCard className="h-4 w-4" aria-hidden="true" />
                <span>Thu tiền mặt</span>
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="gap-1.5"
                onClick={() => setCollectMode('qr')}
              >
                <QrCode className="h-4 w-4" aria-hidden="true" />
                <span>Tạo mã QR</span>
              </Button>
            </div>
          </CardFooter>
        ) : null}
      </Card>

      {collectMode === 'cash' ? (
        <MedicineChargeCashModal
          visitIdOrCode={visitIdOrCode}
          rxCode={rxCode}
          chargeIds={payableChargeIds}
          totalDue={totalDue}
          onClose={() => setCollectMode(null)}
          onCheckPayment={handleCheckPayment}
        />
      ) : null}

      {collectMode === 'qr' ? (
        <MedicineChargeQrModal
          visitIdOrCode={visitIdOrCode}
          rxCode={rxCode}
          chargeIds={payableChargeIds}
          totalDue={totalDue}
          chargesQuery={chargesQuery}
          onClose={() => setCollectMode(null)}
          onCheckPayment={handleCheckPayment}
        />
      ) : null}
    </>
  );
}
