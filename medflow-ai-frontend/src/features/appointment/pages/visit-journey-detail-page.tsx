import { ChevronRight, Home } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';

import { AppHeader } from '@/shared/components/layout/app-header';
import { PatientFooter } from '@/shared/components/layout/patient-footer';

import type { VisitTimelineAudience } from '../api/visit-timeline.api';
import { VisitJourneyDetailContent } from '../components/visit-journey-detail-content';
import { useVisitTimelineQuery } from '../hooks/use-visit-timeline';

export type VisitJourneyDetailVariant = 'patient' | 'reception' | 'doctor';

interface VariantMeta {
  /** Trang làm việc/breadcrumb gốc. */
  homeTo: string;
  homeLabel: string;
  /** Màn nguồn để nút quay lại và breadcrumb trỏ về. */
  queueTo: string;
  queueLabel: string;
}

const VARIANT_META: Record<VisitJourneyDetailVariant, VariantMeta> = {
  patient: {
    homeTo: '/',
    homeLabel: 'Trang chủ',
    queueTo: '/patient/visits',
    queueLabel: 'Lượt khám của tôi',
  },
  reception: {
    homeTo: '/reception',
    homeLabel: 'Lễ tân',
    queueTo: '/reception/queue',
    queueLabel: 'Hàng đợi lễ tân',
  },
  doctor: {
    homeTo: '/doctor',
    homeLabel: 'Bác sĩ',
    queueTo: '/doctor/assigned-queue',
    queueLabel: 'Hàng đợi bác sĩ',
  },
};

interface VisitJourneyDetailPageProps {
  /** Chọn nguồn quay lại + có hiển thị chrome cổng bệnh nhân hay không. */
  variant?: VisitJourneyDetailVariant;
}

/** Variant quyết định cả chrome lẫn alias API timeline (BE chốt 4 path cùng payload). */
const AUDIENCE_BY_VARIANT: Record<VisitJourneyDetailVariant, VisitTimelineAudience> = {
  patient: 'patient',
  reception: 'reception',
  doctor: 'doctor',
};

/**
 * Màn chi tiết lượt khám (UI-first) dùng chung cho bệnh nhân, lễ tân và bác sĩ.
 *
 * Dữ liệu lấy từ alias timeline theo vai trò (patient/reception/doctor — BE chốt 4 path cùng payload),
 * shape chuẩn hóa tại `schemas/visit-timeline.schema.ts`.
 */
export function VisitJourneyDetailPage({ variant = 'patient' }: VisitJourneyDetailPageProps) {
  const { visitIdOrCode = '' } = useParams<{ visitIdOrCode: string }>();
  const meta = VARIANT_META[variant];
  const isPatientPortal = variant === 'patient';
  const { data, isPending, isError, error, refetch, isFetching } = useVisitTimelineQuery(
    visitIdOrCode,
    AUDIENCE_BY_VARIANT[variant],
  );

  return (
    <div className="flex min-h-screen flex-col bg-canvas font-sans text-ink antialiased">
      {isPatientPortal ? <AppHeader /> : null}

      <main className={isPatientPortal ? 'flex-1 pb-16 pt-5' : 'flex-1 py-6'}>
        <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8">
          <nav aria-label="Breadcrumb" className="mb-4 flex items-center gap-2 text-xs text-sub">
            <Link
              to={meta.homeTo}
              className="flex items-center gap-1.5 transition-colors hover:text-primary"
            >
              <Home className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{meta.homeLabel}</span>
            </Link>
            <ChevronRight className="h-3.5 w-3.5 text-sub/60" aria-hidden="true" />
            <Link to={meta.queueTo} className="transition-colors hover:text-primary">
              {meta.queueLabel}
            </Link>
            <ChevronRight className="h-3.5 w-3.5 text-sub/60" aria-hidden="true" />
            <span className="font-semibold text-primary">Lộ trình lượt khám</span>
          </nav>

          <VisitJourneyDetailContent
            visitIdOrCode={visitIdOrCode}
            data={data}
            isPending={isPending}
            isError={isError}
            error={error}
            isFetching={isFetching}
            onRefresh={() => void refetch()}
            backTo={meta.queueTo}
            backLabel={meta.queueLabel}
          />
        </div>
      </main>

      {isPatientPortal ? <PatientFooter /> : null}
    </div>
  );
}
