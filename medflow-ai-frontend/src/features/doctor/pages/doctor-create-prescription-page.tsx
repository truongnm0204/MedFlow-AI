import { ArrowLeft, Pill } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';

import { useLogout } from '@/features/auth/hooks/use-auth';
import { useAuthStore } from '@/features/auth/store/auth.store';

import { DoctorSidebar } from '../components/doctor-sidebar';
import { PrescriptionComposePanel } from '../components/prescription-compose-panel';
import { DOCTOR_WORKBENCH_META } from '../data/doctor-mock-data';

export function DoctorCreatePrescriptionPage({
  explicitPermissions,
}: { explicitPermissions?: readonly string[] | null } = {}) {
  const params = useParams<{ visitIdOrCode?: string }>();
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const logout = useLogout();
  const visitIdOrCode = params.visitIdOrCode?.trim() ?? '';
  const doctorName = user?.fullName?.trim() || DOCTOR_WORKBENCH_META.defaultDoctorName;
  const roomLabel = `${DOCTOR_WORKBENCH_META.roomCode} • ${DOCTOR_WORKBENCH_META.departmentName}`;

  return (
    <div className="flex min-h-screen bg-canvas font-sans text-ink antialiased">
      <DoctorSidebar doctorName={doctorName} roomLabel={roomLabel} />

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 items-center justify-between gap-4 border-b border-border bg-white px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => navigate('/doctor/workbench')}
              aria-label="Quay lại bàn khám"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-border bg-white text-navy transition-colors hover:bg-canvas"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            </button>
            <div className="min-w-0">
              <h1 className="flex items-center gap-2 truncate text-sm font-bold text-navy">
                <Pill className="h-4 w-4 text-primary" aria-hidden="true" />
                <span>Kê đơn thuốc ngoại trú</span>
              </h1>
              <p className="truncate text-[11px] text-sub">
                Lượt khám <span className="font-mono font-bold">{visitIdOrCode || '—'}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => logout.mutate()}
            disabled={logout.isPending}
            className="rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-canvas disabled:opacity-50"
          >
            Đăng xuất
          </button>
        </header>

        <main className="flex-1 space-y-5 overflow-y-auto p-6">
          <PrescriptionComposePanel
            visitIdOrCode={visitIdOrCode}
            explicitPermissions={explicitPermissions}
          />
        </main>
      </div>
    </div>
  );
}
