import type { UseQueryResult } from '@tanstack/react-query';
import { MapPin } from 'lucide-react';

import { getErrorDetail } from '@/shared/lib/get-error-message';
import { Alert } from '@/shared/ui/alert';

import {
  diagnosticAssignments,
  isDiagnosticAssigned,
  resolveDefaultDiagnosticAssignment,
} from '../lib/diagnostic-assignment';
import type { MyDiagnosticAssignment } from '../types/diagnostic-room-scope.types';

interface DiagnosticRoomScopeBannerProps {
  query: UseQueryResult<MyDiagnosticAssignment, Error>;
  className?: string;
}

/**
 * Header phạm vi phòng CLS. Contract chốt Item 171 QĐ1 trả danh sách điểm phục vụ.
 * - Rỗng/không phân công: báo chưa được phân công, không hiện dữ liệu toàn khoa.
 * - Lỗi mạng/404: báo lỗi thật, không bịa phòng.
 * - Nhiều điểm: hiện điểm mặc định + số điểm còn lại, không thay thế bằng dữ liệu toàn khoa.
 */
export function DiagnosticRoomScopeBanner({
  query,
  className = '',
}: DiagnosticRoomScopeBannerProps) {
  const { data, isPending, isError, error, refetch } = query;
  const errorDetail = getErrorDetail(error);

  if (isPending) {
    return (
      <div
        role="status"
        aria-live="polite"
        className={`rounded-xl border border-border bg-white px-4 py-3 text-xs text-sub ${className}`}
      >
        Đang tải phòng cận lâm sàng đang phụ trách...
      </div>
    );
  }

  if (isError) {
    return (
      <div className={className}>
        <Alert tone="error">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-1">
              <div className="text-sm font-bold">Không tải được phạm vi phòng CLS</div>
              {errorDetail && <div>{errorDetail}</div>}
            </div>
            <button
              type="button"
              onClick={() => void refetch()}
              className="rounded-lg border border-rose-300 bg-white px-3 py-1 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-50"
            >
              Thử lại
            </button>
          </div>
        </Alert>
      </div>
    );
  }

  const assignment = resolveDefaultDiagnosticAssignment(data);
  if (!isDiagnosticAssigned(data) || !assignment) {
    return (
      <div className={className}>
        <Alert tone="warning">
          <div className="space-y-1">
            <div className="text-sm font-bold">Chưa được phân công phòng CLS</div>
            <div>
              Tài khoản của bạn chưa được gán điểm dịch vụ/phòng cận lâm sàng đang phụ trách. Danh
              sách bên dưới để trống cho tới khi quản trị cơ sở phân công.
            </div>
          </div>
        </Alert>
      </div>
    );
  }

  const totalPoints = diagnosticAssignments(data).length;
  const pointLabel =
    assignment.servicePointName || assignment.servicePointCode || 'Điểm dịch vụ CLS';
  const showRoomName = Boolean(
    assignment.roomName && assignment.roomName !== assignment.servicePointName,
  );
  const extraParts = [showRoomName ? assignment.roomName : null, assignment.roomLocation].filter(
    (part): part is string => Boolean(part),
  );

  return (
    <div
      role="status"
      aria-live="polite"
      className={`flex flex-wrap items-center gap-2 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-xs text-sky-900 ${className}`}
    >
      <MapPin aria-hidden="true" className="h-4 w-4 shrink-0 text-primary" />
      <span className="font-semibold">
        Phòng đang phụ trách: {pointLabel}
        {extraParts.length > 0 ? ` • ${extraParts.join(' • ')}` : ''}
      </span>
      {assignment.roomCode ? (
        <span className="rounded-md border border-sky-200 bg-white px-2 py-0.5 font-mono text-[10px] font-semibold text-sky-700">
          {assignment.roomCode}
        </span>
      ) : null}
      {totalPoints > 1 ? (
        <span className="rounded-md border border-sky-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-sky-700">
          {totalPoints} điểm phục vụ được phân công
        </span>
      ) : null}
    </div>
  );
}
