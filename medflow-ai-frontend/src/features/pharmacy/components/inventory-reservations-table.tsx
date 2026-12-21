import { Badge } from '@/shared/ui/badge';

import type { PharmacyInventoryReservationItem } from '../types/pharmacy-inventory.types';

interface InventoryReservationsTableProps {
  items: PharmacyInventoryReservationItem[];
}

/** Định dạng HSD "yyyy-MM-dd" → "dd/MM/yyyy". */
function formatBatchExpiry(iso: string | null): string {
  if (!iso) return '—';
  const parts = iso.split('-');
  if (parts.length !== 3) return iso;
  const [year, month, day] = parts;
  return `${day}/${month}/${year}`;
}

/** UTC instant → "HH:mm dd/MM/yyyy" giờ vi-VN. */
function formatInstant(iso: string): string {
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

function resolveReservationStatus(item: PharmacyInventoryReservationItem): {
  label: string;
  tone: 'rose' | 'emerald' | 'amber';
} {
  if (item.isExpired) return { label: 'Quá hạn giữ', tone: 'rose' };
  if (item.isPaidHold) return { label: 'Đã thu tiền', tone: 'emerald' };
  return { label: 'Giữ chờ thu', tone: 'amber' };
}

/** Bảng tồn kho đang giữ chỗ — dữ liệu từ GET /pharmacy/inventory/reservations. */
export function InventoryReservationsTable({ items }: InventoryReservationsTableProps) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-left text-xs">
        <thead>
          <tr className="border-b border-border bg-slate-50/80 text-[11px] font-bold uppercase tracking-wider text-sub">
            <th scope="col" className="px-4 py-3.5">
              Đơn
            </th>
            <th scope="col" className="px-4 py-3.5">
              Bệnh nhân
            </th>
            <th scope="col" className="px-4 py-3.5">
              Thuốc
            </th>
            <th scope="col" className="px-4 py-3.5">
              Lô &amp; HSD lô
            </th>
            <th scope="col" className="px-4 py-3.5 text-right">
              Số lượng
            </th>
            <th scope="col" className="px-4 py-3.5">
              Hết hạn giữ
            </th>
            <th scope="col" className="px-4 py-3.5">
              Trạng thái
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {items.length === 0 ? (
            <tr>
              <td colSpan={7} className="px-5 py-10 text-center text-sub">
                Không có đơn nào đang giữ chỗ tồn kho.
              </td>
            </tr>
          ) : (
            items.map((item) => {
              const status = resolveReservationStatus(item);
              const unit = item.dispensingUnit ? ` ${item.dispensingUnit}` : '';
              return (
                <tr
                  key={item.reservationId}
                  className={`transition-colors hover:bg-slate-50/70 ${
                    item.isExpired ? 'bg-rose-50/40' : ''
                  }`}
                >
                  <td className="px-4 py-3.5">
                    <div className="font-mono font-bold text-primary">{item.prescriptionCode}</div>
                    {item.visitCode ? (
                      <div className="mt-0.5 font-mono text-[11px] text-sub">{item.visitCode}</div>
                    ) : null}
                  </td>
                  <td className="px-4 py-3.5">
                    <div className="font-bold text-navy">{item.patientName}</div>
                    <div className="mt-0.5 font-mono text-[11px] text-sub">
                      {item.patientCode ?? '—'}
                    </div>
                  </td>
                  <td className="px-4 py-3.5">
                    <div className="font-semibold text-ink">{item.medicineName}</div>
                    <div className="mt-0.5 font-mono text-[11px] text-sub">
                      {item.medicineCode ?? '—'}
                    </div>
                  </td>
                  <td className="px-4 py-3.5 whitespace-nowrap">
                    <div className="font-mono font-semibold text-ink">
                      {item.batchNumber ?? '—'}
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] text-sub">
                      HSD {formatBatchExpiry(item.batchExpiryDate)}
                    </div>
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono font-bold text-navy whitespace-nowrap">
                    {item.quantity}
                    {unit}
                  </td>
                  <td className="px-4 py-3.5 whitespace-nowrap">
                    <span
                      className={`font-mono font-semibold ${
                        item.isExpired ? 'text-rose-700' : 'text-ink'
                      }`}
                    >
                      {formatInstant(item.expiresAt)}
                    </span>
                  </td>
                  <td className="px-4 py-3.5">
                    <Badge tone={status.tone}>{status.label}</Badge>
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}
