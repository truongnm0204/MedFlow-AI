import { CheckCircle2, Printer } from 'lucide-react';
import { useState } from 'react';

import { getErrorMessage } from '@/shared/lib/get-error-message';
import { buildPrintAreaStyle, printArea, usePrintHotkey } from '@/shared/lib/print-area';
import { Alert } from '@/shared/ui/alert';
import { Button } from '@/shared/ui/button';
import { Modal } from '@/shared/ui/modal';
import { Spinner } from '@/shared/ui/spinner';

import { usePrintReturnSchedule, useReturnScheduleTicket } from '../hooks/use-return-schedules';
import type { VisitReturnScheduleTicketDto } from '../types/return-schedule.types';
import {
  RETURN_SCHEDULE_PRINT_AREA_ID,
  ReturnSchedulePrintSlip,
} from './return-schedule-print-slip';

interface ReturnSchedulePrintModalProps {
  open: boolean;
  /** Mã phiếu hẹn (scheduleCode) hoặc id số — dùng chung quy ước idOrCode của backend. */
  scheduleIdOrCode: string | null;
  onClose: () => void;
  onPrinted?: (ticket: VisitReturnScheduleTicketDto) => void;
}

/**
 * Modal in phiếu hẹn trả kết quả theo Baseline IX.4.
 * Nút "In phiếu" gọi POST /print (ghi audit) TRƯỚC; chỉ khi audit thành công mới mở window.print().
 * In phiếu KHÔNG tạo lịch hẹn khám mới và KHÔNG đóng lượt khám.
 */
export function ReturnSchedulePrintModal({
  open,
  scheduleIdOrCode,
  onClose,
  onPrinted,
}: ReturnSchedulePrintModalProps) {
  const [copies, setCopies] = useState(1);
  const [localError, setLocalError] = useState<string | null>(null);
  const [printSuccessMsg, setPrintSuccessMsg] = useState<string | null>(null);

  const normalizedKey = scheduleIdOrCode?.trim() ?? '';
  const ticketQuery = useReturnScheduleTicket(
    normalizedKey || null,
    open && Boolean(normalizedKey),
  );
  const printMutation = usePrintReturnSchedule();

  const displayedTicket =
    printMutation.data && printMutation.data.scheduleCode === ticketQuery.data?.scheduleCode
      ? printMutation.data
      : ticketQuery.data;

  const activeError =
    localError ??
    (printMutation.error
      ? getErrorMessage(printMutation.error, 'Không thể ghi nhật ký in phiếu hẹn.')
      : null) ??
    (ticketQuery.error
      ? getErrorMessage(ticketQuery.error, 'Không thể tải dữ liệu in phiếu hẹn.')
      : null);

  const handlePrint = async () => {
    if (!normalizedKey) return;
    setLocalError(null);
    setPrintSuccessMsg(null);

    if (copies < 1 || copies > 5) {
      setLocalError('Số bản in phải từ 1 đến 5.');
      return;
    }

    try {
      // Bước 1: ghi audit in phiếu phía backend. Thất bại → chặn in trình duyệt.
      const printed = await printMutation.mutateAsync({
        idOrCode: normalizedKey,
        copies,
      });

      // Bước 2: audit thành công → mới được phép mở hộp thoại in của trình duyệt.
      printArea(RETURN_SCHEDULE_PRINT_AREA_ID, {
        documentTitle: `Phieu-hen-tra-ket-qua-${printed.scheduleCode}`,
      });

      setPrintSuccessMsg(
        `Đã ghi nhật ký in phiếu hẹn ${printed.scheduleCode} (${printed.copies} bản) — lệnh in đã mở trên trình duyệt.`,
      );
      onPrinted?.(printed);
    } catch {
      // Lỗi audit hiển thị qua printMutation.error; KHÔNG gọi window.print().
    }
  };

  usePrintHotkey(
    () => {
      if (!displayedTicket || ticketQuery.isLoading || printMutation.isPending) return;
      void handlePrint();
    },
    { enabled: open && Boolean(displayedTicket) },
  );

  return (
    <Modal open={open} onClose={onClose} maxWidth="max-w-3xl">
      <div className="max-h-[90vh] overflow-y-auto p-6" aria-label="In phiếu hẹn trả kết quả">
        <style>{buildPrintAreaStyle(RETURN_SCHEDULE_PRINT_AREA_ID, { paper: 'A5' })}</style>
        <div className="border-b border-border pb-4 pr-8 print:hidden">
          <h2 className="text-lg font-bold text-navy">In phiếu hẹn trả kết quả cận lâm sàng</h2>
          <p className="mt-0.5 text-xs text-sub">
            Mẫu Baseline IX.4 — chứng từ thuần túy: in phiếu không tạo lịch khám mới và không đóng
            lượt khám.
          </p>
        </div>

        {activeError && (
          <div role="alert" className="mt-4">
            <Alert tone="error">{activeError}</Alert>
          </div>
        )}

        {printSuccessMsg && (
          <div role="status" className="mt-4">
            <Alert tone="success">
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{printSuccessMsg}</span>
              </span>
            </Alert>
          </div>
        )}

        {/* Slip preview */}
        <div className="mt-4 print:mt-0">
          {ticketQuery.isLoading ? (
            <div className="flex items-center justify-center gap-2 rounded-2xl border border-border bg-canvas p-8 text-xs font-medium text-sub">
              <Spinner className="h-4 w-4" />
              <span>Đang tải dữ liệu phiếu hẹn...</span>
            </div>
          ) : displayedTicket ? (
            <ReturnSchedulePrintSlip ticket={displayedTicket} />
          ) : null}
        </div>

        {/* Print options */}
        <div className="mt-5 rounded-xl border border-border bg-canvas p-4 print:hidden">
          <label
            htmlFor="rs-print-copies"
            className="block text-[11px] font-bold uppercase tracking-wider text-sub"
          >
            Số bản in (1–5)
          </label>
          <input
            id="rs-print-copies"
            type="number"
            min={1}
            max={5}
            value={copies}
            onChange={(e) => setCopies(Number.parseInt(e.target.value, 10) || 1)}
            className="mt-1 w-32 rounded-lg border border-border bg-white px-3 py-2 font-mono text-sm font-semibold text-ink focus:border-primary focus:outline-none"
          />
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-end gap-3 border-t border-border pt-4 print:hidden">
          <Button type="button" variant="secondary" onClick={onClose}>
            Đóng
          </Button>
          <Button
            type="button"
            variant="primary"
            loading={printMutation.isPending}
            disabled={!displayedTicket || ticketQuery.isLoading || !normalizedKey}
            onClick={() => void handlePrint()}
          >
            <Printer className="h-4 w-4" aria-hidden="true" />
            <span>In phiếu</span>
          </Button>
        </div>
      </div>
    </Modal>
  );
}
