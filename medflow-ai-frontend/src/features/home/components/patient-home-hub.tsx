import type { LucideIcon } from 'lucide-react';
import {
  ArrowRight,
  CalendarCheck,
  CheckCircle2,
  ClipboardList,
  FileHeart,
  PhoneCall,
  Pill,
  Plus,
  QrCode,
  Receipt,
  RefreshCw,
  Stethoscope,
  UserCheck,
  Users,
} from 'lucide-react';
import { Link } from 'react-router-dom';

import type { UserDto } from '@/features/auth/types/auth.types';
import { getErrorMessage } from '@/shared/lib/get-error-message';
import { Alert } from '@/shared/ui';

import { PATIENT_QUICK_ACTIONS } from '../data/patient-home-mock';
import { usePatientHomeSummary } from '../hooks/use-patient-home';
import type { PatientQuickAction } from '../types/home.types';
import { PatientNowCard } from './patient-now-card';
import { UpcomingAppointmentsCard } from './upcoming-appointments-card';

interface PatientHomeHubProps {
  user: UserDto | null;
}

const ACTION_ICON_STYLES: Record<PatientQuickAction['accent'], string> = {
  sky: 'bg-sky-100 text-primary',
  indigo: 'bg-indigo-100 text-indigo-600',
  emerald: 'bg-blue-100 text-blue-700',
  amber: 'bg-amber-100 text-amber-600',
};

const QUICK_ACTION_ICONS: Record<string, LucideIcon> = {
  'book-appointment': Stethoscope,
  'emr-records': FileHeart,
  payments: Receipt,
  'my-appointments': QrCode,
};

const METRIC_ITEMS = [
  {
    key: 'upcomingAppointmentsCount' as const,
    label: 'Lịch hẹn sắp tới',
    to: '/appointments',
    icon: CalendarCheck,
    valueColor: 'text-[#0b5eb5]',
    iconBg: 'bg-sky-50 text-primary',
  },
  {
    key: 'familyMembersCount' as const,
    label: 'Hồ sơ người thân',
    to: '/family',
    icon: Users,
    valueColor: 'text-navy',
    iconBg: 'bg-indigo-50 text-indigo-600',
  },
  {
    key: 'completedVisitsCount' as const,
    label: 'Lượt khám hoàn tất',
    to: '/emr',
    icon: ClipboardList,
    valueColor: 'text-emerald-700',
    iconBg: 'bg-emerald-50 text-emerald-600',
  },
  {
    key: 'activePrescriptionsCount' as const,
    label: 'Đơn thuốc còn hạn',
    to: '/emr/prescriptions',
    icon: Pill,
    valueColor: 'text-amber-700',
    iconBg: 'bg-amber-50 text-amber-600',
  },
];

