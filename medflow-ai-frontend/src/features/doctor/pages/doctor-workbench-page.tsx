import { useState } from 'react';

import { DoctorSidebar } from '../components/doctor-sidebar';
import { WorkbenchCaseView } from '../components/workbench-case-view';
import { WorkbenchOverlays } from '../components/workbench-overlays';
import { WorkbenchQueuePanel } from '../components/workbench-queue-panel';
import { WorkbenchTopBar } from '../components/workbench-top-bar';
import { useWorkbenchCase } from '../hooks/use-workbench-case';

export interface DoctorWorkbenchPageProps {
  explicitPermissions?: readonly string[] | null;
}

/**
 * Bàn khám bác sĩ: trái = hàng đợi của tôi, phải = ca đang chọn.
 * Chuyển bước bằng stepper/nút chính, không đổi trang; mọi logic y khoa tái dùng component cũ.
 */
export function DoctorWorkbenchPage({ explicitPermissions }: DoctorWorkbenchPageProps = {}) {
  const controller = useWorkbenchCase(explicitPermissions);
  const [queueDrawerOpen, setQueueDrawerOpen] = useState(false);
  const [journeyOpen, setJourneyOpen] = useState(false);
  const [printOpen, setPrintOpen] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const [recoveryOpen, setRecoveryOpen] = useState(false);

  const queuePanel = (
    <WorkbenchQueuePanel
      entries={controller.entries}
      selectedVisitCode={controller.selectedVisitCode}
      onSelect={(entry) => {
        controller.selectEntry(entry);
        setQueueDrawerOpen(false);
      }}
      loading={controller.queueLoading}
      errorText={controller.queueError}
      onRetry={controller.refetchQueue}
    />
  );

  return (
    <div className="flex min-h-screen bg-canvas font-sans text-ink antialiased">
      <DoctorSidebar
        activeItem="workbench"
        doctorName={controller.doctorName}
        roomLabel={controller.roomLabel}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <WorkbenchTopBar
          controller={controller}
          onOpenQueue={() => setQueueDrawerOpen(true)}
          onPrintOrders={() => setPrintOpen(true)}
          onOpenPaymentQr={() => setQrOpen(true)}
          onOpenRecovery={() => setRecoveryOpen(true)}
        />
        <WorkbenchCaseView
          controller={controller}
          queuePanel={queuePanel}
          onOpenJourney={() => setJourneyOpen(true)}
          onPrintOrders={() => setPrintOpen(true)}
          onOpenPaymentQr={() => setQrOpen(true)}
        />
      </div>

      <WorkbenchOverlays
        controller={controller}
        queuePanel={queuePanel}
        queueDrawerOpen={queueDrawerOpen}
        onCloseQueueDrawer={() => setQueueDrawerOpen(false)}
        journeyOpen={journeyOpen}
        onCloseJourney={() => setJourneyOpen(false)}
        printOpen={printOpen}
        onClosePrint={() => setPrintOpen(false)}
        qrOpen={qrOpen}
        onCloseQr={() => setQrOpen(false)}
        recoveryOpen={recoveryOpen}
        onCloseRecovery={() => setRecoveryOpen(false)}
      />
    </div>
  );
}
