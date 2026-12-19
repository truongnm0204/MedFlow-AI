import { parseVnToIso } from '@/shared/lib/dob';
import { getErrorMessage } from '@/shared/lib/get-error-message';
import { toast } from '@/shared/ui/toast';

import { CreatePatientModal } from '../create-patient-modal';
import { UpdatePatientModal } from '../update-patient-modal';
import {
  useCreatePatientMutation,
  usePatientDetail,
  useUpdatePatientMutation,
} from '../../hooks/use-reception-api';
import type { PatientDetail } from '../../types/patient-detail.types';
import type { UpdatePatientFormData } from '../../types/update-patient.types';
import type { WorkbenchDialog } from '../../types/workbench.types';

interface WorkbenchPatientDialogHostProps {
  dialog: WorkbenchDialog | null;
  onClose: () => void;
  onRefresh: () => void;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
}

function toEditPatientForm(detail: PatientDetail): UpdatePatientFormData {
  return {
    patientCode: detail.patientCode,
    fullName: detail.fullName,
    dateOfBirth: detail.dateOfBirthIso ?? (parseVnToIso(detail.dateOfBirth) || detail.dateOfBirth),
    gender: detail.gender,
    ethnicity: '',
    nationalId: detail.cccd,
    phone: detail.phone,
    email: '',
    address: detail.address,
    insuranceNumber: detail.bhytNumber ?? '',
    insuranceFacility: '',
    emergencyContactName: detail.emergencyContact?.name ?? '',
    emergencyContactRelationship: detail.emergencyContact?.relationship ?? '',
    emergencyContactPhone: detail.emergencyContact?.phone ?? '',
  };
}

export function WorkbenchPatientDialogHost({
  dialog,
  onClose,
  onRefresh,
  onNotice,
  onError,
}: WorkbenchPatientDialogHostProps) {
  const createPatientMutation = useCreatePatientMutation();
  const updatePatientMutation = useUpdatePatientMutation();
  const editPatientCode = dialog?.kind === 'edit-patient' ? dialog.patientCode : null;
  const editPatientQuery = usePatientDetail(editPatientCode);
  const editPatient = editPatientQuery.data ? toEditPatientForm(editPatientQuery.data) : null;

  if (dialog?.kind === 'create-patient') {
    return (
      <CreatePatientModal
        open
        onClose={onClose}
        onSubmit={async (form) => {
          try {
            return await createPatientMutation.mutateAsync(form);
          } catch (error) {
            const message = getErrorMessage(error, 'Không tạo được hồ sơ bệnh nhân.');
            onError(message);
            // Toast sống ngoài vòng đời dialog — realtime refetch unmount không nuốt lỗi.
            toast.error(message);
            throw error;
          }
        }}
        onCreated={(result) => {
          onNotice(`Đã tạo hồ sơ ${result.patientCode} — ${result.fullName}.`);
          onRefresh();
          onClose();
        }}
      />
    );
  }

  if (dialog?.kind === 'edit-patient' && editPatient) {
    return (
      <UpdatePatientModal
        open
        patient={editPatient}
        onClose={onClose}
        onSubmit={async (code, values) => {
          try {
            await updatePatientMutation.mutateAsync({ idOrCode: code, values });
            onNotice(`Đã cập nhật hồ sơ ${code} — ${values.fullName}.`);
            onRefresh();
            onClose();
          } catch (error) {
            const message = getErrorMessage(error, 'Không cập nhật được hồ sơ.');
            onError(message);
            // Toast sống ngoài vòng đời dialog — realtime refetch unmount không nuốt lỗi.
            toast.error(message);
          }
        }}
      />
    );
  }

  return null;
}
