import { Link } from 'react-router-dom';

import { PatientDrawer, PatientJourneyStrip } from '@/shared/components/journey';

interface WorkbenchJourneyDrawerProps {
  open: boolean;
  visitCode: string;
  patientName: string;
  onClose: () => void;
}

export function WorkbenchJourneyDrawer({
  open,
  visitCode,
  patientName,
  onClose,
}: WorkbenchJourneyDrawerProps) {
  const timelineHref = `/visits/${encodeURIComponent(visitCode)}/timeline`;
  return (
    <PatientDrawer
      open={open && Boolean(visitCode)}
      onClose={onClose}
      title="Lộ trình bệnh nhân"
      subtitle={[patientName, visitCode].filter(Boolean).join(' • ')}
    >
      <div className="space-y-4" data-testid="workbench-journey-drawer">
        <PatientJourneyStrip visitIdOrCode={visitCode} audience="diagnostic" />
        <Link
          to={timelineHref}
          data-testid="workbench-journey-timeline-link"
          className="inline-flex text-xs font-semibold text-primary underline underline-offset-2"
        >
          Mở timeline đầy đủ
        </Link>
      </div>
    </PatientDrawer>
  );
}
