import { CalendarClock, CalendarPlus, FileText } from 'lucide-react';

import type { AppointmentJourneyFollowUpDto } from '../types/appointment-journey.types';
import { patientMedicalRecordHref, safeBookingHref } from '../utils/appointment-journey-links';

interface AppointmentJourneyFollowUpProps {
  followUp: AppointmentJourneyFollowUpDto | null;
  medicalRecordId: number | null;
}

/**
 * Khối hẹn tái khám + hồ sơ bệnh án. Chỉ render khi BE trả followUp hoặc medicalRecordId;
 * bookingUrl/medicalRecordId sai contract thì bỏ nút tương ứng, không đoán link.
 */
export function AppointmentJourneyFollowUp({
  followUp,
  medicalRecordId,
}: AppointmentJourneyFollowUpProps) {
  const bookingHref = safeBookingHref(followUp?.bookingUrl);
  const recordHref = patientMedicalRecordHref(medicalRecordId);
  if (!followUp && !recordHref) return null;

  const dateLabel = followUp?.date.split('-').reverse().join('/') ?? '';

  return (
    <div
      data-testid="journey-follow-up"
      className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50/60 p-3 text-[11px]"
    >
      {followUp ? (
        <p className="flex flex-wrap items-center gap-1.5 font-bold text-ink">
          <CalendarClock className="h-3.5 w-3.5 shrink-0 text-emerald-600" aria-hidden="true" />
          <span>Hẹn tái khám {dateLabel}</span>
          {followUp.doctorName?.trim() ? (
            <span className="font-normal text-sub">• {followUp.doctorName.trim()}</span>
          ) : null}
        </p>
      ) : null}

      {bookingHref || recordHref ? (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {bookingHref ? (
            <a
              href={bookingHref}
              className="inline-flex items-center gap-1 rounded-md bg-primary px-2.5 py-1 font-bold text-white hover:bg-primary-dark"
            >
              <CalendarPlus className="h-3 w-3" aria-hidden="true" />
              <span>Đặt lịch</span>
            </a>
          ) : null}
          {recordHref ? (
            <a
              href={recordHref}
              className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-white px-2.5 py-1 font-bold text-emerald-700 hover:bg-emerald-100"
            >
              <FileText className="h-3 w-3" aria-hidden="true" />
              <span>Xem hồ sơ bệnh án</span>
            </a>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
