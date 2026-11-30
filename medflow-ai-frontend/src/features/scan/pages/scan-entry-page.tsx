import { Building2, QrCode } from 'lucide-react';
import { Navigate, useParams } from 'react-router-dom';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { hasAnyRole } from '@/features/auth/utils/rbac';

import { extractScanCode } from '../utils/extract-scan-code';

/**
 * Route `/s/:code` tối thiểu (QR-1): lễ tân đã đăng nhập → chuyển sang dashboard kèm `?scan=`.
 * Người khác thấy thông báo đưa phiếu cho quầy tiếp đón. KHÔNG gọi API dữ liệu ở bước này.
 */
export function ScanEntryPage() {
  const user = useAuthStore((state) => state.user);
  const { code: rawCode } = useParams<{ code: string }>();
  const code = extractScanCode(rawCode);

  if (code && hasAnyRole(user?.roles ?? [], ['RECEPTION'])) {
    return <Navigate to={`/reception?scan=${encodeURIComponent(code)}`} replace />;
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas p-6 text-ink">
      <section className="w-full max-w-md rounded-2xl border border-border bg-white p-8 text-center shadow-sm">
        <div
          className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-primary text-white"
          aria-hidden="true"
        >
          <QrCode className="h-6 w-6" />
        </div>
        <h1 className="mt-4 text-lg font-bold text-navy">Phiếu hẹn điện tử</h1>
        <p className="mt-2 text-sm leading-relaxed text-sub">
          Vui lòng đưa phiếu này cho quầy tiếp đón để nhân viên tra cứu hồ sơ và hướng dẫn bước tiếp
          theo.
        </p>
        <p className="mt-5 inline-flex items-center gap-1.5 text-[11px] font-medium text-sub">
          <Building2 className="h-3.5 w-3.5" aria-hidden="true" />
          MedFlow Hospital
        </p>
      </section>
    </main>
  );
}
