import { ClipboardList, Info } from 'lucide-react';
import { useState } from 'react';

import { getErrorMessage } from '@/shared/lib/get-error-message';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Card, CardContent, CardHeader } from '@/shared/ui/card';

import { DispenseOrderDrawer } from '../components/dispense-order-drawer';
import { DispenseQueuePanel } from '../components/dispense-queue-panel';
import { DispenseReceiptModal } from '../components/dispense-receipt-modal';
import { DispenseStepper } from '../components/dispense-stepper';
import { NotCollectedModal } from '../components/not-collected-modal';
import {
  PharmacyReticketModal,
  type PharmacyReticketTarget,
} from '../components/pharmacy-reticket-modal';
import { PharmacySidebar } from '../components/pharmacy-sidebar';
import { PharmacyWorkbenchHeader } from '../components/pharmacy-workbench-header';
import { useDispenseWorkbenchController } from '../hooks/use-dispense-workbench-controller';
import { totalPendingDispenseOrders } from '../hooks/use-dispense-workbench';
import { useMarkPrescriptionNotCollected } from '../hooks/use-mark-not-collected';
import {
  canMarkNotCollected,
  isRealPharmacyTicket,
  paymentLabel,
  paymentTone,
} from '../dispense-workbench.logic';
import { StepConfirmDispense } from '../steps/step-confirm-dispense';
import { StepPrepareFefo } from '../steps/step-prepare-fefo';
import { StepReviewPayment } from '../steps/step-review-payment';
import { StepVerifyCounsel } from '../steps/step-verify-counsel';
import { EMPTY_DISPENSE_QUEUE_COUNTS } from '../types/dispense-workbench.types';

