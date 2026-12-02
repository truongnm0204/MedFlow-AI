import { ArrowRight, CalendarCheck2 } from 'lucide-react';

import type {
  BookingDateOption,
  BookingDoctorServiceInfo,
  BookingPatientProfile,
  BookingTimeSlot,
} from '../types/slot-booking.types';
import { getPriceSourceLabel } from '../utils/price-presentation';

interface BookingStickyFooterProps {
  doctorService: BookingDoctorServiceInfo;
  selectedProfile?: BookingPatientProfile;
  selectedDate?: BookingDateOption;
  selectedSlot?: BookingTimeSlot;
  onContinue: () => void;
}

export function BookingStickyFooter({
  doctorService,
  selectedProfile,
  selectedDate,
  selectedSlot,
  onContinue,
}: BookingStickyFooterProps) {
  const formattedPrice = new Intl.NumberFormat('vi-VN').format(doctorService.price);
  const sourceLabel = getPriceSourceLabel(doctorService.priceSource);
  const canContinue = Boolean(selectedProfile && selectedDate && selectedSlot);

  return (
    <section
      aria-label="Tóm tắt lịch khám đã chọn"
      className="mt-6 rounded-2xl border border-sky-200 bg-white p-4 shadow-md sm:px-6 sm:py-4"
    >
      <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
        <div className="flex items-start gap-3.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-primary">
            <CalendarCheck2 className="h-5 w-5" aria-hidden="true" />
          </div>

          <div className="space-y-0.5 text-xs">
            <p className="font-bold text-ink sm:text-sm">
              <span className="text-primary">ĐÃ CHỌN:</span>{' '}
              {selectedSlot && selectedDate ? (
                <>
                  {selectedSlot.timeRange} • {selectedDate.fullDateDisplay} (
                  {selectedSlot.shiftLabel})
                </>
              ) : (
                'Vui lòng chọn ngày và khung giờ khám'
              )}
            </p>
            <p className="text-sub">
              Người khám:{' '}
              <strong className="font-semibold text-ink">
                {selectedProfile?.fullName ?? 'Chưa chọn'}
              </strong>{' '}
              <span>{selectedProfile?.relationshipLabel ?? ''}</span>
            </p>
            <p className="text-sub">
              Bác sĩ:{' '}
              <strong className="font-semibold text-ink">
                {doctorService.doctorName} ({doctorService.shortRoom})
              </strong>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-border pt-3 lg:border-t-0 lg:pt-0">
          <div className="text-left lg:text-right">
            <p className="text-[11px] text-sub">Khám ngoại trú • giá theo ngày khám</p>
            <p className="text-lg font-extrabold text-primary sm:text-xl">
              {formattedPrice} <span className="text-xs font-bold">VNĐ</span>
            </p>
            {sourceLabel ? (
              <p className="text-[10px] font-semibold text-emerald-700">{sourceLabel}</p>
            ) : null}
          </div>

          <button
            type="button"
            disabled={!canContinue}
            onClick={onContinue}
            className="inline-flex items-center gap-2 rounded-xl bg-primary px-5 py-3 text-xs font-bold text-white shadow-sm transition-colors hover:bg-primary-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-60 sm:text-sm"
          >
            <span>Tiếp tục: Soát xét Đặt lịch</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </section>
  );
}
