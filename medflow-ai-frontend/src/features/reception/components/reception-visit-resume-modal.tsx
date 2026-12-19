import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  PauseCircle,
  Play,
  RefreshCw,
  Search,
  Stethoscope,
  UserCheck,
} from 'lucide-react';
import { type FormEvent, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { formatVnd } from '@/features/payment/utils/payment-format';
import {
  enrollVisitQueueApi,
  QUEUE_ENROLLMENT_ERROR_LABELS,
  queueEnrollmentErrorCode,
} from '@/shared/api/queue-enrollments.api';
import { resolveDoctorCapacityError } from '@/shared/lib/doctor-capacity-error';
import { getErrorMessage } from '@/shared/lib/get-error-message';
import { queueStatusLabel, queueTypeLabel, visitStatusLabel } from '@/shared/lib/status-label';
import { Alert } from '@/shared/ui/alert';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Modal } from '@/shared/ui/modal';
import { Spinner } from '@/shared/ui/spinner';
import { toast } from '@/shared/ui/toast';

import {
  deferReceptionVisitOrOrdersApi,
  fetchAssignableDoctorsForResumeApi,
  fetchReceptionVisitResumeContextApi,
  resumeReceptionCrossDayVisitApi,
} from '../api/visit-cross-day.api';
import type {
  DeferVisitOrOrdersResponseDto,
  ResumeCrossDayVisitResponseDto,
  VisitResumeDiagnosticOrderItemDto,
} from '../types/visit-cross-day.types';

export interface ReceptionVisitResumeModalProps {
  open: boolean;
  initialVisitCode?: string | null;
  onClose: () => void;
  onResumed?: (result: ResumeCrossDayVisitResponseDto) => void;
  onDeferred?: (result: DeferVisitOrOrdersResponseDto) => void;
}

type ModalMode = 'DIAGNOSTIC' | 'RETURN_CONSULTATION' | 'EXAMINATION' | 'DEFER';

const PRESENCE_BADGE: Record<string, { label: string; tone: 'emerald' | 'amber' | 'slate' }> = {
  PRESENT: { label: 'Có mặt hôm nay', tone: 'emerald' },
  LEFT: { label: 'Đã rời viện', tone: 'slate' },
  DEFERRED: { label: 'Đang tạm hoãn qua ngày', tone: 'amber' },
};

const OVERDUE_REASON_LABELS: Record<string, string> = {
  DIAGNOSTIC_ORDER_OVERDUE_REVIEW:
    'Có chỉ định cận lâm sàng chưa thực hiện đã quá thời hạn hiệu lực — cần xem xét/gia hạn.',
  RETURN_CONSULTATION_OVERDUE_REVIEW:
    'Lượt khám đã quá cửa sổ hẹn quay lại đọc kết quả — cần bác sĩ xem xét khi khám kết luận.',
};

