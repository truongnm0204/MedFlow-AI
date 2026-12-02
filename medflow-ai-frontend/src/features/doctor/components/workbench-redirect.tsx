import { Navigate, useLocation, useParams } from 'react-router-dom';

export interface WorkbenchRedirectProps {
  /** Bước đích trên bàn khám (exam/diagnostic/results/conclusion/sign). */
  step?: string;
  tab?: string;
}

/**
 * Chuyển route cũ về bàn khám nhưng giữ mã ca và query cũ (`?visit=`, `?appointment=`).
 * Mã ca lấy từ path param trước, sau đó tới query để deep-link cũ vẫn mở đúng ca.
 */
export function WorkbenchRedirect({ step, tab }: WorkbenchRedirectProps) {
  const { visitIdOrCode } = useParams<{ visitIdOrCode?: string }>();
  const location = useLocation();
  const incoming = new URLSearchParams(location.search);
  const visit =
    visitIdOrCode?.trim() ||
    incoming.get('visit')?.trim() ||
    incoming.get('appointment')?.trim() ||
    '';
  const next = new URLSearchParams();
  if (visit) next.set('visit', visit);
  if (step) next.set('step', step);
  if (tab) next.set('tab', tab);
  incoming.forEach((value, key) => {
    if (!next.has(key)) next.set(key, value);
  });
  const query = next.toString();
  return <Navigate to={`/doctor/workbench${query ? `?${query}` : ''}`} replace />;
}