/** Cổng bệnh nhân sau đăng nhập — thiết kế sáng thoáng chuẩn datkhamvatracuukq.benhviennoitiet.vn. */
export function PatientHomeHub({ user }: PatientHomeHubProps) {
  const { data, isPending, isError, error, refetch } = usePatientHomeSummary(true);
  const displayName = user?.fullName || data?.fullName || 'Bệnh nhân';
  const patientCode = user?.patientCode || data?.patientCode || 'PAT-MỚI';

  return (
    <section aria-label="Bảng điều khiển Bệnh nhân" className="bg-canvas">
      {/* Light Sky-Blue Portal Hero Banner (matching datkhamvatracuukq.benhviennoitiet.vn) */}
      <div className="relative overflow-hidden border-b border-sky-200/70 bg-gradient-to-br from-[#cae5fc] via-[#e3f2fd] to-[#cfe8fc]">
        {/* Subtle decorative medical accents */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -left-24 h-80 w-80 rounded-full bg-white/40 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute right-10 bottom-6 h-72 w-72 rounded-full bg-sky-300/25 blur-3xl"
        />

        <div className="relative mx-auto max-w-7xl px-4 pt-6 pb-12 sm:px-6 lg:px-8 lg:pt-8 lg:pb-14">
          {/* Top Compact Patient Identity Strip */}
          <div className="mb-8 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/80 bg-white/75 px-4 py-2.5 shadow-2xs backdrop-blur-sm">
            <div className="flex flex-wrap items-center gap-2.5 text-xs">
              <span className="font-bold text-navy">Xin chào, {displayName}</span>
              <span className="rounded-md bg-sky-100/80 px-2 py-0.5 font-mono text-[11px] font-bold text-[#0b5eb5]">
                Mã BN: {patientCode}
              </span>
              {data?.isVerified && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                  <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                  Đã xác thực
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Link
                to="/profile"
                className="inline-flex items-center gap-1.5 rounded-full border border-sky-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-navy transition-colors hover:border-primary hover:text-primary"
              >
                <UserCheck className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                <span>Hồ sơ cá nhân</span>
              </Link>
              <Link
                to="/family"
                className="inline-flex items-center gap-1.5 rounded-full bg-[#0b5eb5] px-3.5 py-1.5 text-xs font-semibold text-white shadow-2xs transition-colors hover:bg-primary-dark"
              >
                <Users className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Hồ sơ người thân</span>
              </Link>
            </div>
          </div>

          {/* Main 2-column Patient Portal Hero */}
          <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12">
            {/* Left: Bold Headline + 2x2 Portal Action Cards */}
            <div className="space-y-6 lg:col-span-7">
              <div className="space-y-2.5">
                <h1 className="text-3xl leading-tight font-extrabold tracking-tight text-[#0b5eb5] sm:text-4xl">
                  Đặt lịch và xem kết quả khám online
                </h1>
                <p className="max-w-xl text-sm leading-relaxed text-slate-600 sm:text-base">
                  Giờ đây bạn có thể đặt lịch trước khi tới khám và xem được kết quả khám online
                  nhanh chóng mọi lúc mọi nơi
                </p>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {PATIENT_QUICK_ACTIONS.map((item) => {
                  const Icon = QUICK_ACTION_ICONS[item.id] ?? Stethoscope;
                  return (
                    <Link
                      key={item.id}
                      to={item.href}
                      className="group flex items-center gap-4 rounded-2xl border border-white/90 bg-white p-5 shadow-md shadow-sky-900/5 transition-all hover:-translate-y-0.5 hover:border-sky-300 hover:shadow-lg"
                    >
                      <div
                        className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl transition-transform group-hover:scale-105 ${ACTION_ICON_STYLES[item.accent]}`}
                      >
                        <Icon className="h-7 w-7" aria-hidden="true" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-extrabold text-navy group-hover:text-[#0b5eb5] sm:text-base">
                          {item.label}
                        </div>
                        <p className="mt-1 text-xs leading-snug text-sub">{item.description}</p>
                      </div>
                    </Link>
                  );
                })}
              </div>
            </div>

            {/* Right: Organic Framed Doctor-Patient Image + Floating Booking & Hotline Card */}
            <div className="relative mx-auto w-full max-w-lg lg:col-span-5 lg:max-w-none">
              {/* Decorative medical plus accents */}
              <Plus
                aria-hidden="true"
                className="absolute -top-5 left-1/2 hidden h-7 w-7 -translate-x-1/2 stroke-[3] text-sky-500/80 sm:block"
              />
              <Plus
                aria-hidden="true"
                className="absolute right-6 -bottom-4 hidden h-9 w-9 stroke-[3] text-sky-400/70 sm:block"
              />

              <div className="relative pr-0 sm:pr-6">
                <div className="overflow-hidden rounded-tl-[4.5rem] rounded-tr-[1.75rem] rounded-br-[4.5rem] rounded-bl-[1.75rem] border-4 border-white/90 bg-white shadow-xl shadow-sky-900/10">
                  <img
                    src="/assets/home/hero-banner-3.jpg"
                    alt="Bác sĩ tư vấn trực tiếp cho người bệnh tại MedFlowAI"
                    className="aspect-[4/3] w-full object-cover"
                  />
                </div>

                {/* Floating Highlight Card (matching top-right badge in screenshot) */}
                <div className="mt-4 rounded-2xl border border-sky-100 bg-white/95 p-4 shadow-lg backdrop-blur-sm sm:absolute sm:top-4 sm:-right-2 sm:mt-0 sm:w-56">
                  <div className="text-lg font-black tracking-tight text-rose-600">
                    Đặt lịch khám
                  </div>
                  <ul className="mt-2 space-y-1.5 text-xs font-semibold text-navy">
                    <li className="flex items-center gap-1.5">
                      <CheckCircle2
                        className="h-3.5 w-3.5 shrink-0 text-[#0b5eb5]"
                        aria-hidden="true"
                      />
                      <span>Đặt lịch khám online</span>
                    </li>
                    <li className="flex items-center gap-1.5">
                      <CheckCircle2
                        className="h-3.5 w-3.5 shrink-0 text-[#0b5eb5]"
                        aria-hidden="true"
                      />
                      <span>Tra cứu kết quả khám</span>
                    </li>
                    <li className="flex items-center gap-1.5">
                      <CheckCircle2
                        className="h-3.5 w-3.5 shrink-0 text-[#0b5eb5]"
                        aria-hidden="true"
                      />
                      <span>Nhắc lịch tái khám</span>
                    </li>
                  </ul>

                  <a
                    href="tel:19006868"
                    className="mt-3 flex items-center justify-center gap-2 rounded-full bg-gradient-to-r from-rose-600 to-red-500 px-4 py-1.5 font-mono text-base font-black text-white shadow-sm transition-transform hover:scale-[1.02]"
                  >
                    <PhoneCall className="h-4 w-4" aria-hidden="true" />
                    <span>1900 6868</span>
                  </a>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Patient Personal Summary & Upcoming Appointments */}
      <div className="mx-auto max-w-7xl space-y-6 px-4 py-10 sm:px-6 lg:px-8">
        {/* U0 local: luôn giữ thẻ "Bây giờ bạn cần" phía trên tổng quan. */}
        <PatientNowCard />

        {isPending && (
          <div
            role="status"
            className="rounded-2xl border border-border bg-white p-6 text-center text-xs font-medium text-sub shadow-2xs"
          >
            Đang tải thông tin bảng điều khiển bệnh nhân...
          </div>
        )}

        {isError && (
          <Alert tone="error" className="flex items-center justify-between gap-4">
            <span>
              {getErrorMessage(
                error,
                'Không thể tải dữ liệu tổng quan bệnh nhân. Vui lòng thử lại.',
              )}
            </span>
            <button
              type="button"
              onClick={() => void refetch()}
              className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white px-3 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-50"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Thử lại
            </button>
          </Alert>
        )}

        {data && !isPending && !isError && (
          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
            {/* Left: 4 Clean Health Portal Metrics + Doctor Shortcut */}
            <div className="space-y-4 lg:col-span-5">
              <div className="grid grid-cols-2 gap-3.5">
                {METRIC_ITEMS.map((metric) => {
                  const Icon = metric.icon;
                  return (
                    <Link
                      key={metric.key}
                      to={metric.to}
                      className="group rounded-2xl border border-border bg-white p-4 shadow-2xs transition-all hover:-translate-y-0.5 hover:border-sky-300 hover:shadow-md"
                    >
                      <div className="flex items-center justify-between">
                        <div
                          className={`flex h-9 w-9 items-center justify-center rounded-xl ${metric.iconBg}`}
                        >
                          <Icon className="h-4 w-4" aria-hidden="true" />
                        </div>
                        <ArrowRight
                          className="h-3.5 w-3.5 text-slate-300 transition-transform group-hover:translate-x-0.5 group-hover:text-primary"
                          aria-hidden="true"
                        />
                      </div>
                      <div
                        className={`mt-3 font-mono text-2xl font-extrabold tabular-nums ${metric.valueColor}`}
                      >
                        {data.metrics[metric.key]}
                      </div>
                      <div className="mt-0.5 text-xs font-semibold text-sub">{metric.label}</div>
                    </Link>
                  );
                })}
              </div>

              <div className="flex items-center justify-between gap-3 rounded-2xl border border-sky-200/80 bg-white p-4 shadow-2xs">
                <div>
                  <div className="text-xs font-extrabold text-navy">
                    Tra cứu bác sĩ &amp; lịch khám theo chuyên khoa
                  </div>
                  <p className="mt-0.5 text-[11px] text-sub">
                    Xem danh sách Tiến sĩ, BS.CKII và bảng giá niêm yết công khai.
                  </p>
                </div>
                <Link
                  to="/doctors"
                  className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-sky-50 px-3.5 py-2 text-xs font-bold text-[#0b5eb5] transition-colors hover:bg-[#0b5eb5] hover:text-white"
                >
                  <span>Tìm bác sĩ</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>
            </div>

            {/* Right: Upcoming Appointments */}
            <div className="lg:col-span-7">
              <UpcomingAppointmentsCard appointments={data.upcomingAppointments} />
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
