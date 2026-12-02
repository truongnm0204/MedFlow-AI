import { Route } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

import { ClinicalRecoveryModal } from '@/features/clinical-recovery/components/clinical-recovery-modal';
import { visitTimelinePath } from '@/features/appointment/api/visit-timeline.api';
import { PatientDrawer, PatientJourneyStrip } from '@/shared/components/journey';
import { UnsavedChangesModal } from '@/shared/hooks/use-unsaved-changes';

import { ConsultationDiagnosticOrderPrintModal } from './consultation-diagnostic-order-print-modal';
import { ConsultationVietQrModal } from './consultation-vietqr-modal';
import type { WorkbenchCaseController } from '../hooks/use-workbench-case';

export interface WorkbenchOverlaysProps {
  controller: WorkbenchCaseController;
  queuePanel: ReactNode;
  queueDrawerOpen: boolean;
  onCloseQueueDrawer: () => void;
  journeyOpen: boolean;
  onCloseJourney: () => void;
  printOpen: boolean;
  onClosePrint: () => void;
  qrOpen: boolean;
  onCloseQr: () => void;
  recoveryOpen: boolean;
  onCloseRecovery: () => void;
}

/** Drawer hàng đợi/lộ trình và các modal việc phụ của bàn khám. */
export function WorkbenchOverlays({
  controller,
  queuePanel,
  queueDrawerOpen,
  onCloseQueueDrawer,
  journeyOpen,
  onCloseJourney,
  printOpen,
  onClosePrint,
  qrOpen,
  onCloseQr,
  recoveryOpen,
  onCloseRecovery,
}: WorkbenchOverlaysProps) {
  const { workspace } = controller;

  return (
    <>
      <PatientDrawer
        open={queueDrawerOpen}
        onClose={onCloseQueueDrawer}
        title="Hàng đợi của tôi"
        subtitle="Chọn ca để chuyển bàn khám"
      >
        {queuePanel}
      </PatientDrawer>

      {workspace ? (
        <>
          <PatientDrawer
            open={journeyOpen}
            onClose={onCloseJourney}
            title={workspace.patient.fullName}
            subtitle={`${workspace.patient.patientCode} • ${workspace.visit.visitCode}`}
          >
            <div className="space-y-3">
              <PatientJourneyStrip visitIdOrCode={workspace.visit.visitCode} audience="doctor" />
              <Link
                to={visitTimelinePath(workspace.visit.visitCode, 'doctor')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-white px-3 py-2 text-xs font-semibold text-navy hover:bg-canvas"
              >
                <Route className="h-4 w-4" aria-hidden="true" />
                Mở lộ trình đầy đủ
              </Link>
              <Link
                to={`/doctor/visits/${encodeURIComponent(workspace.visit.visitCode)}/medical-history`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-white px-3 py-2 text-xs font-semibold text-navy hover:bg-canvas"
              >
                Xem lịch sử khám
              </Link>
            </div>
          </PatientDrawer>

          <ConsultationDiagnosticOrderPrintModal
            open={printOpen}
            visitIdOrCode={workspace.visit.visitCode}
            onClose={onClosePrint}
          />
          <ConsultationVietQrModal
            open={qrOpen}
            visitIdOrCode={workspace.visit.visitCode}
            patientName={workspace.patient.fullName}
            onClose={onCloseQr}
          />
        </>
      ) : null}

      {recoveryOpen ? <ClinicalRecoveryModal open onClose={onCloseRecovery} /> : null}

      <UnsavedChangesModal
        open={controller.isBlocked}
        onStay={controller.cancelNavigation}
        onLeave={controller.confirmNavigation}
      />
    </>
  );
}
