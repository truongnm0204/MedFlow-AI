import {
  ArrowLeft,
  BadgeCheck,
  Building2,
  IdCard,
  Lock,
  Mail,
  Pencil,
  Phone,
  RefreshCw,
  Stethoscope,
} from 'lucide-react';
import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';

import { useLogout } from '@/features/auth/hooks/use-auth';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { getErrorMessage } from '@/shared/lib/get-error-message';
import { Alert } from '@/shared/ui/alert';
import { Avatar } from '@/shared/ui/avatar';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Card, CardContent, CardHeader } from '@/shared/ui/card';
import { Spinner } from '@/shared/ui/spinner';

import { DoctorSidebar } from '../components/doctor-sidebar';
import { DOCTOR_WORKBENCH_META } from '../data/doctor-mock-data';
import { DOCTOR_PROFILE_MOCK } from '../data/doctor-schedule-mock';
import { useDoctorProfile } from '../hooks/use-doctor-schedule';
import type { DoctorProfileDto } from '../types/doctor-schedule.types';

function InfoRow({
  label,
  value,
  mono = false,
}: {
  label: string;
  value?: string | number | null;
  mono?: boolean;
}) {
  const display = value === null || value === undefined || value === '' ? '—' : String(value);
  return (
    <div className="flex items-start justify-between gap-3 border-b border-border py-2.5 text-xs last:border-b-0">
      <dt className="shrink-0 text-sub">{label}</dt>
      <dd className={`text-right font-semibold text-ink ${mono ? 'font-mono' : ''}`}>{display}</dd>
    </div>
  );
}

