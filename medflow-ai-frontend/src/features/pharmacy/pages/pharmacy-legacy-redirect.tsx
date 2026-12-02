import { Navigate, useParams } from 'react-router-dom';

/** `/pharmacy` và các route rỗng của luồng cũ → màn Cấp phát thuốc. */
export function PharmacyWorkbenchRedirect() {
  return <Navigate to="/pharmacy/dispense-workbench" replace />;
}

/** Deep-link cũ `/pharmacy/prescriptions/:code/(prepare|fefo-batches|dispense)` → workbench với đơn đã chọn. */
export function PharmacyPrescriptionStepRedirect() {
  const { prescriptionCode } = useParams<{ prescriptionCode?: string }>();
  const code = prescriptionCode?.trim() || '';
  const target = code
    ? `/pharmacy/dispense-workbench?order=${encodeURIComponent(code)}`
    : '/pharmacy/dispense-workbench';
  return <Navigate to={target} replace />;
}
