import { Navigate, useLocation, useParams } from 'react-router-dom';

/**
 * Chuyển route CLS cũ về bàn làm việc duy nhất, mang theo mã chỉ định nếu có để mở đúng ca.
 */
export function DiagnosticWorkbenchRedirect() {
  const params = useParams<Record<string, string | undefined>>();
  const location = useLocation();
  const search = new URLSearchParams(location.search);
  const orderCode =
    params.orderIdOrCode?.trim() ||
    search.get('order')?.trim() ||
    search.get('orderCode')?.trim() ||
    '';

  const next = new URLSearchParams();
  if (orderCode) next.set('order', orderCode);
  const suffix = next.toString();

  return (
    <Navigate
      to={`/diagnostic/workbench${suffix ? `?${suffix}` : ''}`}
      replace
      state={location.state}
    />
  );
}
