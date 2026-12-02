import { AlertTriangle, RefreshCw } from 'lucide-react';

import { getErrorMessage } from '@/shared/lib/get-error-message';
import { Badge } from '@/shared/ui/badge';
import { Spinner } from '@/shared/ui/spinner';

import { useShiftPatients } from '../hooks/use-doctor-schedule';
import {
  resolveAppointmentStatusMeta,
  resolveVisitStatusMeta,
} from '../utils/doctor-schedule-meta';

interface DoctorScheduleShiftPatientsProps {
  shiftId: number;
  /** Tiêu đề bảng đọc cho screen reader, vd "Danh sách bệnh nhân ca 07:30 – 11:30". */
  caption: string;
}

/** Bảng bệnh nhân đăng ký của một ca; dùng chung cho chế độ Ngày và panel ngày của chế độ Tháng. */
export function DoctorScheduleShiftPatients({
  shiftId,
  caption,
}: DoctorScheduleShiftPatientsProps) {
  const { data, isPending, isError, error, refetch, isFetching } = useShiftPatients(shiftId);

  if (isPending) {
    return (
      <div
        role="status"
        className="flex items-center justify-center gap-2 px-6 py-8 text-xs text-sub"
      >
        <Spinner className="h-4 w-4 text-primary" />
        Đang tải danh sách bệnh nhân...
      </div>
    );
  }

  if (isError || !data) {
    return (
      <div role="alert" className="flex flex-col items-center gap-2 px-6 py-8 text-center">
        <AlertTriangle className="h-6 w-6 text-rose-500" aria-hidden="true" />
        <div className="text-xs font-semibold text-navy">Không tải được bệnh nhân của ca này</div>
        <div className="text-[11px] text-rose-600">
          {getErrorMessage(error, 'Vui lòng thử lại sau.')}
        </div>
        <button
          type="button"
          onClick={() => void refetch()}
          disabled={isFetching}
          className="mt-1 inline-flex items-center gap-1.5 rounded-lg border border-border bg-white px-3 py-1.5 text-xs font-semibold text-navy transition-colors hover:bg-canvas disabled:opacity-60"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Thử lại
        </button>
      </div>
    );
  }

  if (data.patients.length === 0) {
    return (
      <div className="px-6 py-8 text-center text-xs text-sub">
        Chưa có bệnh nhân đăng ký ca này.
      </div>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[720px] text-left text-xs">
        <caption className="sr-only">{caption}</caption>
        <thead className="bg-canvas text-[10px] font-bold tracking-wider text-sub uppercase">
          <tr>
            <th scope="col" className="px-6 py-2.5">
              Bệnh nhân
            </th>
            <th scope="col" className="px-4 py-2.5">
              Mã bệnh nhân
            </th>
            <th scope="col" className="px-4 py-2.5">
              Giờ hẹn
            </th>
            <th scope="col" className="px-4 py-2.5">
              Lịch hẹn
            </th>
            <th scope="col" className="px-4 py-2.5">
              Lượt khám
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {data.patients.map((patient) => {
            const appointment = resolveAppointmentStatusMeta(patient.appointmentStatus);
            const visit = resolveVisitStatusMeta(patient.visitStatus);
            return (
              <tr key={patient.appointmentId} className="hover:bg-canvas/60">
                <td className="px-6 py-3">
                  <div className="font-semibold text-ink">{patient.patientName}</div>
                  <div className="font-mono text-[10px] text-sub">{patient.appointmentCode}</div>
                </td>
                <td className="px-4 py-3 font-mono text-[11px] text-sub">{patient.patientCode}</td>
                <td className="px-4 py-3 font-mono font-semibold text-ink">
                  {patient.scheduledTime}
                </td>
                <td className="px-4 py-3">
                  <Badge tone={appointment.tone}>{appointment.label}</Badge>
                </td>
                <td className="px-4 py-3">
                  <Badge tone={visit.tone}>{visit.label}</Badge>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
