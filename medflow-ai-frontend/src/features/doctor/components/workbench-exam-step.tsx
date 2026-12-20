import { useState } from 'react';

import { getErrorMessage } from '@/shared/lib/get-error-message';
import { Alert } from '@/shared/ui/alert';

import { ConsultationVitalsAndClinicalCard } from './consultation-vitals-and-clinical-card';
import { useRecordClinicalExamination } from '../hooks/use-consultation-workspace';
import type {
  ConsultationWorkspaceResponseDto,
  RecordClinicalExaminationRequest,
} from '../types/consultation-workspace.types';

export interface WorkbenchExamStepProps {
  workspace: ConsultationWorkspaceResponseDto;
  canWriteMedicalRecord: boolean;
  onDirtyChange: (isDirty: boolean) => void;
}

/** Bước Khám: tái dùng nguyên card sinh hiệu + khám lâm sàng, không viết lại luồng ghi bệnh án. */
export function WorkbenchExamStep({
  workspace,
  canWriteMedicalRecord,
  onDirtyChange,
}: WorkbenchExamStepProps) {
  const recordMutation = useRecordClinicalExamination();
  const [recordError, setRecordError] = useState<string | null>(null);
  // Phiên đang mở và được ghi lâm sàng → mở sẵn form: bước Khám giờ là bước riêng của stepper,
  // bác sĩ vào đây là để ghi/cập nhật, không phải xem tóm tắt rồi bấm thêm một nút nữa.
  const [formOpen, setFormOpen] = useState<boolean>(
    workspace.workspaceState === 'IN_PROGRESS' && workspace.canEditClinical,
  );

  const handleRecord = async (payload: RecordClinicalExaminationRequest): Promise<boolean> => {
    setRecordError(null);
    try {
      await recordMutation.mutateAsync({
        idOrCode: workspace.visit.visitCode,
        payload,
      });
      return true;
    } catch (error) {
      setRecordError(
        getErrorMessage(error, 'Không thể lưu thông tin khám lâm sàng cho lượt khám này.'),
      );
      return false;
    }
  };

  return (
    <div className="space-y-3">
      {workspace.workspaceState !== 'IN_PROGRESS' ? (
        <Alert tone="info">
          Ca chưa mở phiên khám. Bấm nút chính “Bắt đầu khám” để mở phiên trước khi ghi nhận.
        </Alert>
      ) : null}
      <ConsultationVitalsAndClinicalCard
        clinicalContext={workspace.clinicalContext}
        canEditClinical={workspace.canEditClinical}
        hasWritePermission={canWriteMedicalRecord}
        readOnlyReason={workspace.readOnlyReason}
        expectedStateVersion={workspace.queue?.stateVersion ?? null}
        isSubmitting={recordMutation.isPending}
        submitError={recordError}
        isFormOpen={formOpen}
        onToggleForm={setFormOpen}
        onSubmitExamination={handleRecord}
        onClearSubmitError={() => setRecordError(null)}
        onDirtyChange={onDirtyChange}
      />
    </div>
  );
}
