import { Printer, X } from 'lucide-react';

import { buildPrintAreaStyle, printArea, usePrintHotkey } from '@/shared/lib/print-area';
import { Button } from '@/shared/ui/button';
import { Modal } from '@/shared/ui/modal';

import type { DispensingResultDetail } from '../types/dispensing-result.types';
import { DISPENSE_RECEIPT_PRINT_AREA_ID, DispensingReceiptCard } from './dispensing-receipt-card';

interface DispenseReceiptModalProps {
  receipt: DispensingResultDetail | null;
  onClose: () => void;
}

/** Phiếu cấp phát sau khi xác nhận — giữ lại để in dù đã tự chuyển sang đơn kế. */
export function DispenseReceiptModal({ receipt, onClose }: DispenseReceiptModalProps) {
  const handlePrint = () => {
    if (!receipt) return;
    printArea(DISPENSE_RECEIPT_PRINT_AREA_ID, {
      documentTitle: `Bien-nhan-cap-phat-${receipt.dispenseCode}`,
    });
  };

  usePrintHotkey(handlePrint, { enabled: Boolean(receipt) });

  return (
    <Modal open={Boolean(receipt)} onClose={onClose} maxWidth="max-w-5xl" hideCloseButton>
      {receipt && (
        <div className="space-y-4 p-4">
          <style>{buildPrintAreaStyle(DISPENSE_RECEIPT_PRINT_AREA_ID, { paper: 'A4' })}</style>
          <DispensingReceiptCard detail={receipt} />
          <div className="flex flex-wrap justify-end gap-2 print:hidden">
            <Button type="button" variant="secondary" onClick={handlePrint}>
              <Printer className="h-4 w-4" aria-hidden="true" />
              In phiếu
            </Button>
            <Button type="button" onClick={onClose}>
              <X className="h-4 w-4" aria-hidden="true" />
              Đóng
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
