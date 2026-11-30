import { useQuery } from '@tanstack/react-query';
import { AxiosError } from 'axios';
import { Building2, QrCode } from 'lucide-react';
import type { ReactNode } from 'react';
import { Navigate, useParams } from 'react-router-dom';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { hasAnyRole } from '@/features/auth/utils/rbac';
import { getErrorMessage } from '@/shared/lib/get-error-message';
import { Alert } from '@/shared/ui/alert';
import { Card } from '@/shared/ui/card';

import { fetchPatientScanResolve, PATIENT_SCAN_NOT_FOUND_MESSAGE } from '../api/patient-scan.api';
import {
  PatientScanResultCard,
  PatientScanResultSkeleton,
} from '../components/patient-scan-result-card';
import { extractScanCode } from '../utils/extract-scan-code';

const PATIENT_SCAN_FALLBACK = 'Không thể tra cứu phiếu. Vui lòng thử lại.';

interface ProblemDetailsShape {
  detail?: string;
  title?: string;
  message?: string;
  error?: string;
}

/** Lỗi trang bệnh nhân: ưu tiên ProblemDetails backend, đặc biệt giữ nguyên message 404 chung. */
function resolvePatientScanErrorMessage(error: unknown): string {
  if (error instanceof AxiosError) {
    const status = error.response?.status;
    const data = error.response?.data as ProblemDetailsShape | string | undefined;
    const hasProblemDetail =
      typeof data === 'string'
        ? data.length > 0
        : Boolean(data && (data.detail || data.title || data.message || data.error));

    if (!hasProblemDetail) {
      if (status === 404) return PATIENT_SCAN_NOT_FOUND_MESSAGE;
      if (status === 403) {
        return 'Trang này chỉ dành cho tài khoản bệnh nhân. Vui lòng đưa phiếu cho quầy tiếp đón.';
      }
      if (status === 401) return 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.';
      if (status === 400) {
        return 'Mã quét không hợp lệ. Vui lòng quét lại mã in trên phiếu.';
      }
    }
  }
  return getErrorMessage(error, PATIENT_SCAN_FALLBACK);
}

function PatientScanShell({ children }: { children: ReactNode }) {
  return (
    <main className="min-h-screen bg-canvas px-4 py-6 text-ink sm:py-10">
      <div className="mx-auto w-full max-w-md">
        <header className="mb-4 flex items-center gap-2 text-sub">
          <span
            className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-white"
            aria-hidden="true"
          >
            <QrCode className="h-4 w-4" />
          </span>
          <span className="text-sm font-semibold text-navy">Phiếu hẹn điện tử</span>
        </header>
        {children}
        <p className="mt-5 flex items-center justify-center gap-1.5 text-[11px] font-medium text-sub">
          <Building2 className="h-3.5 w-3.5" aria-hidden="true" />
          MedFlow Hospital
        </p>
      </div>
    </main>
  );
}

function PatientScanLookup({ code }: { code: string }) {
  const { data, isPending, isError, error } = useQuery({
    queryKey: ['patient-scan-resolve', code],
    queryFn: ({ signal }) => fetchPatientScanResolve(code, signal),
  });

  return (
    <>
      {isPending && <PatientScanResultSkeleton />}

      {isError && (
        <Card className="p-5" role="alert">
          <p className="text-base font-bold text-navy">Không tra cứu được phiếu</p>
          <div className="mt-3">
            <Alert tone="error">{resolvePatientScanErrorMessage(error)}</Alert>
          </div>
          <p className="mt-3 text-xs leading-relaxed text-sub">
            Nếu đây là phiếu của bạn, vui lòng kiểm tra lại mã trên phiếu hoặc đưa phiếu cho quầy
            tiếp đón để được hỗ trợ.
          </p>
        </Card>
      )}

      {data && <PatientScanResultCard result={data} />}
    </>
  );
}

function InvalidScanCodeCard() {
  return (
    <Card className="p-5" role="alert">
      <p className="text-base font-bold text-navy">Mã phiếu không hợp lệ</p>
      <div className="mt-3">
        <Alert tone="error">
          Mã phiếu trên đường dẫn không hợp lệ. Vui lòng quét lại mã in trên phiếu.
        </Alert>
      </div>
    </Card>
  );
}

function ReceptionNotice() {
  return (
    <section className="rounded-2xl border border-border bg-white p-8 text-center shadow-sm">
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
  );
}

/**
 * Route `/s/:code` (QR in trên phiếu):
 * - RECEPTION: chuyển `/reception?scan=CODE` — giữ nguyên luồng staff. Ưu tiên trước PATIENT để
 *   tài khoản vừa lễ tân vừa bệnh nhân không rơi vào trang bệnh nhân (endpoint patient trả 403 cho staff).
 * - PATIENT: tra cứu `GET /patient/scan/{code}` và hiển thị thẻ mobile-first, chỉ xem.
 * - Chưa login: `RequireAuth` (bọc route `/s/:code` trong app-router) chuyển `/login?returnUrl=/s/CODE`;
 *   sau khi login quay lại đúng `/s/CODE` rồi mới phân nhánh theo role.
 * - Role khác ngoài RECEPTION/PATIENT (DOCTOR, PHARMACY...): thông báo đưa phiếu cho quầy tiếp đón,
 *   KHÔNG gọi API. Trang thông báo này KHÔNG dành cho người chưa login.
 */
export function ScanEntryPage() {
  const user = useAuthStore((state) => state.user);
  const { code: rawCode } = useParams<{ code: string }>();
  const code = extractScanCode(rawCode);
  const roles = user?.roles ?? [];

  if (code && hasAnyRole(roles, ['RECEPTION'])) {
    return <Navigate to={`/reception?scan=${encodeURIComponent(code)}`} replace />;
  }

  if (hasAnyRole(roles, ['PATIENT'])) {
    return (
      <PatientScanShell>
        {code ? <PatientScanLookup code={code} /> : <InvalidScanCodeCard />}
      </PatientScanShell>
    );
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas p-6 text-ink">
      <div className="w-full max-w-md">
        <ReceptionNotice />
      </div>
    </main>
  );
}
