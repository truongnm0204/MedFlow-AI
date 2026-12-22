import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardCheck,
  DoorOpen,
  RefreshCw,
  ShieldAlert,
  Search,
  Stethoscope,
} from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
import { createPaymentException } from '@/features/payment-exceptions/api/payment-exception.api';
import { createPaymentExceptionSchema } from '@/features/payment-exceptions/schemas/payment-exception.schema';
import { fetchVisitChargesApi } from '@/features/payment/api/payment.api';
import { useVisitPaymentSettlement } from '@/features/payment/hooks/use-visit-payment-settlement';
import { formatPaidAt, formatVnd } from '@/features/payment/utils/payment-format';
import { getErrorMessage } from '@/shared/lib/get-error-message';
import { visitStatusLabel } from '@/shared/lib/status-label';
import { Alert } from '@/shared/ui/alert';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Input } from '@/shared/ui/input';
import { Modal } from '@/shared/ui/modal';
import { toast } from '@/shared/ui/toast';
import { Spinner } from '@/shared/ui/spinner';

import {
  useAdministrativeCheckoutStatus,
  useSubmitAdministrativeCheckout,
} from '../hooks/use-administrative-checkout';
import { administrativeCheckoutSchema } from '../schemas/administrative-checkout.schema';
import type { AdministrativeCheckoutStatusDto } from '../types/administrative-checkout.types';

export interface AdministrativeCheckoutModalProps {
  open: boolean;
  initialVisitCode: string | null;
  onClose: () => void;
  onCheckedOut?: (status: AdministrativeCheckoutStatusDto) => void;
}

function adminStatusLabel(status: string | null | undefined): string {
  const map: Record<string, string> = {
    NOT_STARTED: 'Chưa check-out',
    CHECKED_OUT: 'Đã check-out',
    PENDING_DEBT: 'Còn công nợ',
  };
  if (!status) return 'Chưa xác định';
  return map[status] ?? status;
}

