import { ShieldCheck } from 'lucide-react';
import { useState } from 'react';

import { getErrorMessage } from '@/shared/lib/get-error-message';
import { Alert } from '@/shared/ui/alert';
import { Button } from '@/shared/ui/button';
import { Modal } from '@/shared/ui/modal';

import { useApproveDiagnosticResult } from '../hooks/use-diagnostic-result-entry';
import {
  approvalRoleLabel,
  resolveDiagnosticApprovalErrorMessage,
} from '../lib/diagnostic-result-approval';
import type {
  DiagnosticResultApprovalRole,
  DiagnosticResultApprovalStatusDto,
} from '../types/diagnostic-result-entry.types';

interface DiagnosticResultApprovalModalProps {
  open: boolean;
  orderCode: string;
  role: DiagnosticResultApprovalRole;
  onClose: () => void;
  onApproved?: (status: DiagnosticResultApprovalStatusDto) => void;
}

export function DiagnosticResultApprovalModal({
  open,
  orderCode,
  role,
  onClose,
  onApproved,
}: DiagnosticResultApprovalModalProps) {
  const approveMutation = useApproveDiagnosticResult();
  const [note, setNote] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleClose = () => {
    setNote('');
    setErrorMessage(null);
    onClose();
  };

  const handleSubmit = async () => {
    setErrorMessage(null);
    try {
      const status = await approveMutation.mutateAsync({
        idOrCode: orderCode,
        role,
        note,
      });
      onApproved?.(status);
      setNote('');
      onClose();
    } catch (error) {
      setErrorMessage(
        resolveDiagnosticApprovalErrorMessage(error) ??
          getErrorMessage(error, 'Không thể duyệt kết quả cận lâm sàng. Vui lòng thử lại.'),
      );
    }
  };

  return (
    <Modal open={open} onClose={handleClose} maxWidth="max-w-md">
      <div className="space-y-4 p-5" data-testid="result-approval-modal">
        <div className="flex items-start gap-2">
          <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
          <div>
            <h3 className="text-sm font-bold text-navy">Xác nhận duyệt kết quả</h3>
            <p className="mt-0.5 text-[11px] text-sub">
              Phiếu <span className="font-mono font-semibold text-ink">{orderCode}</span> • Bước{' '}
              <span className="font-semibold text-ink">{approvalRoleLabel(role)}</span>
            </p>
          </div>
        </div>

        {errorMessage ? (
          <Alert tone="error">
            <span data-testid="result-approval-error">{errorMessage}</span>
          </Alert>
        ) : null}

        <div>
          <label
            htmlFor="result-approval-note"
            className="block text-[11px] font-semibold text-navy"
          >
            Ghi chú duyệt <span className="font-normal text-sub">(tùy chọn, tối đa 500 ký tự)</span>
          </label>
          <textarea
            id="result-approval-note"
            aria-label="Ghi chú duyệt kết quả"
            rows={3}
            maxLength={500}
            value={note}
            disabled={approveMutation.isPending}
            onChange={(event) => setNote(event.target.value)}
            placeholder="Vd: đã đối chiếu kết quả với hình ảnh chụp..."
            className="mt-1 w-full rounded-lg border border-border bg-white p-2 text-xs text-ink placeholder:text-sub focus:border-primary focus:outline-none disabled:opacity-60"
          />
        </div>

        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={approveMutation.isPending}
            onClick={handleClose}
          >
            Hủy
          </Button>
          <Button
            type="button"
            size="sm"
            loading={approveMutation.isPending}
            onClick={() => void handleSubmit()}
            data-testid="result-approval-submit"
          >
            {role === 'FINALIZE' ? 'Xác nhận chốt kết quả' : 'Xác nhận duyệt'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
