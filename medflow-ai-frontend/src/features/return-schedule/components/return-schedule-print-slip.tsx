import { QRCodeSVG } from 'qrcode.react';
import { Building2, MapPin, QrCode, Stethoscope } from 'lucide-react';

import { Badge } from '@/shared/ui/badge';
import { HoldBadges } from '@/shared/ui/hold-badges';

import type { VisitReturnScheduleTicketDto } from '../types/return-schedule.types';

/** Id vùng in chuẩn của phiếu hẹn trả kết quả — tái dùng bởi modal in lẫn modal lập phiếu. */
export const RETURN_SCHEDULE_PRINT_AREA_ID = 'return-schedule-print-area';

interface ReturnSchedulePrintSlipProps {
  ticket: VisitReturnScheduleTicketDto;
}

function formatDateTimeLabel(iso?: string | null): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

function formatDateLabel(iso?: string | null): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleDateString('vi-VN');
}

/**
 * Phiếu hẹn trả kết quả cận lâm sàng — mẫu Baseline IX.4.
 * Chứng từ thuần túy: KHÔNG tạo lịch hẹn khám mới, KHÔNG đóng lượt khám.
 */
export function ReturnSchedulePrintSlip({ ticket }: ReturnSchedulePrintSlipProps) {
  const services = ticket.serviceNames.length > 0 ? ticket.serviceNames : [];
  const orderCodes = ticket.orderCodes.length > 0 ? ticket.orderCodes : [];

  return (
    <article
      id={RETURN_SCHEDULE_PRINT_AREA_ID}
      aria-label="Phiếu hẹn trả kết quả cận lâm sàng"
      className="rounded-2xl border border-border bg-white p-6 shadow-sm print:rounded-none print:border-0 print:shadow-none"
    >
      {/* Hospital header */}
      <div className="flex items-start justify-between gap-4 border-b-2 border-ink pb-4">
        <div className="flex items-start gap-3">
          <div
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary text-white"
            aria-hidden="true"
          >
            <Building2 className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <p className="text-xs font-extrabold uppercase tracking-wide text-navy">
              {ticket.hospitalName}
            </p>
            <p className="text-[11px] text-sub">
              {ticket.hospitalAddress ?? ''}
              {ticket.departmentName ? ` • ${ticket.departmentName}` : ''}
            </p>
          </div>
        </div>
        <div className="text-right">
          <p className="font-mono text-[10px] uppercase tracking-wider text-sub">
            MEDFLOW HOSPITAL
          </p>
          <p className="mt-0.5 font-mono text-[11px] font-semibold text-ink">
            {ticket.scheduleCode}
          </p>
        </div>
      </div>

      {/* Title */}
      <div className="mt-4 text-center">
        <h2 className="text-base font-extrabold uppercase tracking-wide text-navy">
          {ticket.ticketTitle}
        </h2>
        <p className="mt-0.5 text-[10px] font-semibold uppercase tracking-[0.2em] text-sub">
          DIAGNOSTIC RESULT RETURN TICKET
        </p>
      </div>

      {/* Identity strip */}
      <div className="mt-4 grid grid-cols-3 divide-x divide-sky-200 rounded-xl border-2 border-dashed border-sky-300 bg-sky-50/50 p-3 text-center">
        <div className="px-2">
          <p className="text-[10px] font-bold uppercase tracking-wider text-sub">Mã phiếu hẹn</p>
          <p className="mt-0.5 font-mono text-sm font-extrabold text-primary">
            {ticket.scheduleCode}
          </p>
        </div>
        <div className="px-2">
          <p className="text-[10px] font-bold uppercase tracking-wider text-sub">Mã bệnh nhân</p>
          <p className="mt-0.5 font-mono text-sm font-extrabold text-ink">{ticket.patientCode}</p>
        </div>
        <div className="px-2">
          <p className="text-[10px] font-bold uppercase tracking-wider text-sub">Mã lượt khám</p>
          <p className="mt-0.5 font-mono text-sm font-extrabold text-ink">
            {ticket.visitCode ?? '—'}
          </p>
        </div>
      </div>

      {/* Patient + doctor */}
      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <section
          aria-label="Thông tin người bệnh"
          className="rounded-xl border border-border p-3.5"
        >
          <p className="text-[10px] font-bold uppercase tracking-wider text-sub">
            Thông tin người bệnh
          </p>
          <dl className="mt-2 space-y-1.5 text-xs">
            <div>
              <dt className="text-[10px] text-sub">Họ và tên</dt>
              <dd className="text-sm font-bold uppercase text-ink">{ticket.patientFullName}</dd>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <dt className="text-[10px] text-sub">Ngày sinh</dt>
                <dd className="font-semibold text-ink">{formatDateLabel(ticket.dateOfBirth)}</dd>
              </div>
              <div>
                <dt className="text-[10px] text-sub">Giới tính</dt>
                <dd className="font-semibold text-ink">{ticket.gender ?? '—'}</dd>
              </div>
            </div>
            <div>
              <dt className="text-[10px] text-sub">Số điện thoại</dt>
              <dd className="font-semibold text-ink">{ticket.phone ?? '—'}</dd>
            </div>
          </dl>
        </section>

        <section aria-label="Bác sĩ phụ trách" className="rounded-xl border border-border p-3.5">
          <p className="text-[10px] font-bold uppercase tracking-wider text-sub">
            Bác sĩ phụ trách
          </p>
          <div className="mt-2 flex items-start gap-2">
            <Stethoscope className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <div>
              <p className="text-sm font-bold text-navy">{ticket.doctorName ?? '—'}</p>
              <p className="text-[11px] text-sub">
                {ticket.doctorTitle ?? ''}
                {ticket.departmentName ? ` • ${ticket.departmentName}` : ''}
              </p>
            </div>
          </div>
          <div className="mt-2 border-t border-border pt-2">
            <Badge tone="sky">{ticket.statusLabel}</Badge>
          </div>
        </section>
      </div>

      {/* Services table */}
      <section className="mt-4" aria-label="Danh sách dịch vụ cận lâm sàng">
        <p className="text-[10px] font-bold uppercase tracking-wider text-sub">
          Dịch vụ cận lâm sàng chờ kết quả
        </p>
        <table className="mt-1.5 w-full border-collapse text-xs">
          <thead>
            <tr className="border-y border-border bg-canvas text-left">
              <th className="px-2 py-1.5 font-bold text-sub">STT</th>
              <th className="px-2 py-1.5 font-bold text-sub">Tên dịch vụ</th>
              <th className="px-2 py-1.5 font-bold text-sub">Mã phiếu chỉ định</th>
            </tr>
          </thead>
          <tbody>
            {services.length === 0 ? (
              <tr className="border-b border-border">
                <td className="px-2 py-1.5 font-mono text-sub">1</td>
                <td className="px-2 py-1.5 font-semibold text-ink">Theo phiếu chỉ định gốc</td>
                <td className="px-2 py-1.5 font-mono text-ink">{orderCodes[0] ?? '—'}</td>
              </tr>
            ) : (
              services.map((serviceName, index) => (
                <tr key={`${serviceName}-${index}`} className="border-b border-border">
                  <td className="px-2 py-1.5 font-mono text-sub">{index + 1}</td>
                  <td className="px-2 py-1.5 font-semibold text-ink">{serviceName}</td>
                  <td className="px-2 py-1.5 font-mono text-ink">{orderCodes[index] ?? '—'}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </section>

      {/* CRITICAL: two distinct time lines */}
      <section
        className="mt-4 rounded-xl border-2 border-primary/40 bg-sky-50/60 p-4"
        aria-label="Mốc thời gian hẹn trả kết quả"
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-sub">
              Thời gian dự kiến đủ kết quả:
            </p>
            <p
              className="mt-0.5 text-sm font-extrabold text-navy"
              data-testid="print-slip-expected-result-at"
            >
              {formatDateTimeLabel(ticket.expectedResultAt)}
            </p>
          </div>
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-sub">
              Thời gian hẹn quay lại:
            </p>
            <p
              className="mt-0.5 text-sm font-extrabold text-primary"
              data-testid="print-slip-scheduled-return-at"
            >
              {formatDateTimeLabel(ticket.scheduledReturnAt)}
            </p>
            <div className="mt-1.5 flex flex-wrap gap-1">
              <HoldBadges
                compact
                estimatedCallAt={ticket.estimatedCallAt}
                holdExpiresAt={ticket.holdExpiresAt}
              />
            </div>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-sky-200 pt-2 text-[11px] text-sub">
          <span className="inline-flex items-center gap-1">
            <MapPin className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
            <span>
              Địa điểm tiếp nhận:{' '}
              <strong className="text-ink" data-testid="print-slip-return-location">
                {ticket.returnLocation}
              </strong>
            </span>
          </span>
          <span>
            Hạn quay lại tối đa:{' '}
            <strong className="text-ink">{formatDateTimeLabel(ticket.incompleteDeadline)}</strong>
          </span>
        </div>
      </section>

      {/* Instructions + QR placeholder */}
      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <section
          className="rounded-xl border border-amber-200 bg-amber-50/60 p-3.5 text-xs leading-relaxed text-ink sm:col-span-2"
          aria-label="Hướng dẫn cho bệnh nhân"
        >
          <p className="text-[10px] font-bold uppercase tracking-wider text-amber-700">
            Hướng dẫn cho bệnh nhân
          </p>
          <p className="mt-1 whitespace-pre-line">
            {ticket.instructions ??
              'Vui lòng mang theo phiếu hẹn này cùng giấy tờ tùy thân khi quay lại nhận kết quả.'}
          </p>
          {ticket.note && (
            <p className="mt-1.5 border-t border-amber-200 pt-1.5 text-[11px] text-sub">
              Ghi chú: {ticket.note}
            </p>
          )}
        </section>

        {ticket.scanUrl ? (
          <div
            className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-white p-3.5 text-center"
            aria-label="QR phiếu hẹn"
            data-testid="return-schedule-qr"
          >
            <QRCodeSVG
              value={ticket.scanUrl}
              level="M"
              marginSize={4}
              bgColor="#ffffff"
              fgColor="#000000"
              title="QR phiếu hẹn trả kết quả"
              style={{ width: '30mm', height: '30mm' }}
            />
            {ticket.scanCode && (
              <p className="mt-1 font-mono text-[10px] font-semibold tracking-wide text-ink">
                {ticket.scanCode}
              </p>
            )}
          </div>
        ) : (
          <div
            className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border p-3.5 text-center"
            aria-label="QR tra cứu minh họa"
          >
            <QrCode className="h-16 w-16 text-ink" aria-hidden="true" />
            <p className="mt-1 text-[10px] font-semibold uppercase tracking-wider text-sub">
              QR tra cứu minh họa
            </p>
            <p className="font-mono text-[9px] text-sub">{ticket.scheduleCode}</p>
          </div>
        )}
      </div>

      {/* Signature area */}
      <div className="mt-5 grid grid-cols-2 gap-4 text-center text-xs">
        <div>
          <p className="font-bold uppercase tracking-wide text-sub">Người bệnh / Người nhà</p>
          <p className="mt-0.5 text-[10px] italic text-sub">(Ký và ghi rõ họ tên)</p>
          <div className="mt-12 border-t border-dashed border-border" aria-hidden="true" />
        </div>
        <div>
          <p className="font-bold uppercase tracking-wide text-sub">Nhân viên lập phiếu</p>
          <p className="mt-0.5 text-[10px] italic text-sub">(Ký và ghi rõ họ tên)</p>
          <p className="mt-12 font-semibold text-ink">{ticket.createdByStaffName ?? ''}</p>
        </div>
      </div>

      {/* Footer disclaimer */}
      <footer className="mt-5 border-t border-border pt-3 text-[10px] leading-relaxed text-sub">
        <p data-testid="print-slip-disclaimer">
          Mẫu nội bộ đề xuất của MedFlow – không phải biểu mẫu chính thức của Bộ Y tế.
        </p>
        <p className="mt-0.5 flex flex-wrap items-center justify-between gap-2">
          <span>
            In lúc: {formatDateTimeLabel(ticket.printedAt)} • Bản in: {ticket.copies}
          </span>
          <span>Phiếu hẹn không thay thế phiếu khám bệnh và không đóng lượt khám hiện tại.</span>
        </p>
      </footer>
    </article>
  );
}
