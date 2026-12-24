import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  ChevronRight,
  Home,
  LayoutDashboard,
  RefreshCw,
} from 'lucide-react';

import { useAuthStore } from '@/features/auth/store/auth.store';
import {
  getRoleDisplayLabel,
  getRoleLandingRoute,
  isStaffRole,
} from '@/features/auth/utils/role-landing';
import { AppHeader } from '@/shared/components/layout/app-header';
import { PatientFooter } from '@/shared/components/layout/patient-footer';
import { buildPrintAreaStyle, printArea } from '@/shared/lib/print-area';

import { EditContactModal } from '../components/edit-contact-modal';
import { PatientContactCard } from '../components/patient-contact-card';
import { PatientMedicalIdentityCard } from '../components/patient-medical-identity-card';
import { PatientProfileActions } from '../components/patient-profile-actions';
import { PatientProfileSidebar } from '../components/patient-profile-sidebar';
import {
  usePatientProfileQuery,
  useUpdatePatientProfileMutation,
} from '../hooks/use-patient-profile';
import type { UpdateMyPatientProfileInput } from '../types/patient-profile.types';

export function PatientProfilePage() {
  const navigate = useNavigate();
  const authUser = useAuthStore((s) => s.user);
  const isStaffAccount = isStaffRole(authUser?.roles) && !authUser?.roles?.includes('PATIENT');
  const roleLabel = getRoleDisplayLabel(authUser?.roles);
  const workbenchRoute = getRoleLandingRoute(authUser?.roles);
  const { data: profile, isPending, isError, error, refetch } = usePatientProfileQuery();
  const updateProfileMutation = useUpdatePatientProfileMutation();
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [saveSuccessBanner, setSaveSuccessBanner] = useState<string | null>(null);

  const handleSaveProfile = async (payload: UpdateMyPatientProfileInput) => {
    await updateProfileMutation.mutateAsync(payload);
    setSaveSuccessBanner('Đã lưu thông tin hồ sơ cá nhân thành công.');
  };

  const handleOpenEditModal = () => {
    if (isStaffAccount) return;
    setSaveSuccessBanner(null);
    setIsEditModalOpen(true);
  };

  const handleDownloadPdf = () => {
    printArea('patient-profile-print-area', {
      documentTitle: `Ho-so-benh-nhan-${profile?.identity.pidNumber ?? profile?.id ?? 'ca-nhan'}`,
    });
  };

  return (
    <div className="flex min-h-screen flex-col bg-canvas font-sans text-ink antialiased">
      <AppHeader />

      <main className="flex-1 pt-5 pb-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <nav
            aria-label="Breadcrumb"
            className="mb-6 flex items-center gap-2 text-xs text-sub print:hidden"
          >
            <Link to="/" className="flex items-center gap-1.5 transition-colors hover:text-primary">
              <Home className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Trang chủ</span>
            </Link>
            <ChevronRight className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            <span>Tài khoản cá nhân</span>
            <ChevronRight className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            <span className="font-semibold text-ink">
              {isStaffAccount ? `Hồ sơ ${roleLabel}` : 'Hồ sơ Bệnh nhân'}
            </span>
          </nav>

          {isStaffAccount && (
            <div className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-sky-200/80 bg-sky-50/70 px-5 py-4 print:hidden">
              <div>
                <p className="text-xs font-bold tracking-wider text-sky-700 uppercase">
                  Tài khoản nhân sự nội bộ • {roleLabel}
                </p>
                <p className="mt-1 text-xs text-sub">
                  Đang hiển thị thông tin tài khoản nhân sự{' '}
                  <span className="font-semibold text-ink">
                    {authUser?.fullName ?? authUser?.email}
                  </span>
                  {authUser?.staffCode ? ` (Mã NV: ${authUser.staffCode})` : ''}.
                </p>
              </div>
              <Link
                to={workbenchRoute}
                className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-primary-dark"
              >
                <LayoutDashboard className="h-4 w-4" aria-hidden="true" />
                <span>Mở Bàn làm việc ({roleLabel})</span>
              </Link>
            </div>
          )}

          {saveSuccessBanner && (
            <div
              role="status"
              className="mb-6 flex items-center gap-2.5 rounded-2xl border border-emerald-200 bg-emerald-50 px-5 py-3.5 text-xs font-semibold text-emerald-800 print:hidden"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
              <span>{saveSuccessBanner}</span>
            </div>
          )}

          {isPending && (
            <div
              role="status"
              className="rounded-2xl border border-border bg-white p-10 text-center shadow-xs print:hidden"
            >
              <div className="mx-auto h-10 w-10 animate-spin rounded-full border-4 border-slate-200 border-t-primary" />
              <p className="mt-4 text-sm font-semibold text-ink">Đang tải hồ sơ bệnh nhân...</p>
            </div>
          )}

          {!isPending && (isError || !profile) && (
            <div
              role="alert"
              className="rounded-2xl border border-rose-200 bg-white p-8 text-center shadow-xs print:hidden"
            >
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-rose-50 text-rose-600">
                <AlertCircle className="h-6 w-6" aria-hidden="true" />
              </div>
              <h1 className="mt-4 text-base font-bold text-ink">
                Không thể tải thông tin hồ sơ bệnh nhân
              </h1>
              <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-sub">
                {error instanceof Error
                  ? error.message
                  : 'Phiên đăng nhập không hợp lệ hoặc máy chủ đang bận. Vui lòng thử lại.'}
              </p>
              <div className="mt-5 flex items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => void refetch()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-white hover:bg-primary-dark"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Thử lại</span>
                </button>
              </div>
            </div>
          )}

          {!isPending && profile && (
            <>
              <div
                id="patient-profile-print-area"
                className="grid grid-cols-1 items-start gap-8 lg:grid-cols-12"
              >
                <style>
                  {buildPrintAreaStyle('patient-profile-print-area', { paper: 'A4', marginMm: 10 })}
                </style>
                <aside className="lg:col-span-4 xl:col-span-4">
                  <PatientProfileSidebar
                    profile={profile}
                    onOpenBookingModal={() => navigate('/booking')}
                  />
                </aside>

                <section className="lg:col-span-8 xl:col-span-8">
                  <PatientMedicalIdentityCard identity={profile.identity} />
                  <PatientContactCard
                    contact={profile.contact}
                    onEditContact={isStaffAccount ? undefined : handleOpenEditModal}
                  />
                  <div className="print:hidden">
                    {!isStaffAccount && (
                      <PatientProfileActions
                        onEditContact={handleOpenEditModal}
                        onDownloadPdf={handleDownloadPdf}
                      />
                    )}

                    {!isStaffAccount && (
                      <div className="mt-6 rounded-2xl border border-border bg-white p-5">
                        <h2 className="text-sm font-bold text-ink">Đã từng khám tại bệnh viện?</h2>
                        <p className="mt-1 text-xs leading-relaxed text-sub">
                          Liên kết tài khoản với hồ sơ bệnh nhân cũ để xem lại lịch sử khám và viện
                          phí. Cần xác thực OTP và nhân viên đối chiếu giấy tờ.
                        </p>
                        <Link
                          to="/patient/identity-claims"
                          className="mt-3 inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-primary-dark focus-visible:ring-2 focus-visible:ring-primary"
                        >
                          <span>Liên kết hồ sơ đã có</span>
                          <ChevronRight className="h-4 w-4" aria-hidden="true" />
                        </Link>
                      </div>
                    )}
                  </div>
                </section>
              </div>

              {isEditModalOpen && (
                <EditContactModal
                  key={`${profile.id}-${profile.contact.phone}-${profile.vitals.bloodType}`}
                  open={isEditModalOpen}
                  onClose={() => setIsEditModalOpen(false)}
                  identity={profile.identity}
                  vitals={profile.vitals}
                  contact={profile.contact}
                  isSubmitting={updateProfileMutation.isPending}
                  onSave={handleSaveProfile}
                />
              )}
            </>
          )}
        </div>
      </main>

      <PatientFooter />
    </div>
  );
}
