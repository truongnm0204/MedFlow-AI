import { CheckCircle2, CreditCard, FileText, ScanLine, UserCheck } from 'lucide-react';

import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Card, CardContent, CardHeader } from '@/shared/ui/card';

import type { DispenseConfirmContext } from '../types/dispense-confirm.types';

export interface OrderCodeScanMode {
  expectedCode: string;
  scanValue: string;
  scanConfirmed: boolean;
  error: string | null;
  onChange: (value: string) => void;
  onConfirm: () => void;
}

interface DispenseIdentityVerificationCardProps {
  context: DispenseConfirmContext;
  isIdentityVerified: boolean;
  onToggleIdentityVerified: () => void;
  /** Chế độ chốt của owner: đối chiếu bằng QUÉT MÃ ĐƠN, không bắt CCCD. */
  scanMode?: OrderCodeScanMode;
}

export function DispenseIdentityVerificationCard({
  context,
  isIdentityVerified,
  onToggleIdentityVerified,
  scanMode,
}: DispenseIdentityVerificationCardProps) {
  const { receiver } = context;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-wrap items-center justify-between gap-2 py-3.5">
          <div className="flex items-center gap-2">
            {scanMode ? (
              <ScanLine className="h-4 w-4 text-primary" aria-hidden="true" />
            ) : (
              <UserCheck className="h-4 w-4 text-primary" aria-hidden="true" />
            )}
            <h2 className="text-sm font-bold text-navy">
              {scanMode
                ? '3. Đối chiếu mã đơn & người nhận'
                : '1. Xác minh Đối chiếu Định danh Người Nhận'}
            </h2>
          </div>
          <Badge tone="sky">STT: {context.ticketNo}</Badge>
        </CardHeader>

        <CardContent className="space-y-3 text-xs">
          <div className="grid grid-cols-1 gap-3 rounded-xl border border-border bg-canvas p-3.5 sm:grid-cols-2">
            <div>
              <span className="text-sub">Họ tên bệnh nhân:</span>
              <p className="font-bold text-navy">{receiver.fullName}</p>
              <p className="font-mono text-[11px] text-sub">{receiver.patientCode}</p>
            </div>
            <div>
              {scanMode ? (
                <>
                  <span className="text-sub">Mã đơn cần khớp:</span>
                  <p className="font-mono font-bold text-primary">{scanMode.expectedCode}</p>
                  <p className="text-[11px] text-sub">Lượt khám: {context.visitCode}</p>
                </>
              ) : (
                <>
                  <span className="text-sub">CCCD / VNeID đối chiếu:</span>
                  <p className="font-mono font-bold text-navy">{receiver.identityCard}</p>
                  <p className="text-[11px] text-sub">SĐT: {receiver.phone}</p>
                </>
              )}
            </div>
            <div className="border-t border-slate-200/70 pt-2 sm:col-span-2">
              <span className="text-sub">Người nhận thực tế tại quầy: </span>
              <strong className="text-navy">{receiver.receiverName}</strong>
            </div>
          </div>

          {scanMode && (
            <div className="space-y-2 rounded-xl border border-sky-200 bg-sky-50/60 p-3">
              <label htmlFor="order-scan-input" className="font-bold text-navy">
                Quét mã đơn / nhập mã đơn
              </label>
              <div className="flex flex-wrap gap-2">
                <input
                  id="order-scan-input"
                  type="text"
                  value={scanMode.scanValue}
                  onChange={(event) => scanMode.onChange(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      scanMode.onConfirm();
                    }
                  }}
                  placeholder={`Quét mã đơn, ví dụ ${scanMode.expectedCode}`}
                  aria-invalid={Boolean(scanMode.error)}
                  className="h-9 min-w-0 flex-1 rounded-lg border border-border bg-white px-3 font-mono text-xs text-ink placeholder:text-slate-400 focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                />
                <Button type="button" size="sm" onClick={scanMode.onConfirm}>
                  <ScanLine className="h-4 w-4" aria-hidden="true" />
                  Đối chiếu mã đơn
                </Button>
              </div>
              {scanMode.error && (
                <p role="alert" className="text-[11px] font-semibold text-rose-700">
                  {scanMode.error}
                </p>
              )}
              {scanMode.scanConfirmed && (
                <p className="text-[11px] font-semibold text-emerald-700">
                  Đã khớp mã đơn {scanMode.expectedCode}.
                </p>
              )}
            </div>
          )}

          <label
            className={`flex cursor-pointer items-center gap-2.5 rounded-xl border p-3 text-xs font-bold transition-colors ${
              isIdentityVerified
                ? 'border-emerald-200 bg-emerald-50/70 text-emerald-800'
                : 'border-border bg-canvas text-navy hover:bg-slate-50'
            }`}
          >
            <input
              type="checkbox"
              checked={isIdentityVerified}
              onChange={onToggleIdentityVerified}
              className="h-4 w-4 rounded border-emerald-400 text-emerald-600 focus:ring-emerald-500"
            />
            {isIdentityVerified && (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
            )}
            <span>
              {scanMode ? 'ĐÃ ĐỐI CHIẾU MÃ ĐƠN KHỚP NGƯỜI NHẬN' : 'ĐÃ ĐỐI CHIẾU TRÙNG KHỚP 100%'}
            </span>
          </label>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="py-3.5">
          <div className="flex items-center gap-2">
            <FileText className="h-4 w-4 text-primary" aria-hidden="true" />
            <h2 className="text-sm font-bold text-navy">
              {scanMode ? 'Hồ sơ đơn thuốc' : '2. Hồ sơ Đơn thuốc & Gói cấp phát'}
            </h2>
          </div>
        </CardHeader>

        <CardContent className="space-y-2.5 text-xs">
          <div className="flex justify-between border-b border-slate-100 py-1">
            <span className="text-sub">Mã đơn thuốc:</span>
            <span className="font-mono font-bold text-primary">{context.rxCode}</span>
          </div>
          <div className="flex justify-between border-b border-slate-100 py-1">
            <span className="text-sub">Lượt khám ngoại trú:</span>
            <span className="font-mono font-medium text-ink">{context.visitCode}</span>
          </div>
          <div className="flex justify-between border-b border-slate-100 py-1">
            <span className="text-sub">Bác sĩ chỉ định:</span>
            <span className="font-semibold text-navy">{context.doctorName}</span>
          </div>
          <div className="flex items-center justify-between py-1">
            <span className="flex items-center gap-1 text-sub">
              <CreditCard className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
              Trạng thái thanh toán:
            </span>
            <Badge tone="emerald">{context.totalPaidFormatted}</Badge>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