/** Màn Cấp phát thuốc — 2 cột: hàng đợi bên trái, đơn đang chọn + stepper 4 bước bên phải. */
export function DispenseWorkbenchPage() {
  const c = useDispenseWorkbenchController();
  const counts = c.queue.data?.counts ?? EMPTY_DISPENSE_QUEUE_COUNTS;
  const queueError = c.queue.isError
    ? getErrorMessage(c.queue.error, 'Không thể tải hàng đợi đơn cấp phát.')
    : undefined;
  const [notCollectedOpen, setNotCollectedOpen] = useState(false);
  const [reticketTarget, setReticketTarget] = useState<PharmacyReticketTarget | null>(null);
  const notCollectedMutation = useMarkPrescriptionNotCollected('pharmacy');
  const notCollectedCode = c.context?.prescriptionCode || c.selectedItem?.prescriptionCode || '';
  const allowNotCollected = Boolean(notCollectedCode) && canMarkNotCollected(c.context?.status);

  return (
    <div className="flex min-h-screen bg-canvas font-sans text-ink antialiased">
      <PharmacySidebar pendingCount={totalPendingDispenseOrders(counts)} />

      <div className="flex min-w-0 flex-1 flex-col">
        <PharmacyWorkbenchHeader
          title="Cấp phát thuốc"
          subtitle={`${c.shift.label} • Hôm nay, ${c.todayLabel} • Quầy cấp phát số 01`}
        />

        <main className="flex-1 overflow-y-auto p-4 lg:p-6">
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-[380px_minmax(0,1fr)]">
            <DispenseQueuePanel
              items={c.queue.data?.items ?? []}
              counts={counts}
              activeTab={c.tab}
              onTabChange={c.setTab}
              paymentStatus={c.paymentStatus}
              onPaymentStatusChange={c.setPaymentStatus}
              keyword={c.keywordInput}
              onKeywordChange={c.setKeywordInput}
              page={c.page}
              pageSize={10}
              totalCount={c.queue.data?.totalCount ?? 0}
              onPageChange={c.setPage}
              selectedCode={c.selectedCode || null}
              onSelectOrder={c.selectOrder}
              isPending={c.queue.isPending}
              isError={c.queue.isError}
              errorMessage={queueError}
              onRetry={() => void c.queue.refetch()}
              onRequestReticket={(item) =>
                setReticketTarget({
                  visitCode: item.visitCode,
                  patientName: item.patientName,
                  oldTicketNo: isRealPharmacyTicket(item.ticketNo) ? item.ticketNo : null,
                })
              }
            />

            {!c.selectedCode ? (
              <Card className="flex min-h-[320px] flex-col items-center justify-center gap-2 p-8 text-center">
                <ClipboardList className="h-8 w-8 text-slate-300" aria-hidden="true" />
                <h2 className="text-sm font-bold text-ink">Chọn một đơn từ hàng đợi</h2>
                <p className="max-w-sm text-xs text-sub">
                  Đơn đang chọn sẽ mở quy trình 4 bước: kiểm tra &amp; thanh toán, soạn thuốc theo
                  lô FEFO, đối chiếu mã đơn và xác nhận phát.
                </p>
              </Card>
            ) : (
              <div className="space-y-3">
                <Card>
                  <CardHeader className="flex flex-wrap items-center justify-between gap-2 py-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="font-mono text-sm font-bold text-primary">
                          {c.context?.prescriptionCode || c.selectedCode}
                        </h2>
                        <Badge tone={paymentTone(c.payment)}>{paymentLabel(c.payment)}</Badge>
                        <Badge tone="slate">STT: {c.selectedItem?.ticketNo || '—'}</Badge>
                      </div>
                      <p className="mt-0.5 truncate text-[11px] text-sub">
                        {c.context?.patient.fullName ||
                          c.selectedItem?.patientName ||
                          'Đang tải bệnh nhân'}
                        {c.context?.patient.patientCode
                          ? ` • ${c.context.patient.patientCode}`
                          : ''}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => c.setDrawerOpen(true)}
                    >
                      <Info className="h-3.5 w-3.5" aria-hidden="true" />
                      Chi tiết
                    </Button>
                  </CardHeader>
                  <CardContent className="py-3">
                    <DispenseStepper
                      steps={c.steps}
                      activeStep={c.activeStep}
                      onSelectStep={c.setActiveStep}
                    />
                  </CardContent>
                </Card>

                {c.activeStep === 1 && (
                  <StepReviewPayment
                    queueItem={c.selectedItem}
                    context={c.context}
                    payment={c.payment}
                    isUnpriced={c.isUnpriced}
                    canCollectPayment={c.canCollectPayment}
                    visitId={c.visitId}
                    isLoading={c.contextLoading}
                    isError={Boolean(c.contextError)}
                    errorMessage={c.contextError}
                    nextLockReason={c.step1Reason}
                    onRetry={c.refresh}
                    onPaymentChecked={c.handlePaymentSettled}
                    onNext={() => c.setActiveStep(2)}
                  />
                )}

                {c.activeStep === 2 && (
                  <StepPrepareFefo
                    items={c.items}
                    checks={c.gppChecks}
                    canOverrideFefo={c.canOverrideFefo}
                    reservation={c.reservation}
                    shortages={c.stockShortages}
                    isSubmitting={c.prepareMutation.isPending}
                    errorMessage={c.prepareError}
                    nextLockReason={c.step2Reason}
                    onPickedQtyChange={c.handlePickedQtyChange}
                    onBatchChange={c.handleBatchChange}
                    onOverrideReasonChange={c.handleOverrideReasonChange}
                    onTogglePrepared={c.handleTogglePrepared}
                    onToggleCheck={c.handleToggleGppCheck}
                    onBack={() => c.setActiveStep(1)}
                    onNext={() => void c.handlePrepareNext()}
                  />
                )}

                {c.activeStep === 3 && c.prepareView && (
                  <StepVerifyCounsel
                    context={c.prepareView}
                    queueItem={c.selectedItem}
                    paymentSettled={c.payment.status.toUpperCase() === 'PAID'}
                    scanValue={c.scanValue}
                    scanConfirmed={c.scanConfirmed}
                    scanError={c.scanError}
                    checks={c.counselChecks}
                    nextLockReason={c.step3Reason}
                    onScanValueChange={c.setScanValue}
                    onConfirmScan={c.confirmScan}
                    onToggleCheck={c.handleToggleCounselCheck}
                    onBack={() => c.setActiveStep(2)}
                    onNext={() => c.setActiveStep(4)}
                  />
                )}

                {c.activeStep === 4 && c.prepareView && (
                  <StepConfirmDispense
                    context={c.prepareView}
                    canDispense={!c.step4Reason}
                    disabledReason={c.step4Reason}
                    isSubmitting={c.confirmMutation.isPending}
                    errorMessage={c.confirmError}
                    canMarkNotCollected={allowNotCollected}
                    onMarkNotCollected={() => {
                      notCollectedMutation.reset();
                      setNotCollectedOpen(true);
                    }}
                    onBack={() => c.setActiveStep(3)}
                    onConfirm={() => void c.handleConfirmDispense()}
                  />
                )}
              </div>
            )}
          </div>
        </main>
      </div>

      <DispenseOrderDrawer
        open={c.drawerOpen}
        item={c.selectedItem}
        context={c.context}
        prepare={c.prepareView}
        onClose={() => c.setDrawerOpen(false)}
      />

      {notCollectedOpen ? (
        <NotCollectedModal
          open
          prescriptionCode={notCollectedCode}
          isSubmitting={notCollectedMutation.isPending}
          errorMessage={notCollectedMutation.error ? notCollectedMutation.error.message : null}
          onClose={() => {
            setNotCollectedOpen(false);
            notCollectedMutation.reset();
          }}
          onSubmit={(reason, note) => {
            if (!notCollectedCode || notCollectedMutation.isPending) return;
            notCollectedMutation.mutate(
              { idOrCode: notCollectedCode, payload: { reason, note } },
              {
                onSuccess: () => {
                  setNotCollectedOpen(false);
                  c.setDrawerOpen(false);
                  c.selectOrder('');
                  c.refresh();
                },
              },
            );
          }}
        />
      ) : null}

      <DispenseReceiptModal receipt={c.receipt} onClose={() => c.setReceipt(null)} />

      <PharmacyReticketModal
        open={reticketTarget !== null}
        target={reticketTarget}
        onClose={() => {
          setReticketTarget(null);
          void c.queue.refetch();
        }}
      />
    </div>
  );
}
