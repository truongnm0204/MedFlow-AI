import { CalendarClock, ChevronRight, Clock, DoorOpen, Stethoscope } from 'lucide-react';
import { Link } from 'react-router-dom';

import type { AiChatDoctorCard, AiChatDoctorShift } from '../types/ai-chat.types';

const priceFormatter = new Intl.NumberFormat('vi-VN');

/** dd/MM từ dateIso yyyy-MM-dd (không parse Date để tránh lệch múi giờ). */
function formatShiftDateLabel(dateIso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateIso);
  if (!match) return dateIso;
  return `${match[3]}/${match[2]}`;
}

/**
 * Link đặt lịch theo bác sĩ: route `/doctors/{doctorId}/booking` (AppointmentSlotBookingPage).
 * Truyền serviceId + date (yyyy-MM-dd) + slotId (=shift.id giữ nguyên STRING, không convert)
 * để trang booking khôi phục đúng ngày/ca — tên param 'slotId' khớp URLSearchParams hiện có
 * của luồng review.
 */
export function buildDoctorBookingHref(
  doctorId: string,
  serviceId: string,
  shift?: AiChatDoctorShift,
): string {
  const base = `/doctors/${encodeURIComponent(doctorId)}/booking`;
  const params = new URLSearchParams();
  if (serviceId.trim() !== '') params.set('serviceId', serviceId.trim());
  if (shift) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(shift.date)) params.set('date', shift.date);
    if (shift.shiftId.trim() !== '') params.set('slotId', shift.shiftId.trim());
  }
  const query = params.toString();
  return query === '' ? base : `${base}?${query}`;
}

interface AiDoctorCardItemProps {
  doctor: AiChatDoctorCard;
}

/** Một thẻ bác sĩ: họ tên + học hàm, khoa, phòng, giá khám và tối đa 3 ca đặt nhanh. */
function AiDoctorCardItem({ doctor }: AiDoctorCardItemProps) {
  const shifts = doctor.nextShifts.slice(0, 3);
  const displayName =
    doctor.title && doctor.title.trim() !== ''
      ? `${doctor.title} ${doctor.fullName}`
      : doctor.fullName;

  return (
    <div className="rounded-xl border border-border bg-white p-3 shadow-xs">
      <div className="flex items-start gap-2.5">
        <span
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sky-100 text-primary"
          aria-hidden="true"
        >
          <Stethoscope className="h-4.5 w-4.5" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1 space-y-0.5">
          <p className="text-sm font-bold text-ink">{displayName || 'Bác sĩ'}</p>
          <p className="text-xs text-sub">
            {doctor.departmentName || 'Chuyên khoa'}
            {doctor.roomName && doctor.roomName.trim() !== '' && (
              <span className="inline-flex items-center gap-1">
                {' '}
                · <DoorOpen className="inline h-3 w-3" aria-hidden="true" /> {doctor.roomName}
              </span>
            )}
          </p>
          {doctor.examinationPrice !== null && (
            <p className="text-xs font-semibold text-primary">
              {priceFormatter.format(doctor.examinationPrice)} VNĐ
            </p>
          )}
        </div>
      </div>

      {shifts.length > 0 && (
        <ul className="mt-2.5 space-y-1.5">
          {shifts.map((shift) => {
            const label = `${formatShiftDateLabel(shift.date)} ${shift.label} — còn ${shift.remaining} chỗ`;
            return (
              <li key={`${shift.date}-${shift.shiftId}-${shift.label}`}>
                <Link
                  to={buildDoctorBookingHref(doctor.doctorId, doctor.serviceId, shift)}
                  className="flex items-center gap-2 rounded-lg border border-border/80 bg-canvas/60 px-2.5 py-1.5 text-xs font-medium text-ink transition-colors hover:border-sky-300 hover:bg-sky-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <Clock className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                  <span className="flex-1">{label}</span>
                  <span className="shrink-0 font-bold text-primary">Đặt khám</span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}

      <Link
        to={buildDoctorBookingHref(doctor.doctorId, doctor.serviceId)}
        className="mt-2.5 inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-primary px-3.5 py-2 text-xs font-bold text-white transition-colors hover:bg-primary-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1"
      >
        <CalendarClock className="h-4 w-4" aria-hidden="true" />
        <span>Đặt khám với {doctor.fullName || 'bác sĩ'}</span>
        <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
      </Link>
    </div>
  );
}

interface AiDoctorCardsProps {
  doctors: AiChatDoctorCard[] | null | undefined;
}

/**
 * Danh sách thẻ bác sĩ trong khung chat AI. Khi `doctors` vắng/null/rỗng
 * (BE chưa trả trường mới) → KHÔNG render gì, tương thích ngược với FE cũ.
 */
export function AiDoctorCards({ doctors }: AiDoctorCardsProps) {
  if (!doctors || doctors.length === 0) return null;

  return (
    <div className="space-y-2">
      {doctors.map((doctor) => (
        <AiDoctorCardItem key={`${doctor.doctorId}-${doctor.serviceId}`} doctor={doctor} />
      ))}
    </div>
  );
}