function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().slice(0, 48);
  }
  return `resume-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function formatLocalDateTime(value: string | null | undefined): string {
  if (!value) return 'Chưa ghi nhận';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function ReceptionVisitResumeModal({
  open,
  initialVisitCode,
  onClose,
  onResumed,
  onDeferred,
}: ReceptionVisitResumeModalProps) {
  const queryClient = useQueryClient();
  const [searchInput, setSearchInput] = useState(initialVisitCode?.trim() ?? '');
  const [activeVisitKey, setActiveVisitKey] = useState(initialVisitCode?.trim() ?? '');
  const [lookupError, setLookupError] = useState<string | null>(null);

  const [mode, setMode] = useState<ModalMode>('DIAGNOSTIC');
  const [selectedOrderById, setSelectedOrderById] = useState<Record<number, boolean>>({});
  const [resumeNotes, setResumeNotes] = useState('');
  const [selectedReassignDoctorId, setSelectedReassignDoctorId] = useState<string>('');

  const [deferOrderById, setDeferOrderById] = useState<Record<number, boolean>>({});
  const [deferredUntilDate, setDeferredUntilDate] = useState('');
  const [patientLeftHospital, setPatientLeftHospital] = useState(true);
  const [deferReason, setDeferReason] = useState('');
  const [localValidationError, setLocalValidationError] = useState<string | null>(null);

  const idempotencyKeysRef = useRef<Record<string, string>>({});

  const contextQuery = useQuery({
    queryKey: ['reception-visit-resume-context', activeVisitKey],
    queryFn: () => fetchReceptionVisitResumeContextApi(activeVisitKey),
    enabled: open && Boolean(activeVisitKey),
    retry: false,
  });

  const ctx = contextQuery.data ?? null;

  const assignableDoctorsQuery = useQuery({
    queryKey: ['reception-visit-assignable-doctors', activeVisitKey],
    queryFn: () => fetchAssignableDoctorsForResumeApi(activeVisitKey),
    enabled:
      open &&
      Boolean(activeVisitKey) &&
      (mode === 'RETURN_CONSULTATION' || mode === 'DIAGNOSTIC' || mode === 'EXAMINATION') &&
      Boolean(ctx),
    retry: false,
  });

  const selectedResumeOrderIds = useMemo<number[]>(() => {
    if (!ctx) return [];
    return ctx.diagnosticOrders
      .filter((order) => {
        const isEligibleOrder =
          order.selectionStatus === 'ACCEPTED' &&
          (order.orderStatus === 'ORDERED' || order.orderStatus === 'CONFIRMED') &&
          order.isPaymentSettled &&
          !order.isExpiredForReview;
        if (!isEligibleOrder) return false;
        const explicit = selectedOrderById[order.orderId];
        return explicit !== undefined ? explicit : order.canResumeToday;
      })
      .map((order) => order.orderId);
  }, [ctx, selectedOrderById]);

  const hasExpiredOrReviewRequiredOrders = useMemo(() => {
    if (!ctx) return false;
    return ctx.diagnosticOrders.some(
      (o) =>
        o.orderStatus !== 'CANCELLED' &&
        (o.isExpiredForReview || o.selectionStatus === 'REVIEW_REQUIRED'),
    );
  }, [ctx]);

  const isReturnWindowOverdue = useMemo(() => {
    if (!ctx) return false;
    return ctx.overdueReviewReasons.includes('RETURN_CONSULTATION_OVERDUE_REVIEW');
  }, [ctx]);

  const selectedDeferOrderIds = useMemo<number[]>(() => {
    if (!ctx) return [];
    return ctx.diagnosticOrders
      .filter((order) => Boolean(deferOrderById[order.orderId]))
      .map((order) => order.orderId);
  }, [ctx, deferOrderById]);

  const resumeMutation = useMutation({
    mutationFn: async (coordinationPurpose?: 'RESULT_CONCLUSION' | 'CLINICAL_REVIEW') => {
      if (!ctx) throw new Error('Chưa tải ngữ cảnh lượt khám.');
      const target =
        coordinationPurpose === 'CLINICAL_REVIEW' || mode === 'RETURN_CONSULTATION'
          ? 'RETURN_CONSULTATION'
          : 'DIAGNOSTIC';
      const effectivePurpose =
        target === 'RETURN_CONSULTATION' ? (coordinationPurpose ?? 'RESULT_CONCLUSION') : null;
      const sortedOrders = [...selectedResumeOrderIds].sort((a, b) => a - b);
      const cacheKey = `${ctx.visitCode}:${target}:${effectivePurpose ?? 'NONE'}:${sortedOrders.join(',')}:${selectedReassignDoctorId}`;
      if (!idempotencyKeysRef.current[cacheKey]) {
        idempotencyKeysRef.current[cacheKey] = generateIdempotencyKey();
      }

      const reassignIdNum = selectedReassignDoctorId.trim()
        ? Number.parseInt(selectedReassignDoctorId.trim(), 10)
        : null;

      return resumeReceptionCrossDayVisitApi(ctx.visitCode, {
        target,
        diagnosticOrderIds: target === 'DIAGNOSTIC' ? sortedOrders : null,
        reassignDoctorId:
          target === 'RETURN_CONSULTATION' && reassignIdNum && Number.isFinite(reassignIdNum)
            ? reassignIdNum
            : null,
        coordinationPurpose: effectivePurpose,
        idempotencyKey: idempotencyKeysRef.current[cacheKey],
        notes: resumeNotes.trim() || null,
      });
    },
    onSuccess: (res) => {
      void queryClient.invalidateQueries({
        queryKey: ['reception-visit-resume-context', activeVisitKey],
      });
      onResumed?.(res);
    },
    onError: (error) => {
      // Toast sống ngoài vòng đời modal — realtime refetch unmount không nuốt lỗi.
      toast.error(
        resolveDoctorCapacityError(error) ?? getErrorMessage(error),
        'Không thể tiếp tục lượt khám',
      );
    },
  });

  // #1002 — xếp lại lượt khám lần đầu: endpoint queue-enrollments target EXAMINATION
  // (khác /resume — không xác nhận hiện diện, không thu trùng phí).
  const enrollMutation = useMutation({
    mutationFn: async () => {
      if (!ctx) throw new Error('Chưa tải ngữ cảnh lượt khám.');
      const replacementIdNum = selectedReassignDoctorId.trim()
        ? Number.parseInt(selectedReassignDoctorId.trim(), 10)
        : null;
      const replacementDoctorId =
        replacementIdNum && Number.isFinite(replacementIdNum) && replacementIdNum > 0
          ? replacementIdNum
          : null;
      const note = resumeNotes.trim();
      return enrollVisitQueueApi(ctx.visitCode, {
        target: 'EXAMINATION',
        note: note || undefined,
        // Mặc định giữ nguyên bác sĩ phụ trách -> không gửi replacementDoctorId.
        replacementDoctorId,
        reassignmentReason: replacementDoctorId && note ? note : null,
      });
    },
    onSuccess: (res) => {
      void queryClient.invalidateQueries({
        queryKey: ['reception-visit-resume-context', activeVisitKey],
      });
      void queryClient.invalidateQueries({ queryKey: ['reception', 'examination-queue'] });
      void queryClient.invalidateQueries({ queryKey: ['appointment', 'journey'] });
      toast.success(
        `Đã xếp lại lượt khám, STT mới ${res.ticketNo?.trim() || res.queueNumber || '—'}.`,
        'Xếp lại lượt khám',
      );
      onClose();
    },
    onError: (error) => {
      toast.error(
        resolveDoctorCapacityError(error) ?? getErrorMessage(error),
        'Không thể xếp lại lượt khám',
      );
    },
  });

  const deferMutation = useMutation({
    mutationFn: async () => {
      if (!ctx) throw new Error('Chưa tải ngữ cảnh lượt khám.');
      return deferReceptionVisitOrOrdersApi(ctx.visitCode, {
        reason: deferReason.trim(),
        deferredUntilDate: deferredUntilDate.trim() || null,
        diagnosticOrderIds: selectedDeferOrderIds.length > 0 ? selectedDeferOrderIds : null,
        patientLeftHospital,
      });
    },
    onSuccess: (res) => {
      void queryClient.invalidateQueries({
        queryKey: ['reception-visit-resume-context', activeVisitKey],
      });
      onDeferred?.(res);
    },
    onError: (error) => {
      toast.error(
        resolveDoctorCapacityError(error) ?? getErrorMessage(error),
        'Không thể tạm hoãn lượt khám',
      );
    },
  });

  const handleLookupSubmit = (e: FormEvent) => {
    e.preventDefault();
    setLookupError(null);
    setLocalValidationError(null);
    const trimmed = searchInput.trim();
    if (!trimmed) {
      setLookupError('Vui lòng nhập mã lượt khám (ví dụ: VIS-202611-0001).');
      return;
    }
    setSelectedOrderById({});
    setDeferOrderById({});
    setActiveVisitKey(trimmed);
  };

  const handleSubmitResume = async () => {
    setLocalValidationError(null);
    if (!ctx) return;

    if (mode === 'DIAGNOSTIC') {
      if (selectedResumeOrderIds.length === 0) {
        setLocalValidationError(
          hasExpiredOrReviewRequiredOrders
            ? 'Chỉ định cận lâm sàng đã quá hạn hiệu lực không thể tự gia hạn tại quầy Tiếp đón. Vui lòng điều phối bệnh nhân gặp bác sĩ đánh giá lại.'
            : 'Vui lòng chọn ít nhất một chỉ định cận lâm sàng hợp lệ đã thanh toán để tiếp tục thực hiện.',
        );
        return;
      }
    } else if (mode === 'RETURN_CONSULTATION') {
      if (!ctx.isReadyForReturn) {
        setLocalValidationError(
          'Lượt khám chưa hoàn tất đầy đủ kết quả cận lâm sàng bắt buộc, chưa thể xếp hàng khám kết luận.',
        );
        return;
      }
      if (ctx.isAssignedDoctorActive === false && !selectedReassignDoctorId.trim()) {
        setLocalValidationError(
          'Bác sĩ phụ trách ban đầu đang nghỉ trực / tạm ngưng. Vui lòng chọn bác sĩ thay thế để khám kết luận.',
        );
        return;
      }
    }

    try {
      await resumeMutation.mutateAsync(
        mode === 'RETURN_CONSULTATION' ? 'RESULT_CONCLUSION' : undefined,
      );
    } catch {
      /* Hiển thị qua resumeMutation.error */
    }
  };

  const handleCoordinateClinicalReview = async () => {
    setLocalValidationError(null);
    if (!ctx) return;
    if (ctx.isAssignedDoctorActive === false && !selectedReassignDoctorId.trim()) {
      setLocalValidationError(
        'Bác sĩ phụ trách ban đầu đang nghỉ trực / tạm ngưng. Vui lòng chọn bác sĩ thay thế trước khi điều phối đánh giá lại.',
      );
      return;
    }

    try {
      await resumeMutation.mutateAsync('CLINICAL_REVIEW');
    } catch {
      /* Hiển thị qua resumeMutation.error */
    }
  };

  const handleSubmitDefer = async () => {
    setLocalValidationError(null);
    if (!ctx) return;
    if (deferReason.trim().length < 3) {
      setLocalValidationError('Vui lòng nhập lý do tạm hoãn hoặc rời viện (tối thiểu 3 ký tự).');
      return;
    }

    try {
      await deferMutation.mutateAsync();
    } catch {
      /* Hiển thị qua deferMutation.error */
    }
  };

  const handleSubmitEnrollExamination = async () => {
    setLocalValidationError(null);
    if (!ctx) return;
    // KHÔNG tự chặn client — điều kiện (đã có vé active / visit terminal / chênh giá)
    // do BE trả qua lỗi 409 và map tiếng Việt bên dưới.
    try {
      await enrollMutation.mutateAsync();
    } catch {
      /* Hiển thị qua enrollMutation.error */
    }
  };

  const presenceMeta = ctx
    ? (PRESENCE_BADGE[ctx.presenceState?.toUpperCase()] ?? {
        label: 'Không xác định',
        tone: 'slate' as const,
      })
    : null;

  const enrollErrorCode = enrollMutation.error
    ? queueEnrollmentErrorCode(enrollMutation.error)
    : null;
  const resumeErrorCode = resumeMutation.error
    ? queueEnrollmentErrorCode(resumeMutation.error)
    : null;
  const activeError =
    localValidationError ??
    (mode === 'EXAMINATION' && enrollMutation.error
      ? ((enrollErrorCode ? QUEUE_ENROLLMENT_ERROR_LABELS[enrollErrorCode] : null) ??
        getErrorMessage(enrollMutation.error))
      : null) ??
    (resumeMutation.error
      ? ((resumeErrorCode ? QUEUE_ENROLLMENT_ERROR_LABELS[resumeErrorCode] : null) ??
        resolveDoctorCapacityError(resumeMutation.error) ??
        getErrorMessage(resumeMutation.error))
      : null) ??
    (deferMutation.error
      ? (resolveDoctorCapacityError(deferMutation.error) ?? getErrorMessage(deferMutation.error))
      : null);

  return (
    <Modal open={open} onClose={onClose} maxWidth="max-w-3xl">
      <div className="max-h-[88vh] overflow-y-auto p-6 space-y-5 font-sans text-ink">
        <div className="pr-8">
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-bold text-navy">
              Tiếp tục lượt khám & Quản lý hoãn qua ngày
            </h2>
            <Badge tone="sky">Stage C</Badge>
          </div>
          <p className="mt-1 text-xs text-sub">
            Tra cứu lượt khám đang mở từ ngày trước để xếp hàng cận lâm sàng, xếp hàng khám kết luận
            (không thu trùng phí khám), hoặc ghi nhận tạm hoãn / rời viện.
          </p>
        </div>

        <form
          onSubmit={handleLookupSubmit}
          className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-canvas p-3"
        >
          <div className="relative min-w-[220px] flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-sub"
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Nhập mã lượt khám (VD: VIS-202611-0001)"
              aria-label="Mã lượt khám cần tra cứu"
              className="w-full rounded-lg border border-border bg-white py-2 pl-9 pr-3 font-mono text-xs text-ink focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
            />
          </div>
          <Button type="submit" variant="primary" size="sm" loading={contextQuery.isFetching}>
            <Search className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Tra cứu lượt khám</span>
          </Button>
          {activeVisitKey ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void contextQuery.refetch()}
              aria-label="Tải lại ngữ cảnh lượt khám"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          ) : null}
        </form>

        {lookupError ? <Alert tone="error">{lookupError}</Alert> : null}

        {contextQuery.isPending && activeVisitKey ? (
          <div className="flex items-center justify-center gap-2 py-10 text-xs text-sub">
            <Spinner />
            <span>Đang tải ngữ cảnh lượt khám {activeVisitKey}...</span>
          </div>
        ) : contextQuery.isError ? (
          <Alert tone="error">
            {getErrorMessage(contextQuery.error, 'Không tìm thấy thông tin lượt khám.')}
          </Alert>
        ) : ctx ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-border bg-canvas p-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-extrabold text-navy">
                      {ctx.visitCode}
                    </span>
                    <Badge tone="sky">{visitStatusLabel(ctx.visitStatus)}</Badge>
                    {presenceMeta ? (
                      <Badge tone={presenceMeta.tone}>
                        {ctx.isPresentToday ? 'Đang có mặt hôm nay' : presenceMeta.label}
                      </Badge>
                    ) : null}
                    {ctx.isReadyForReturn ? (
                      <Badge tone="emerald">Đủ điều kiện khám kết luận</Badge>
                    ) : null}
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-sub">
                    <span className="inline-flex items-center gap-1">
                      <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
                      Check-in gốc:{' '}
                      <strong className="font-mono text-ink">
                        {formatLocalDateTime(ctx.checkedInAt)}
                      </strong>
                    </span>
                    <span>
                      BS phụ trách:{' '}
                      <strong className="text-ink">
                        {ctx.assignedDoctorName ?? 'Chưa phân công'}
                      </strong>
                      {ctx.isAssignedDoctorActive === false ? (
                        <span className="ml-1.5 font-semibold text-rose-600">(Đang nghỉ trực)</span>
                      ) : null}
                    </span>
                  </div>
                </div>

                <div className="rounded-lg border border-border bg-white px-3 py-2 text-right text-xs">
                  <div className="text-[11px] text-sub">Đã thu / Còn phải thu</div>
                  <div className="font-mono font-bold text-navy">
                    {formatVnd(ctx.chargesSummary.recognizedPaidTotal)} /{' '}
                    <span
                      className={
                        (ctx.chargesSummary.amountDue ?? 0) > 0
                          ? 'text-amber-700'
                          : 'text-emerald-700'
                      }
                    >
                      {formatVnd(ctx.chargesSummary.amountDue ?? 0)}
                    </span>
                  </div>
                </div>
              </div>

              {ctx.isOverdueForReview ? (
                <Alert tone="warning">
                  <div className="space-y-1 text-xs">
                    <div className="flex items-center gap-1.5 font-bold">
                      <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>Quá hạn — cần xem xét lâm sàng (không tự động hủy ca khám)</span>
                    </div>
                    <ul className="list-disc pl-5">
                      {ctx.overdueReviewReasons.map((reasonCode) => (
                        <li key={reasonCode}>{OVERDUE_REASON_LABELS[reasonCode] ?? reasonCode}</li>
                      ))}
                    </ul>
                  </div>
                </Alert>
              ) : null}

              {ctx.activeTodayQueues.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="font-semibold text-sub">Hàng đợi hôm nay:</span>
                  {ctx.activeTodayQueues.map((q) => (
                    <span
                      key={q.queueEntryId}
                      className="rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono text-[11px] font-bold text-emerald-800"
                    >
                      {q.ticketNo} ({queueTypeLabel(q.queueType)} • {queueStatusLabel(q.status)})
                    </span>
                  ))}
                </div>
              ) : null}
            </div>

            <div
              role="tablist"
              aria-label="Chế độ xử lý lượt khám qua ngày"
              className="grid grid-cols-1 gap-2 sm:grid-cols-4"
            >
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'DIAGNOSTIC'}
                onClick={() => {
                  setMode('DIAGNOSTIC');
                  setLocalValidationError(null);
                }}
                className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-bold transition-colors ${
                  mode === 'DIAGNOSTIC'
                    ? 'border-primary bg-primary text-white'
                    : 'border-border bg-white text-navy hover:bg-canvas'
                }`}
              >
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Tiếp tục CLS</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={mode === 'RETURN_CONSULTATION'}
                onClick={() => {
                  setMode('RETURN_CONSULTATION');
                  setLocalValidationError(null);
                }}
                className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-bold transition-colors ${
                  mode === 'RETURN_CONSULTATION'
                    ? 'border-primary bg-primary text-white'
                    : 'border-border bg-white text-navy hover:bg-canvas'
                }`}
              >
                <Stethoscope className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Khám kết luận</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={mode === 'EXAMINATION'}
                onClick={() => {
                  setMode('EXAMINATION');
                  setLocalValidationError(null);
                }}
                className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-bold transition-colors ${
                  mode === 'EXAMINATION'
                    ? 'border-primary bg-primary text-white'
                    : 'border-border bg-white text-navy hover:bg-canvas'
                }`}
              >
                <ClipboardList className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Tiếp tục khám lần đầu</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={mode === 'DEFER'}
                onClick={() => {
                  setMode('DEFER');
                  setLocalValidationError(null);
                }}
                className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-bold transition-colors ${
                  mode === 'DEFER'
                    ? 'border-primary bg-primary text-white'
                    : 'border-border bg-white text-navy hover:bg-canvas'
                }`}
              >
                <PauseCircle className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Tạm hoãn / Rời viện</span>
              </button>
            </div>

            {activeError ? <Alert tone="error">{activeError}</Alert> : null}

            {resumeMutation.isSuccess && resumeMutation.data ? (
              <Alert tone="success">
                <div className="flex items-center gap-2 text-xs font-semibold">
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    Đã xác nhận có mặt và tiếp tục lượt khám {resumeMutation.data.visitCode} (
                    {resumeMutation.data.target}). Số phiếu hôm nay:{' '}
                    <strong className="font-mono">
                      {resumeMutation.data.resumedQueues.map((q) => q.ticketNo).join(', ') || '—'}
                    </strong>
                  </span>
                </div>
              </Alert>
            ) : null}

            {deferMutation.isSuccess && deferMutation.data ? (
              <Alert tone="success">
                <div className="flex items-center gap-2 text-xs font-semibold">
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    Đã ghi nhận tạm hoãn / rời viện cho lượt khám {deferMutation.data.visitCode} (
                    trạng thái hiện diện:{' '}
                    {PRESENCE_BADGE[deferMutation.data.presenceState?.toUpperCase()]?.label ??
                      'Không xác định'}
                    ).
                  </span>
                </div>
              </Alert>
            ) : null}

            {mode === 'DIAGNOSTIC' ? (
              <div className="space-y-3 rounded-xl border border-border bg-white p-4">
                <div className="text-xs font-bold text-navy">
                  Danh sách chỉ định cận lâm sàng của lượt khám
                </div>

                {ctx.diagnosticOrders.length === 0 ? (
                  <p className="text-xs text-sub">Lượt khám hiện chưa có chỉ định cận lâm sàng.</p>
                ) : (
                  <div className="divide-y divide-border">
                    {ctx.diagnosticOrders.map((order: VisitResumeDiagnosticOrderItemDto) => {
                      const selectable =
                        order.selectionStatus === 'ACCEPTED' &&
                        (order.orderStatus === 'ORDERED' || order.orderStatus === 'CONFIRMED') &&
                        order.isPaymentSettled &&
                        !order.isExpiredForReview;
                      const checked = selectedResumeOrderIds.includes(order.orderId);

                      return (
                        <label
                          key={order.orderId}
                          className={`flex items-start gap-3 py-2.5 text-xs ${
                            selectable ? 'cursor-pointer' : 'opacity-70'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={!selectable}
                            onChange={(e) =>
                              setSelectedOrderById((prev) => ({
                                ...prev,
                                [order.orderId]: e.target.checked,
                              }))
                            }
                            aria-label={`Chọn tiếp tục ${order.orderCode}`}
                            className="mt-0.5 h-4 w-4 rounded border-border text-primary focus:ring-primary"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono font-bold text-navy">
                                {order.orderCode}
                              </span>
                              <span className="font-semibold text-ink">{order.serviceName}</span>
                              <Badge tone={order.requiredForConclusion ? 'sky' : 'slate'}>
                                {order.requiredForConclusion ? 'Bắt buộc KL' : 'Tùy chọn'}
                              </Badge>
                              <Badge tone={order.isPaymentSettled ? 'emerald' : 'amber'}>
                                {order.isPaymentSettled ? 'Đã thanh toán' : 'Chưa thanh toán'}
                              </Badge>
                              <Badge tone="slate">{order.orderStatus}</Badge>
                              {order.deferredUntilDate ? (
                                <Badge tone="slate">Hẹn ngày {order.deferredUntilDate}</Badge>
                              ) : null}
                              {order.isExpiredForReview ? (
                                <Badge tone="amber">Quá hạn — cần xem xét</Badge>
                              ) : null}
                            </div>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                )}

                {hasExpiredOrReviewRequiredOrders ? (
                  <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3 space-y-2.5 text-xs text-amber-900">
                    <div className="flex items-start gap-2">
                      <AlertTriangle
                        className="mt-0.5 h-4 w-4 shrink-0 text-amber-700"
                        aria-hidden="true"
                      />
                      <div className="space-y-1">
                        <p className="font-bold text-navy">
                          Yêu cầu Bác sĩ đánh giá lại chuyên môn (không cho phép Lễ tân tự gia hạn)
                        </p>
                        <p>
                          Phiếu chỉ định cận lâm sàng quá hạn hiệu lực hoặc đang ở trạng thái{' '}
                          <span className="font-mono font-semibold">REVIEW_REQUIRED</span> vẫn được
                          bảo lưu trạng thái thanh toán nhưng cần Bác sĩ phụ trách gia hạn hoặc điều
                          chỉnh chỉ định trên cùng lượt khám (không phát sinh thêm phí khám).
                        </p>
                      </div>
                    </div>

                    {ctx.isAssignedDoctorActive === false ? (
                      <div>
                        <label
                          htmlFor="clinical-review-reassign-doctor"
                          className="block text-xs font-semibold text-navy"
                        >
                          Chọn bác sĩ tiếp nhận đánh giá lại (bác sĩ cũ đang nghỉ trực)
                        </label>
                        <select
                          id="clinical-review-reassign-doctor"
                          value={selectedReassignDoctorId}
                          onChange={(e) => setSelectedReassignDoctorId(e.target.value)}
                          className="mt-1 w-full rounded-lg border border-border bg-white px-3 py-2 text-xs text-ink focus:border-primary focus:outline-none"
                        >
                          <option value="">-- Chọn bác sĩ thay thế --</option>
                          {(assignableDoctorsQuery.data ?? []).map((doc) => (
                            <option key={doc.doctorId} value={String(doc.doctorId)}>
                              {doc.fullName} ({doc.doctorCode})
                              {doc.roomCode ? ` • ${doc.roomCode}` : ''}
                            </option>
                          ))}
                        </select>
                      </div>
                    ) : null}

                    <div>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        loading={resumeMutation.isPending}
                        onClick={() => void handleCoordinateClinicalReview()}
                      >
                        <Stethoscope className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Điều phối gặp bác sĩ đánh giá lại</span>
                      </Button>
                    </div>
                  </div>
                ) : null}

                <div>
                  <label
                    htmlFor="resume-diag-notes"
                    className="block text-xs font-semibold text-navy"
                  >
                    Ghi chú tiếp đón (tùy chọn)
                  </label>
                  <textarea
                    id="resume-diag-notes"
                    rows={2}
                    value={resumeNotes}
                    onChange={(e) => setResumeNotes(e.target.value)}
                    placeholder="Ghi chú xác nhận bệnh nhân có mặt thực hiện CLS hôm nay..."
                    className="mt-1 w-full rounded-lg border border-border bg-white px-3 py-2 text-xs text-ink focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                  />
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  <Button type="button" variant="secondary" size="sm" onClick={onClose}>
                    Đóng
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    loading={resumeMutation.isPending}
                    onClick={() => void handleSubmitResume()}
                  >
                    <UserCheck className="h-4 w-4" aria-hidden="true" />
                    <span>Xác nhận có mặt & Xếp hàng CLS hôm nay</span>
                  </Button>
                </div>
              </div>
            ) : null}

            {mode === 'RETURN_CONSULTATION' ? (
              <div className="space-y-3 rounded-xl border border-border bg-white p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-navy">
                    Xếp hàng quay lại khám kết luận (không thu thêm phí khám)
                  </span>
                  <Badge tone={ctx.isReadyForReturn ? 'emerald' : 'amber'}>
                    {ctx.isReadyForReturn
                      ? 'Đã đủ kết quả bắt buộc'
                      : 'Chưa đủ kết quả CLS bắt buộc'}
                  </Badge>
                </div>

                {isReturnWindowOverdue ? (
                  <Alert tone="warning">
                    <div className="text-xs">
                      <strong>Khám kết luận quá thời hạn quy định:</strong> Lễ tân vẫn được phép xếp
                      hàng để bệnh nhân gặp Bác sĩ. Bác sĩ phụ trách sẽ trực tiếp đánh giá và xác
                      nhận giá trị chuyên môn của các kết quả cận lâm sàng trong không gian khám
                      trước khi kết luận.
                    </div>
                  </Alert>
                ) : null}

                <div>
                  <label
                    htmlFor="resume-reassign-doctor"
                    className="block text-xs font-semibold text-navy"
                  >
                    Chuyển bác sĩ khám kết luận (khi bác sĩ ban đầu nghỉ trực)
                  </label>
                  <select
                    id="resume-reassign-doctor"
                    value={selectedReassignDoctorId}
                    onChange={(e) => setSelectedReassignDoctorId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-border bg-white px-3 py-2 text-xs text-ink focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                  >
                    <option value="">
                      Giữ nguyên bác sĩ phụ trách ({ctx.assignedDoctorName ?? 'mặc định'})
                    </option>
                    {(assignableDoctorsQuery.data ?? []).map((doc) => (
                      <option key={doc.doctorId} value={String(doc.doctorId)}>
                        {doc.fullName} ({doc.doctorCode}){doc.roomCode ? ` • ${doc.roomCode}` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="resume-return-notes"
                    className="block text-xs font-semibold text-navy"
                  >
                    Ghi chú khám kết luận (tùy chọn)
                  </label>
                  <textarea
                    id="resume-return-notes"
                    rows={2}
                    value={resumeNotes}
                    onChange={(e) => setResumeNotes(e.target.value)}
                    placeholder="Ghi chú khi xếp hàng khám kết luận..."
                    className="mt-1 w-full rounded-lg border border-border bg-white px-3 py-2 text-xs text-ink focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                  />
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  <Button type="button" variant="secondary" size="sm" onClick={onClose}>
                    Đóng
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    loading={resumeMutation.isPending}
                    onClick={() => void handleSubmitResume()}
                  >
                    <Stethoscope className="h-4 w-4" aria-hidden="true" />
                    <span>Xác nhận có mặt & Xếp hàng Khám kết luận</span>
                  </Button>
                </div>
              </div>
            ) : null}

            {mode === 'EXAMINATION' ? (
              <div className="space-y-3 rounded-xl border border-border bg-white p-4">
                <div className="text-xs font-bold text-navy">
                  Xếp lại lượt khám lần đầu (vé hàng đợi cũ đã đóng — không thu trùng phí khám)
                </div>
                <p className="text-xs text-sub">
                  Bác sĩ phụ trách:{' '}
                  <strong className="text-ink">{ctx.assignedDoctorName ?? 'Chưa phân công'}</strong>
                  . Có thể đổi sang bác sĩ khác; chỉ bác sĩ cùng giá khám mới được chấp nhận — quyết
                  định thuộc máy chủ, lỗi sẽ hiển thị nguyên nhân cụ thể.
                </p>

                <div>
                  <label
                    htmlFor="resume-exam-doctor"
                    className="block text-xs font-semibold text-navy"
                  >
                    Bác sĩ khám (mặc định giữ nguyên bác sĩ phụ trách)
                  </label>
                  <select
                    id="resume-exam-doctor"
                    value={selectedReassignDoctorId}
                    onChange={(e) => {
                      setSelectedReassignDoctorId(e.target.value);
                      setLocalValidationError(null);
                    }}
                    className="mt-1 w-full rounded-lg border border-border bg-white px-3 py-2 text-xs text-ink focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                  >
                    <option value="">
                      Giữ nguyên bác sĩ phụ trách ({ctx.assignedDoctorName ?? 'mặc định'})
                    </option>
                    {(assignableDoctorsQuery.data ?? []).map((doc) => (
                      <option key={doc.doctorId} value={String(doc.doctorId)}>
                        {doc.fullName} ({doc.doctorCode}){doc.roomCode ? ` • ${doc.roomCode}` : ''}
                      </option>
                    ))}
                  </select>
                  <p className="mt-1 text-[11px] text-sub">
                    Đổi bác sĩ khác giá sẽ bị máy chủ chặn (báo lỗi rõ ràng khi xếp lại).
                  </p>
                </div>

                <div>
                  <label
                    htmlFor="resume-exam-notes"
                    className="block text-xs font-semibold text-navy"
                  >
                    Ghi chú tiếp đón (tùy chọn)
                  </label>
                  <textarea
                    id="resume-exam-notes"
                    rows={2}
                    value={resumeNotes}
                    onChange={(e) => setResumeNotes(e.target.value)}
                    placeholder="Ví dụ: Bệnh nhân quay lại sau khi vé hôm trước bị đóng ngày..."
                    className="mt-1 w-full rounded-lg border border-border bg-white px-3 py-2 text-xs text-ink focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                  />
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  <Button type="button" variant="secondary" size="sm" onClick={onClose}>
                    Đóng
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    loading={enrollMutation.isPending}
                    onClick={() => void handleSubmitEnrollExamination()}
                  >
                    <ClipboardList className="h-4 w-4" aria-hidden="true" />
                    <span>Xếp lại lượt khám</span>
                  </Button>
                </div>
              </div>
            ) : null}

            {mode === 'DEFER' ? (
              <div className="space-y-3 rounded-xl border border-border bg-white p-4">
                <div className="text-xs font-bold text-navy">
                  Ghi nhận tạm hoãn dịch vụ hoặc bệnh nhân rời viện về nhà
                </div>

                {ctx.diagnosticOrders.some(
                  (o) => o.orderStatus === 'ORDERED' || o.orderStatus === 'CONFIRMED',
                ) ? (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-sub">
                      Chỉ định áp dụng ngày hẹn quay lại (để trống nếu hoãn toàn bộ lượt chờ hôm
                      nay):
                    </div>
                    {ctx.diagnosticOrders
                      .filter((o) => o.orderStatus === 'ORDERED' || o.orderStatus === 'CONFIRMED')
                      .map((order) => (
                        <label
                          key={order.orderId}
                          className="flex items-center gap-2 text-xs text-ink"
                        >
                          <input
                            type="checkbox"
                            checked={Boolean(deferOrderById[order.orderId])}
                            onChange={(e) =>
                              setDeferOrderById((prev) => ({
                                ...prev,
                                [order.orderId]: e.target.checked,
                              }))
                            }
                            className="h-4 w-4 rounded border-border text-primary"
                          />
                          <span className="font-mono font-semibold text-navy">
                            {order.orderCode}
                          </span>
                          <span>{order.serviceName}</span>
                        </label>
                      ))}
                  </div>
                ) : null}

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="defer-until-date"
                      className="block text-xs font-semibold text-navy"
                    >
                      Ngày dự kiến quay lại (tùy chọn)
                    </label>
                    <input
                      id="defer-until-date"
                      type="date"
                      value={deferredUntilDate}
                      onChange={(e) => setDeferredUntilDate(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-border bg-white px-3 py-2 font-mono text-xs text-ink focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                    />
                  </div>

                  <div className="flex items-end pb-2">
                    <label className="flex items-center gap-2 text-xs font-semibold text-navy">
                      <input
                        type="checkbox"
                        checked={patientLeftHospital}
                        onChange={(e) => setPatientLeftHospital(e.target.checked)}
                        className="h-4 w-4 rounded border-border text-primary"
                      />
                      <span>Bệnh nhân đã rời bệnh viện hôm nay</span>
                    </label>
                  </div>
                </div>

                <div>
                  <label htmlFor="defer-reason" className="block text-xs font-semibold text-navy">
                    Lý do tạm hoãn / rời viện (bắt buộc)
                  </label>
                  <textarea
                    id="defer-reason"
                    rows={2}
                    value={deferReason}
                    onChange={(e) => setDeferReason(e.target.value)}
                    placeholder="Ví dụ: Bệnh nhân cần nhịn ăn sáng mai quay lại xét nghiệm máu..."
                    className="mt-1 w-full rounded-lg border border-border bg-white px-3 py-2 text-xs text-ink focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                  />
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  <Button type="button" variant="secondary" size="sm" onClick={onClose}>
                    Đóng
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    loading={deferMutation.isPending}
                    onClick={() => void handleSubmitDefer()}
                  >
                    <PauseCircle className="h-4 w-4" aria-hidden="true" />
                    <span>Lưu ghi nhận Tạm hoãn / Rời viện</span>
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
