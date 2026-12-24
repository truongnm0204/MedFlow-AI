import { Printer, RefreshCw } from 'lucide-react';
import { useCallback } from 'react';

import { getErrorMessage } from '@/shared/lib/get-error-message';
import { buildPrintAreaStyle, printArea, usePrintHotkey } from '@/shared/lib/print-area';
import { Alert } from '@/shared/ui/alert';
import { Button } from '@/shared/ui/button';
import { Modal } from '@/shared/ui/modal';

import { useDiagnosticOrderAssignments } from '../hooks/use-diagnostic-assignment';
import { DiagnosticAssignmentSlip } from './diagnostic-assignment-slip';

interface DiagnosticAssignmentSlipModalProps {
  open: boolean;
  visitIdOrCode: string | null;
  onClose: () => void;
}

export const DIAGNOSTIC_ASSIGNMENT_PRINT_AREA_ID = 'diagnostic-assignment-print-area';

export function DiagnosticAssignmentSlipModal({
  open,
  visitIdOrCode,
  onClose,
}: DiagnosticAssignmentSlipModalProps) {
  const slipQuery = useDiagnosticOrderAssignments(visitIdOrCode, {
    scope: 'visit',
    enabled: open,
  });

  const visitCode = slipQuery.data?.visitCode ?? visitIdOrCode ?? 'phieu';
  const handlePrint = useCallback(() => {
    printArea(DIAGNOSTIC_ASSIGNMENT_PRINT_AREA_ID, {
      documentTitle: `Phieu-phan-cong-CLS-${visitCode}`,
    });
  }, [visitCode]);
  usePrintHotkey(handlePrint, { enabled: open && Boolean(slipQuery.data) });

  return (
    <Modal open={open} onClose={onClose} maxWidth="max-w-4xl">
      <div className="max-h-[90vh] overflow-y-auto p-6 print:max-h-none print:overflow-visible">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4 pr-8 print:hidden">
          <div>
            <h2 className="text-lg font-bold text-navy">Phiếu chỉ định cận lâm sàng</h2>
            <p className="mt-0.5 text-xs text-sub">
              In phiếu cho bệnh nhân với điểm thực hiện và thứ tự hiện tại của từng chỉ định.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => void slipQuery.refetch()}
              loading={slipQuery.isFetching}
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              <span>Làm mới</span>
            </Button>
            <Button
              type="button"
              variant="primary"
              disabled={!slipQuery.data}
              onClick={handlePrint}
            >
              <Printer className="h-4 w-4" aria-hidden="true" />
              <span>In phiếu</span>
            </Button>
          </div>
        </div>

        <div className="mt-4 space-y-3">
          {slipQuery.isPending && (
            <div className="rounded-2xl border border-border bg-canvas p-8 text-center text-xs font-medium text-sub">
              Đang tải phiếu chỉ định cận lâm sàng...
            </div>
          )}

          {slipQuery.isError && (
            <Alert tone="error">
              {getErrorMessage(
                slipQuery.error,
                'Không thể tải phiếu chỉ định cận lâm sàng của lượt khám.',
              )}
            </Alert>
          )}

          {slipQuery.data && (
            <>
              <style>
                {buildPrintAreaStyle(DIAGNOSTIC_ASSIGNMENT_PRINT_AREA_ID, {
                  paper: 'A4',
                  marginMm: 10,
                })}
              </style>
              <DiagnosticAssignmentSlip
                slip={slipQuery.data}
                printAreaId={DIAGNOSTIC_ASSIGNMENT_PRINT_AREA_ID}
              />
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
