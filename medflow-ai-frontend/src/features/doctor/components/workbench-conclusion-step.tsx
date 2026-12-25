import { useState } from 'react';

import { Alert } from '@/shared/ui/alert';

import { PrescriptionComposePanel } from './prescription-compose-panel';
import { DiagnosisConclusionContent } from '../pages/doctor-diagnosis-page';
import { useRecordDiagnosis } from '../hooks/use-consultation-workspace';
import type { ConsultationWorkspaceResponseDto } from '../types/consultation-workspace.types';

type ConclusionTab = 'diagnosis' | 'prescription';

export interface WorkbenchConclusionStepProps {
  workspace: ConsultationWorkspaceResponseDto;
  onReload: () => void;
  onDirtyChange: (isDirty: boolean) => void;
  onOpenSign: () => void;
  defaultTab?: ConclusionTab;
}

/** Bước Kết luận & kê đơn: hai tab dùng lại nguyên màn chẩn đoán và màn kê đơn hiện có. */
export function WorkbenchConclusionStep({
  workspace,
  onReload,
  onDirtyChange,
  onOpenSign,
  defaultTab = 'diagnosis',
}: WorkbenchConclusionStepProps) {
  const [tab, setTab] = useState<ConclusionTab>(defaultTab);
  const [syncedDefaultTab, setSyncedDefaultTab] = useState<ConclusionTab>(defaultTab);
  const recordDiagnosis = useRecordDiagnosis();

  if (defaultTab !== syncedDefaultTab) {
    setSyncedDefaultTab(defaultTab);
    setTab(defaultTab);
  }

  return (
    <div className="space-y-3">
      <div role="tablist" aria-label="Kết luận và kê đơn" className="flex gap-1.5">
        {[
          { id: 'diagnosis' as const, label: 'Kết luận ICD-10' },
          { id: 'prescription' as const, label: 'Kê đơn thuốc' },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            onClick={() => setTab(item.id)}
            className={`rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
              tab === item.id
                ? 'border-primary bg-primary text-white'
                : 'border-border bg-white text-sub hover:bg-canvas'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'diagnosis' ? (
        <DiagnosisConclusionContent
          key={workspace.visit.visitCode}
          workspace={workspace}
          isSaving={recordDiagnosis.isPending}
          onReload={onReload}
          onSave={recordDiagnosis.mutateAsync}
          onDirtyChange={onDirtyChange}
          onGuardNavigate={() => undefined}
          embedded
          onOpenPrescription={() => setTab('prescription')}
          onOpenComplete={onOpenSign}
        />
      ) : (
        <>
          <Alert tone="info">
            Đơn nháp chỉ được phát hành khi bấm “Ký & hoàn tất” ở bước cuối.
          </Alert>
          <PrescriptionComposePanel visitIdOrCode={workspace.visit.visitCode} />
        </>
      )}
    </div>
  );
}