export function DoctorProfilePage() {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const logout = useLogout();
  const { data, isPending, isFetching, isError, error, refetch } = useDoctorProfile();

  const fallbackProfile = useMemo<DoctorProfileDto>(
    () => ({
      ...DOCTOR_PROFILE_MOCK,
      fullName: user?.fullName?.trim() || DOCTOR_PROFILE_MOCK.fullName,
      email: user?.email || DOCTOR_PROFILE_MOCK.email,
      staffCode: user?.staffCode ?? DOCTOR_PROFILE_MOCK.staffCode,
    }),
    [user],
  );
  const profile = data ?? fallbackProfile;
  const isProvisionalFallback = !data && isError;
  const displayName = profile.fullName.trim() || DOCTOR_WORKBENCH_META.defaultDoctorName;
  const roomLabel = `${profile.roomCode ?? DOCTOR_WORKBENCH_META.roomCode} • ${
    profile.departmentName ?? DOCTOR_WORKBENCH_META.departmentName
  }`;
  const roomDisplay = [profile.roomCode, profile.roomName].filter(Boolean).join(' – ');
  const doctorCode = profile.doctorCode ?? profile.staffCode;

  return (
    <div className="flex min-h-screen bg-canvas font-sans text-ink antialiased">
      <DoctorSidebar doctorName={displayName} roomLabel={roomLabel} />

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 items-center justify-between gap-4 border-b border-border bg-white px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => navigate('/doctor')}
              aria-label="Quay lại tổng quan bàn khám"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-border bg-white text-navy transition-colors hover:bg-canvas"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            </button>
            <div className="min-w-0">
              <h1 className="truncate text-sm font-bold text-navy">Thông tin cá nhân bác sĩ</h1>
              <div className="truncate text-[11px] text-sub">Hồ sơ chuyên môn • {roomLabel}</div>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => void refetch()}
              disabled={isFetching}
              aria-label="Làm mới hồ sơ bác sĩ"
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-white px-2.5 py-1.5 text-xs font-semibold text-navy transition-colors hover:bg-canvas disabled:opacity-60"
            >
              <RefreshCw
                aria-hidden="true"
                className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`}
              />
              <span className="hidden sm:inline">Làm mới</span>
            </button>
            <div className="flex items-center gap-2.5 border-l border-border pl-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-full border border-primary/20 bg-primary/10 text-xs font-bold text-primary">
                {displayName.slice(0, 2).toUpperCase()}
              </div>
              <div className="text-right">
                <div className="text-xs font-bold text-navy">{displayName}</div>
                <button
                  type="button"
                  onClick={() => logout.mutate()}
                  className="text-[10px] text-sub transition-colors hover:text-rose-600"
                >
                  Đăng xuất
                </button>
              </div>
            </div>
          </div>
        </header>

        <main className="flex-1 space-y-5 overflow-y-auto p-6">
          {isProvisionalFallback && (
            <Alert tone="info">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  API hồ sơ <code className="font-mono">GET /doctor/me/profile</code> chưa sẵn sàng
                  — đang hiển thị hồ sơ mẫu tạm thời (PROVISIONAL).
                </span>
                <button
                  type="button"
                  onClick={() => void refetch()}
                  className="rounded-lg border border-sky-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-sky-800 transition-colors hover:bg-sky-100"
                >
                  Thử lại
                </button>
              </div>
              {isError && (
                <div className="mt-1 text-[10px] text-sky-700/80">
                  {getErrorMessage(error, 'Không thể tải hồ sơ bác sĩ.')}
                </div>
              )}
            </Alert>
          )}

          {isPending ? (
            <div
              role="status"
              className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-border bg-white p-12 shadow-sm"
            >
              <Spinner className="h-6 w-6 text-primary" />
              <div className="text-xs font-medium text-sub">Đang tải hồ sơ bác sĩ...</div>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
              <div className="space-y-5 xl:col-span-2">
                <Card>
                  <CardContent className="flex flex-wrap items-start gap-4 py-6">
                    <Avatar name={displayName} size="lg" />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-lg font-bold text-navy">{displayName}</h2>
                        <Badge tone="slate">Chỉ đọc</Badge>
                      </div>
                      <div className="mt-1 text-sm font-medium text-sub">
                        {profile.professionalTitle ?? 'Bác sĩ'}
                        {profile.specialtyName ? ` • ${profile.specialtyName}` : ''}
                      </div>
                      <div className="mt-3 flex flex-wrap gap-2">
                        {doctorCode && (
                          <Badge tone="sky" className="font-mono">
                            Mã BS: {doctorCode}
                          </Badge>
                        )}
                        {profile.departmentName && (
                          <Badge tone="emerald">{profile.departmentName}</Badge>
                        )}
                        {profile.roomCode && <Badge tone="amber">Phòng {profile.roomCode}</Badge>}
                      </div>
                    </div>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="flex items-center gap-2">
                    <Stethoscope className="h-4 w-4 text-primary" aria-hidden="true" />
                    <h2 className="text-sm font-bold text-navy">Thông tin chuyên môn</h2>
                  </CardHeader>
                  <CardContent className="pt-0">
                    <dl className="grid grid-cols-1 gap-x-8 sm:grid-cols-2">
                      <InfoRow label="Học hàm / học vị" value={profile.professionalTitle} />
                      <InfoRow label="Chuyên khoa" value={profile.specialtyName} />
                      <InfoRow label="Khoa" value={profile.departmentName} />
                      <InfoRow label="Phòng khám" value={roomDisplay} />
                      <InfoRow label="Mã bác sĩ" value={doctorCode} mono />
                      <InfoRow label="Số CCHN" value={profile.licenseNumber} mono />
                      <InfoRow
                        label="Kinh nghiệm"
                        value={
                          profile.yearsOfExperience != null
                            ? `${profile.yearsOfExperience} năm`
                            : null
                        }
                      />
                      <InfoRow label="Bệnh viện" value={profile.hospitalName} />
                    </dl>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="flex items-center gap-2">
                    <IdCard className="h-4 w-4 text-primary" aria-hidden="true" />
                    <h2 className="text-sm font-bold text-navy">Liên hệ</h2>
                  </CardHeader>
                  <CardContent className="grid grid-cols-1 gap-x-8 pt-0 sm:grid-cols-2">
                    <div className="flex items-center gap-2 border-b border-border py-2.5 text-xs sm:border-b-0">
                      <Mail className="h-4 w-4 text-sub" aria-hidden="true" />
                      <span className="text-sub">Email</span>
                      <span className="ml-auto font-semibold text-ink">{profile.email ?? '—'}</span>
                    </div>
                    <div className="flex items-center gap-2 border-b border-border py-2.5 text-xs sm:border-b-0">
                      <Phone className="h-4 w-4 text-sub" aria-hidden="true" />
                      <span className="text-sub">Điện thoại</span>
                      <span className="ml-auto font-mono font-semibold text-ink">
                        {profile.phone ?? '—'}
                      </span>
                    </div>
                  </CardContent>
                </Card>

                {profile.bio && (
                  <Card>
                    <CardHeader className="flex items-center gap-2">
                      <BadgeCheck className="h-4 w-4 text-primary" aria-hidden="true" />
                      <h2 className="text-sm font-bold text-navy">Giới thiệu</h2>
                    </CardHeader>
                    <CardContent className="pt-0 text-xs leading-relaxed text-ink">
                      {profile.bio}
                    </CardContent>
                  </Card>
                )}
              </div>

              <div className="space-y-5">
                <Card>
                  <CardHeader className="flex items-center gap-2">
                    <Lock className="h-4 w-4 text-sub" aria-hidden="true" />
                    <h2 className="text-sm font-bold text-navy">Chỉnh sửa hồ sơ</h2>
                  </CardHeader>
                  <CardContent className="space-y-3 pt-0">
                    <p className="text-xs leading-relaxed text-sub">
                      Hợp đồng cập nhật hồ sơ (PUT/PATCH{' '}
                      <code className="font-mono">/doctor/me/profile</code>) chưa được chốt nên biểu
                      mẫu chỉnh sửa tạm khóa. Hồ sơ hiện chỉ đọc.
                    </p>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled
                      title="Chưa có hợp đồng cập nhật hồ sơ — nút chỉnh sửa tạm khóa"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      Chỉnh sửa hồ sơ
                    </Button>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="flex items-center gap-2">
                    <Building2 className="h-4 w-4 text-primary" aria-hidden="true" />
                    <h2 className="text-sm font-bold text-navy">Nguồn dữ liệu</h2>
                  </CardHeader>
                  <CardContent className="space-y-2 pt-0 text-xs text-sub">
                    <p>
                      Endpoint: <code className="font-mono text-ink">GET /doctor/me/profile</code>
                    </p>
                    <p>
                      Trạng thái: <Badge tone="amber">PROVISIONAL</Badge> — BE chưa chốt contract,
                      DTO có thể thay đổi.
                    </p>
                  </CardContent>
                </Card>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