export function AdministrativeCheckoutModal({
  open,
  initialVisitCode,
  onClose,
  onCheckedOut,
}: AdministrativeCheckoutModalProps) {
  const queryClient = useQueryClient();
  const [visitCodeInput, setVisitCodeInput] = useState(initialVisitCode ?? '');
  const [activeVisitCode, setActiveVisitCode] = useState(initialVisitCode ?? '');
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState<string | null>(null);
  const [transferringChargeId, setTransferringChargeId] = useState<number | null>(null);
  const [transferReason, setTransferReason] = useState('');
  const [transferError, setTransferError] = useState<string | null>(null);
  const [transferNotice, setTransferNotice] = useState<string | null>(null);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [checkoutSuccess, setCheckoutSuccess] = useState<string | null>(null);

  const statusQuery = useAdministrativeCheckoutStatus(activeVisitCode || null, open);
  const chargesQuery = useVisitPaymentSettlement(
    activeVisitCode,
    ['administrative-checkout-charges', activeVisitCode],
    fetchVisitChargesApi,
    {
      enabled: open && Boolean(activeVisitCode),
      additionalInvalidateKeys: [
        ['administrative-checkout', activeVisitCode],
        ['reception', 'examination-queue'],
        ['visit-charges', activeVisitCode],
      ],
    },
  );
  const checkoutMutation = useSubmitAdministrativeCheckout(activeVisitCode || null);
  const transferMutation = useMutation({
    mutationFn: (variables: { visitIdOrCode: string; visitChargeId: number; reason: string }) =>
      createPaymentException(variables),
    onSuccess: (created, variables) => {
      setTransferNotice(
        `Đã chuyển khoản phí #${variables.visitChargeId} sang ngoại lệ ${created.exceptionCode}. Công nợ được cập nhật lại.`,
      );
      setTransferringChargeId(null);
      setTransferReason('');
      setTransferError(null);
      void statusQuery.refetch();
      void chargesQuery.refetch();
      void queryClient.invalidateQueries({
        queryKey: ['administrative-checkout', activeVisitCode],
      });
    },
    onError: (error) => {
      const message = getErrorMessage(error, 'Không thể chuyển khoản phí sang ngoại lệ.');
      setTransferError(message);
      toast.error(message);
    },
  });

  const status = checkoutMutation.data ?? statusQuery.data;
  const canCheckOut = Boolean(status?.canCheckOut) && !status?.blocked && !status?.checkedOutAt;

  const unpaidCharges = useMemo(
    () =>
      (chargesQuery.data?.charges ?? []).filter(
        (line) =>
          line.chargeId != null &&
          line.lineSettlementStatus === 'UNPAID' &&
          (line.unitPrice ?? 0) > 0 &&
          line.chargeStatus !== 'CANCELLED',
      ),
    [chargesQuery.data],
  );

  const handleLookup = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = visitCodeInput.trim();
    if (!trimmed) {
      setCheckoutError('Vui lòng nhập mã lượt khám cần check-out.');
      return;
    }
    setCheckoutError(null);
    setCheckoutSuccess(null);
    setTransferNotice(null);
    checkoutMutation.reset();
    if (trimmed !== activeVisitCode) {
      setActiveVisitCode(trimmed);
    } else {
      void statusQuery.refetch();
      void chargesQuery.refetch();
    }
  };

  const handleStartTransfer = (chargeId: number) => {
    setTransferringChargeId(chargeId);
    setTransferReason('');
    setTransferError(null);
    setTransferNotice(null);
  };

  const handleConfirmTransfer = async (visitChargeId: number) => {
    const parsed = createPaymentExceptionSchema.safeParse({ reason: transferReason });
    if (!parsed.success) {
      setTransferError(parsed.error.issues[0]?.message ?? 'Lý do chuyển ngoại lệ không hợp lệ.');
      return;
    }

    setTransferError(null);
    try {
      await transferMutation.mutateAsync({
        visitIdOrCode: activeVisitCode,
        visitChargeId,
        reason: parsed.data.reason,
      });
    } catch {
      /* Error rendered through transferMutation.error/transferError */
    }
  };

  const handleCheckout = async () => {
    setCheckoutError(null);
    setCheckoutSuccess(null);

    const parsed = administrativeCheckoutSchema.safeParse({ note });
    if (!parsed.success) {
      setNoteError(parsed.error.issues[0]?.message ?? 'Ghi chú check-out không hợp lệ.');
      return;
    }
    setNoteError(null);

    if (!canCheckOut) {
      setCheckoutError('Chưa thể check-out vì vẫn còn công nợ chưa được xử lý.');
      return;
    }

    try {
      const updated = await checkoutMutation.mutateAsync({
        note: parsed.data.note?.trim() ? parsed.data.note.trim() : null,
      });
      setCheckoutSuccess(
        `Đã check-out hành chính cho lượt khám ${updated.visitCode ?? activeVisitCode} lúc ${formatPaidAt(
          updated.checkedOutAt,
        )}.`,
      );
      onCheckedOut?.(updated);
    } catch (error) {
      const message = getErrorMessage(error, 'Không thể thực hiện check-out hành chính.');
      setCheckoutError(message);
      // Toast sống ngoài vòng đời modal — realtime refetch unmount không nuốt lỗi.
      toast.error(message);
    }
  };

  return (
    <Modal open={open} onClose={onClose} maxWidth="max-w-3xl">
      <div className="max-h-[90vh] overflow-y-auto p-6" aria-label="Check-out hành chính">
        <div className="flex items-start justify-between gap-4 border-b border-border pb-4 pr-8">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-sky-200 bg-sky-50 text-sky-700">
              <DoorOpen className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-navy">Check-out hành chính (#876)</h2>
              <p className="text-xs text-sub">
                Kiểm tra công nợ và hoàn tất thủ tục hành chính. Không thay đổi hay chặn kết thúc
                lâm sàng.
              </p>
            </div>
          </div>
        </div>

        <form onSubmit={handleLookup} className="mt-4 flex flex-col gap-2 sm:flex-row">
          <div className="flex-1">
            <Input
              aria-label="Mã lượt khám cần check-out"
              placeholder="Nhập mã lượt khám (VD: VIS-202611-0001)..."
              value={visitCodeInput}
              onChange={(event) => setVisitCodeInput(event.target.value)}
            />
          </div>
          <Button type="submit" variant="secondary" size="md">
            <Search className="h-4 w-4" aria-hidden="true" />
            <span>Tải trạng thái</span>
          </Button>
        </form>

        {!activeVisitCode ? (
          <div className="mt-4 rounded-2xl border border-border bg-canvas p-8 text-center text-xs text-sub">
            Nhập mã lượt khám để xem công nợ và điều kiện check-out hành chính.
          </div>
        ) : statusQuery.isPending ? (
          <div
            role="status"
            className="mt-4 flex flex-col items-center justify-center gap-3 rounded-2xl border border-border bg-canvas py-10 text-xs text-sub"
          >
            <Spinner className="h-6 w-6 text-primary" />
            <span>Đang tải trạng thái check-out...</span>
          </div>
        ) : statusQuery.isError ? (
          <div className="mt-4">
            <Alert tone="error">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span>{getErrorMessage(statusQuery.error)}</span>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => void statusQuery.refetch()}
                >
                  Thử lại
                </Button>
              </div>
            </Alert>
          </div>
        ) : status ? (
          <div className="mt-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-canvas px-4 py-3 text-xs">
              <div>
                <div className="font-mono text-sm font-bold text-navy">
                  {status.visitCode ?? activeVisitCode}
                </div>
                <div className="mt-0.5 text-sub">
                  Trạng thái lượt khám:{' '}
                  {status.visitStatus ? visitStatusLabel(status.visitStatus) : '—'} • Check-out:{' '}
                  <span className="font-semibold text-ink">
                    {adminStatusLabel(status.administrativeStatus)}
                  </span>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={status.clinicalCompleted ? 'emerald' : 'slate'}>
                  <Stethoscope className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                  {status.clinicalCompleted ? 'Đã hoàn tất lâm sàng' : 'Chưa hoàn tất lâm sàng'}
                </Badge>
                <Badge tone={status.checkedOutAt ? 'emerald' : 'amber'}>
                  {status.checkedOutAt ? 'Đã check-out' : 'Chưa check-out'}
                </Badge>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-xl border border-border bg-white p-3.5 text-xs">
                <p className="text-[10px] font-bold uppercase tracking-wider text-sub">
                  Tổng phí chưa thanh toán
                </p>
                <p className="mt-1 font-mono text-sm font-extrabold text-ink">
                  {formatVnd(status.totalUnpaidChargeAmount)}
                </p>
              </div>
              <div className="rounded-xl border border-border bg-white p-3.5 text-xs">
                <p className="text-[10px] font-bold uppercase tracking-wider text-sub">
                  Đã chuyển sang ngoại lệ
                </p>
                <p className="mt-1 font-mono text-sm font-extrabold text-amber-700">
                  {formatVnd(status.exceptionCoveredAmount)}
                </p>
              </div>
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 text-xs">
                <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-800">
                  Công nợ còn lại
                </p>
                <p className="mt-1 font-mono text-base font-extrabold text-emerald-900">
                  {formatVnd(status.netOutstandingDebt)}
                </p>
                <p className="mt-0.5 font-mono text-[10px] text-emerald-800">{status.currency}</p>
              </div>
            </div>

            {status.blocked || !status.canCheckOut ? (
              <Alert tone="warning">
                <div className="space-y-1">
                  <div className="font-bold">Chưa thể check-out hành chính</div>
                  {status.blockingReasons.length > 0 ? (
                    <ul
                      aria-label="Lý do chặn check-out"
                      className="list-disc space-y-0.5 pl-4 text-[11px]"
                    >
                      {status.blockingReasons.map((reason) => (
                        <li key={reason}>{reason}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-[11px]">Còn công nợ chưa được xử lý.</p>
                  )}
                  {status.openExceptionIds.length > 0 ? (
                    <p className="text-[11px]">
                      Ngoại lệ đang mở:{' '}
                      <span className="font-mono font-semibold">
                        {status.openExceptionIds.map((id) => `#${id}`).join(', ')}
                      </span>
                    </p>
                  ) : null}
                </div>
              </Alert>
            ) : (
              <Alert tone="success">
                Đủ điều kiện check-out hành chính: không còn công nợ ròng ngoài các ngoại lệ đang
                mở.
              </Alert>
            )}

            <div className="rounded-xl border border-border bg-white">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3 text-xs">
                <div>
                  <div className="font-bold text-navy">Khoản phí chưa thanh toán</div>
                  <div className="mt-0.5 text-sub">
                    Chuyển từng khoản phí sang quy trình ngoại lệ thanh toán để giảm công nợ ròng.
                  </div>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  loading={chargesQuery.isFetching}
                  onClick={() => void chargesQuery.refetch()}
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Tải lại khoản phí</span>
                </Button>
              </div>

              {chargesQuery.isPending ? (
                <div className="flex items-center justify-center py-8">
                  <Spinner />
                </div>
              ) : chargesQuery.isError ? (
                <div className="p-4">
                  <Alert tone="error">{getErrorMessage(chargesQuery.error)}</Alert>
                </div>
              ) : unpaidCharges.length === 0 ? (
                <div className="px-4 py-6 text-center text-xs text-sub">
                  Không có khoản phí chưa thanh toán nào.
                </div>
              ) : (
                <ul className="divide-y divide-border">
                  {unpaidCharges.map((line) => {
                    const chargeId = line.chargeId!;
                    const label = line.serviceName ?? line.serviceCode ?? `Khoản phí #${chargeId}`;
                    const isTransferring = transferringChargeId === chargeId;
                    return (
                      <li key={chargeId} className="px-4 py-3 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-bold text-navy">{label}</div>
                            <div className="mt-0.5 text-sub">
                              Mã khoản phí: <span className="font-mono">#{chargeId}</span>
                              {line.serviceCode ? (
                                <>
                                  {' '}
                                  • Mã dịch vụ:{' '}
                                  <span className="font-mono">{line.serviceCode}</span>
                                </>
                              ) : null}
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold text-ink">
                              {formatVnd(line.unitPrice)}
                            </span>
                            {!canCheckOut ? (
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                aria-label={`Chuyển sang ngoại lệ cho ${label}`}
                                onClick={() => handleStartTransfer(chargeId)}
                              >
                                <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                                Chuyển sang ngoại lệ
                              </Button>
                            ) : null}
                          </div>
                        </div>

                        {isTransferring ? (
                          <div className="mt-3 space-y-2 rounded-xl border border-amber-200 bg-amber-50/70 p-3">
                            <Input
                              label={`Lý do chuyển ngoại lệ cho ${label}`}
                              placeholder="Nhập lý do (tối thiểu 5 ký tự)..."
                              value={transferReason}
                              onChange={(event) => setTransferReason(event.target.value)}
                            />
                            {transferError ? (
                              <p role="alert" className="text-[11px] font-semibold text-rose-700">
                                {transferError}
                              </p>
                            ) : null}
                            <div className="flex flex-wrap items-center justify-end gap-2">
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                onClick={() => {
                                  setTransferringChargeId(null);
                                  setTransferError(null);
                                  setTransferReason('');
                                }}
                              >
                                Hủy
                              </Button>
                              <Button
                                type="button"
                                variant="primary"
                                size="sm"
                                loading={transferMutation.isPending}
                                onClick={() => void handleConfirmTransfer(chargeId)}
                              >
                                Xác nhận chuyển ngoại lệ
                              </Button>
                            </div>
                          </div>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {transferNotice ? <Alert tone="success">{transferNotice}</Alert> : null}

            {status.checkedOutAt ? (
              <Alert tone="info">
                Đã check-out lúc{' '}
                <strong className="font-mono">{formatPaidAt(status.checkedOutAt)}</strong>
                {status.checkedOutByStaffName ? ` bởi ${status.checkedOutByStaffName}` : ''}.
                {status.note ? ` Ghi chú: ${status.note}` : ''}
              </Alert>
            ) : null}

            <div>
              <label
                htmlFor="administrative-checkout-note"
                className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-sub"
              >
                Ghi chú check-out (tùy chọn)
              </label>
              <textarea
                id="administrative-checkout-note"
                aria-label="Ghi chú check-out (tùy chọn)"
                rows={2}
                maxLength={500}
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder="VD: Bệnh nhân hoàn tất thủ tục, đã nhận hồ sơ..."
                className="w-full rounded-lg border border-border bg-white px-3 py-2 text-sm text-ink focus:border-primary focus:outline-none"
              />
              {noteError ? <p className="mt-1 text-xs text-danger">{noteError}</p> : null}
            </div>

            {checkoutError ? <Alert tone="error">{checkoutError}</Alert> : null}
            {checkoutSuccess ? (
              <div
                role="status"
                className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-700"
              >
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{checkoutSuccess}</span>
              </div>
            ) : null}
            {checkoutMutation.isError && !checkoutError ? (
              <div role="alert" className="flex items-start gap-2 text-xs text-rose-700">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{getErrorMessage(checkoutMutation.error)}</span>
              </div>
            ) : null}

            <div className="flex flex-wrap items-center justify-end gap-3 border-t border-border pt-4">
              <Button type="button" variant="secondary" onClick={onClose}>
                Đóng
              </Button>
              <Button
                type="button"
                variant="primary"
                loading={checkoutMutation.isPending}
                disabled={!canCheckOut || Boolean(checkoutSuccess)}
                onClick={() => void handleCheckout()}
              >
                <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
                Xác nhận check-out
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
