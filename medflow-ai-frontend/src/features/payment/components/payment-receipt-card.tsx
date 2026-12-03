import { Building2, CreditCard, Printer, ReceiptText, UserRound } from 'lucide-react';

import { formatPaidAt, formatVnd } from '../utils/payment-format';
import { type PaymentReceiptDto, chargeTypeLabel } from '../types/payment-receipt.types';

interface PaymentReceiptCardProps {
  receipt: PaymentReceiptDto;
}

export function PaymentReceiptCard({ receipt }: PaymentReceiptCardProps) {
  return (
    <article
      id="payment-receipt-print-area"
      aria-label="Biên nhận thanh toán"
      className="rounded-2xl border border-border bg-white p-5 shadow-sm print:border-0 print:p-0 print:shadow-none"
    >
      <div className="mb-4 hidden border-b border-slate-300 pb-2 text-center print:block">
        <p className="text-[11px] font-bold uppercase tracking-widest text-sub">
          MẪU BIÊN NHẬN THU TIỀN NGOẠI TRÚ
        </p>
      </div>
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
        <div className="flex items-start gap-3">
          <div
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary text-white"
            aria-hidden="true"
          >
            <Building2 className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <p className="text-xs font-extrabold uppercase tracking-wide text-navy">
              {receipt.hospitalName ?? 'Cơ sở y tế MedFlow'}
            </p>
            <p className="text-[11px] text-sub">
              Mã CSYT:{' '}
              <span className="font-mono font-semibold">{receipt.hospitalCode ?? '—'}</span>
              {receipt.externalReference ? (
                <>
                  {' '}
                  • Tham chiếu:{' '}
                  <span className="font-mono font-semibold">{receipt.externalReference}</span>
                </>
              ) : null}
            </p>
          </div>
        </div>
        <div className="text-right">
          <p className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-primary">
            <ReceiptText className="h-4 w-4" aria-hidden="true" />
            Biên nhận thanh toán
          </p>
          <p className="mt-1 font-mono text-sm font-extrabold text-ink">{receipt.receiptNumber}</p>
          <p className="text-[11px] text-sub">
            Loại: <span className="font-semibold text-ink">{receipt.receiptKind}</span>
          </p>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-3 rounded-xl border border-border bg-canvas p-4 text-xs sm:grid-cols-2">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-wider text-sub">Người bệnh</p>
          <p className="mt-0.5 inline-flex items-center gap-1.5 text-sm font-bold uppercase text-navy">
            <UserRound className="h-4 w-4 text-primary" aria-hidden="true" />
            {receipt.patientName ?? '—'}
          </p>
          <p className="mt-0.5 text-sub">
            Mã bệnh nhân:{' '}
            <span className="font-mono font-semibold text-ink">{receipt.patientCode ?? '—'}</span>
          </p>
        </div>
        <div className="sm:text-right">
          <p className="text-[10px] font-bold uppercase tracking-wider text-sub">Lượt khám</p>
          <p className="mt-0.5 font-mono text-sm font-bold text-ink">{receipt.visitCode ?? '—'}</p>
          <p className="mt-0.5 text-sub">
            Phát hành:{' '}
            <span className="font-mono font-semibold text-ink">
              {formatPaidAt(receipt.issuedAt)}
            </span>
          </p>
        </div>
      </div>

      <div className="mt-4 overflow-x-auto rounded-xl border border-border">
        <table className="w-full text-left text-xs" aria-label="Chi tiết khoản phí biên nhận">
          <thead className="border-b border-border bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-sub">
            <tr>
              <th className="px-3 py-2.5">Khoản phí</th>
              <th className="px-3 py-2.5">Mã dịch vụ</th>
              <th className="px-3 py-2.5">Loại</th>
              <th className="px-3 py-2.5 text-right">Số tiền</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {receipt.lines.length === 0 ? (
              <tr>
                <td colSpan={4} className="px-3 py-6 text-center text-sub">
                  Không có dòng khoản phí trên biên nhận.
                </td>
              </tr>
            ) : (
              receipt.lines.map((line, index) => (
                <tr key={`${line.visitChargeId ?? 'line'}-${index}`}>
                  <td className="px-3 py-2.5 font-semibold text-ink">
                    {line.serviceName ?? line.serviceCode ?? `Khoản phí #${index + 1}`}
                  </td>
                  <td className="px-3 py-2.5 font-mono text-sub">{line.serviceCode ?? '—'}</td>
                  <td className="px-3 py-2.5 text-sub">{chargeTypeLabel(line.chargeType)}</td>
                  <td className="px-3 py-2.5 text-right font-mono font-semibold text-ink">
                    {formatVnd(line.amount)}
                  </td>
                </tr>
              ))
            )}
          </tbody>
          <tfoot className="border-t border-border bg-emerald-50/70">
            <tr>
              <td
                colSpan={3}
                className="px-3 py-3 text-right text-xs font-bold uppercase text-emerald-900"
              >
                Tổng thanh toán
              </td>
              <td className="px-3 py-3 text-right font-mono text-base font-extrabold text-emerald-900">
                {formatVnd(receipt.totalAmount)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-3 text-xs sm:grid-cols-3">
        <div className="rounded-xl border border-border p-3">
          <p className="text-[10px] font-bold uppercase tracking-wider text-sub">Hình thức</p>
          <p className="mt-0.5 inline-flex items-center gap-1.5 font-semibold text-ink">
            <CreditCard className="h-4 w-4 text-primary" aria-hidden="true" />
            {receipt.paymentMethodLabel ?? receipt.paymentMethod ?? '—'}
          </p>
        </div>
        <div className="rounded-xl border border-border p-3">
          <p className="text-[10px] font-bold uppercase tracking-wider text-sub">Thu ngân</p>
          <p className="mt-0.5 font-semibold text-ink">{receipt.collectedByStaffName ?? '—'}</p>
        </div>
        <div className="rounded-xl border border-border p-3">
          <p className="text-[10px] font-bold uppercase tracking-wider text-sub">Tiền tệ</p>
          <p className="mt-0.5 font-mono font-semibold text-ink">{receipt.currency}</p>
        </div>
      </div>

      <div className="mt-4 hidden justify-between gap-8 px-4 pt-4 text-center text-xs text-ink print:flex">
        <div className="w-44">
          <p className="font-semibold">Người nộp tiền</p>
          <p className="mt-0.5 text-[11px] text-sub">(Ký, ghi rõ họ tên)</p>
        </div>
        <div className="w-44">
          <p className="font-semibold">Thu ngân lập phiếu</p>
          <p className="mt-0.5 text-[11px] text-sub">(Ký, ghi rõ họ tên)</p>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-200 bg-sky-50/70 px-3.5 py-2.5 text-[11px] text-sky-900">
        <span className="inline-flex items-center gap-1.5">
          <Printer className="h-3.5 w-3.5" aria-hidden="true" />
          Biên nhận được lập từ sổ thanh toán và phân bổ khoản phí của lượt khám.
        </span>
        <span className="font-mono">Payment #{receipt.paymentId}</span>
      </div>
    </article>
  );
}
