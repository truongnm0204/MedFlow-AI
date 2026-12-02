import { Printer, X } from 'lucide-react';

import { Button } from '@/shared/ui/button';
import { Modal } from '@/shared/ui/modal';

import type { DispensingResultDetail } from '../types/dispensing-result.types';
import { DispensingReceiptCard } from './dispensing-receipt-card';

interface DispenseReceiptModalProps {
  receipt: DispensingResultDetail | null;
  onClose: () => void;
}

/** Phiếu cấp phát sau khi xác nhận — giữ lại để in dù đã tự chuyển sang đơn kế. */
export function DispenseReceiptModal({ receipt, onClose }: DispenseReceiptModalProps) {
  return (
    <Modal open={Boolean(receipt)} onClose={onClose} maxWidth="max-w-5xl" hideCloseButton>
      {receipt && (
        <div className="space-y-4 p-4">
          <DispensingReceiptCard detail={receipt} />
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => window.print()}>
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
