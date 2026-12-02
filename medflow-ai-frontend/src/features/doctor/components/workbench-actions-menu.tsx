import {
  Ban,
  ChevronDown,
  History,
  ArrowRightLeft,
  Printer,
  QrCode,
  RefreshCw,
  UserRoundX,
  Users,
} from 'lucide-react';
import { useId, useState } from 'react';

import { STEP_NO_DATA_REASON } from '../utils/workbench-step';

export interface WorkbenchActionsMenuProps {
  onViewHistory: () => void;
  onPrintOrders: () => void;
  onOpenPaymentQr: () => void;
  onCallNext: () => void;
  onClinicalRecovery: () => void;
  canCallNext: boolean;
  callNextDisabledReason?: string | null;
  callNextBusy?: boolean;
}

const itemClass =
  'flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-semibold text-ink transition-colors hover:bg-canvas disabled:cursor-not-allowed disabled:opacity-50';

/**
 * Menu "Khác": mọi việc phụ của ca. Hành động chưa có API hiển thị khoá kèm câu chung,
 * không tự bịa lý do nghiệp vụ.
 */
export function WorkbenchActionsMenu({
  onViewHistory,
  onPrintOrders,
  onOpenPaymentQr,
  onCallNext,
  onClinicalRecovery,
  canCallNext,
  callNextDisabledReason,
  callNextBusy = false,
}: WorkbenchActionsMenuProps) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const reasonId = useId();
  const gateReason = callNextDisabledReason?.trim() || STEP_NO_DATA_REASON;

  const run = (action: () => void) => {
    setOpen(false);
    action();
  };

  return (
    <div className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((value) => !value)}
        className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-white px-3 py-2 text-xs font-semibold text-navy transition-colors hover:bg-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
      >
        Khác
        <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
      </button>

      {open ? (
        <>
          <button
            type="button"
            aria-label="Đóng menu Khác"
            className="fixed inset-0 z-30 cursor-default"
            onClick={() => setOpen(false)}
          />
          <div
            id={menuId}
            role="menu"
            aria-label="Việc phụ của ca khám"
            className="absolute right-0 z-40 mt-1 w-64 rounded-xl border border-border bg-white p-1.5 shadow-lg"
          >
            <button
              type="button"
              role="menuitem"
              className={itemClass}
              onClick={() => run(onViewHistory)}
            >
              <History className="h-4 w-4 text-sub" aria-hidden="true" />
              Xem lịch sử khám
            </button>
            <button
              type="button"
              role="menuitem"
              className={itemClass}
              onClick={() => run(onPrintOrders)}
            >
              <Printer className="h-4 w-4 text-sub" aria-hidden="true" />
              In phiếu chỉ định CLS
            </button>
            <button
              type="button"
              role="menuitem"
              className={itemClass}
              onClick={() => run(onOpenPaymentQr)}
            >
              <QrCode className="h-4 w-4 text-sub" aria-hidden="true" />
              Mã QR thanh toán CLS
            </button>
            <button
              type="button"
              role="menuitem"
              className={itemClass}
              disabled={!canCallNext || callNextBusy}
              title={!canCallNext ? gateReason : undefined}
              aria-describedby={!canCallNext ? reasonId : undefined}
              onClick={() => run(onCallNext)}
            >
              <Users className="h-4 w-4 text-sub" aria-hidden="true" />
              {callNextBusy ? 'Đang gọi bệnh nhân...' : 'Gọi bệnh nhân kế tiếp'}
            </button>
            <button
              type="button"
              role="menuitem"
              className={itemClass}
              onClick={() => run(onClinicalRecovery)}
            >
              <RefreshCw className="h-4 w-4 text-sub" aria-hidden="true" />
              Phục hồi phiên khám
            </button>

            <div className="my-1 border-t border-border" />
            <p id={reasonId} className="px-3 pb-1 pt-1.5 text-[10px] leading-relaxed text-sub">
              {STEP_NO_DATA_REASON} cho các thao tác chưa có API:
            </p>
            {[
              { label: 'Qua lượt', icon: UserRoundX },
              { label: 'Huỷ lượt khám', icon: Ban },
              { label: 'Chuyển phòng', icon: ArrowRightLeft },
            ].map(({ label, icon: Icon }) => (
              <button
                key={label}
                type="button"
                role="menuitem"
                disabled
                aria-describedby={reasonId}
                className={itemClass}
              >
                <Icon className="h-4 w-4 text-sub" aria-hidden="true" />
                {label}
              </button>
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}
