import { Badge } from '@/shared/ui/badge';

import type { PharmacyInventoryBatchItem } from '../types/pharmacy-inventory.types';

interface InventoryBatchesTableProps {
  items: PharmacyInventoryBatchItem[];
}

/** Định dạng HSD "yyyy-MM-dd" → "dd/MM/yyyy". */
function formatExpiryDate(iso: string | null): string {
  if (!iso) return '—';
  const parts = iso.split('-');
  if (parts.length !== 3) return iso;
  const [year, month, day] = parts;
  return `${day}/${month}/${year}`;
}

function formatQty(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/\.?0+$/, '');
}

interface BatchStatusMeta {
  label: string;
  tone: 'rose' | 'amber' | 'sky' | 'emerald';
}

function resolveBatchStatus(item: PharmacyInventoryBatchItem): BatchStatusMeta {
  if (item.isExpired) return { label: 'Hết hạn', tone: 'rose' };
  if (item.isBlocked) return { label: 'Đang khóa', tone: 'rose' };
  const days = item.daysUntilExpiry;
  if (days != null && days <= 30) {
    return { label: `Sắp hết hạn (${days}n)`, tone: 'amber' };
  }
  if (days != null && days <= 90) {
    return { label: `Còn ${days} ngày`, tone: 'sky' };
  }
  return { label: 'Còn hạn', tone: 'emerald' };
}

/** Bảng lô thuốc & hạn dùng — dữ liệu từ GET /pharmacy/inventory/batches (FEFO). */
export function InventoryBatchesTable({ items }: InventoryBatchesTableProps) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-left text-xs">
        <thead>
          <tr className="border-b border-border bg-slate-50/80 text-[11px] font-bold uppercase tracking-wider text-sub">
            <th scope="col" className="px-4 py-3.5">
              Thuốc
            </th>
            <th scope="col" className="px-4 py-3.5">
              Số lô
            </th>
            <th scope="col" className="px-4 py-3.5">
              Hạn dùng
            </th>
            <th scope="col" className="px-4 py-3.5 text-right">
              Tồn
            </th>
            <th scope="col" className="px-4 py-3.5 text-right">
              Đang giữ
            </th>
            <th scope="col" className="px-4 py-3.5 text-right">
              Khả dụng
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
                Không có lô thuốc nào khớp với điều kiện lọc hiện tại.
              </td>
            </tr>
          ) : (
            items.map((item) => {
              const status = resolveBatchStatus(item);
              const unit = item.dispensingUnit ? ` ${item.dispensingUnit}` : '';
              return (
                <tr
                  key={item.batchId}
                  className={`transition-colors hover:bg-slate-50/70 ${
                    item.isExpired || item.isBlocked ? 'bg-rose-50/40' : ''
                  }`}
                >
                  <td className="px-4 py-3.5">
                    <div className="font-bold text-navy">{item.medicineName}</div>
                    <div className="mt-0.5 font-mono text-[11px] text-sub">
                      {item.medicineCode ?? '—'}
                      {item.strength ? ` • ${item.strength}` : ''}
                      {item.dosageForm ? ` • ${item.dosageForm}` : ''}
                    </div>
                  </td>
                  <td className="px-4 py-3.5 font-mono font-semibold text-ink">
                    {item.batchNumber ?? '—'}
                  </td>
                  <td className="px-4 py-3.5 whitespace-nowrap">
                    <span
                      className={`font-mono font-semibold ${
                        item.isExpired
                          ? 'text-rose-700'
                          : item.daysUntilExpiry != null && item.daysUntilExpiry <= 30
                            ? 'text-amber-700'
                            : 'text-ink'
                      }`}
                    >
                      {formatExpiryDate(item.expiryDate)}
                    </span>
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono font-semibold text-navy whitespace-nowrap">
                    {formatQty(item.quantityOnHand)}
                    {unit}
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono text-ink whitespace-nowrap">
                    {formatQty(item.reservedQuantity)}
                    {unit}
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono font-bold text-primary whitespace-nowrap">
                    {formatQty(item.availableQuantity)}
                    {unit}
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
