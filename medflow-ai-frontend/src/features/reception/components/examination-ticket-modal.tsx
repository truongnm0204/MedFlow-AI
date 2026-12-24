import { useCallback } from 'react';
import { Printer } from 'lucide-react';

import { buildPrintAreaStyle, printArea, usePrintHotkey } from '@/shared/lib/print-area';
import { Button } from '@/shared/ui/button';
import { Modal } from '@/shared/ui/modal';

import type { ExaminationTicketData } from '../types/examination-ticket.types';
import { ExaminationTicketCard } from './examination-ticket-card';

interface ExaminationTicketModalProps {
  ticket: ExaminationTicketData | null;
  onClose: () => void;
}

const PRINT_AREA_ID = 'examination-ticket-print-area';
const PRINT_STYLE = buildPrintAreaStyle(PRINT_AREA_ID, { paper: 'A5', marginMm: 8 });

export function ExaminationTicketModal({ ticket, onClose }: ExaminationTicketModalProps) {
  const open = ticket !== null;

  const visitCode = ticket?.visitCode;
  const handlePrint = useCallback(() => {
    printArea(PRINT_AREA_ID, {
      documentTitle: visitCode ? `Phieu-kham-${visitCode}` : undefined,
    });
  }, [visitCode]);

  usePrintHotkey(handlePrint, { enabled: open, includeF4: true });

  return (
    <Modal open={open} onClose={onClose} maxWidth="max-w-md">
      {ticket && (
        <div className="max-h-[90vh] overflow-y-auto" aria-label="Xem trước phiếu khám">
          <style>{PRINT_STYLE}</style>
          <div className="p-4 pt-12">
            <ExaminationTicketCard ticket={ticket} />
          </div>
          <div className="flex justify-end gap-3 border-t border-border p-4">
            <Button
              type="button"
              variant="secondary"
              aria-label="Đóng phiếu khám"
              onClick={onClose}
            >
              Đóng
            </Button>
            <Button type="button" aria-label="In phiếu khám (F4)" onClick={handlePrint}>
              <Printer className="mr-2 h-4 w-4" aria-hidden="true" />
              In phiếu khám (F4)
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
